import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { join } from 'node:path';
import { readExtensionManifest } from '../app/sync/extension-manifest.cjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function encryptedRead(store, objectKey, digest, bytes) {
  const file = join(store.extensionObjectDir ?? store.objectDir, `extension-${objectKey}.bin`);
  const encrypted = readFileSync(file);
  if (encrypted.length < 28) throw new Error('invalid encrypted extension object');
  const decipher = createDecipheriv('aes-256-gcm', store.key, encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(`${digest}:${bytes}`));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  const value = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
  if (value.length !== bytes || sha256(value) !== digest) throw new Error('extension object integrity check failed');
  return value;
}

function encryptedWrite(store, objectKey, digest, bytes) {
  const target = join(store.extensionObjectDir ?? store.objectDir, `extension-${objectKey}.bin`);
  if (existsSync(target)) {
    encryptedRead(store, objectKey, digest, bytes.length);
    return;
  }
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', store.key, nonce);
  cipher.setAAD(Buffer.from(`${digest}:${bytes.length}`));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const encrypted = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  const temp = join(store.extensionObjectDir ?? store.objectDir, `.extension-pending-${randomUUID()}`);
  const descriptor = openSync(temp, 'wx', 0o600);
  try { writeFileSync(descriptor, encrypted); fsyncSync(descriptor); } finally { closeSync(descriptor); }
  renameSync(temp, target);
}

export class ExtensionRepository {
  constructor({ store, extensionDir = store.objectDir }) {
    this.store = store;
    this.objectDir = extensionDir;
    this.store.extensionObjectDir = extensionDir;
    this.db = store.db;
    mkdirSync(this.objectDir, { recursive: true });
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS extension_versions (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL,
        version TEXT NOT NULL, source TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
        object_key TEXT NOT NULL, shared_data TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, withdrawn_at TEXT,
        UNIQUE(account_id, name, version)
      );
      CREATE TABLE IF NOT EXISTS extension_devices (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, locked_version TEXT,
        updated_at TEXT NOT NULL, PRIMARY KEY(account_id, device_id, name)
      );
      CREATE INDEX IF NOT EXISTS extension_versions_account_name ON extension_versions(account_id, name, created_at);
    `);
    try { this.db.exec("ALTER TABLE extension_versions ADD COLUMN shared_data TEXT NOT NULL DEFAULT '[]'"); } catch (error) {
      if (!String(error?.message ?? error).includes('duplicate column name')) throw error;
    }
  }

  publish({ accountId, name, version, source, archive, idempotencyKey }) {
    const manifest = readExtensionManifest(archive);
    if (manifest.name !== name || manifest.version !== version) throw Object.assign(new Error('extension identity mismatch'), { code: 'extension_identity_mismatch' });
    const digest = sha256(archive);
    const prior = this.db.prepare('SELECT id, sha256 FROM extension_versions WHERE account_id = ? AND name = ? AND version = ?').get(accountId, name, version);
    if (prior) {
      if (prior.sha256 !== digest) throw Object.assign(new Error('extension version is immutable'), { code: 'extension_version_conflict' });
      return { package: this.readVersion(accountId, name, version), duplicate: true };
    }
    const objectKey = digest;
    encryptedWrite(this.store, objectKey, digest, archive);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO extension_versions (id, account_id, name, version, source, sha256, bytes, object_key, shared_data, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, accountId, name, version, source, digest, archive.length, objectKey, JSON.stringify(manifest.sharedData ?? []), createdAt);
    return { package: this.readVersion(accountId, name, version), duplicate: false, idempotencyKey };
  }

  readVersion(accountId, name, version) {
    const row = this.db.prepare(`SELECT name, version, source, sha256, bytes, created_at AS createdAt, withdrawn_at AS withdrawnAt
      FROM extension_versions WHERE account_id = ? AND name = ? AND version = ?`).get(accountId, name, version);
    return row ?? null;
  }

  list(accountId, deviceId = null) {
    const rows = this.db.prepare(`SELECT name, version, source, sha256, bytes, created_at AS createdAt, withdrawn_at AS withdrawnAt
      FROM extension_versions WHERE account_id = ? AND withdrawn_at IS NULL ORDER BY name, created_at DESC, version`).all(accountId);
    const grouped = new Map();
    for (const row of rows) {
      if (!grouped.has(row.name)) grouped.set(row.name, []);
      grouped.get(row.name).push(row);
    }
    return [...grouped].map(([name, versions]) => ({ name, versions, ...(deviceId ? { device: this.deviceState(accountId, deviceId, name) } : {}) }));
  }

  readPackage(accountId, name, version) {
    const row = this.db.prepare('SELECT object_key AS objectKey, sha256, bytes FROM extension_versions WHERE account_id = ? AND name = ? AND version = ? AND withdrawn_at IS NULL').get(accountId, name, version);
    if (!row) return null;
    return { ...row, archive: encryptedRead(this.store, row.objectKey, row.sha256, row.bytes) };
  }

  withdraw(accountId, name, version) {
    return this.db.prepare('UPDATE extension_versions SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE account_id = ? AND name = ? AND version = ?')
      .run(new Date().toISOString(), accountId, name, version).changes > 0;
  }

  setDevicePolicy({ accountId, deviceId, name, enabled = true, lockedVersion = null }) {
    const device = this.db.prepare('SELECT id FROM devices WHERE id = ? AND account_id = ? AND revoked_at IS NULL').get(deviceId, accountId);
    if (!device) return null;
    const updatedAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO extension_devices (account_id, device_id, name, enabled, locked_version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(account_id, device_id, name) DO UPDATE SET enabled = excluded.enabled,
      locked_version = excluded.locked_version, updated_at = excluded.updated_at`).run(accountId, deviceId, name, enabled ? 1 : 0, lockedVersion, updatedAt);
    return this.deviceState(accountId, deviceId, name);
  }

  deviceState(accountId, deviceId, name) {
    const row = this.db.prepare(`SELECT enabled, locked_version AS lockedVersion, updated_at AS updatedAt
      FROM extension_devices WHERE account_id = ? AND device_id = ? AND name = ?`).get(accountId, deviceId, name);
    return row ? { ...row, enabled: !!row.enabled } : { enabled: true, lockedVersion: null, updatedAt: null };
  }

  allowsData(accountId, name, path) {
    const row = this.db.prepare(`SELECT shared_data AS sharedData FROM extension_versions
      WHERE account_id = ? AND name = ? AND withdrawn_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(accountId, name);
    if (!row) return false;
    let declared;
    try { declared = JSON.parse(row.sharedData); } catch { return false; }
    return declared.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
  }
}

export function createExtensionRepository(options) { return new ExtensionRepository(options); }
