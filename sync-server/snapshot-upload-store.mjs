import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CHUNK_BYTES, hashBytes, validateChunkDescriptor, validateUploadManifest, validateUploadSession } from '../app/sync/snapshot-upload-format.cjs';

const SESSION_ID = /^[0-9a-f-]{36}$/iu;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SAFETY_MARGIN_BYTES = 512 * 1024 * 1024;
const ENCRYPTED_OBJECT_HEADER_BYTES = 20;
const ENCRYPTED_OBJECT_BLOCK_OVERHEAD_BYTES = 28;

function encryptedObjectOverhead(archiveBytes) {
  return ENCRYPTED_OBJECT_HEADER_BYTES
    + Math.ceil(archiveBytes / CHUNK_BYTES) * ENCRYPTED_OBJECT_BLOCK_OVERHEAD_BYTES;
}

function fail(code, status = 400) {
  throw Object.assign(new Error(code), { code, status });
}

function safeSessionId(value) {
  if (!SESSION_ID.test(value)) fail('upload_not_found', 404);
  return value;
}

function nowIso() { return new Date().toISOString(); }

function receivedRanges(indexes) {
  const ranges = [];
  for (const index of indexes) {
    const last = ranges.at(-1);
    if (last && index === last[1] + 1) last[1] = index;
    else ranges.push([index, index]);
  }
  return ranges;
}

function sessionRanges(value) {
  if (Array.isArray(value.receivedRanges)) return value.receivedRanges;
  return receivedRanges(value.receivedChunks ?? []);
}

function rangeContains(ranges, index) {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (index < ranges[middle][0]) high = middle - 1;
    else if (index > ranges[middle][1]) low = middle + 1;
    else return true;
  }
  return false;
}

function addRange(ranges, index) {
  const result = [];
  for (const range of [...ranges, [index, index]].sort((left, right) => left[0] - right[0])) {
    const last = result.at(-1);
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else result.push([...range]);
  }
  return result;
}

function receivedCount(value) {
  if (Number.isSafeInteger(value.receivedChunkCount)) return value.receivedChunkCount;
  return (value.receivedChunks ?? []).length;
}

function hashFile(file) {
  const descriptor = openSync(file, 'r');
  try {
    const size = statSync(file).size;
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(1024 * 1024);
    let offset = 0;
    while (offset < size) {
      const length = readSync(descriptor, buffer, 0, Math.min(buffer.length, size - offset), offset);
      if (!length) fail('upload_archive_hash_mismatch', 400);
      hash.update(buffer.subarray(0, length));
      offset += length;
    }
    return { size, sha256: hash.digest('hex') };
  } finally { closeSync(descriptor); }
}

