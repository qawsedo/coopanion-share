import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, closeSync, fsyncSync, readSync, statSync, writeFileSync, writeSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateFileReferences, retainFileReferences } from './file-references.mjs';
import { CHUNK_BYTES } from '../app/sync/snapshot-upload-format.cjs';

const sha256Hex = value => createHash('sha256').update(value).digest('hex');
const STREAM_OBJECT_V2_MAGIC = Buffer.from('COOENC2\n');
const STREAM_OBJECT_MAGIC = Buffer.from('COOENC3\n');
const OBJECT_HEADER_BYTES = 20;
const OBJECT_TAG_BYTES = 16;
const OBJECT_NONCE_BYTES = 12;

function writeAll(descriptor, bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    const written = writeSync(descriptor, bytes, offset, bytes.length - offset);
    if (!written) throw new Error('object_write_failed');
    offset += written;
  }
}
const tokenHash = token => createHash('sha256').update(token).digest();

function sameToken(token, expectedHash) {
  const actual = tokenHash(token);
  return expectedHash.length === actual.length && timingSafeEqual(actual, expectedHash);
}

export class SyncStore {
  constructor({ dataDir, encryptionKey, ownerEmail, ownerPasswordHash }) {
    if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) throw new Error('invalid encryption key');
    this.dataDir = dataDir;
    this.objectDir = join(dataDir, 'objects');
    this.key = Buffer.from(encryptionKey);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    chmodSync(dataDir, 0o700);
    mkdirSync(this.objectDir, { recursive: true, mode: 0o700 });
    chmodSync(this.objectDir, 0o700);
    const databaseFile = join(dataDir, 'sync.sqlite');
    this.db = new DatabaseSync(databaseFile);
    chmodSync(databaseFile, 0o600);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT,
        status TEXT NOT NULL DEFAULT 'authorized',
        pending_expires_at TEXT,
        last_authenticated_at TEXT
      );
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS browser_sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        csrf_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pairing_codes (
        code_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS revisions (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES devices(id),
        idempotency_key TEXT NOT NULL,
        base_revision TEXT,
        format_version INTEGER NOT NULL,
        object_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(device_id, idempotency_key)
      );
      CREATE TABLE IF NOT EXISTS revision_entries (
        revision_id TEXT NOT NULL REFERENCES revisions(id),
        device_id TEXT NOT NULL REFERENCES devices(id),
        path TEXT NOT NULL,
        kind TEXT NOT NULL,
        category TEXT,
        bytes INTEGER,
        sha256 TEXT,
        PRIMARY KEY (revision_id, path)
      );
      CREATE INDEX IF NOT EXISTS revision_entries_device_revision
        ON revision_entries(device_id, revision_id, path);
      CREATE TABLE IF NOT EXISTS revision_entry_indexes (
        revision_id TEXT PRIMARY KEY REFERENCES revisions(id),
        indexed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sync_history_events (
        event_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        device_id TEXT NOT NULL REFERENCES devices(id),
        kind TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        status TEXT NOT NULL,
        counts_json TEXT NOT NULL,
        request_id TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(device_id, event_id)
      );
      CREATE INDEX IF NOT EXISTS sync_history_account_time
        ON sync_history_events(account_id, created_at DESC, event_id DESC);
      CREATE TABLE IF NOT EXISTS sync_history_items (
        event_id TEXT NOT NULL REFERENCES sync_history_events(event_id) ON DELETE CASCADE,
        item_index INTEGER NOT NULL,
        object_id TEXT NOT NULL,
        object_type TEXT NOT NULL,
        direction TEXT NOT NULL,
        version INTEGER,
        status TEXT NOT NULL,
        error_code TEXT,
        PRIMARY KEY(event_id, item_index)
      );
      CREATE TABLE IF NOT EXISTS sync_access_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        device_id TEXT REFERENCES devices(id),
        object_kind TEXT NOT NULL,
        object_id TEXT NOT NULL,
        action TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sync_access_audit_account_time
        ON sync_access_audit(account_id, created_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_changes (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        device_id TEXT NOT NULL REFERENCES devices(id),
        operation_id TEXT NOT NULL,
        object_id TEXT NOT NULL,
        object_type TEXT NOT NULL,
        base_version INTEGER,
        version INTEGER NOT NULL,
        object_key TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        payload_bytes INTEGER NOT NULL,
        conflict INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(device_id, operation_id)
      );
      CREATE INDEX IF NOT EXISTS account_changes_cursor ON account_changes(account_id, sequence);
      CREATE TABLE IF NOT EXISTS account_object_heads (
        account_id TEXT NOT NULL REFERENCES accounts(id),
        object_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        sequence INTEGER NOT NULL REFERENCES account_changes(sequence),
        PRIMARY KEY(account_id, object_id)
      );
      CREATE TABLE IF NOT EXISTS account_change_conflicts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        object_id TEXT NOT NULL,
        object_type TEXT NOT NULL,
        base_version INTEGER,
        created_at TEXT NOT NULL,
        resolved_version INTEGER,
        resolved_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS account_open_change_conflict
        ON account_change_conflicts(account_id, object_id) WHERE resolved_at IS NULL;
      CREATE TABLE IF NOT EXISTS account_change_conflict_branches (
        conflict_id TEXT NOT NULL REFERENCES account_change_conflicts(id),
        sequence INTEGER NOT NULL UNIQUE REFERENCES account_changes(sequence),
        PRIMARY KEY(conflict_id, sequence)
      );
      CREATE TABLE IF NOT EXISTS account_change_conflict_resolutions (
        conflict_id TEXT PRIMARY KEY REFERENCES account_change_conflicts(id),
        operation_id TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        sequence INTEGER NOT NULL REFERENCES account_changes(sequence)
      );
      CREATE TABLE IF NOT EXISTS account_change_conflict_notifications (
        conflict_id TEXT PRIMARY KEY REFERENCES account_change_conflicts(id),
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL,
        last_error TEXT,
        sent_at TEXT
      );
      CREATE TABLE IF NOT EXISTS device_change_acks (
        device_id TEXT PRIMARY KEY REFERENCES devices(id),
        sequence INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conflicts (
        id TEXT PRIMARY KEY,
        base_revision TEXT,
        created_at TEXT NOT NULL,
        resolved_revision TEXT,
        resolved_at TEXT
      );
      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        conflict_id TEXT NOT NULL REFERENCES conflicts(id),
        device_id TEXT NOT NULL REFERENCES devices(id),
        idempotency_key TEXT NOT NULL,
        base_revision TEXT,
        format_version INTEGER NOT NULL,
        object_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(device_id, idempotency_key)
      );
      CREATE TABLE IF NOT EXISTS notifications (
        conflict_id TEXT PRIMARY KEY REFERENCES conflicts(id),
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL,
        last_error TEXT,
        sent_at TEXT
      );
      INSERT OR IGNORE INTO notifications (conflict_id, status, next_attempt_at)
        SELECT id, 'pending', created_at FROM conflicts WHERE resolved_at IS NULL;
      CREATE TABLE IF NOT EXISTS backup_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL,
        timezone TEXT NOT NULL,
        hour INTEGER NOT NULL,
        minute INTEGER NOT NULL,
        retention_days INTEGER NOT NULL,
        next_run_at TEXT,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO backup_settings (id, enabled, timezone, hour, minute, retention_days, updated_at)
        VALUES (1, 1, 'Asia/Shanghai', 3, 0, 30, datetime('now'));
      CREATE TABLE IF NOT EXISTS backup_jobs (
        id TEXT PRIMARY KEY,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        next_attempt_at TEXT,
        backup_id TEXT,
        remote_status TEXT,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS backup_jobs_due ON backup_jobs(status, next_attempt_at);
      CREATE TABLE IF NOT EXISTS backups (
        backup_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        key_id TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        file_count INTEGER NOT NULL,
        verified_at TEXT,
        remote_status TEXT NOT NULL DEFAULT 'disabled',
        remote_error TEXT
      );
    `);
    const deviceColumns = new Set(this.db.prepare('PRAGMA table_info(devices)').all().map(column => column.name));
    if (!deviceColumns.has('account_id')) this.db.exec('ALTER TABLE devices ADD COLUMN account_id TEXT REFERENCES accounts(id)');
    if (!deviceColumns.has('status')) this.db.exec("ALTER TABLE devices ADD COLUMN status TEXT NOT NULL DEFAULT 'authorized'");
    if (!deviceColumns.has('pending_expires_at')) this.db.exec('ALTER TABLE devices ADD COLUMN pending_expires_at TEXT');
    if (!deviceColumns.has('last_authenticated_at')) this.db.exec('ALTER TABLE devices ADD COLUMN last_authenticated_at TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS devices_account_id ON devices(account_id)');
    if (ownerEmail && ownerPasswordHash) {
      const existing = this.db.prepare('SELECT id, email, password_hash FROM accounts ORDER BY created_at, id LIMIT 1').get();
      const accountId = existing?.id ?? randomUUID();
      if (!existing) this.db.prepare('INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(accountId, ownerEmail.toLowerCase(), ownerPasswordHash, new Date().toISOString());
      else if (existing.email !== ownerEmail.toLowerCase() || existing.password_hash !== ownerPasswordHash) {
        this.db.prepare('UPDATE accounts SET email = ?, password_hash = ? WHERE id = ?').run(ownerEmail.toLowerCase(), ownerPasswordHash, accountId);
        this.db.prepare('DELETE FROM browser_sessions WHERE account_id = ?').run(accountId);
      }
      this.db.prepare('UPDATE devices SET account_id = ? WHERE account_id IS NULL').run(accountId);
    }
    this._backfillLegacyHistory();
    this.byToken = this.db.prepare('SELECT id, label, account_id, revoked_at, status, pending_expires_at FROM devices WHERE token_hash = ?');
    this.byIdempotency = this.db.prepare('SELECT * FROM revisions WHERE device_id = ? AND idempotency_key = ?');
    this.current = this.db.prepare("SELECT value FROM state WHERE key = 'latest_revision'");
  }

  close() { this.db.close(); }

  checkpoint() { return this.db.prepare('PRAGMA wal_checkpoint(FULL)').get(); }

  backupSettings() {
    const row = this.db.prepare(`SELECT enabled, timezone, hour, minute, retention_days AS retentionDays, next_run_at AS nextRunAt
      FROM backup_settings WHERE id = 1`).get();
    return { ...row, enabled: Boolean(row.enabled) };
  }

  updateBackupSettings({ enabled, timezone, hour, minute, retentionDays, nextRunAt }) {
    this.db.prepare(`UPDATE backup_settings SET enabled = ?, timezone = ?, hour = ?, minute = ?, retention_days = ?,
      next_run_at = ?, updated_at = ? WHERE id = 1`)
      .run(enabled ? 1 : 0, timezone, hour, minute, retentionDays, nextRunAt ?? null, new Date().toISOString());
    return this.backupSettings();
  }

  updateBackupNextRun(nextRunAt) {
    this.db.prepare('UPDATE backup_settings SET next_run_at = ?, updated_at = ? WHERE id = 1').run(nextRunAt, new Date().toISOString());
  }

  createBackupJob({ id, trigger, startedAt, attempts = 1 }) {
    this.db.prepare(`INSERT INTO backup_jobs (id, trigger, status, attempts, created_at, started_at)
      VALUES (?, ?, 'running', ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = 'running', attempts = excluded.attempts,
      started_at = excluded.started_at, finished_at = NULL, next_attempt_at = NULL, error = NULL`)
      .run(id, trigger, attempts, startedAt, startedAt);
  }

  finishBackupJob(id, { status, attempts, error = null, nextAttemptAt = null, finishedAt = new Date().toISOString(), backupId = null, remoteStatus = null }) {
    this.db.prepare(`UPDATE backup_jobs SET status = ?, attempts = ?, error = ?, next_attempt_at = ?, finished_at = ?, backup_id = ?, remote_status = ? WHERE id = ?`)
      .run(status, attempts, error, nextAttemptAt, finishedAt, backupId, remoteStatus, id);
  }

  dueBackupRetries(now = new Date().toISOString()) {
    return this.db.prepare(`SELECT id, trigger, attempts FROM backup_jobs WHERE status = 'failed' AND next_attempt_at <= ? ORDER BY next_attempt_at, id`).all(now);
  }

  backupJob(id) {
    return this.db.prepare(`SELECT id, trigger, status, attempts, created_at AS createdAt, started_at AS startedAt,
      finished_at AS finishedAt, next_attempt_at AS nextAttemptAt, backup_id AS backupId, error
      FROM backup_jobs WHERE id = ?`).get(id) ?? null;
  }

  retryBackupJob(id) {
    return this.db.prepare(`UPDATE backup_jobs SET next_attempt_at = ?, error = NULL
      WHERE id = ? AND status = 'failed'`).run(new Date().toISOString(), id).changes > 0;
  }

  listBackupJobs(limit = 100) {
    return this.db.prepare(`SELECT id, trigger, status, attempts, created_at AS createdAt, started_at AS startedAt,
      finished_at AS finishedAt, next_attempt_at AS nextAttemptAt, backup_id AS backupId, remote_status AS remoteStatus, error
      FROM backup_jobs ORDER BY created_at DESC LIMIT ?`).all(limit);
  }

  recordBackup({ backupId, createdAt, keyId, bytes, fileCount, remoteStatus = 'disabled', remoteError = null }) {
    this.db.prepare(`INSERT INTO backups (backup_id, created_at, key_id, bytes, file_count, remote_status, remote_error)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(backupId, createdAt, keyId, bytes, fileCount, remoteStatus, remoteError);
  }

  markBackupVerified(backupId, verifiedAt = new Date().toISOString()) {
    return this.db.prepare('UPDATE backups SET verified_at = ? WHERE backup_id = ?').run(verifiedAt, backupId).changes > 0;
  }

  setBackupRemoteError(backupId, error) {
    this.db.prepare(`UPDATE backups SET remote_status = 'failed', remote_error = ? WHERE backup_id = ?`).run(error, backupId);
  }

  listBackups() {
    return this.db.prepare(`SELECT backup_id AS backupId, created_at AS createdAt, key_id AS keyId, bytes,
      file_count AS fileCount, verified_at AS verifiedAt, remote_status AS remoteStatus, remote_error AS remoteError
      FROM backups ORDER BY created_at`).all();
  }

  removeBackup(backupId) { this.db.prepare('DELETE FROM backups WHERE backup_id = ?').run(backupId); }

  ownerAccount(email) {
    return this.db.prepare('SELECT id, email, password_hash AS passwordHash FROM accounts WHERE email = ?').get(email.toLowerCase()) ?? null;
  }

  createSession(accountId, token, csrfToken, expiresAt) {
    const now = new Date().toISOString();
    this.db.prepare('INSERT INTO browser_sessions (token_hash, account_id, csrf_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256Hex(token), accountId, sha256Hex(csrfToken), expiresAt, now);
  }

  session(token) {
    if (!token) return null;
    const row = this.db.prepare(`SELECT s.account_id AS accountId, s.csrf_hash AS csrfHash, s.expires_at AS expiresAt,
      a.email FROM browser_sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?`).get(sha256Hex(token));
    if (!row || Date.parse(row.expiresAt) <= Date.now()) {
      if (row) this.db.prepare('DELETE FROM browser_sessions WHERE token_hash = ?').run(sha256Hex(token));
      return null;
    }
    return row;
  }

  deleteSession(token) {
    return this.db.prepare('DELETE FROM browser_sessions WHERE token_hash = ?').run(sha256Hex(token)).changes > 0;
  }

  createPairingCode(accountId, code, expiresAt) {
    const now = new Date(Date.now()).toISOString();
    this.db.prepare('DELETE FROM pairing_codes WHERE consumed_at IS NOT NULL OR expires_at <= ?').run(now);
    this.db.prepare("DELETE FROM devices WHERE status = 'pending' AND pending_expires_at <= ?").run(now);
    this.db.prepare('INSERT INTO pairing_codes (code_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(sha256Hex(code), accountId, expiresAt, new Date().toISOString());
  }

  consumePairingCode(code, label) {
    const codeHash = sha256Hex(code);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT account_id AS accountId, expires_at AS expiresAt, consumed_at AS consumedAt FROM pairing_codes WHERE code_hash = ?').get(codeHash);
      if (!row || row.consumedAt || Date.parse(row.expiresAt) <= Date.now()) {
        this.db.exec('COMMIT');
        return null;
      }
      this.db.prepare('UPDATE pairing_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL')
        .run(new Date().toISOString(), codeHash);
      const device = this.createDevice(label, row.accountId, { status: 'pending', pendingExpiresAt: row.expiresAt });
      this.db.exec('COMMIT');
      return device;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  authenticateDevice(token) {
    const match = this.byToken.get(tokenHash(token).toString('hex'));
    if (!match || match.revoked_at || match.status === 'pending' && Date.parse(match.pending_expires_at) <= Date.now()) return null;
    const authenticatedAt = new Date().toISOString();
    this.db.prepare("UPDATE devices SET status = 'authorized', pending_expires_at = NULL, last_authenticated_at = ? WHERE id = ?")
      .run(authenticatedAt, match.id);
    return { id: match.id, label: match.label, accountId: match.account_id };
  }

  appendChange({ device, operationId, objectId, objectType, baseVersion, payload, payloadDigest }) {
    if (objectType === 'extension-data') validateFileReferences({ db: this.db, accountId: device.accountId, objectId, payload });
    const bytes = Buffer.from(JSON.stringify(payload));
    const digest = sha256Hex(bytes);
    if (digest !== payloadDigest) return { kind: 'invalid-digest' };
    const prior = this.db.prepare(`SELECT sequence, operation_id AS operationId, object_id AS objectId,
      object_type AS objectType, base_version AS baseVersion, version, payload_sha256 AS payloadDigest, conflict
      FROM account_changes WHERE device_id = ? AND operation_id = ?`)
      .get(device.id, operationId);
    if (prior) return prior.payloadDigest === digest && prior.objectId === objectId
      && prior.objectType === objectType && prior.baseVersion === baseVersion
      ? { kind: 'appended', change: { ...prior, conflict: Boolean(prior.conflict) }, duplicate: true }
      : { kind: 'idempotency-conflict' };

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const head = this.db.prepare('SELECT version FROM account_object_heads WHERE account_id = ? AND object_id = ?')
        .get(device.accountId, objectId);
      const expectedBase = head?.version ?? null;
      const openConflict = this.db.prepare(`SELECT id, base_version AS baseVersion FROM account_change_conflicts
        WHERE account_id = ? AND object_id = ? AND resolved_at IS NULL`).get(device.accountId, objectId);
      const conflict = !!openConflict || baseVersion !== expectedBase;
      const conflictBaseVersion = openConflict?.baseVersion ?? baseVersion;
      const version = (this.db.prepare('SELECT MAX(version) AS version FROM account_changes WHERE account_id = ? AND object_id = ?')
        .get(device.accountId, objectId).version ?? 0) + 1;
      this.writeObject(digest, digest, bytes);
      const createdAt = new Date().toISOString();
      const result = this.db.prepare(`INSERT INTO account_changes
        (account_id, device_id, operation_id, object_id, object_type, base_version, version, object_key,
          payload_sha256, payload_bytes, conflict, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(device.accountId, device.id, operationId, objectId, objectType, baseVersion, version, digest, digest, bytes.length,
          Number(conflict), createdAt);
      const sequence = Number(result.lastInsertRowid);
      retainFileReferences({ db: this.db, accountId: device.accountId, objectId, sequence, payload });
      let conflictId = null;
      if (!conflict) this.db.prepare(`INSERT INTO account_object_heads (account_id, object_id, version, sequence)
        VALUES (?, ?, ?, ?) ON CONFLICT(account_id, object_id) DO UPDATE SET version = excluded.version, sequence = excluded.sequence`)
        .run(device.accountId, objectId, version, sequence);
      else {
        let group = openConflict;
        if (!group) {
          group = { id: randomUUID() };
          this.db.prepare(`INSERT INTO account_change_conflicts
            (id, account_id, object_id, object_type, base_version, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`).run(group.id, device.accountId, objectId, objectType, conflictBaseVersion, createdAt);
          this.db.prepare(`INSERT INTO account_change_conflict_notifications (conflict_id, status, next_attempt_at)
            VALUES (?, 'pending', ?)`).run(group.id, createdAt);
        }
        conflictId = group.id;
        this.db.prepare('INSERT INTO account_change_conflict_branches (conflict_id, sequence) VALUES (?, ?)')
          .run(group.id, sequence);
      }
      const historyEvent = {
        eventId: `change:${device.id}:${operationId}`,
        kind: 'incremental',
        startedAt: createdAt,
        finishedAt: createdAt,
        status: conflict ? 'conflict' : 'success',
        counts: { uploaded: conflict ? 0 : 1, applied: 0, conflicts: conflict ? 1 : 0, skipped: 0, failed: 0 },
        requestId: null,
        errorCode: null,
        items: [{ objectId, objectType, direction: 'upload', version, status: conflict ? 'conflict' : 'uploaded', errorCode: null }],
      };
      this._insertHistoryEvent({ accountId: device.accountId, deviceId: device.id, event: historyEvent });
      this.db.exec('COMMIT');
      return { kind: 'appended', duplicate: false, change: { sequence, operationId, objectId, objectType, baseVersion,
        version, payloadDigest: digest, conflict, ...(conflictId ? { conflictId } : {}), createdAt, payload } };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recordHistoryEvent({ accountId, deviceId, event }) {
    this._validateHistoryEvent(event);
    const device = this.db.prepare('SELECT account_id AS accountId FROM devices WHERE id = ?').get(deviceId);
    if (!device || device.accountId !== accountId) throw new Error('history_device_scope_mismatch');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db.prepare(`SELECT account_id AS accountId, kind, started_at AS startedAt,
        finished_at AS finishedAt, status, counts_json AS countsJson, request_id AS requestId, error_code AS errorCode
        FROM sync_history_events WHERE event_id = ?`).get(event.eventId);
      if (prior) {
        const items = this.db.prepare(`SELECT object_id AS objectId, object_type AS objectType, direction, version,
          status, error_code AS errorCode FROM sync_history_items WHERE event_id = ? ORDER BY item_index`).all(event.eventId);
        if (prior.accountId === accountId && prior.kind === event.kind && prior.startedAt === event.startedAt
          && prior.finishedAt === event.finishedAt && prior.status === event.status
          && prior.countsJson === JSON.stringify(event.counts) && prior.requestId === (event.requestId ?? null)
          && prior.errorCode === (event.errorCode ?? null) && JSON.stringify(items) === JSON.stringify(event.items.map(item => ({
            objectId: item.objectId, objectType: item.objectType, direction: item.direction,
            version: item.version ?? null, status: item.status, errorCode: item.errorCode ?? null,
          })))) {
          this.db.exec('COMMIT');
          return { accepted: true, duplicate: true };
        }
        throw new Error('history_event_id_reused');
      }
      this._insertHistoryEvent({ accountId, deviceId, event });
      this.db.exec('COMMIT');
      return { accepted: true, duplicate: false };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  _validateHistoryEvent(event) {
    const eventKeys = ['eventId', 'kind', 'startedAt', 'finishedAt', 'status', 'counts', 'requestId', 'errorCode', 'items'];
    const itemKeys = ['objectId', 'objectType', 'direction', 'version', 'status', 'errorCode'];
    if (!event || typeof event !== 'object' || Array.isArray(event)
      || Object.keys(event).some(key => !eventKeys.includes(key))
      || typeof event.eventId !== 'string' || !event.eventId || event.eventId.length > 128
      || !['incremental', 'snapshot-publish', 'snapshot-restore'].includes(event.kind)
      || !['success', 'partial', 'conflict', 'failed'].includes(event.status)
      || !Number.isFinite(Date.parse(event.startedAt)) || !Number.isFinite(Date.parse(event.finishedAt))
      || Date.parse(event.finishedAt) < Date.parse(event.startedAt)
      || !event.counts || typeof event.counts !== 'object' || Array.isArray(event.counts)
      || Object.keys(event.counts).some(key => !['uploaded', 'applied', 'conflicts', 'skipped', 'failed'].includes(key))
      || ['uploaded', 'applied', 'conflicts', 'skipped', 'failed'].some(key => !Number.isSafeInteger(event.counts[key]) || event.counts[key] < 0 || event.counts[key] > 50000)
      || (event.requestId != null && (typeof event.requestId !== 'string' || event.requestId.length > 128))
      || (event.errorCode != null && (typeof event.errorCode !== 'string' || !/^[a-z0-9_-]{1,80}$/u.test(event.errorCode)))
      || !Array.isArray(event.items) || event.items.length > 500) throw new Error('invalid_history_event');
    for (const item of event.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => !itemKeys.includes(key))
        || typeof item.objectId !== 'string' || !item.objectId || Buffer.byteLength(item.objectId) > 4096
        || typeof item.objectType !== 'string' || !['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot'].includes(item.objectType)
        || !['upload', 'download'].includes(item.direction)
        || (item.version != null && (!Number.isSafeInteger(item.version) || item.version < 1))
        || !['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending', 'unknown'].includes(item.status)
        || (item.errorCode != null && (typeof item.errorCode !== 'string' || !/^[a-z0-9_-]{1,80}$/u.test(item.errorCode)))) {
        throw new Error('invalid_history_item');
      }
    }
  }

  _insertHistoryEvent({ accountId, deviceId, event, createdAt = new Date().toISOString() }) {
    this.db.prepare(`INSERT INTO sync_history_events
      (event_id, account_id, device_id, kind, started_at, finished_at, status, counts_json, request_id, error_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(event.eventId, accountId, deviceId, event.kind, event.startedAt, event.finishedAt, event.status,
        JSON.stringify(event.counts), event.requestId ?? null, event.errorCode ?? null, createdAt);
    const insertItem = this.db.prepare(`INSERT INTO sync_history_items
      (event_id, item_index, object_id, object_type, direction, version, status, error_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    event.items.forEach((item, index) => insertItem.run(event.eventId, index, item.objectId, item.objectType,
      item.direction, item.version ?? null, item.status, item.errorCode ?? null));
  }

  _backfillLegacyHistory() {
    const revisions = this.db.prepare(`SELECT r.id, r.device_id AS deviceId, d.account_id AS accountId,
      r.format_version AS formatVersion, r.created_at AS createdAt FROM revisions r
      JOIN devices d ON d.id = r.device_id WHERE d.account_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM sync_history_events h WHERE h.event_id = r.id)`).all();
    for (const revision of revisions) this._insertHistoryEvent({ accountId: revision.accountId, deviceId: revision.deviceId,
      createdAt: revision.createdAt, event: { eventId: revision.id, kind: 'snapshot-publish', startedAt: revision.createdAt,
        finishedAt: revision.createdAt, status: 'success', counts: { uploaded: 1, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
        requestId: null, errorCode: null, items: [{ objectId: revision.id, objectType: 'snapshot', direction: 'upload',
          version: revision.formatVersion, status: 'uploaded', errorCode: null }] } });
    const changes = this.db.prepare(`SELECT c.sequence, c.device_id AS deviceId, c.account_id AS accountId,
      c.object_id AS objectId, c.object_type AS objectType, c.version, c.conflict, c.created_at AS createdAt
      FROM account_changes c WHERE EXISTS (SELECT 1 FROM devices d WHERE d.id = c.device_id AND d.account_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM sync_history_items i JOIN sync_history_events h ON h.event_id = i.event_id
          WHERE h.device_id = c.device_id AND i.object_id = c.object_id AND i.version = c.version)
      ORDER BY c.sequence`).all();
    for (const change of changes) this._insertHistoryEvent({ accountId: change.accountId, deviceId: change.deviceId,
      createdAt: change.createdAt, event: { eventId: `legacy-change-${change.sequence}`, kind: 'incremental',
        startedAt: change.createdAt, finishedAt: change.createdAt, status: 'partial',
        counts: { uploaded: 0, applied: 0, conflicts: 0, skipped: 0, failed: 0 }, requestId: null, errorCode: null,
        items: [{ objectId: change.objectId, objectType: change.objectType, direction: 'upload', version: change.version,
          status: 'unknown', errorCode: null }] } });
  }

  listAccountHistory({ accountId, filters = {}, cursor = null, limit }) {
    const clauses = ['h.account_id = ?'];
    const params = [accountId];
    if (filters.deviceId) { clauses.push('h.device_id = ?'); params.push(filters.deviceId); }
    if (filters.kind) { clauses.push('h.kind = ?'); params.push(filters.kind); }
    if (filters.status) { clauses.push('h.status = ?'); params.push(filters.status); }
    if (filters.from) { clauses.push('h.started_at >= ?'); params.push(filters.from); }
    if (filters.to) { clauses.push('h.started_at <= ?'); params.push(filters.to); }
    const itemFilters = [];
    const itemParams = [];
    if (filters.objectType) { itemFilters.push('i.object_type = ?'); itemParams.push(filters.objectType); }
    if (filters.direction) { itemFilters.push('i.direction = ?'); itemParams.push(filters.direction); }
    if (filters.itemStatus) { itemFilters.push('i.status = ?'); itemParams.push(filters.itemStatus); }
    if (filters.keyword) { itemFilters.push('instr(lower(i.object_id), lower(?)) > 0'); itemParams.push(filters.keyword); }
    if (itemFilters.length) {
      clauses.push(`EXISTS (SELECT 1 FROM sync_history_items i WHERE i.event_id = h.event_id AND ${itemFilters.join(' AND ')})`);
      params.push(...itemParams);
    }
    if (cursor) {
      clauses.push('(h.created_at < ? OR (h.created_at = ? AND h.event_id < ?))');
      params.push(cursor.createdAt, cursor.createdAt, cursor.eventId);
    }
    const rows = this.db.prepare(`SELECT h.event_id AS eventId, h.device_id AS deviceId, d.label AS deviceName,
      h.kind, h.started_at AS startedAt, h.finished_at AS finishedAt, h.status, h.counts_json AS countsJson,
      h.request_id AS requestId, h.error_code AS errorCode, h.created_at AS createdAt
      FROM sync_history_events h JOIN devices d ON d.id = h.device_id
      WHERE ${clauses.join(' AND ')} ORDER BY h.created_at DESC, h.event_id DESC LIMIT ?`)
      .all(...params, limit + 1);
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const itemQuery = this.db.prepare(`SELECT item_index AS itemIndex, object_id AS objectId,
      object_type AS objectType, direction, version, status, error_code AS errorCode
      FROM sync_history_items WHERE event_id = ? ORDER BY item_index`);
    const events = rows.map(({ countsJson, ...row }) => ({ ...row, counts: JSON.parse(countsJson), items: itemQuery.all(row.eventId) }));
    return { events, hasMore };
  }

  historyItem(accountId, eventId, itemIndex = 0) {
    return this.db.prepare(`SELECT h.device_id AS deviceId, h.event_id AS eventId, i.item_index AS itemIndex,
      i.object_id AS objectId, i.object_type AS objectType, i.direction, i.version, i.status
      FROM sync_history_events h JOIN sync_history_items i ON i.event_id = h.event_id
      WHERE h.account_id = ? AND h.event_id = ? AND i.item_index = ?`).get(accountId, eventId, itemIndex) ?? null;
  }

  readHistoryChangePayload(accountId, item) {
    const change = this.db.prepare(`SELECT c.object_key AS objectKey, c.payload_sha256 AS payloadDigest,
      c.payload_bytes AS payloadBytes FROM account_changes c WHERE c.account_id = ? AND c.device_id = ?
        AND c.object_id = ? AND c.version = ?`).get(accountId, item.deviceId, item.objectId, item.version);
    return change ? this.readAccountChangePayload(change) : null;
  }

  readBatchChangePayload(accountId, item) {
    const change = this.db.prepare(`SELECT c.object_key AS objectKey, c.payload_sha256 AS payloadDigest,
      c.payload_bytes AS payloadBytes FROM account_changes c WHERE c.account_id = ?
        AND c.object_id = ? AND c.object_type = ? AND c.version = ?`)
      .get(accountId, item.objectId, item.objectType, item.version);
    return change ? this.readAccountChangePayload(change) : null;
  }

  recordAccess({ accountId, deviceId = null, objectKind, objectId, action }) {
    if (!['snapshot-entry', 'change', 'batch-item'].includes(objectKind) || typeof objectId !== 'string' || !objectId
      || objectId.length > 512 || !['preview-reveal', 'download'].includes(action)) throw new Error('invalid_access_audit');
    if (deviceId) {
      const device = this.db.prepare('SELECT account_id AS accountId FROM devices WHERE id = ?').get(deviceId);
      if (!device || device.accountId !== accountId) throw new Error('history_device_scope_mismatch');
    }
    this.db.prepare(`INSERT INTO sync_access_audit (account_id, device_id, object_kind, object_id, action, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(accountId, deviceId, objectKind, objectId, action, new Date().toISOString());
  }

  accountObjectHead(accountId, objectId) {
    return this.db.prepare('SELECT version, sequence FROM account_object_heads WHERE account_id = ? AND object_id = ?')
      .get(accountId, objectId) ?? null;
  }

  listExtensionDataHeads(accountId, { cursor = null, limit = 10 } = {}) {
    const rows = this.db.prepare(`SELECT c.object_id AS objectId, c.version, c.device_id AS deviceId, d.label AS deviceName,
      c.payload_sha256 AS payloadDigest, c.payload_bytes AS payloadBytes, c.object_key AS objectKey
      FROM account_object_heads h JOIN account_changes c ON c.sequence=h.sequence
      JOIN devices d ON d.id=c.device_id AND d.account_id=c.account_id
      WHERE c.account_id=? AND c.object_type='extension-data' AND (? IS NULL OR c.object_id COLLATE NOCASE > ?)
      ORDER BY c.object_id COLLATE NOCASE LIMIT ?`).all(accountId, cursor, cursor, limit + 1);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).map(row => ({ objectId: row.objectId, version: row.version, deviceId: row.deviceId, deviceName: row.deviceName,
      payload: this.readAccountChangePayload(row) }));
    return { objects: page, cursor: hasMore ? page.at(-1)?.objectId ?? null : null, hasMore };
  }

  createCoreDevice(accountId) {
    const existing = this.db.prepare('SELECT id, label FROM devices WHERE account_id = ? AND label = ?').get(accountId, 'server Core');
    return existing ?? this.createDevice('server Core', accountId).device;
  }

  listAccountChanges({ device, after, limit }) {
    const rows = this.db.prepare(`SELECT c.sequence, c.device_id AS deviceId, c.operation_id AS operationId,
      c.object_id AS objectId, c.object_type AS objectType, c.base_version AS baseVersion, c.version,
      c.object_key AS objectKey, c.payload_sha256 AS payloadDigest, c.payload_bytes AS payloadBytes,
      c.conflict, c.created_at AS createdAt FROM account_changes c
      WHERE c.account_id = ? AND c.sequence > ?
      ORDER BY c.sequence LIMIT ?`).all(device.accountId, after, limit);
    const changes = rows.filter(row => !row.conflict && (row.objectType !== 'device-config' || row.deviceId === device.id)).map(row => {
      const encrypted = readFileSync(join(this.objectDir, `${row.objectKey}.bin`));
      if (encrypted.length < 28) throw new Error('invalid encrypted object');
      const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.subarray(0, 12));
      decipher.setAAD(Buffer.from(`${row.payloadDigest}:${row.payloadBytes}`));
      decipher.setAuthTag(encrypted.subarray(12, 28));
      const bytes = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
      if (bytes.length !== row.payloadBytes || sha256Hex(bytes) !== row.payloadDigest) throw new Error('object integrity check failed');
      const { objectKey, payloadBytes, ...metadata } = row;
      return { ...metadata, conflict: Boolean(row.conflict), payload: JSON.parse(bytes.toString('utf8')) };
    });
    const cursor = rows.at(-1)?.sequence ?? after;
    const resolutions = this.db.prepare(`SELECT g.id AS conflictId, g.object_id AS objectId,
      g.object_type AS objectType, g.base_version AS baseVersion, g.resolved_version AS version, c.sequence, c.payload_sha256 AS payloadDigest,
      c.payload_bytes AS payloadBytes, c.object_key AS objectKey, c.created_at AS createdAt
      FROM account_change_conflicts g JOIN account_change_conflict_resolutions r ON r.conflict_id = g.id
      JOIN account_changes c ON c.sequence = r.sequence
      WHERE g.account_id = ? AND c.sequence > ? AND c.sequence <= ? ORDER BY c.sequence`)
      .all(device.accountId, after, cursor).map(change => ({ ...change, payload: this.readAccountChangePayload(change), resolved: true,
        branchOperationIds: this.db.prepare(`SELECT c.operation_id AS operationId FROM account_change_conflict_branches b
          JOIN account_changes c ON c.sequence = b.sequence WHERE b.conflict_id = ? ORDER BY c.sequence`)
          .all(change.conflictId).map(branch => branch.operationId) }));
    const conflicts = this.listChangeConflicts(device.accountId).filter(conflict =>
      conflict.branches.some(branch => branch.objectType !== 'device-config' || branch.deviceId === device.id))
      .map(({ id, objectId, objectType, baseVersion, createdAt, branches }) => ({ id, objectId, objectType, baseVersion, createdAt,
        branchOperationIds: branches.filter(branch => branch.objectType !== 'device-config' || branch.deviceId === device.id)
          .map(branch => branch.operationId) }));
    return { changes, conflicts, resolutions, cursor, hasMore: rows.length === limit };
  }

  listChangeConflicts(accountId) {
    const groups = this.db.prepare(`SELECT id, object_id AS objectId, object_type AS objectType,
      base_version AS baseVersion, created_at AS createdAt FROM account_change_conflicts
      WHERE account_id = ? AND resolved_at IS NULL ORDER BY created_at, id`).all(accountId);
    const branchQuery = this.db.prepare(`SELECT b.conflict_id AS conflictId, c.sequence,
      c.operation_id AS operationId, c.device_id AS deviceId, d.label AS deviceName,
      c.base_version AS baseVersion, c.version, c.payload_sha256 AS payloadDigest, c.created_at AS createdAt
      FROM account_change_conflict_branches b JOIN account_changes c ON c.sequence = b.sequence
      JOIN devices d ON d.id = c.device_id WHERE b.conflict_id = ? ORDER BY c.sequence`);
    return groups.map(group => ({ ...group, branches: branchQuery.all(group.id) }));
  }

  readAccountChangeConflict(accountId, conflictId) {
    const conflict = this.db.prepare(`SELECT id, object_id AS objectId, object_type AS objectType,
      base_version AS baseVersion, created_at AS createdAt FROM account_change_conflicts
      WHERE id = ? AND account_id = ? AND resolved_at IS NULL`).get(conflictId, accountId);
    if (!conflict) return null;
    const branches = this.db.prepare(`SELECT b.sequence, c.operation_id AS operationId, c.device_id AS deviceId,
      d.label AS deviceName, c.base_version AS baseVersion, c.version, c.payload_sha256 AS payloadDigest,
      c.payload_bytes AS payloadBytes, c.object_key AS objectKey, c.created_at AS createdAt
      FROM account_change_conflict_branches b JOIN account_changes c ON c.sequence = b.sequence
      JOIN devices d ON d.id = c.device_id WHERE b.conflict_id = ? ORDER BY b.sequence`).all(conflictId)
      .map(change => ({ ...change, payload: this.readAccountChangePayload(change) }));
    const base = conflict.baseVersion === null ? null : this.db.prepare(`SELECT c.sequence,
      c.payload_sha256 AS payloadDigest, c.payload_bytes AS payloadBytes, c.object_key AS objectKey
      FROM account_changes c JOIN account_object_heads h ON h.account_id = c.account_id AND h.object_id = c.object_id
      WHERE c.account_id = ? AND c.object_id = ? AND c.version = ?`).get(accountId, conflict.objectId, conflict.baseVersion);
    const head = this.accountObjectHead(accountId, conflict.objectId);
    return { ...conflict, currentVersion: head?.version ?? null,
      basePayload: base ? this.readAccountChangePayload(base) : null, branches };
  }

  readAccountChangePayload(change) {
    const encrypted = readFileSync(join(this.objectDir, `${change.objectKey}.bin`));
    if (encrypted.length < 28) throw new Error('invalid encrypted object');
    const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${change.payloadDigest}:${change.payloadBytes}`));
    decipher.setAuthTag(encrypted.subarray(12, 28));
    const bytes = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
    if (bytes.length !== change.payloadBytes || sha256Hex(bytes) !== change.payloadDigest) throw new Error('object integrity check failed');
    return JSON.parse(bytes.toString('utf8'));
  }

  resolveAccountChangeConflict({ accountId, conflictId, expectedVersion, operationId, payload, payloadDigest }) {
    const bytes = Buffer.from(JSON.stringify(payload));
    const digest = sha256Hex(bytes);
    if (digest !== payloadDigest) return { kind: 'invalid-digest' };
    const createdAt = new Date().toISOString();
    const syntheticOperationId = `resolve:${conflictId}:${operationId}`;
    this.writeObject(digest, digest, bytes);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db.prepare(`SELECT r.operation_id AS operationId, r.payload_sha256 AS payloadDigest,
        r.sequence, c.version FROM account_change_conflict_resolutions r
        JOIN account_changes c ON c.sequence = r.sequence
        JOIN account_change_conflicts g ON g.id = r.conflict_id
        WHERE r.conflict_id = ? AND g.account_id = ?`).get(conflictId, accountId);
      if (prior) {
        this.db.exec('COMMIT');
        return prior.operationId === operationId && prior.payloadDigest === digest
          ? { kind: 'resolved', version: prior.version, sequence: prior.sequence, duplicate: true }
          : { kind: 'conflict-closed' };
      }
      const conflict = this.db.prepare(`SELECT account_id AS accountId, object_id AS objectId, object_type AS objectType,
        base_version AS baseVersion FROM account_change_conflicts WHERE id = ? AND resolved_at IS NULL`).get(conflictId);
      if (!conflict || conflict.accountId !== accountId) {
        this.db.exec('COMMIT');
        return { kind: 'conflict-not-found' };
      }
      const current = this.accountObjectHead(accountId, conflict.objectId);
      if (conflict.objectType === 'extension-data') validateFileReferences({ db: this.db, accountId, objectId: conflict.objectId, payload });
      if ((current?.version ?? null) !== expectedVersion) {
        this.db.exec('ROLLBACK');
        return { kind: 'version-conflict', currentVersion: current?.version ?? null };
      }
      const firstBranch = this.db.prepare(`SELECT c.device_id AS deviceId FROM account_change_conflict_branches b
        JOIN account_changes c ON c.sequence = b.sequence WHERE b.conflict_id = ? ORDER BY c.sequence LIMIT 1`).get(conflictId);
      const maxVersion = this.db.prepare('SELECT MAX(version) AS version FROM account_changes WHERE account_id = ? AND object_id = ?')
        .get(accountId, conflict.objectId).version ?? 0;
      const version = maxVersion + 1;
      const inserted = this.db.prepare(`INSERT INTO account_changes
        (account_id, device_id, operation_id, object_id, object_type, base_version, version, object_key,
          payload_sha256, payload_bytes, conflict, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`).run(accountId, firstBranch.deviceId, syntheticOperationId,
        conflict.objectId, conflict.objectType, expectedVersion, version, digest, digest, bytes.length, createdAt);
      const sequence = Number(inserted.lastInsertRowid);
      retainFileReferences({ db: this.db, accountId, objectId: conflict.objectId, sequence, payload });
      this.db.prepare(`INSERT INTO account_object_heads (account_id, object_id, version, sequence) VALUES (?, ?, ?, ?)
        ON CONFLICT(account_id, object_id) DO UPDATE SET version = excluded.version, sequence = excluded.sequence`)
        .run(accountId, conflict.objectId, version, sequence);
      this.db.prepare(`INSERT INTO account_change_conflict_resolutions (conflict_id, operation_id, payload_sha256, sequence)
        VALUES (?, ?, ?, ?)`).run(conflictId, operationId, digest, sequence);
      this.db.prepare(`UPDATE account_change_conflicts SET resolved_version = ?, resolved_at = ? WHERE id = ? AND resolved_at IS NULL`)
        .run(version, createdAt, conflictId);
      this.db.prepare(`UPDATE account_change_conflict_notifications SET status = 'resolved'
        WHERE conflict_id = ? AND status != 'sent'`).run(conflictId);
      this.db.exec('COMMIT');
      return { kind: 'resolved', version, sequence, duplicate: false };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  acknowledgeChanges(device, sequence) {
    const maximum = Number(this.db.prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM account_changes WHERE account_id = ?')
      .get(device.accountId).sequence);
    if (sequence > maximum) return false;
    const current = Number(this.db.prepare('SELECT sequence FROM device_change_acks WHERE device_id = ?').get(device.id)?.sequence ?? 0);
    if (sequence < current) return false;
    this.db.prepare(`INSERT INTO device_change_acks (device_id, sequence, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET sequence = excluded.sequence, updated_at = excluded.updated_at`)
      .run(device.id, sequence, new Date().toISOString());
    return true;
  }

  createDevice(label, accountId = null, { status = 'authorized', pendingExpiresAt = null } = {}) {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO devices (id, label, token_hash, created_at, account_id, status, pending_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, label, tokenHash(token).toString('hex'), new Date().toISOString(), accountId, status, pendingExpiresAt);
    return { device: { id, label }, token };
  }

  listDevices() {
    return this.db.prepare(`SELECT id, label, created_at AS createdAt, revoked_at AS revokedAt, status,
      last_authenticated_at AS lastAuthenticatedAt FROM devices ORDER BY created_at, id`).all();
  }

  listAccountDevices(accountId) {
    const now = new Date(Date.now()).toISOString();
    this.db.prepare("DELETE FROM devices WHERE account_id = ? AND status = 'pending' AND pending_expires_at <= ?")
      .run(accountId, now);
    return this.db.prepare(`SELECT id, label, created_at AS createdAt, revoked_at AS revokedAt, status,
      last_authenticated_at AS lastAuthenticatedAt FROM devices WHERE account_id = ? ORDER BY created_at, id`).all(accountId);
  }

  revokeDevice(id, accountId = null) {
    return this.db.prepare("UPDATE devices SET revoked_at = COALESCE(revoked_at, ?), status = 'revoked' WHERE id = ? AND (? IS NULL OR account_id = ?)")
      .run(new Date().toISOString(), id, accountId, accountId).changes > 0;
  }

  latestRevision() { return this.current.get()?.value ?? null; }

  revision(id) {
    return this.db.prepare(`SELECT id AS revision, device_id AS deviceId, base_revision AS baseRevision,
      format_version AS formatVersion, sha256, bytes, created_at AS createdAt FROM revisions WHERE id = ?`).get(id) ?? null;
  }

  listRevisions() {
    return this.db.prepare(`SELECT id AS revision, device_id AS deviceId, base_revision AS baseRevision,
      format_version AS formatVersion, sha256, bytes, created_at AS createdAt FROM revisions ORDER BY created_at DESC, id DESC`).all();
  }

  listAccountRevisions({ accountId, deviceId = null, cursor = null, limit }) {
    const rows = this.db.prepare(`SELECT r.id AS revision, r.device_id AS deviceId, d.label AS deviceName,
      r.base_revision AS baseRevision, r.format_version AS formatVersion, r.sha256, r.bytes, r.created_at AS createdAt
      FROM revisions r JOIN devices d ON d.id = r.device_id
      WHERE d.account_id = ? AND (? IS NULL OR r.device_id = ?)
        AND (? IS NULL OR r.created_at < ? OR (r.created_at = ? AND r.id < ?))
      ORDER BY r.created_at DESC, r.id DESC LIMIT ?`)
      .all(accountId, deviceId, deviceId, cursor?.createdAt ?? null, cursor?.createdAt ?? null,
        cursor?.createdAt ?? null, cursor?.revision ?? null, limit + 1);
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    return { snapshots: rows, hasMore };
  }

  accountRevision(accountId, revisionId) {
    return this.db.prepare(`SELECT r.id AS revision, r.device_id AS deviceId, d.label AS deviceName,
      r.base_revision AS baseRevision, r.format_version AS formatVersion, r.sha256, r.bytes, r.created_at AS createdAt
      FROM revisions r JOIN devices d ON d.id = r.device_id WHERE r.id = ? AND d.account_id = ?`)
      .get(revisionId, accountId) ?? null;
  }

  revisionEntriesIndexed(revisionId) {
    return this.db.prepare('SELECT 1 FROM revision_entry_indexes WHERE revision_id = ?').get(revisionId) !== undefined;
  }

  indexRevisionEntries(revisionId, manifest) {
    const revision = this.db.prepare('SELECT device_id AS deviceId FROM revisions WHERE id = ?').get(revisionId);
    if (!revision) return false;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const insert = this.db.prepare(`INSERT INTO revision_entries
        (revision_id, device_id, path, kind, category, bytes, sha256) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(revision_id, path) DO NOTHING`);
      for (const entry of manifest.entries) {
        insert.run(revisionId, revision.deviceId, entry.path, entry.kind, entry.category ?? null,
          entry.kind === 'file' ? entry.bytes : null, entry.kind === 'file' ? entry.sha256 : null);
      }
      this.db.prepare('INSERT OR IGNORE INTO revision_entry_indexes (revision_id, indexed_at) VALUES (?, ?)')
        .run(revisionId, new Date().toISOString());
      this.db.exec('COMMIT');
      return true;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  listRevisionEntries({ revisionId, afterPath = null, limit }) {
    const rows = this.db.prepare(`SELECT path, kind, category, bytes, sha256 FROM revision_entries
      WHERE revision_id = ? AND (? IS NULL OR path > ?) ORDER BY path LIMIT ?`)
      .all(revisionId, afterPath, afterPath, limit + 1);
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    return { entries: rows, hasMore };
  }

  listConflicts() {
    return this.db.prepare(`SELECT c.id, c.base_revision AS baseRevision, c.created_at AS createdAt,
      c.resolved_revision AS resolvedRevision, c.resolved_at AS resolvedAt, COUNT(b.id) AS branchCount
      FROM conflicts c LEFT JOIN branches b ON b.conflict_id = c.id
      WHERE c.resolved_at IS NULL GROUP BY c.id ORDER BY c.created_at, c.id`).all()
      .map(conflict => ({ ...conflict, branches: this.branchesOf(conflict.id) }));
  }

  listNotifications() {
    return this.db.prepare(`SELECT n.conflict_id AS conflictId, n.status, n.attempts,
      n.next_attempt_at AS nextAttemptAt, n.last_error AS lastError, n.sent_at AS sentAt,
      c.created_at AS createdAt, COUNT(b.id) AS branchCount
      FROM notifications n JOIN conflicts c ON c.id = n.conflict_id
      LEFT JOIN branches b ON b.conflict_id = c.id
      GROUP BY n.conflict_id ORDER BY c.created_at DESC, c.id`).all();
  }

  listChangeConflictNotifications() {
    return this.db.prepare(`SELECT n.conflict_id AS conflictId, n.status, n.attempts,
      n.next_attempt_at AS nextAttemptAt, n.last_error AS lastError, n.sent_at AS sentAt,
      c.created_at AS createdAt, c.object_type AS objectType, c.object_id AS objectId,
      (SELECT COUNT(*) FROM account_change_conflict_branches b WHERE b.conflict_id = c.id) AS branchCount
      FROM account_change_conflict_notifications n JOIN account_change_conflicts c ON c.id = n.conflict_id
      ORDER BY c.created_at DESC, c.id`).all();
  }

  dueNotifications(now = new Date().toISOString()) {
    return this.db.prepare(`SELECT conflict_id AS conflictId, attempts FROM notifications
      WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at, conflict_id`).all(now);
  }

  dueChangeConflictNotifications(now = new Date().toISOString()) {
    return this.db.prepare(`SELECT conflict_id AS conflictId, attempts FROM account_change_conflict_notifications
      WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at, conflict_id`).all(now);
  }

  changeConflictNotification(conflictId) {
    const conflict = this.readAccountChangeConflictById(conflictId);
    return conflict ? { ...conflict, branches: conflict.branches.map(({ deviceName, createdAt }) => ({ deviceName, createdAt })) } : null;
  }

  readAccountChangeConflictById(conflictId) {
    const accountId = this.db.prepare(`SELECT account_id AS accountId FROM account_change_conflicts WHERE id = ?
      AND resolved_at IS NULL`).get(conflictId)?.accountId;
    return accountId ? this.readAccountChangeConflict(accountId, conflictId) : null;
  }

  retryChangeConflictNotification(conflictId) {
    return this.db.prepare(`UPDATE account_change_conflict_notifications SET status = 'pending', next_attempt_at = ?, last_error = NULL
      WHERE conflict_id = ? AND status NOT IN ('sent', 'resolved')
      AND EXISTS (SELECT 1 FROM account_change_conflicts WHERE id = conflict_id AND resolved_at IS NULL)`)
      .run(new Date().toISOString(), conflictId).changes > 0;
  }

  markChangeConflictNotificationSent(conflictId) {
    this.db.prepare(`UPDATE account_change_conflict_notifications SET status = 'sent', sent_at = ?, last_error = NULL
      WHERE conflict_id = ?`).run(new Date().toISOString(), conflictId);
  }

  markChangeConflictNotificationFailed(conflictId, attempts, error) {
    const minutes = [1, 5, 30, 120][attempts - 1] ?? 360;
    const nextAttemptAt = new Date(Date.now() + minutes * 60_000).toISOString();
    this.db.prepare(`UPDATE account_change_conflict_notifications SET attempts = ?, next_attempt_at = ?, last_error = ?
      WHERE conflict_id = ? AND status = 'pending'`)
      .run(attempts, nextAttemptAt, String(error?.code ?? error?.message ?? 'smtp_failure').slice(0, 160), conflictId);
  }

  notificationConflict(conflictId) {
    const conflict = this.conflict(conflictId);
    return conflict ? { ...conflict, branches: this.branchesOf(conflictId) } : null;
  }

  retryNotification(conflictId) {
    return this.db.prepare(`UPDATE notifications SET status = 'pending', next_attempt_at = ?, last_error = NULL
      WHERE conflict_id = ? AND status NOT IN ('sent', 'resolved')
      AND EXISTS (SELECT 1 FROM conflicts WHERE id = conflict_id AND resolved_at IS NULL)`)
      .run(new Date().toISOString(), conflictId).changes > 0;
  }

  markNotificationSent(conflictId) {
    const sentAt = new Date().toISOString();
    this.db.prepare(`UPDATE notifications SET status = 'sent', sent_at = ?, last_error = NULL
      WHERE conflict_id = ?`).run(sentAt, conflictId);
  }

  markNotificationFailed(conflictId, attempts, error) {
    const minutes = [1, 5, 30, 120][attempts - 1] ?? 360;
    const nextAttemptAt = new Date(Date.now() + minutes * 60_000).toISOString();
    this.db.prepare(`UPDATE notifications SET attempts = ?, next_attempt_at = ?, last_error = ?
      WHERE conflict_id = ? AND status = 'pending'`)
      .run(attempts, nextAttemptAt, String(error?.code ?? error?.message ?? 'smtp_failure').slice(0, 160), conflictId);
  }

  branchesOf(conflictId) {
    return this.db.prepare(`SELECT b.id, b.device_id AS deviceId, d.label AS deviceName,
      b.base_revision AS baseRevision, b.format_version AS formatVersion, b.sha256, b.bytes, b.created_at AS createdAt
      FROM branches b JOIN devices d ON d.id = b.device_id WHERE b.conflict_id = ? ORDER BY b.created_at, b.id`).all(conflictId);
  }

  conflict(id) {
    return this.db.prepare('SELECT id, base_revision AS baseRevision, created_at AS createdAt, resolved_revision AS resolvedRevision, resolved_at AS resolvedAt FROM conflicts WHERE id = ?').get(id) ?? null;
  }

  decryptStreamObject(encrypted, digest, bytes) {
    if (!encrypted.subarray(0, STREAM_OBJECT_MAGIC.length).equals(STREAM_OBJECT_MAGIC)
      || encrypted.length < OBJECT_HEADER_BYTES) throw new Error('invalid encrypted object');
    const blockBytes = encrypted.readUInt32BE(8);
    const declaredBytes = Number(encrypted.readBigUInt64BE(12));
    if (blockBytes !== CHUNK_BYTES || declaredBytes !== bytes) throw new Error('invalid encrypted object');
    const blockCount = Math.ceil(bytes / blockBytes);
    if (encrypted.length !== OBJECT_HEADER_BYTES + bytes + blockCount * (OBJECT_NONCE_BYTES + OBJECT_TAG_BYTES)) throw new Error('invalid encrypted object');
    const pieces = [];
    const hash = createHash('sha256');
    let sourceOffset = OBJECT_HEADER_BYTES;
    let total = 0;
    for (let index = 0; index < blockCount; index++) {
      const blockLength = Math.min(blockBytes, bytes - total);
      const nonce = encrypted.subarray(sourceOffset, sourceOffset + OBJECT_NONCE_BYTES);
      sourceOffset += OBJECT_NONCE_BYTES;
      const ciphertext = encrypted.subarray(sourceOffset, sourceOffset + blockLength);
      sourceOffset += blockLength;
      const tag = encrypted.subarray(sourceOffset, sourceOffset + OBJECT_TAG_BYTES);
      sourceOffset += OBJECT_TAG_BYTES;
      const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
      decipher.setAAD(Buffer.from(`${digest}:${bytes}:${index}:${blockLength}`));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      hash.update(plain);
      total += plain.length;
      pieces.push(plain);
    }
    if (total !== bytes || hash.digest('hex') !== digest) throw new Error('object integrity check failed');
    return Buffer.concat(pieces, total);
  }

  saveConflictBranch({ deviceId, idempotencyKey, baseRevision, archive = null, archivePath = null,
    archiveBytes = archive?.length, archiveSha256 = null, formatVersion }) {
    const digest = archive ? sha256Hex(archive) : archiveSha256;
    const prior = this.db.prepare('SELECT id, conflict_id, sha256 FROM branches WHERE device_id = ? AND idempotency_key = ?').get(deviceId, idempotencyKey);
    if (prior) {
      if (prior.sha256 !== digest) return { kind: 'idempotency-conflict' };
      return { kind: 'saved', conflict: this.conflict(prior.conflict_id), branchId: prior.id, duplicate: true };
    }
    const base = baseRevision === 'none' ? null : baseRevision;
    this.db.exec('BEGIN IMMEDIATE');
    try {
    let conflict = this.db.prepare('SELECT * FROM conflicts WHERE base_revision IS ? AND resolved_at IS NULL ORDER BY created_at LIMIT 1').get(base);
    if (!conflict) {
      conflict = { id: randomUUID(), base_revision: base, created_at: new Date().toISOString() };
      this.db.prepare('INSERT INTO conflicts (id, base_revision, created_at) VALUES (?, ?, ?)').run(conflict.id, base, conflict.created_at);
      this.db.prepare(`INSERT INTO notifications (conflict_id, status, next_attempt_at)
        VALUES (?, 'pending', ?) ON CONFLICT(conflict_id) DO NOTHING`).run(conflict.id, conflict.created_at);
    }
    const id = randomUUID();
    if (archive) this.writeObject(digest, digest, archive);
    else this.writeObjectFromFile(digest, digest, archivePath, archiveBytes);
    this.db.prepare(`INSERT INTO branches
      (id, conflict_id, device_id, idempotency_key, base_revision, format_version, object_key, sha256, bytes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, conflict.id, deviceId, idempotencyKey, base, formatVersion, digest, digest, archiveBytes, new Date().toISOString());
    this.db.exec('COMMIT');
    return { kind: 'saved', conflict: this.conflict(conflict.id), branchId: id, duplicate: false };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  readConflictBranch(conflictId, branchId) {
    const branch = this.db.prepare('SELECT * FROM branches WHERE id = ? AND conflict_id = ?').get(branchId, conflictId);
    if (!branch) return null;
    const encrypted = readFileSync(join(this.objectDir, `${branch.object_key}.bin`));
    if (encrypted.length < 28) throw new Error('invalid encrypted object');
    if (encrypted.subarray(0, STREAM_OBJECT_MAGIC.length).equals(STREAM_OBJECT_MAGIC)) {
      return { archive: this.decryptStreamObject(encrypted, branch.sha256, branch.bytes), sha256: branch.sha256, bytes: branch.bytes };
    }
    const streamed = encrypted.subarray(0, STREAM_OBJECT_V2_MAGIC.length).equals(STREAM_OBJECT_V2_MAGIC);
    const nonceOffset = streamed ? STREAM_OBJECT_V2_MAGIC.length : 0;
    const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.subarray(nonceOffset, nonceOffset + 12));
    decipher.setAAD(Buffer.from(`${branch.sha256}:${branch.bytes}`));
    decipher.setAuthTag(streamed ? encrypted.subarray(-16) : encrypted.subarray(12, 28));
    const ciphertext = streamed ? encrypted.subarray(nonceOffset + 12, -16) : encrypted.subarray(28);
    const archive = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    if (archive.length !== branch.bytes || sha256Hex(archive) !== branch.sha256) throw new Error('object integrity check failed');
    return { archive, sha256: branch.sha256, bytes: branch.bytes };
  }

  resolveConflict({ conflictId, archive, baseRevision, idempotencyKey, formatVersion, manifest = null }) {
    const conflict = this.conflict(conflictId);
    const source = this.db.prepare('SELECT device_id FROM branches WHERE conflict_id = ? ORDER BY created_at, id LIMIT 1').get(conflictId);
    if (!source) return { kind: 'conflict-not-found' };
    if (!conflict) return { kind: 'conflict-not-found' };
    if (conflict.resolvedAt) {
      const digest = sha256Hex(archive);
      const prior = this.byIdempotency.get(source.device_id, idempotencyKey);
      if (prior?.sha256 === digest) return { kind: 'published', revision: this.revision(prior.id), duplicate: true, conflict };
      return prior ? { kind: 'idempotency-conflict' } : { kind: 'conflict-not-found' };
    }
    const result = this.publish({ deviceId: source.device_id, idempotencyKey, baseRevision,
      archive, formatVersion, resolveConflictId: conflictId, manifest });
    if (result.kind === 'revision-conflict') return result;
    return { ...result, conflict: this.conflict(conflictId) };
  }

  publish({ deviceId, idempotencyKey, baseRevision, archive, formatVersion, resolveConflictId = null, manifest = null }) {
    const digest = sha256Hex(archive);
    return this.publishData({ deviceId, idempotencyKey, baseRevision, archive, archiveBytes: archive.length,
      archiveSha256: digest, formatVersion, resolveConflictId, manifest });
  }

  publishFile({ deviceId, idempotencyKey, baseRevision, archivePath, archiveBytes, archiveSha256,
    formatVersion, resolveConflictId = null, manifest = null }) {
    return this.publishData({ deviceId, idempotencyKey, baseRevision, archivePath, archiveBytes,
      archiveSha256, formatVersion, resolveConflictId, manifest });
  }

  publishData({ deviceId, idempotencyKey, baseRevision, archive = null, archivePath = null,
    archiveBytes, archiveSha256, formatVersion, resolveConflictId = null, manifest = null }) {
    const digest = archive ? sha256Hex(archive) : archiveSha256;
    const prior = this.byIdempotency.get(deviceId, idempotencyKey);
    if (prior) {
      if (prior.sha256 !== digest) return { kind: 'idempotency-conflict' };
      return { kind: 'published', revision: this.revision(prior.id), duplicate: true };
    }
    const latestRevision = this.latestRevision();
    if ((baseRevision === 'none' ? null : baseRevision) !== latestRevision) {
      if (!resolveConflictId) {
        const branch = this.saveConflictBranch({ deviceId, idempotencyKey, baseRevision, archive, archivePath,
          archiveBytes, archiveSha256: digest, formatVersion });
        if (branch.kind === 'idempotency-conflict') return branch;
        return { ...branch, kind: 'revision-conflict', latestRevision };
      }
      return { kind: 'revision-conflict', latestRevision };
    }

    const revision = randomUUID();
    const objectKey = digest;
    if (archive) this.writeObject(objectKey, digest, archive);
    else this.writeObjectFromFile(objectKey, digest, archivePath, archiveBytes);
    const createdAt = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.latestRevision() !== latestRevision) {
        this.db.exec('ROLLBACK');
        const current = this.latestRevision();
        if (!resolveConflictId) {
          const branch = this.saveConflictBranch({ deviceId, idempotencyKey, baseRevision, archive, archivePath,
            archiveBytes, archiveSha256: digest, formatVersion });
          if (branch.kind === 'idempotency-conflict') return branch;
          return { ...branch, kind: 'revision-conflict', latestRevision: current };
        }
        return { kind: 'revision-conflict', latestRevision: current };
      }
      this.db.prepare(`INSERT INTO revisions
        (id, device_id, idempotency_key, base_revision, format_version, object_key, sha256, bytes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(revision, deviceId, idempotencyKey, latestRevision, formatVersion, objectKey, digest, archiveBytes, createdAt);
      if (manifest) {
        const insertEntry = this.db.prepare(`INSERT INTO revision_entries
          (revision_id, device_id, path, kind, category, bytes, sha256) VALUES (?, ?, ?, ?, ?, ?, ?)`);
        for (const entry of manifest.entries) insertEntry.run(revision, deviceId, entry.path, entry.kind,
          entry.category ?? null, entry.kind === 'file' ? entry.bytes : null, entry.kind === 'file' ? entry.sha256 : null);
        this.db.prepare('INSERT INTO revision_entry_indexes (revision_id, indexed_at) VALUES (?, ?)')
          .run(revision, createdAt);
      }
      this.db.prepare(`INSERT INTO state (key, value) VALUES ('latest_revision', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(revision);
      if (resolveConflictId) this.db.prepare('UPDATE conflicts SET resolved_revision = ?, resolved_at = ? WHERE id = ? AND resolved_at IS NULL')
        .run(revision, createdAt, resolveConflictId);
      if (resolveConflictId) this.db.prepare(`UPDATE notifications SET status = 'resolved' WHERE conflict_id = ? AND status != 'sent'`)
        .run(resolveConflictId);
      const publishingAccount = this.db.prepare('SELECT account_id AS accountId FROM devices WHERE id = ?').get(deviceId);
      if (publishingAccount?.accountId) this._insertHistoryEvent({ accountId: publishingAccount.accountId, deviceId, event: {
        eventId: revision,
        kind: 'snapshot-publish',
        startedAt: createdAt,
        finishedAt: createdAt,
        status: 'success',
        counts: { uploaded: 1, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
        requestId: null,
        errorCode: null,
        items: [{ objectId: revision, objectType: 'snapshot', direction: 'upload', version: formatVersion, status: 'uploaded', errorCode: null }],
      } });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { kind: 'published', revision: this.revision(revision), duplicate: false };
  }

  readRevision(revision) {
    const record = this.db.prepare('SELECT * FROM revisions WHERE id = ?').get(revision);
    if (!record) return null;
    const encrypted = readFileSync(join(this.objectDir, `${record.object_key}.bin`));
    if (encrypted.length < 28) throw new Error('invalid encrypted object');
    if (encrypted.subarray(0, STREAM_OBJECT_MAGIC.length).equals(STREAM_OBJECT_MAGIC)) {
      return { revision: this.revision(revision), archive: this.decryptStreamObject(encrypted, record.sha256, record.bytes) };
    }
    const streamed = encrypted.subarray(0, STREAM_OBJECT_V2_MAGIC.length).equals(STREAM_OBJECT_V2_MAGIC);
    const nonceOffset = streamed ? STREAM_OBJECT_V2_MAGIC.length : 0;
    const nonce = encrypted.subarray(nonceOffset, nonceOffset + 12);
    const tag = streamed ? encrypted.subarray(-16) : encrypted.subarray(12, 28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
    decipher.setAAD(Buffer.from(`${record.sha256}:${record.bytes}`));
    decipher.setAuthTag(tag);
    const ciphertext = streamed ? encrypted.subarray(nonceOffset + 12, -16) : encrypted.subarray(28);
    const archive = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    if (archive.length !== record.bytes || sha256Hex(archive) !== record.sha256) throw new Error('object integrity check failed');
    return { revision: this.revision(revision), archive };
  }

  readRevisionToFile(revision, outputPath) {
    const record = this.db.prepare('SELECT * FROM revisions WHERE id = ?').get(revision);
    if (!record) return null;
    const saved = this.readEncryptedObjectToFile(record.object_key, record.sha256, record.bytes, outputPath,
      () => this.readRevision(revision)?.archive);
    return saved ? { revision: this.revision(revision), file: saved.file } : null;
  }

  readConflictBranchToFile(conflictId, branchId, outputPath) {
    const branch = this.db.prepare('SELECT * FROM branches WHERE id = ? AND conflict_id = ?').get(branchId, conflictId);
    if (!branch) return null;
    const saved = this.readEncryptedObjectToFile(branch.object_key, branch.sha256, branch.bytes, outputPath,
      () => this.readConflictBranch(conflictId, branchId)?.archive);
    return saved ? { ...saved, sha256: branch.sha256, bytes: branch.bytes } : null;
  }

  readEncryptedObjectToFile(objectKey, digest, bytes, outputPath, readLegacyArchive) {
    const record = { object_key: objectKey, sha256: digest, bytes };
    const sourcePath = join(this.objectDir, `${record.object_key}.bin`);
    const source = openSync(sourcePath, 'r');
    let destination;
    try {
      const size = statSync(sourcePath).size;
      const readRange = (position, length) => {
        const bytes = Buffer.alloc(length);
        let offset = 0;
        while (offset < length) {
          const read = readSync(source, bytes, offset, length - offset, position + offset);
          if (!read) throw new Error('invalid encrypted object');
          offset += read;
        }
        return bytes;
      };
      const header = size >= OBJECT_HEADER_BYTES ? readRange(0, OBJECT_HEADER_BYTES) : Buffer.alloc(0);
      const blockEncrypted = header.length === OBJECT_HEADER_BYTES
        && header.subarray(0, STREAM_OBJECT_MAGIC.length).equals(STREAM_OBJECT_MAGIC);
      if (blockEncrypted) {
        const blockBytes = header.readUInt32BE(8);
        const declaredBytes = Number(header.readBigUInt64BE(12));
        const blockCount = Math.ceil(record.bytes / CHUNK_BYTES);
        const expectedSize = OBJECT_HEADER_BYTES + record.bytes + blockCount * (OBJECT_NONCE_BYTES + OBJECT_TAG_BYTES);
        if (blockBytes !== CHUNK_BYTES || declaredBytes !== record.bytes || size !== expectedSize) throw new Error('invalid encrypted object');
        destination = openSync(outputPath, 'wx', 0o600);
        const digest = createHash('sha256');
        let sourceOffset = OBJECT_HEADER_BYTES;
        let total = 0;
        for (let index = 0; index < blockCount; index++) {
          const blockLength = Math.min(blockBytes, record.bytes - total);
          const nonce = readRange(sourceOffset, OBJECT_NONCE_BYTES);
          sourceOffset += OBJECT_NONCE_BYTES;
          const ciphertext = readRange(sourceOffset, blockLength);
          sourceOffset += blockLength;
          const tag = readRange(sourceOffset, OBJECT_TAG_BYTES);
          sourceOffset += OBJECT_TAG_BYTES;
          const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
          decipher.setAAD(Buffer.from(`${record.sha256}:${record.bytes}:${index}:${blockLength}`));
          decipher.setAuthTag(tag);
          const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
          digest.update(plain);
          total += plain.length;
          writeAll(destination, plain);
        }
        if (total !== record.bytes || digest.digest('hex') !== record.sha256) throw new Error('object integrity check failed');
        fsyncSync(destination);
        closeSync(destination);
        destination = undefined;
        return { file: outputPath };
      }
      const v2Prefix = readRange(0, STREAM_OBJECT_V2_MAGIC.length + 12);
      const v2Encrypted = v2Prefix.subarray(0, STREAM_OBJECT_V2_MAGIC.length).equals(STREAM_OBJECT_V2_MAGIC);
      if (!v2Encrypted) {
        const archive = readLegacyArchive();
        if (!archive) return null;
        writeFileSync(outputPath, archive, { flag: 'wx', mode: 0o600 });
        return { file: outputPath };
      }
      if (size < v2Prefix.length + 16) throw new Error('invalid encrypted object');
      const tag = Buffer.alloc(16);
      if (readSync(source, tag, 0, tag.length, size - tag.length) !== tag.length) throw new Error('invalid encrypted object');
      const decipher = createDecipheriv('aes-256-gcm', this.key, v2Prefix.subarray(STREAM_OBJECT_V2_MAGIC.length));
      decipher.setAAD(Buffer.from(`${record.sha256}:${record.bytes}`));
      decipher.setAuthTag(tag);
      destination = openSync(outputPath, 'wx', 0o600);
      const buffer = Buffer.alloc(1024 * 1024);
      const ciphertextStart = v2Prefix.length;
      const ciphertextBytes = size - v2Prefix.length - tag.length;
      const digest = createHash('sha256');
      let total = 0;
      let offset = 0;
      while (offset < ciphertextBytes) {
        const length = readSync(source, buffer, 0, Math.min(buffer.length, ciphertextBytes - offset), ciphertextStart + offset);
        if (!length) throw new Error('invalid encrypted object');
        const plain = decipher.update(buffer.subarray(0, length));
        digest.update(plain);
        total += plain.length;
        writeAll(destination, plain);
        offset += length;
      }
      const final = decipher.final();
      digest.update(final);
      total += final.length;
      writeAll(destination, final);
      if (total !== record.bytes || digest.digest('hex') !== record.sha256) throw new Error('object integrity check failed');
      fsyncSync(destination);
      closeSync(destination);
      destination = undefined;
      return { file: outputPath };
    } catch (error) {
      if (destination !== undefined) closeSync(destination);
      rmSync(outputPath, { force: true });
      throw error;
    } finally { closeSync(source); }
  }

  writeObject(objectKey, digest, archive) {
    const target = join(this.objectDir, `${objectKey}.bin`);
    if (existsSync(target)) {
      try {
        this.readExistingObject(target, digest, archive.length);
        return;
      } catch (error) {
        if (error?.code !== 'encrypted_object_corrupt') throw error;
      }
    }
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(`${digest}:${archive.length}`));
    const ciphertext = Buffer.concat([cipher.update(archive), cipher.final()]);
    const encrypted = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
    const temp = join(this.objectDir, `.pending-${randomUUID()}`);
    const descriptor = openSync(temp, 'wx', 0o600);
    try {
      writeFileSync(descriptor, encrypted);
      fsyncSync(descriptor);
    } finally { closeSync(descriptor); }
    renameSync(temp, target);
  }

  writeObjectFromFile(objectKey, digest, sourcePath, bytes) {
    if (!sourcePath || !Number.isSafeInteger(bytes) || bytes < 0) throw new Error('invalid_object_source');
    const target = join(this.objectDir, `${objectKey}.bin`);
    if (existsSync(target)) {
      this.verifyEncryptedObjectFile(target, digest, bytes);
      return;
    }
    const temp = join(this.objectDir, `.pending-${randomUUID()}`);
    const source = openSync(sourcePath, 'r');
    const destination = openSync(temp, 'wx', 0o600);
    try {
      const sourceStat = statSync(sourcePath);
      if (!sourceStat.isFile() || sourceStat.size !== bytes) throw new Error('object_source_changed');
      const header = Buffer.alloc(OBJECT_HEADER_BYTES);
      STREAM_OBJECT_MAGIC.copy(header);
      header.writeUInt32BE(CHUNK_BYTES, 8);
      header.writeBigUInt64BE(BigInt(bytes), 12);
      writeAll(destination, header);
      const hash = createHash('sha256');
      const buffer = Buffer.alloc(CHUNK_BYTES);
      let offset = 0;
      let index = 0;
      while (offset < bytes) {
        const blockLength = Math.min(buffer.length, bytes - offset);
        let readOffset = 0;
        while (readOffset < blockLength) {
          const length = readSync(source, buffer, readOffset, blockLength - readOffset, offset + readOffset);
          if (!length) throw new Error('object_source_changed');
          readOffset += length;
        }
        const plain = buffer.subarray(0, blockLength);
        const nonce = randomBytes(OBJECT_NONCE_BYTES);
        const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
        cipher.setAAD(Buffer.from(`${digest}:${bytes}:${index}:${blockLength}`));
        hash.update(plain);
        writeAll(destination, nonce);
        writeAll(destination, cipher.update(plain));
        writeAll(destination, cipher.final());
        writeAll(destination, cipher.getAuthTag());
        offset += blockLength;
        index++;
      }
      if (hash.digest('hex') !== digest || statSync(sourcePath).size !== bytes) throw new Error('object_source_changed');
      fsyncSync(destination);
    } catch (error) {
      closeSync(destination);
      closeSync(source);
      rmSync(temp, { force: true });
      throw error;
    }
    closeSync(destination);
    closeSync(source);
    renameSync(temp, target);
  }

  readExistingObject(file, digest, bytes) {
    const encrypted = readFileSync(file);
    try {
      if (encrypted.length < 28) throw new Error('invalid encrypted object');
      if (encrypted.subarray(0, STREAM_OBJECT_MAGIC.length).equals(STREAM_OBJECT_MAGIC)) {
        this.decryptStreamObject(encrypted, digest, bytes);
        return;
      }
      const streamed = encrypted.subarray(0, STREAM_OBJECT_V2_MAGIC.length).equals(STREAM_OBJECT_V2_MAGIC);
      const nonceOffset = streamed ? STREAM_OBJECT_V2_MAGIC.length : 0;
      const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.subarray(nonceOffset, nonceOffset + 12));
      decipher.setAAD(Buffer.from(`${digest}:${bytes}`));
      decipher.setAuthTag(streamed ? encrypted.subarray(-16) : encrypted.subarray(12, 28));
      const ciphertext = streamed ? encrypted.subarray(nonceOffset + 12, -16) : encrypted.subarray(28);
      const archive = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      if (archive.length !== bytes || sha256Hex(archive) !== digest) throw new Error('object integrity check failed');
    } catch (cause) {
      throw Object.assign(new Error('encrypted_object_corrupt', { cause }), { code: 'encrypted_object_corrupt' });
    }
  }

  verifyEncryptedObjectFile(file, digest, bytes) {
    const descriptor = openSync(file, 'r');
    try {
      const size = statSync(file).size;
      const readRange = (position, length) => {
        const value = Buffer.alloc(length);
        let offset = 0;
        while (offset < length) {
          const count = readSync(descriptor, value, offset, length - offset, position + offset);
          if (!count) throw new Error('invalid encrypted object');
          offset += count;
        }
        return value;
      };
      const header = readRange(0, OBJECT_HEADER_BYTES);
      if (!header.subarray(0, STREAM_OBJECT_MAGIC.length).equals(STREAM_OBJECT_MAGIC)) {
        this.readExistingObject(file, digest, bytes);
        return;
      }
      const blockBytes = header.readUInt32BE(8);
      const declaredBytes = Number(header.readBigUInt64BE(12));
      if (blockBytes !== CHUNK_BYTES || declaredBytes !== bytes) throw new Error('invalid encrypted object');
      const blockCount = Math.ceil(bytes / blockBytes);
      if (size !== OBJECT_HEADER_BYTES + bytes + blockCount * (OBJECT_NONCE_BYTES + OBJECT_TAG_BYTES)) {
        throw new Error('invalid encrypted object');
      }
      const hash = createHash('sha256');
      let position = OBJECT_HEADER_BYTES;
      let total = 0;
      for (let index = 0; index < blockCount; index++) {
        const blockLength = Math.min(blockBytes, bytes - total);
        const nonce = readRange(position, OBJECT_NONCE_BYTES);
        position += OBJECT_NONCE_BYTES;
        const ciphertext = readRange(position, blockLength);
        position += blockLength;
        const tag = readRange(position, OBJECT_TAG_BYTES);
        position += OBJECT_TAG_BYTES;
        const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
        decipher.setAAD(Buffer.from(`${digest}:${bytes}:${index}:${blockLength}`));
        decipher.setAuthTag(tag);
        hash.update(decipher.update(ciphertext));
        hash.update(decipher.final());
        total += blockLength;
      }
      if (total !== bytes || hash.digest('hex') !== digest) throw new Error('object integrity check failed');
    } finally { closeSync(descriptor); }
  }
}

export { sameToken };
