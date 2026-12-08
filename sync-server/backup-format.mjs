import { createHash } from 'node:crypto';

const PATH = /^[A-Za-z0-9._/-]{1,240}$/u;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const validPath = path => typeof path === 'string' && PATH.test(path) && !path.startsWith('/') && !path.split('/').some(part => !part || part === '.' || part === '..');

export function createBackupManifest({ backupId, createdAt, keyId, files, encryption = null, formatVersion = encryption ? 2 : 1 }) {
  if (typeof backupId !== 'string' || backupId.length < 8 || typeof createdAt !== 'string') throw new TypeError('invalid backup identity');
  if (typeof keyId !== 'string' || !keyId.trim()) throw new TypeError('invalid backup key identity');
  if (!Array.isArray(files) || !files.length) throw new TypeError('backup files required');
  const entries = files.map(file => {
    if (!validPath(file.path)) throw new TypeError('invalid backup path');
    const bytes = Buffer.isBuffer(file.bytes) ? file.bytes : null;
    if (!bytes) throw new TypeError('backup bytes required');
    const digest = sha256(bytes);
    if (file.sha256 && file.sha256 !== digest) throw new TypeError('backup digest mismatch');
    return { path: file.path, bytes: bytes.length, sha256: digest };
  });
  return Object.freeze({ formatVersion, backupId, createdAt, keyId, ...(encryption ? { encryption } : {}), files: entries });
}

export function verifyBackupManifest(manifest, files) {
  if (!manifest || ![1, 2, 3].includes(manifest.formatVersion) || (manifest.formatVersion >= 2 && manifest.encryption !== 'aes-256-gcm') || typeof manifest.backupId !== 'string' || typeof manifest.keyId !== 'string' || !manifest.keyId.trim() || !Array.isArray(manifest.files) || !manifest.files.length) return { valid: false, error: 'incomplete_manifest' };
  for (const entry of manifest.files) {
    if (!validPath(entry.path)) return { valid: false, error: 'invalid_path' };
    const bytes = files?.[entry.path];
    if (!Buffer.isBuffer(bytes)) return { valid: false, error: 'missing_file' };
    if (sha256(bytes) !== entry.sha256) return { valid: false, error: 'digest_mismatch' };
    if (bytes.length !== entry.bytes) return { valid: false, error: 'byte_count_mismatch' };
  }
  return { valid: true };
}

export function selectExpiredBackups(backups, retentionDays, now = Date.now()) {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) throw new TypeError('invalid retention days');
  const threshold = now - retentionDays * 86_400_000;
  return backups.filter(item => typeof item.createdAt === 'string' && Date.parse(item.createdAt) < threshold);
}

export { validPath };