function createSnapshotUploadStore({ dataDir, db: sharedDatabase = null, ttlMs = SESSION_TTL_MS,
  safetyMarginBytes = SAFETY_MARGIN_BYTES }) {
  const root = join(dataDir, 'snapshot-uploads');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const trackedTemporaryFiles = new Set();
  const db = sharedDatabase ?? new DatabaseSync(join(dataDir, 'snapshot-uploads.sqlite'));
  if (!sharedDatabase) chmodSync(join(dataDir, 'snapshot-uploads.sqlite'), 0o600);
  db.exec(`CREATE TABLE IF NOT EXISTS snapshot_uploads (
    upload_id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    archive_sha256 TEXT NOT NULL,
    base_revision TEXT NOT NULL,
    status TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    session_json TEXT NOT NULL,
    UNIQUE(device_id, idempotency_key)
  );
  CREATE INDEX IF NOT EXISTS snapshot_uploads_expiry ON snapshot_uploads(status, expires_at);
  CREATE INDEX IF NOT EXISTS snapshot_uploads_device ON snapshot_uploads(device_id, status);`);

  const directory = uploadId => join(root, safeSessionId(uploadId));
  const read = uploadId => {
    const row = db.prepare('SELECT session_json FROM snapshot_uploads WHERE upload_id = ?').get(safeSessionId(uploadId));
    return row ? JSON.parse(row.session_json) : null;
  };
  const write = value => {
    validateUploadSession(value);
    db.prepare(`INSERT INTO snapshot_uploads
      (upload_id, device_id, account_id, idempotency_key, archive_sha256, base_revision, status, expires_at, session_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(upload_id) DO UPDATE SET status = excluded.status, expires_at = excluded.expires_at,
        session_json = excluded.session_json`)
      .run(value.uploadId, value.deviceId, value.accountId, value.idempotencyKey, value.archiveSha256,
        value.baseRevision, value.status, value.expiresAt, JSON.stringify(value));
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
  const reservedBytes = exceptUploadId => db.prepare("SELECT session_json FROM snapshot_uploads WHERE status = 'active'").all().reduce((total, row) => {
    const saved = JSON.parse(row.session_json);
    if (!saved || saved.uploadId === exceptUploadId || saved.status !== 'active') return total;
    return total + Math.max(0, saved.archiveBytes * 2 + encryptedObjectOverhead(saved.archiveBytes) - saved.receivedBytes);
  }, 0);
  const ensureSpace = (bytes, exceptUploadId) => {
    if (freeBytes() - safetyMarginBytes - reservedBytes(exceptUploadId) < bytes) fail('sync_storage_quota_exceeded', 507);
  };

  function create({ deviceId, accountId, baseRevision, idempotencyKey, manifest }) {
    validateUploadManifest(manifest);
    const existing = db.prepare('SELECT session_json FROM snapshot_uploads WHERE device_id = ? AND idempotency_key = ?')
      .get(deviceId, idempotencyKey);
    if (existing) {
      const saved = JSON.parse(existing.session_json);
      if (saved.archiveSha256 !== manifest.archiveSha256 || saved.baseRevision !== baseRevision) fail('idempotency_key_reused', 409);
      if (['active', 'failed'].includes(saved.status) && Date.parse(saved.expiresAt) <= Date.now()) {
        rmSync(directory(saved.uploadId), { recursive: true, force: true });
        db.prepare('DELETE FROM snapshot_uploads WHERE upload_id = ?').run(saved.uploadId);
      } else return saved;
    }
    const overhead = encryptedObjectOverhead(manifest.archiveBytes);
    if (manifest.archiveBytes > (Number.MAX_SAFE_INTEGER - overhead) / 2) fail('sync_storage_quota_exceeded', 507);
    ensureSpace(manifest.archiveBytes * 2 + overhead);
    const uploadId = randomUUID();
    const createdAt = nowIso();
    const value = { uploadId, deviceId, accountId, idempotencyKey, baseRevision,
      archiveSha256: manifest.archiveSha256, archiveBytes: manifest.archiveBytes, totalBytes: manifest.archiveBytes, chunkSize: manifest.chunkSize,
      chunkCount: manifest.chunkCount, manifestSha256: manifest.manifestSha256, receivedBytes: 0,
      receivedRanges: [], receivedChunkCount: 0, status: 'active', createdAt, lastActivityAt: createdAt,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(), errorCode: null, publishedRevision: null };
    mkdirSync(directory(uploadId), { recursive: true, mode: 0o700 });
    try { write(value); }
    catch (error) { rmSync(directory(uploadId), { recursive: true, force: true }); throw error; }
    return value;
  }

  function status(uploadId, deviceId) {
    const value = owned(uploadId, deviceId);
    const { receivedChunks, ...metadata } = value;
    return { ...metadata, receivedChunkCount: receivedCount(value), receivedRanges: sessionRanges(value) };
  }

  async function writeChunk({ uploadId, deviceId, index, bytes, sha256 }) {
    const value = owned(uploadId, deviceId);
    if (value.status !== 'active') fail('upload_not_active', 409);
    const descriptor = validateChunkDescriptor({ index, bytes: bytes.length, sha256 }, value);
    const target = join(directory(uploadId), `${index}.chunk`);
    const ranges = sessionRanges(value);
    const alreadyRecorded = rangeContains(ranges, index);
    if (existsSync(target)) {
      const existing = readFileSync(target);
      if (existing.length !== bytes.length || hashBytes(existing) !== sha256) fail('upload_chunk_conflict', 409);
      if (!alreadyRecorded) {
        value.receivedRanges = addRange(ranges, index);
        value.receivedChunkCount = receivedCount(value) + 1;
        value.receivedBytes += bytes.length;
        value.lastActivityAt = nowIso();
        value.expiresAt = new Date(Date.now() + ttlMs).toISOString();
        delete value.receivedChunks;
        write(value);
      }
      return status(uploadId, deviceId);
    }
    ensureSpace(value.archiveBytes * 2 + encryptedObjectOverhead(value.archiveBytes) - value.receivedBytes, uploadId);
    if (hashBytes(bytes) !== descriptor.sha256) fail('upload_chunk_hash_mismatch', 400);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, bytes, { mode: 0o600 });
    renameSync(temporary, target);
    if (!alreadyRecorded) {
      value.receivedRanges = addRange(ranges, index);
      value.receivedChunkCount = receivedCount(value) + 1;
      value.receivedBytes += bytes.length;
      delete value.receivedChunks;
    }
    value.lastActivityAt = nowIso();
    value.expiresAt = new Date(Date.now() + ttlMs).toISOString();
    write(value);
    return status(uploadId, deviceId);
  }

  function missing(uploadId, deviceId) {
    const value = owned(uploadId, deviceId);
    return { uploadId, missingChunkCount: value.chunkCount - receivedCount(value),
      receivedBytes: value.receivedBytes, totalBytes: value.archiveBytes };
  }

  function archivePath(uploadId) {
    return join(directory(uploadId), 'assembled.snapshot');
  }

  function assembleToFile(uploadId, deviceId) {
    const value = owned(uploadId, deviceId);
    if (receivedCount(value) !== value.chunkCount || value.receivedBytes !== value.archiveBytes) fail('upload_chunks_incomplete', 409);
    const target = archivePath(uploadId);
    if (existsSync(target)) {
      const result = hashFile(target);
      if (result.size !== value.archiveBytes || result.sha256 !== value.archiveSha256) fail('upload_archive_hash_mismatch', 400);
      return { value, file: target };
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
    return { value, file: target };
  }

  function assemble(uploadId, deviceId) {
    const assembled = assembleToFile(uploadId, deviceId);
    return { value: assembled.value, archive: readFileSync(assembled.file) };
  }

  function markCompleted(uploadId, deviceId, revision) {
    const value = owned(uploadId, deviceId);
    value.status = 'completed'; value.publishedRevision = revision; value.lastActivityAt = nowIso();
    value.expiresAt = new Date(Date.now() + ttlMs).toISOString();
    write(value);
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
    db.prepare('DELETE FROM snapshot_uploads WHERE upload_id = ?').run(uploadId);
  }

  function trackTemporary(file) {
    const target = resolve(file);
    if (!target.startsWith(`${resolve(root)}${sep}`)) throw new Error('invalid_upload_temporary_path');
    trackedTemporaryFiles.add(target);
    return () => trackedTemporaryFiles.delete(target);
  }

  function cleanup(now = Date.now()) {
    for (const name of readdirSync(root)) {
      const temporary = join(root, name);
      if ((name.endsWith('.entry') || name.endsWith('.download') || name.endsWith('.index') || name.endsWith('.tmp'))
        && !trackedTemporaryFiles.has(resolve(temporary))) {
        try {
          if (statSync(temporary).mtimeMs + ttlMs <= now) rmSync(temporary, { force: true });
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      if (!SESSION_ID.test(name)) continue;
      const value = read(name);
      if (!value) { rmSync(directory(name), { recursive: true, force: true }); continue; }
      if (value && ['active', 'failed', 'completed'].includes(value.status) && Date.parse(value.expiresAt) <= now) {
        rmSync(directory(name), { recursive: true, force: true });
        db.prepare('DELETE FROM snapshot_uploads WHERE upload_id = ?').run(name);
      }
    }
  }

  return Object.freeze({ create, status, writeChunk, missing, assemble, assembleToFile, markCompleted,
    failUpload, cancel, cleanup, trackTemporary, root, close: () => { if (!sharedDatabase) db.close(); } });
}

export { createSnapshotUploadStore, CHUNK_BYTES };
