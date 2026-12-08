import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SYNC_V2_LIMITS } from '../app/sync/protocol.cjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };

/** Account ownership gates every object read. Completed objects retain their encrypted upload chunks. */
export function createFileObjectRepository({ store, limits = SYNC_V2_LIMITS, now = Date.now }) {
  const { db } = store;
  const fileDir = join(dirname(store.objectDir), 'file-objects');
  mkdirSync(fileDir, { recursive: true, mode: 0o700 });
  const bounds = { ...SYNC_V2_LIMITS, ...limits };
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_uploads (
      upload_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
      device_id TEXT NOT NULL REFERENCES devices(id), sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
      scope_id TEXT NOT NULL, chunk_bytes INTEGER NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS file_uploads_account ON file_uploads(account_id, sha256, device_id);
    CREATE TABLE IF NOT EXISTS file_upload_chunks (
      upload_id TEXT NOT NULL REFERENCES file_uploads(upload_id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, object_key TEXT NOT NULL,
      PRIMARY KEY(upload_id, chunk_index)
    );
    CREATE TABLE IF NOT EXISTS file_objects (
      object_id TEXT PRIMARY KEY REFERENCES file_uploads(upload_id), sha256 TEXT NOT NULL,
      bytes INTEGER NOT NULL, completed_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS file_object_accounts (
      account_id TEXT NOT NULL REFERENCES accounts(id), sha256 TEXT NOT NULL,
      object_id TEXT NOT NULL REFERENCES file_objects(object_id), bytes INTEGER NOT NULL,
      PRIMARY KEY(account_id, sha256)
    );
    CREATE TABLE IF NOT EXISTS file_object_refs (
      account_id TEXT NOT NULL, object_id TEXT NOT NULL, sha256 TEXT NOT NULL,
      PRIMARY KEY(account_id, object_id, sha256),
      FOREIGN KEY(account_id, sha256) REFERENCES file_object_accounts(account_id, sha256)
    );
  `);
  for (const { object_key: key } of db.prepare('SELECT object_key FROM file_upload_chunks').all()) {
    const legacy = join(store.objectDir, key), current = join(fileDir, key);
    if (!existsSync(current) && existsSync(legacy)) renameSync(legacy, current);
  }
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const authorized = device => {
    if (!device?.accountId || !db.prepare('SELECT 1 FROM devices WHERE id=? AND account_id=? AND revoked_at IS NULL').get(device.id, device.accountId)) fail(401, 'unauthorized');
  };
  let trustedScope = null;
  const approved = (device, scopeId) => {
    if (trustedScope?.deviceId === device.id && trustedScope.accountId === device.accountId && trustedScope.scopeId === scopeId) return;
    const scope = db.prepare(`SELECT 1 FROM extension_data_scope_grants s WHERE s.account_id=? AND s.device_id=? AND s.scope_id=? AND (
      EXISTS(SELECT 1 FROM extension_inventory_entries i WHERE i.account_id=s.account_id AND i.device_id=s.device_id AND i.name=s.name
        AND json_extract(i.entry,'$.installedState')='installed' AND json_extract(i.entry,'$.version')=s.extension_version)
      OR (NOT EXISTS(SELECT 1 FROM extension_inventory_devices v WHERE v.account_id=s.account_id AND v.device_id=s.device_id)
        AND EXISTS(SELECT 1 FROM extension_installations i WHERE i.account_id=s.account_id AND i.device_id=s.device_id
          AND i.name=s.name AND i.version=s.extension_version))
    )`).get(device.accountId, device.id, scopeId);
    if (!scope) fail(403, 'file_scope_not_approved');
  };
  const getUpload = (device, uploadId) => {
    authorized(device);
    const row = db.prepare('SELECT * FROM file_uploads WHERE upload_id=? AND account_id=? AND device_id=?').get(uploadId, device.accountId, device.id);
    if (!row || row.completed_at === null && row.expires_at <= Number(now())) fail(404, 'file_upload_not_found');
    approved(device, row.scope_id);
    return row;
  };
  const canonicalUpload = row => row.completed_at === null ? row : db.prepare(`SELECT u.* FROM file_object_accounts a
    JOIN file_uploads u ON u.upload_id=a.object_id WHERE a.account_id=? AND a.sha256=?`).get(row.account_id, row.sha256);
  const summary = row => ({ uploadId: row.upload_id, sha256: row.sha256, bytes: row.bytes, scopeId: row.scope_id,
    chunkBytes: row.chunk_bytes, chunkCount: Math.ceil(row.bytes / row.chunk_bytes),
    expiresAt: new Date(row.expires_at).toISOString(), complete: row.completed_at !== null,
    receivedChunks: db.prepare('SELECT chunk_index FROM file_upload_chunks WHERE upload_id=? ORDER BY chunk_index').all(canonicalUpload(row).upload_id).map(chunk => chunk.chunk_index) });
  const aad = (row, chunk) => Buffer.from(JSON.stringify([row.account_id, row.upload_id, chunk.chunk_index, chunk.bytes, chunk.sha256]));
  const decrypt = (row, chunk) => {
    try {
      const encrypted = readFileSync(join(fileDir, chunk.object_key));
      const cipher = createDecipheriv('aes-256-gcm', store.key, encrypted.subarray(0, 12));
      cipher.setAAD(aad(row, chunk)); cipher.setAuthTag(encrypted.subarray(12, 28));
      const bytes = Buffer.concat([cipher.update(encrypted.subarray(28)), cipher.final()]);
      if (bytes.length !== chunk.bytes || digest(bytes) !== chunk.sha256) throw new Error();
      return bytes;
    } catch { return fail(422, 'file_chunk_corrupt'); }
  };
  const remove = objectKey => { try { unlinkSync(join(fileDir, objectKey)); } catch (error) { if (error.code !== 'ENOENT') throw error; } };
  const expireUploads = () => {
    const keys = [];
    const removed = transaction(() => {
      const expired = db.prepare(`SELECT upload_id FROM file_uploads u WHERE completed_at IS NULL AND expires_at<=?
        AND NOT EXISTS(SELECT 1 FROM file_objects o WHERE o.object_id=u.upload_id)`).all(Number(now()));
      for (const row of expired) {
        keys.push(...db.prepare('SELECT object_key FROM file_upload_chunks WHERE upload_id=?').all(row.upload_id).map(chunk => chunk.object_key));
        db.prepare('DELETE FROM file_uploads WHERE upload_id=?').run(row.upload_id);
      }
      return expired.length;
    });
    for (const key of keys) remove(key);
    return removed;
  };
  const completed = (accountId, sha256) => {
    if (!validDigest(sha256)) fail(400, 'invalid_file_digest');
    const row = db.prepare(`SELECT u.* FROM file_object_accounts a JOIN file_objects o ON o.object_id=a.object_id
      JOIN file_uploads u ON u.upload_id=o.object_id WHERE a.account_id=? AND a.sha256=?`).get(accountId, sha256);
    if (!row) fail(404, 'file_object_not_found');
    return row;
  };
  const repository = Object.freeze({
    importObject({ accountId, deviceId, scopeId, bytes }) {
      const device = { id: deviceId, accountId };
      authorized(device);
      if (!Buffer.isBuffer(bytes) || !validDigest(scopeId)) fail(400, 'invalid_file_upload');
      trustedScope = { deviceId, accountId, scopeId };
      try {
        const started = repository.beginUpload({ device, scopeId, sha256: digest(bytes), bytes: bytes.length });
        if (!started.complete) {
          for (let index = 0; index < Math.ceil(bytes.length / bounds.chunkBytes); index++) {
            const chunk = bytes.subarray(index * bounds.chunkBytes, (index + 1) * bounds.chunkBytes);
            repository.writeChunk({ device, uploadId: started.uploadId, index, sha256: digest(chunk), bytes: chunk });
          }
          repository.completeUpload({ device, uploadId: started.uploadId });
        }
        return { sha256: digest(bytes), bytes: bytes.length };
      } finally { trustedScope = null; }
    },
    objectInfo({ accountId, sha256 }) { const row = completed(accountId, sha256); return { sha256, bytes: row.bytes }; },
    beginUpload({ device, sha256, bytes, scopeId }) {
      authorized(device);
      if (!validDigest(sha256) || !validDigest(scopeId) || !Number.isSafeInteger(bytes) || bytes < 0) fail(400, 'invalid_file_upload');
      if (bytes > bounds.maxFileBytes) fail(413, 'file_too_large');
      approved(device, scopeId); expireUploads();
      return transaction(() => {
        const existing = db.prepare(`SELECT u.* FROM file_object_accounts a JOIN file_uploads u ON u.upload_id=a.object_id
          WHERE a.account_id=? AND a.sha256=?`).get(device.accountId, sha256);
        if (existing) {
          if (existing.bytes !== bytes) fail(409, 'file_size_conflict');
          return { ...summary(existing), scopeId, duplicate: true };
        }
        const pending = db.prepare(`SELECT * FROM file_uploads WHERE account_id=? AND device_id=? AND sha256=? AND scope_id=? AND completed_at IS NULL`).get(device.accountId, device.id, sha256, scopeId);
        if (pending) {
          if (pending.bytes !== bytes) fail(409, 'file_size_conflict');
          return { ...summary(pending), duplicate: true };
        }
        const stored = db.prepare('SELECT COALESCE(SUM(bytes),0) AS bytes FROM file_object_accounts WHERE account_id=?').get(device.accountId).bytes;
        const reserved = db.prepare('SELECT COALESCE(SUM(bytes),0) AS bytes FROM file_uploads WHERE account_id=? AND completed_at IS NULL').get(device.accountId).bytes;
        if (stored + reserved + bytes > bounds.accountFileBytes) fail(413, 'file_account_quota_exceeded');
        const uploadId = randomUUID(); const timestamp = Number(now());
        db.prepare(`INSERT INTO file_uploads(upload_id,account_id,device_id,sha256,bytes,scope_id,chunk_bytes,created_at,expires_at)
          VALUES(?,?,?,?,?,?,?,?,?)`).run(uploadId, device.accountId, device.id, sha256, bytes, scopeId, bounds.chunkBytes, timestamp, timestamp + bounds.unfinishedUploadTtlMs);
        return { ...summary(getUpload(device, uploadId)), duplicate: false };
      });
    },
    uploadStatus({ device, uploadId }) { return summary(getUpload(device, uploadId)); },
    writeChunk({ device, uploadId, index, sha256, bytes }) {
      const row = canonicalUpload(getUpload(device, uploadId));
      if (!Buffer.isBuffer(bytes) || !Number.isSafeInteger(index) || index < 0 || index >= Math.ceil(row.bytes / row.chunk_bytes)
        || !validDigest(sha256) || bytes.length !== Math.min(row.chunk_bytes, row.bytes - index * row.chunk_bytes)) fail(400, 'invalid_file_chunk');
      if (digest(bytes) !== sha256) fail(400, 'file_chunk_digest_mismatch');
      return transaction(() => {
        const previous = db.prepare('SELECT * FROM file_upload_chunks WHERE upload_id=? AND chunk_index=?').get(row.upload_id, index);
        if (previous) {
          if (previous.sha256 !== sha256 || previous.bytes !== bytes.length) fail(409, 'file_chunk_reused');
          if (!decrypt(row, previous).equals(bytes)) fail(409, 'file_chunk_reused');
          return { accepted: true, duplicate: true, index };
        }
        if (row.completed_at !== null) fail(409, 'file_upload_complete');
        const objectKey = `file-chunk-${randomUUID()}.bin`; const temp = `.file-pending-${randomUUID()}`;
        const nonce = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', store.key, nonce);
        cipher.setAAD(aad(row, { chunk_index: index, bytes: bytes.length, sha256 }));
        const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
        const descriptor = openSync(join(fileDir, temp), 'wx', 0o600);
        try { writeFileSync(descriptor, Buffer.concat([nonce, cipher.getAuthTag(), encrypted])); fsyncSync(descriptor); }
        finally { closeSync(descriptor); }
        try {
          renameSync(join(fileDir, temp), join(fileDir, objectKey));
          db.prepare('INSERT INTO file_upload_chunks(upload_id,chunk_index,sha256,bytes,object_key) VALUES(?,?,?,?,?)').run(uploadId, index, sha256, bytes.length, objectKey);
        } catch (error) { remove(temp); remove(objectKey); throw error; }
        return { accepted: true, duplicate: false, index };
      });
    },
    completeUpload({ device, uploadId }) {
      const row = getUpload(device, uploadId);
      if (row.completed_at !== null) return summary(row);
      const discarded = [];
      const result = transaction(() => {
        const count = db.prepare('SELECT COUNT(*) AS count FROM file_upload_chunks WHERE upload_id=?').get(uploadId).count;
        if (count !== Math.ceil(row.bytes / row.chunk_bytes)) fail(409, 'file_upload_incomplete');
        const hash = createHash('sha256'); let total = 0;
        for (const chunk of db.prepare('SELECT * FROM file_upload_chunks WHERE upload_id=? ORDER BY chunk_index').iterate(uploadId)) {
          const bytes = decrypt(row, chunk); total += bytes.length; hash.update(bytes);
        }
        if (total !== row.bytes || hash.digest('hex') !== row.sha256) fail(400, 'file_digest_mismatch');
        const timestamp = Number(now());
        const existing = db.prepare('SELECT object_id FROM file_object_accounts WHERE account_id=? AND sha256=?').get(device.accountId, row.sha256);
        if (existing) {
          discarded.push(...db.prepare('SELECT object_key FROM file_upload_chunks WHERE upload_id=?').all(uploadId).map(chunk => chunk.object_key));
          db.prepare('DELETE FROM file_upload_chunks WHERE upload_id=?').run(uploadId);
        } else {
          db.prepare('INSERT INTO file_objects(object_id,sha256,bytes,completed_at) VALUES(?,?,?,?)').run(uploadId, row.sha256, row.bytes, timestamp);
          db.prepare('INSERT INTO file_object_accounts(account_id,sha256,object_id,bytes) VALUES(?,?,?,?)').run(device.accountId, row.sha256, uploadId, row.bytes);
        }
        db.prepare('UPDATE file_uploads SET completed_at=? WHERE upload_id=?').run(timestamp, uploadId);
        return summary({ ...row, completed_at: timestamp });
      });
      for (const objectKey of discarded) remove(objectKey);
      return result;
    },
    readRange({ accountId, sha256, start = 0, end }) {
      const row = completed(accountId, sha256);
      const last = end === undefined ? row.bytes - 1 : Math.min(end, row.bytes - 1);
      if (!Number.isSafeInteger(start) || start < 0 || end !== undefined && (!Number.isSafeInteger(end) || end < start)
        || row.bytes > 0 && start >= row.bytes || row.bytes === 0 && (start !== 0 || end !== undefined)) fail(416, 'file_range_invalid');
      const chunks = [];
      for (const chunk of db.prepare(`SELECT * FROM file_upload_chunks WHERE upload_id=? AND chunk_index>=? AND chunk_index<=? ORDER BY chunk_index`).iterate(row.upload_id, Math.floor(start / row.chunk_bytes), Math.floor(last / row.chunk_bytes))) {
        const bytes = decrypt(row, chunk); const offset = chunk.chunk_index * row.chunk_bytes;
        chunks.push(bytes.subarray(Math.max(0, start - offset), Math.min(bytes.length, last - offset + 1)));
      }
      return { sha256, totalBytes: row.bytes, start, end: last, bytes: Buffer.concat(chunks) };
    },
    expireUploads,
  });
  return repository;
}
