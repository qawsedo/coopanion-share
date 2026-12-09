'use strict';

/** A retry reads encrypted frozen chunks, even when the extension has changed its source. */
const { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { open, unlink } = require('node:fs/promises');
const { dirname, join, resolve } = require('node:path');
const { captureFile } = require('./file-snapshot.cjs');
const { SYNC_V2_LIMITS } = require('./protocol.cjs');
const MAX_CONCURRENT_CHUNKS = 4;
const fail = code => Object.assign(new Error(code), { code });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function forEachConcurrent(count, action) {
  let cursor = 0, failure;
  async function worker() {
    while (failure === undefined) {
      const index = cursor++;
      if (index >= count) return;
      try { await action(index); }
      catch (error) { failure ??= error; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(count, MAX_CONCURRENT_CHUNKS) }, worker));
  if (failure !== undefined) throw failure;
}

function createFileTransfer({ client, spoolDir, safeStorage }) {
  spoolDir = resolve(spoolDir);
  function encryption() { if (!safeStorage.isEncryptionAvailable()) throw fail('sync_encryption_unavailable'); }
  function identity({ scopeId, sha256, bytes }) {
    if (!/^[a-f0-9]{64}$/u.test(scopeId ?? '') || !/^[a-f0-9]{64}$/u.test(sha256 ?? '')
      || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > SYNC_V2_LIMITS.maxFileBytes) throw fail('invalid_file_object');
    return sha(JSON.stringify([scopeId, sha256, bytes]));
  }
  function readMeta(directory) { encryption(); return JSON.parse(safeStorage.decryptString(readFileSync(join(directory, 'state.bin')))); }
  function writeMeta(directory, value) {
    encryption(); const pending = join(directory, `.${randomUUID()}`);
    writeFileSync(pending, safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600, flag: 'wx' });
    renameSync(pending, join(directory, 'state.bin'));
  }
  function encrypt(bytes, key, aad) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from(aad));
    return Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
  }
  function decrypt(bytes, key, aad) {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(aad)); decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
  }
  async function freeze(input) {
    encryption(); const id = identity(input), directory = join(spoolDir, id);
    if (existsSync(join(directory, 'state.bin'))) return { id, directory, metadata: readMeta(directory) };
    mkdirSync(spoolDir, { recursive: true, mode: 0o700 });
    const staging = join(spoolDir, `.${id}-${randomUUID()}`); mkdirSync(staging, { mode: 0o700 });
    const frozen = input.frozen ?? join(staging, '.capture'); let source;
    try {
      const captured = input.captured ?? await captureFile({ file: input.file, destination: frozen, mode: input.mode, writersStopped: input.writersStopped });
      if (captured.sha256 !== input.sha256 || captured.bytes !== input.bytes) throw fail('source_changed');
      const key = randomBytes(32), chunks = []; source = await open(frozen, 'r');
      for (let index = 0, position = 0; position < input.bytes; index++) {
        const bytes = Buffer.alloc(Math.min(SYNC_V2_LIMITS.chunkBytes, input.bytes - position));
        let offset = 0;
        while (offset < bytes.length) {
          const read = await source.read(bytes, offset, bytes.length - offset, position + offset);
          if (!read.bytesRead) throw fail('file_spool_incomplete'); offset += read.bytesRead;
        }
        writeFileSync(join(staging, `${index}.bin`), encrypt(bytes, key, `${id}:${index}:${bytes.length}`), { mode: 0o600, flag: 'wx' });
        chunks.push({ bytes: bytes.length, sha256: sha(bytes) }); position += bytes.length;
      }
      await source.close(); source = null; await unlink(frozen);
      const metadata = { version: 1, scopeId: input.scopeId, sha256: input.sha256, bytes: input.bytes,
        format: captured.format, ...(input.record ? { record: input.record } : {}), key: key.toString('base64'), chunks, complete: false };
      writeMeta(staging, metadata); renameSync(staging, directory);
      return { id, directory, metadata };
    } catch (error) { await source?.close(); rmSync(staging, { recursive: true, force: true }); throw error; }
  }
  return Object.freeze({
    async capture(input) {
      encryption(); mkdirSync(spoolDir, { recursive: true, mode: 0o700 });
      const frozen = join(spoolDir, `.capture-${randomUUID()}`);
      try {
        let captured;
        if (input.contentBase64 !== undefined) {
          if (typeof input.contentBase64 !== 'string') throw fail('invalid_file_object');
          const bytes = Buffer.from(input.contentBase64, 'base64');
          if (bytes.toString('base64') !== input.contentBase64 || bytes.length > SYNC_V2_LIMITS.maxFileBytes) throw fail('invalid_file_object');
          writeFileSync(frozen, bytes, { mode: 0o600, flag: 'wx' });
          captured = { sha256: sha(bytes), bytes: bytes.length, format: bytes.subarray(0, 16).equals(Buffer.from('SQLite format 3\0')) ? 'sqlite' : 'file' };
        } else captured = await captureFile({ file: input.file, destination: frozen, mode: input.mode, writersStopped: input.writersStopped });
        if (input.expectedSha256 && captured.format !== 'sqlite' && input.expectedSha256 !== captured.sha256) throw fail('source_changed');
        const { metadata } = await freeze({ ...input, ...captured, record: input.objectId ? { objectId: input.objectId, objectType: input.objectType, path: input.path } : undefined, captured, frozen });
        return { sha256: metadata.sha256, bytes: metadata.bytes, format: metadata.format };
      } finally { await unlink(frozen).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    },
    pending() {
      if (!existsSync(spoolDir)) return [];
      return readdirSync(spoolDir).filter(name => /^[a-f0-9]{64}$/u.test(name)).map(name => readMeta(join(spoolDir, name)))
        .filter(item => !item.complete).map(({ scopeId, sha256, bytes, record }) => ({ scopeId, sha256, bytes, ...(record ? { record } : {}) }));
    },
    async upload(input) {
      const { id, directory, metadata } = await freeze(input);
      const upload = await client.beginFileUpload({ scopeId: metadata.scopeId, sha256: metadata.sha256, bytes: metadata.bytes });
      if (upload.complete && (upload.sha256 !== metadata.sha256 || upload.bytes !== metadata.bytes)) throw fail('file_digest_mismatch');
      if (!upload.complete) {
        const status = await client.fileUploadStatus({ uploadId: upload.uploadId });
        const received = new Set(status.receivedChunks), key = Buffer.from(metadata.key, 'base64');
        const pending = [];
        for (let index = 0; index < metadata.chunks.length; index++) {
          if (received.has(index)) continue;
          pending.push(index);
        }
        await forEachConcurrent(pending.length, async pendingIndex => {
          const index = pending[pendingIndex];
          const chunk = metadata.chunks[index];
          const bytes = decrypt(readFileSync(join(directory, `${index}.bin`)), key, `${id}:${index}:${chunk.bytes}`);
          if (bytes.length !== chunk.bytes || sha(bytes) !== chunk.sha256) throw fail('file_spool_corrupt');
          await client.putFileChunk({ uploadId: upload.uploadId, index, bytes, sha256: chunk.sha256 });
        });
        const completed = await client.completeFileUpload({ uploadId: upload.uploadId });
        if (completed.sha256 !== metadata.sha256 || completed.bytes !== metadata.bytes) throw fail('file_digest_mismatch');
      }
      metadata.complete = true; writeMeta(directory, metadata);
      return { sha256: metadata.sha256, bytes: metadata.bytes, format: metadata.format, mediaType: 'application/octet-stream' };
    },
    async download({ sha256, bytes, destination }) {
      if (!/^[a-f0-9]{64}$/u.test(sha256 ?? '') || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > SYNC_V2_LIMITS.maxFileBytes) throw fail('invalid_file_object');
      destination = resolve(destination); mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      const temporary = `${destination}.${randomUUID()}.sync-tmp`;
      const output = await open(temporary, 'wx', 0o600), hash = createHash('sha256');
      let closed = false;
      try {
        const chunkCount = Math.ceil(bytes / SYNC_V2_LIMITS.chunkBytes);
        for (let batchStart = 0; batchStart < chunkCount; batchStart += MAX_CONCURRENT_CHUNKS) {
          const indices = Array.from({ length: Math.min(MAX_CONCURRENT_CHUNKS, chunkCount - batchStart) }, (_, index) => batchStart + index);
          const results = await Promise.allSettled(indices.map(async index => {
            const start = index * SYNC_V2_LIMITS.chunkBytes;
            const end = Math.min(bytes, start + SYNC_V2_LIMITS.chunkBytes) - 1;
            const chunk = await client.downloadFileObject({ sha256, start, end });
            if (chunk.length !== end - start + 1) throw fail('file_digest_mismatch');
            return { start, chunk };
          }));
          const failed = results.find(result => result.status === 'rejected');
          if (failed) throw failed.reason;
          for (const { start, chunk } of results.map(result => result.value)) {
            hash.update(chunk); let written = 0;
            while (written < chunk.length) written += (await output.write(chunk, written, chunk.length - written, start + written)).bytesWritten;
          }
        }
        if (hash.digest('hex') !== sha256) throw fail('file_digest_mismatch');
        await output.sync(); await output.close(); closed = true; renameSync(temporary, destination);
        return { verified: true, sha256, bytes };
      } finally { if (!closed) await output.close(); await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    },
  });
}

module.exports = { createFileTransfer };
