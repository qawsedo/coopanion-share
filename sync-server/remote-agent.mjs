import { createHash, randomUUID } from 'node:crypto';
import { auditSummary, grantExpiresAt, parseGrantChoice, parseRemoteRequest } from '../app/sync/remote-agent-protocol.cjs';

function digest(value) { return createHash('sha256').update(value).digest('hex'); }

export class RemoteAgent {
  constructor({ store }) {
    this.store = store;
    this.db = store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS remote_requests (
        request_id TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), target_device_id TEXT NOT NULL REFERENCES devices(id),
        capability TEXT NOT NULL, summary TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL,
        created_at TEXT NOT NULL, expires_at TEXT NOT NULL, completed_at TEXT, PRIMARY KEY(account_id, request_id)
      );
      CREATE TABLE IF NOT EXISTS remote_grants (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT NOT NULL REFERENCES devices(id),
        capability TEXT NOT NULL, mode TEXT NOT NULL, expires_at TEXT, request_id TEXT NOT NULL, grant_hash TEXT NOT NULL,
        created_at TEXT NOT NULL, revoked_at TEXT, used_at TEXT
      );
      CREATE INDEX IF NOT EXISTS remote_grants_active ON remote_grants(account_id, device_id, capability, revoked_at, expires_at);
      CREATE TABLE IF NOT EXISTS remote_device_presence (
        device_id TEXT PRIMARY KEY REFERENCES devices(id), account_id TEXT NOT NULL REFERENCES accounts(id), last_seen_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS remote_audit (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), device_id TEXT, request_id TEXT NOT NULL,
        action TEXT NOT NULL, capability TEXT, summary TEXT, media_payload TEXT, created_at TEXT NOT NULL
      );
    `);
  }

  createRequest({ accountId, targetDeviceId, request, now = Date.now() }) {
    const parsed = parseRemoteRequest(request);
    const device = this.db.prepare('SELECT id FROM devices WHERE id = ? AND account_id = ? AND revoked_at IS NULL').get(targetDeviceId, accountId);
    if (!device) return { kind: 'device-not-found' };
    const expiresAt = new Date(now + 10 * 60_000).toISOString();
    const createdAt = new Date(now).toISOString();
    try {
      this.db.prepare(`INSERT INTO remote_requests (request_id, account_id, target_device_id, capability, summary, payload_json, status, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`).run(parsed.requestId, accountId, targetDeviceId, parsed.capability, parsed.summary, JSON.stringify(parsed.payload), createdAt, expiresAt);
    } catch (error) {
      if (String(error?.message ?? error).includes('UNIQUE')) return { kind: 'duplicate', request: this.readRequest(accountId, parsed.requestId) };
      throw error;
    }
    this.audit({ accountId, deviceId: targetDeviceId, requestId: parsed.requestId, action: 'requested', capability: parsed.capability, summary: parsed.summary, now });
    return this.readRequest(accountId, parsed.requestId);
  }

  readRequest(accountId, requestId) {
    const row = this.db.prepare(`SELECT request_id AS requestId, target_device_id AS targetDeviceId, capability, summary, status,
      created_at AS createdAt, expires_at AS expiresAt, completed_at AS completedAt FROM remote_requests WHERE account_id = ? AND request_id = ?`).get(accountId, requestId);
    return row ?? null;
  }

  deviceRequests({ accountId, deviceId, now = Date.now() }) {
    const device = this.db.prepare('SELECT id FROM devices WHERE id = ? AND account_id = ? AND revoked_at IS NULL').get(deviceId, accountId);
    if (!device) return [];
    const lastSeenAt = new Date(now).toISOString();
    this.db.prepare(`INSERT INTO remote_device_presence (device_id, account_id, last_seen_at) VALUES (?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET account_id = excluded.account_id, last_seen_at = excluded.last_seen_at`).run(deviceId, accountId, lastSeenAt);
    this.db.prepare(`UPDATE remote_requests SET status = 'expired', completed_at = ? WHERE target_device_id = ?
      AND status = 'pending' AND expires_at <= ?`).run(lastSeenAt, deviceId, lastSeenAt);
    return this.db.prepare(`SELECT request_id AS requestId, target_device_id AS targetDeviceId, capability, summary,
      payload_json AS payloadJson, status, created_at AS createdAt, expires_at AS expiresAt
      FROM remote_requests WHERE account_id = ? AND target_device_id = ? AND status = 'pending'
      ORDER BY created_at, request_id`).all(accountId, deviceId).map(row => ({ ...row, payload: JSON.parse(row.payloadJson), payloadJson: undefined }));
  }

  devices({ accountId, now = Date.now() }) {
    const cutoff = new Date(now - 60_000).toISOString();
    return this.db.prepare(`SELECT d.id, d.label, d.created_at AS createdAt, d.revoked_at AS revokedAt,
      p.last_seen_at AS lastSeenAt FROM devices d LEFT JOIN remote_device_presence p ON p.device_id = d.id
      WHERE d.account_id = ? ORDER BY d.created_at, d.id`).all(accountId)
      .map(device => ({ ...device, online: !device.revokedAt && !!device.lastSeenAt && device.lastSeenAt >= cutoff }));
  }

  listAudit({ accountId, limit = 100 }) {
    return this.db.prepare(`SELECT a.id, a.device_id AS deviceId, d.label AS deviceName, a.request_id AS requestId,
      a.action, a.capability, a.summary, a.created_at AS createdAt FROM remote_audit a
      LEFT JOIN devices d ON d.id = a.device_id WHERE a.account_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT ?`).all(accountId, limit);
  }

  respond({ accountId, deviceId, requestId, decision, now = Date.now() }) {
    const request = this.db.prepare('SELECT * FROM remote_requests WHERE account_id = ? AND request_id = ?').get(accountId, requestId);
    if (!request || request.target_device_id !== deviceId) return { kind: 'forbidden' };
    if (request.status !== 'pending') return { kind: 'closed', request: this.readRequest(accountId, requestId) };
    if (Date.parse(request.expires_at) <= now) {
      this.db.prepare('UPDATE remote_requests SET status = \'expired\', completed_at = ? WHERE account_id = ? AND request_id = ?').run(new Date(now).toISOString(), accountId, requestId);
      return { kind: 'expired' };
    }
    const choice = parseGrantChoice(decision);
    const completedAt = new Date(now).toISOString();
    const id = randomUUID();
    const expiresAt = grantExpiresAt(choice, now);
    this.db.prepare(`INSERT INTO remote_grants (id, account_id, device_id, capability, mode, expires_at, request_id, grant_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, accountId, deviceId, request.capability, choice.mode, expiresAt, requestId, digest(`${id}:${accountId}:${deviceId}`), completedAt);
    this.db.prepare('UPDATE remote_requests SET status = \'granted\', completed_at = ? WHERE account_id = ? AND request_id = ?').run(completedAt, accountId, requestId);
    this.audit({ accountId, deviceId, requestId, action: 'granted', capability: request.capability, summary: request.summary, now });
    return { kind: 'granted', request: this.readRequest(accountId, requestId), grant: { id, capability: request.capability, mode: choice.mode, expiresAt } };
  }

  cancel({ accountId, requestId, now = Date.now() }) {
    const changed = this.db.prepare(`UPDATE remote_requests SET status = 'cancelled', completed_at = ?
      WHERE account_id = ? AND request_id = ? AND status = 'pending'`).run(new Date(now).toISOString(), accountId, requestId).changes > 0;
    if (changed) this.audit({ accountId, requestId, action: 'cancelled', now });
    return changed;
  }

  activeGrants({ accountId, deviceId = null, capability = null, now = Date.now() }) {
    const rows = this.db.prepare(`SELECT id, device_id AS deviceId, capability, mode, expires_at AS expiresAt, created_at AS createdAt
      FROM remote_grants WHERE account_id = ? AND revoked_at IS NULL AND used_at IS NULL
      AND (? IS NULL OR device_id = ?) AND (? IS NULL OR capability = ?)
      AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC`).all(accountId, deviceId, deviceId, capability, capability, new Date(now).toISOString());
    return rows;
  }

  consumeGrant({ accountId, grantId, now = Date.now() }) {
    return this.db.prepare(`UPDATE remote_grants SET used_at = ? WHERE id = ? AND account_id = ? AND mode = 'once'
      AND revoked_at IS NULL AND used_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`).run(new Date(now).toISOString(), grantId, accountId, new Date(now).toISOString()).changes > 0;
  }

  revoke({ accountId, grantId, now = Date.now() }) {
    return this.db.prepare(`UPDATE remote_grants SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL`).run(new Date(now).toISOString(), grantId, accountId).changes > 0;
  }

  audit({ accountId, deviceId = null, requestId, action, capability = null, summary = null, now = Date.now() }) {
    this.db.prepare(`INSERT INTO remote_audit (id, account_id, device_id, request_id, action, capability, summary, media_payload, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`).run(randomUUID(), accountId, deviceId, requestId, action, capability, summary, new Date(now).toISOString());
  }
}

export function createRemoteAgent(options) { return new RemoteAgent(options); }
