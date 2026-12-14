import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHUNK_BYTES, hashBytes, validateChunkDescriptor, validateUploadManifest, validateUploadSession } from '../app/sync/snapshot-upload-format.cjs';

const SESSION_ID = /^[0-9a-f-]{36}$/iu;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SAFETY_MARGIN_BYTES = 512 * 1024 * 1024;

function fail(code, status = 400) {
  throw Object.assign(new Error(code), { code, status });
}

function safeSessionId(value) {
  if (!SESSION_ID.test(value)) fail('upload_not_found', 404);
  return value;
}

function nowIso() { return new Date().toISOString(); }

function createSnapshotUploadStore({ dataDir, ttlMs = SESSION_TTL_MS, safetyMarginBytes = SAFETY_MARGIN_BYTES }) {
  const root = join(dataDir, 'snapshot-uploads');
  mkdirSync(root, { recursive: true, mode: 0o700 });

  const metadataPath = uploadId => join(root, `${safeSessionId(uploadId)}.json`);
  const directory = uploadId => join(root, safeSessionId(uploadId));
  const read = uploadId => {
    try { return JSON.parse(readFileSync(metadataPath(uploadId), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const write = value => {
    validateUploadSession(value);
    const target = metadataPath(value.uploadId);
    const temporary = `${target}.${randomUUID()}.tmp`;
    const descriptor = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(descriptor, `${JSON.stringify(value)}\n`); fsyncSync(descriptor); }
    finally { closeSync(descriptor); }
    renameSync(temporary, target);
  };
  const owned = (uploadId, deviceId) => {
    const value = read(uploadId);
    if (!value || value.deviceId !== deviceId) fail('upload_not_found', 404);
    if (Date.parse(value.expiresAt) <= Date.now() && value.status === 'active') fail('upload_expired', 410);
    return value;
  };
  const freeBytes = () => {
    const stats = statfsSync(root);
    return Number(stats.bavail) * Number(stats.bsize);
  };
  const reservedBytes = exceptUploadId => readdirSync(root).filter(name => name.endsWith('.json')).reduce((total, name) => {
    const saved = read(name.slice(0, -5));
    if (!saved || saved.uploadId === exceptUploadId || saved.status !== 'active') return total;
    return total + Math.max(0, saved.archiveBytes - saved.receivedBytes);
  }, 0);
  const ensureSpace = (bytes, exceptUploadId) => {
    if (freeBytes() - safetyMarginBytes - reservedBytes(exceptUploadId) < bytes) fail('sync_storage_quota_exceeded', 507);
  };

  function create({ deviceId, accountId, baseRevision, idempotencyKey, manifest }) {
    validateUploadManifest(manifest);
    for (const name of readdirSync(root)) {
      if (!name.endsWith('.json')) continue;
      const saved = read(name.slice(0, -5));
      if (saved?.deviceId === deviceId && saved.idempotencyKey === idempotencyKey) {
        if (saved.archiveSha256 !== manifest.archiveSha256 || saved.baseRevision !== baseRevision) fail('idempotency_key_reused', 409);
        return saved;
      }
    }
    ensureSpace(manifest.archiveBytes);
    const uploadId = randomUUID();
    const createdAt = nowIso();
    const value = { uploadId, deviceId, accountId, idempotencyKey, baseRevision,
      archiveSha256: manifest.archiveSha256, archiveBytes: manifest.archiveBytes, totalBytes: manifest.archiveBytes, chunkSize: manifest.chunkSize,
      chunkCount: manifest.chunkCount, manifestSha256: manifest.manifestSha256, receivedBytes: 0,
      receivedChunks: [], status: 'active', createdAt, lastActivityAt: createdAt,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(), errorCode: null, publishedRevision: null };
    mkdirSync(directory(uploadId), { recursive: true, mode: 0o700 });
    write(value);
    return value;
  }

  function status(uploadId, deviceId) {
    const value = owned(uploadId, deviceId);
    return { ...value, receivedChunks: [...value.receivedChunks].sort((a, b) => a - b) };
  }

  async function writeChunk({ uploadId, deviceId, index, bytes, sha256 }) {
    const value = owned(uploadId, deviceId);
    if (value.status !== 'active') fail('upload_not_active', 409);
    const descriptor = validateChunkDescriptor({ index, bytes: bytes.length, sha256 }, value);
    const target = join(directory(uploadId), `${index}.chunk`);
    if (existsSync(target)) {
      const existing = readFileSync(target);
      if (existing.length !== bytes.length || hashBytes(existing) !== sha256) fail('upload_chunk_conflict', 409);
      return status(uploadId, deviceId);
    }
    ensureSpace(bytes.length, uploadId);
    if (hashBytes(bytes) !== descriptor.sha256) fail('upload_chunk_hash_mismatch', 400);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, bytes, { mode: 0o600 });
    renameSync(temporary, target);
    value.receivedChunks.push(index);
    value.receivedChunks.sort((a, b) => a - b);
    value.receivedBytes += bytes.length;
    value.lastActivityAt = nowIso();
    value.expiresAt = new Date(Date.now() + ttlMs).toISOString();
    write(value);
    return status(uploadId, deviceId);
  }

  function missing(uploadId, deviceId) {
    const value = owned(uploadId, deviceId);
    const received = new Set(value.receivedChunks);
    return { uploadId, missing: Array.from({ length: value.chunkCount }, (_, index) => index).filter(index => !received.has(index)), receivedBytes: value.receivedBytes, totalBytes: value.archiveBytes };
  }

  function archivePath(uploadId) {
    return join(directory(uploadId), 'assembled.snapshot');
  }

  function assemble(uploadId, deviceId) {
    const value = owned(uploadId, deviceId);
    if (value.receivedChunks.length !== value.chunkCount || value.receivedBytes !== value.archiveBytes) fail('upload_chunks_incomplete', 409);
    const target = archivePath(uploadId);
    if (existsSync(target)) {
      const archive = readFileSync(target);
      if (archive.length !== value.archiveBytes || hashBytes(archive) !== value.archiveSha256) fail('upload_archive_hash_mismatch', 400);
      return { value, archive };
    }
    const descriptor = openSync(target, 'wx', 0o600);
    try {
      const hash = createHash('sha256');
      let total = 0;
      for (let index = 0; index < value.chunkCount; index++) {
        const chunk = readFileSync(join(directory(uploadId), `${index}.chunk`));
        total += chunk.length;
        hash.update(chunk);
        writeFileSync(descriptor, chunk);
      }
      fsyncSync(descriptor);
      if (total !== value.archiveBytes || hash.digest('hex') !== value.archiveSha256) fail('upload_archive_hash_mismatch', 400);
    } finally { closeSync(descriptor); }
    return { value, archive: readFileSync(target) };
  }

  function markCompleted(uploadId, deviceId, revision) {
    const value = owned(uploadId, deviceId);
    value.status = 'completed'; value.publishedRevision = revision; value.lastActivityAt = nowIso(); write(value);
    rmSync(directory(uploadId), { recursive: true, force: true });
    return value;
  }

  function failUpload(uploadId, deviceId, errorCode) {
    const value = owned(uploadId, deviceId);
    value.status = 'failed'; value.errorCode = errorCode; value.lastActivityAt = nowIso(); write(value);
    return value;
  }

  function cancel(uploadId, deviceId) {
    owned(uploadId, deviceId);
    rmSync(directory(uploadId), { recursive: true, force: true });
    rmSync(metadataPath(uploadId), { force: true });
  }

  function cleanup(now = Date.now()) {
    for (const name of readdirSync(root)) {
      if (!name.endsWith('.json')) continue;
      const uploadId = name.slice(0, -5); const value = read(uploadId);
      if (value && ['active', 'failed'].includes(value.status) && Date.parse(value.expiresAt) <= now) {
        rmSync(directory(uploadId), { recursive: true, force: true }); rmSync(metadataPath(uploadId), { force: true });
      }
    }
  }

  return Object.freeze({ create, status, writeChunk, missing, assemble, markCompleted, failUpload, cancel, cleanup, root });
}

export { createSnapshotUploadStore, CHUNK_BYTES };
