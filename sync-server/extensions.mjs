import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { join } from 'node:path';
import { readExtensionManifest } from '../app/sync/extension-manifest.cjs';
import { classifyExtensionPath } from '../app/sync/extension-policy.cjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const canonicalJson = value => Array.isArray(value) ? `[${value.map(canonicalJson).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
    : JSON.stringify(value);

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
        object_key TEXT NOT NULL, shared_data TEXT NOT NULL DEFAULT '[]', kind TEXT, created_at TEXT NOT NULL, withdrawn_at TEXT,
        UNIQUE(account_id, name, version)
      );
      CREATE TABLE IF NOT EXISTS extension_devices (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, locked_version TEXT,
        updated_at TEXT NOT NULL, PRIMARY KEY(account_id, device_id, name)
      );
      CREATE TABLE IF NOT EXISTS extension_installations (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        name TEXT NOT NULL, version TEXT NOT NULL, sha256 TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, device_id, name)
      );
      CREATE INDEX IF NOT EXISTS extension_versions_account_name ON extension_versions(account_id, name, created_at);
      CREATE TABLE IF NOT EXISTS extension_inventory_devices (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        generation INTEGER NOT NULL, digest TEXT NOT NULL, reported_at TEXT NOT NULL,
        PRIMARY KEY(account_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS extension_inventory_entries (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        name TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(account_id, device_id, name)
      );
      CREATE TABLE IF NOT EXISTS extension_data_scopes (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        name TEXT NOT NULL, scope_id TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY(account_id, name, scope_id)
      );
      CREATE TABLE IF NOT EXISTS extension_data_scope_grants (
        account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        name TEXT NOT NULL, scope_id TEXT NOT NULL, extension_version TEXT NOT NULL, scope_proof TEXT NOT NULL,
        created_at TEXT NOT NULL, PRIMARY KEY(account_id, device_id, name, scope_id)
      );
    `);
    try { this.db.exec("ALTER TABLE extension_versions ADD COLUMN shared_data TEXT NOT NULL DEFAULT '[]'"); } catch (error) {
      if (!String(error?.message ?? error).includes('duplicate column name')) throw error;
    }
    try { this.db.exec('ALTER TABLE extension_versions ADD COLUMN kind TEXT'); } catch (error) {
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
    this.db.prepare(`INSERT INTO extension_versions (id, account_id, name, version, source, sha256, bytes, object_key, shared_data, kind, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, accountId, name, version, source, digest, archive.length, objectKey, JSON.stringify(manifest.sharedData ?? []), manifest.kind ?? null, createdAt);
    return { package: this.readVersion(accountId, name, version), duplicate: false, idempotencyKey };
  }

  readVersion(accountId, name, version) {
    const row = this.db.prepare(`SELECT name, version, source, sha256, bytes, kind, created_at AS createdAt, withdrawn_at AS withdrawnAt
      FROM extension_versions WHERE account_id = ? AND name = ? AND version = ?`).get(accountId, name, version);
    return row ?? null;
  }

  list(accountId, deviceId = null) {
    const rows = this.db.prepare(`SELECT name, version, source, sha256, bytes, kind, created_at AS createdAt, withdrawn_at AS withdrawnAt
      FROM extension_versions WHERE account_id = ? AND withdrawn_at IS NULL ORDER BY name, created_at DESC, version`).all(accountId);
    const grouped = new Map();
    for (const row of rows) {
      if (!grouped.has(row.name)) grouped.set(row.name, []);
      grouped.get(row.name).push(row);
    }
    const legacyInstallations = this.db.prepare(`SELECT i.name, i.version, i.sha256, i.updated_at AS reportedAt,
      i.device_id AS deviceId, d.label AS deviceName FROM extension_installations i
      JOIN devices d ON d.id = i.device_id WHERE i.account_id = ? AND d.revoked_at IS NULL
      ORDER BY i.name, d.label, i.device_id`).all(accountId);
    const inventoryRows = this.db.prepare(`SELECT e.name, e.entry, d.label AS deviceName, e.device_id AS deviceId,
      v.reported_at AS reportedAt FROM extension_inventory_entries e
      JOIN extension_inventory_devices v ON v.account_id=e.account_id AND v.device_id=e.device_id
      JOIN devices d ON d.id=e.device_id WHERE e.account_id=? AND d.revoked_at IS NULL
      ORDER BY e.name, d.label, e.device_id`).all(accountId);
    const inventoryDevices = new Set(this.db.prepare(`SELECT device_id AS deviceId FROM extension_inventory_devices
      WHERE account_id=?`).all(accountId).map(row => row.deviceId));
    const inventory = inventoryRows.map(row => {
      const entry = JSON.parse(row.entry);
      if (entry.installedState === 'pending-uninstall') return null;
      const version = entry.version;
      const packageVersion = version && grouped.get(row.name)?.find(item => item.version === version);
      return { name: row.name, version, sha256: packageVersion?.sha256 ?? null, runningVersion: entry.runningVersion,
        installedState: entry.installedState, source: entry.source, kind: entry.kind, reportedAt: row.reportedAt,
        deviceId: row.deviceId, deviceName: row.deviceName };
    }).filter(Boolean);
    const installations = [...legacyInstallations.filter(item => !inventoryDevices.has(item.deviceId)), ...inventory];
    const byName = new Map();
    for (const item of installations) {
      if (!byName.has(item.name)) byName.set(item.name, []);
      byName.get(item.name).push(item);
      if (!grouped.has(item.name)) grouped.set(item.name, []);
    }
    return [...grouped].map(([name, versions]) => ({ name, kind: versions[0]?.kind ?? byName.get(name)?.[0]?.kind ?? null,
      packageStatus: versions.length ? 'published' : 'unpublished', versions, installations: byName.get(name) ?? [],
      ...(deviceId ? { device: this.deviceState(accountId, deviceId, name) } : {}) }));
  }

  reportInventory({ accountId, deviceId, report }) {
    const device = this.db.prepare('SELECT id FROM devices WHERE id=? AND account_id=? AND revoked_at IS NULL').get(deviceId, accountId);
    if (!device) return { kind: 'device-not-found' };
    const digest = sha256(Buffer.from(canonicalJson(report.extensions)));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.db.prepare('SELECT generation,digest,reported_at AS reportedAt FROM extension_inventory_devices WHERE account_id=? AND device_id=?').get(accountId, deviceId);
      if (previous && report.generation <= previous.generation) {
        this.db.exec('COMMIT');
        if (report.generation < previous.generation) return { kind: 'stale' };
        if (digest !== previous.digest) return { kind: 'reused' };
        return { kind: 'reported', generation: previous.generation, reportedAt: previous.reportedAt, duplicate: true };
      }
      const reportedAt = new Date().toISOString();
      this.db.prepare(`INSERT INTO extension_inventory_devices (account_id,device_id,generation,digest,reported_at) VALUES (?,?,?,?,?)
        ON CONFLICT(account_id,device_id) DO UPDATE SET generation=excluded.generation,digest=excluded.digest,reported_at=excluded.reported_at`)
        .run(accountId, deviceId, report.generation, digest, reportedAt);
      this.db.prepare('DELETE FROM extension_inventory_entries WHERE account_id=? AND device_id=?').run(accountId, deviceId);
      const insert = this.db.prepare('INSERT INTO extension_inventory_entries (account_id,device_id,name,entry) VALUES (?,?,?,?)');
      for (const item of report.extensions) insert.run(accountId, deviceId, item.name, JSON.stringify(item));
      this.db.exec('COMMIT'); return { kind: 'reported', generation: report.generation, reportedAt };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  reportInstallations({ accountId, deviceId, installations }) {
    const device = this.db.prepare('SELECT id FROM devices WHERE id = ? AND account_id = ? AND revoked_at IS NULL').get(deviceId, accountId);
    if (!device) return { kind: 'device-not-found' };
    const seen = new Set();
    for (const item of installations) {
      if (seen.has(item.name)) return { kind: 'duplicate-name' };
      seen.add(item.name);
      const version = this.readVersion(accountId, item.name, item.version);
      if (!version || version.withdrawnAt || version.sha256 !== item.sha256) return { kind: 'package-not-found' };
    }
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM extension_installations WHERE account_id = ? AND device_id = ?').run(accountId, deviceId);
      const insert = this.db.prepare(`INSERT INTO extension_installations (account_id, device_id, name, version, sha256, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`);
      for (const item of installations) insert.run(accountId, deviceId, item.name, item.version, item.sha256, now);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return { kind: 'reported', reportedAt: now };
  }

  installedVersion(accountId, deviceId, name) {
    return this.db.prepare(`SELECT version, sha256 FROM extension_installations
      WHERE account_id = ? AND device_id = ? AND name = ?`).get(accountId, deviceId, name) ?? null;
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

  allowsData(accountId, deviceId, name, path) {
    const scopeMatch = /^scope-([a-f0-9]{64})\//u.exec(path);
    const installed = this.installedVersion(accountId, deviceId, name);
    const inventory = this.db.prepare(`SELECT json_extract(e.entry, '$.version') AS version FROM extension_inventory_entries e
      JOIN extension_inventory_devices v ON v.account_id=e.account_id AND v.device_id=e.device_id
      JOIN devices d ON d.id=e.device_id AND d.account_id=e.account_id
      WHERE e.account_id=? AND e.device_id=? AND e.name=? AND d.revoked_at IS NULL
        AND json_extract(e.entry, '$.installedState')='installed'`).get(accountId, deviceId, name);
    const authoritative = this.db.prepare('SELECT 1 FROM extension_inventory_devices WHERE account_id=? AND device_id=?').get(accountId, deviceId);
    const installedVersion = authoritative ? inventory?.version : installed?.version;
    if (scopeMatch) return classifyExtensionPath(`${name}/${path}`) === 'shared' && !!installedVersion
      && this.db.prepare(`SELECT 1 FROM extension_data_scope_grants WHERE account_id=? AND device_id=? AND name=? AND scope_id=?
        AND extension_version=?`).get(accountId, deviceId, name, scopeMatch[1], installedVersion) !== undefined;
    if (!installed || authoritative && inventory?.version !== installed.version) return false;
    const row = this.db.prepare(`SELECT shared_data AS sharedData FROM extension_versions
      WHERE account_id = ? AND name = ? AND version = ? AND sha256 = ? AND withdrawn_at IS NULL`)
      .get(accountId, name, installed.version, installed.sha256);
    if (!row) return false;
    let declared;
    try { declared = JSON.parse(row.sharedData); } catch { return false; }
    return declared.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
  }

  reportDataScopes({ accountId, deviceId, scopes }) {
    const device = this.db.prepare('SELECT id FROM devices WHERE id=? AND account_id=? AND revoked_at IS NULL').get(deviceId, accountId);
    if (!device) return { kind: 'device-not-found' };
    const validName = /^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u;
    if (!Array.isArray(scopes) || scopes.length > 1000 || scopes.some(scope => !scope || typeof scope !== 'object'
      || Object.keys(scope).some(key => !['name', 'scopeId', 'version', 'scopeProof'].includes(key)) || !validName.test(scope.name ?? '')
      || !/^[a-f0-9]{64}$/u.test(scope.scopeId ?? '') || typeof scope.version !== 'string' || !scope.version.length
      || !/^[a-f0-9]{64}$/u.test(scope.scopeProof ?? '')) || new Set(scopes.map(scope => `${scope.name}:${scope.scopeId}`)).size !== scopes.length) return { kind: 'invalid-scopes' };
    for (const scope of scopes) {
      const inventory = this.db.prepare(`SELECT json_extract(e.entry, '$.version') AS version FROM extension_inventory_entries e
        JOIN extension_inventory_devices v ON v.account_id=e.account_id AND v.device_id=e.device_id
        WHERE e.account_id=? AND e.device_id=? AND e.name=? AND json_extract(e.entry, '$.installedState')='installed'`).get(accountId, deviceId, scope.name);
      const installed = this.installedVersion(accountId, deviceId, scope.name);
      const authoritative = this.db.prepare('SELECT 1 FROM extension_inventory_devices WHERE account_id=? AND device_id=?').get(accountId, deviceId);
      if ((authoritative ? inventory?.version : installed?.version) !== scope.version) return { kind: 'package-not-installed' };
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM extension_data_scope_grants WHERE account_id=? AND device_id=?').run(accountId, deviceId);
      const insert = this.db.prepare(`INSERT INTO extension_data_scope_grants (account_id, device_id, name, scope_id, extension_version, scope_proof, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`);
      const now = new Date().toISOString();
      for (const scope of scopes) insert.run(accountId, deviceId, scope.name, scope.scopeId, scope.version, scope.scopeProof, now);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return { accepted: scopes.length };
  }

  listDataScopes(accountId, deviceId = null) {
    if (deviceId) return this.db.prepare(`SELECT name, scope_id AS scopeId, extension_version AS version, scope_proof AS scopeProof
      FROM extension_data_scope_grants WHERE account_id=? AND device_id=? ORDER BY name, scope_id`).all(accountId, deviceId);
    return this.db.prepare(`SELECT name, scope_id AS scopeId, extension_version AS version, scope_proof AS scopeProof
      FROM extension_data_scope_grants WHERE account_id=? ORDER BY name, device_id, scope_id`).all(accountId);
  }

  listInventory(accountId) {
    return this.db.prepare(`SELECT e.name, d.label AS deviceName, e.device_id AS deviceId,
      json_extract(e.entry, '$.version') AS version, json_extract(e.entry, '$.kind') AS kind,
      json_extract(e.entry, '$.source') AS source, json_extract(e.entry, '$.installedState') AS installedState,
      i.reported_at AS reportedAt
      FROM extension_inventory_entries e JOIN devices d ON d.id=e.device_id AND d.account_id=e.account_id
      JOIN extension_inventory_devices i ON i.account_id=e.account_id AND i.device_id=e.device_id
      WHERE e.account_id=? AND d.revoked_at IS NULL
        AND json_extract(e.entry, '$.installedState') IN ('installed','pending-install')
      ORDER BY e.name COLLATE NOCASE, d.label COLLATE NOCASE`).all(accountId);
  }
}

export function createExtensionRepository(options) { return new ExtensionRepository(options); }
