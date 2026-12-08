/** Application receipts refer to accepted account changes and persist across Core restarts. */
export function createExtensionReceipts({ store, fileObjects }) {
  const { db } = store;
  db.exec(`CREATE TABLE IF NOT EXISTS extension_apply_receipts (
    account_id TEXT NOT NULL, target_id TEXT NOT NULL, object_id TEXT NOT NULL, version INTEGER NOT NULL,
    status TEXT NOT NULL, reason TEXT, applied_at TEXT, sequence INTEGER NOT NULL REFERENCES account_changes(sequence),
    PRIMARY KEY(account_id,target_id,object_id,version))`);
  const changeFor = ({ accountId, objectId, version }) => {
    const row = db.prepare(`SELECT c.sequence, c.object_key AS objectKey, c.payload_sha256 AS payloadDigest,
      c.payload_bytes AS payloadBytes FROM account_changes c
      WHERE c.account_id=? AND c.object_id=? AND c.version=? AND c.object_type='extension-data' AND c.conflict=0`).get(accountId, objectId, version);
    if (!row) throw Object.assign(new Error('accepted_extension_version_required'), { status: 409, code: 'accepted_extension_version_required' });
    return { sequence: row.sequence, objectId, objectType: 'extension-data', version, payload: store.readAccountChangePayload(row) };
  };
  return Object.freeze({
    changeFor,
    status({ accountId, targetId, objectId, version }) {
      return db.prepare(`SELECT status, reason, applied_at AS appliedAt FROM extension_apply_receipts
        WHERE account_id=? AND target_id=? AND object_id=? AND version=?`).get(accountId, targetId, objectId, version) ?? null;
    },
    record(value) {
      if (!['pending', 'applied', 'unsupported', 'failed'].includes(value.status)
        || value.reason != null && !/^[a-z0-9_-]{1,80}$/u.test(value.reason)) throw Object.assign(new Error('invalid_apply_receipt'), { status: 400, code: 'invalid_apply_receipt' });
      const change = changeFor(value);
      const appliedAt = value.status === 'applied' ? new Date().toISOString() : null;
      db.prepare(`INSERT INTO extension_apply_receipts(account_id,target_id,object_id,version,status,reason,applied_at,sequence)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account_id,target_id,object_id,version) DO UPDATE SET
        status=excluded.status,reason=excluded.reason,applied_at=excluded.applied_at`).run(value.accountId, value.targetId,
        value.objectId, value.version, value.status, value.reason ?? null, appliedAt, change.sequence);
      return { ...value, appliedAt };
    },
    pending() {
      return db.prepare(`SELECT account_id AS accountId,target_id AS targetId,object_id AS objectId,version,status,reason
        FROM extension_apply_receipts WHERE status!='applied'`).all().map(item => ({ ...item, change: changeFor(item) }));
    },
    readObject({ accountId, sha256, bytes }) {
      const info = fileObjects.objectInfo({ accountId, sha256 });
      if (info.bytes !== bytes) throw Object.assign(new Error('object_integrity_failed'), { code: 'object_integrity_failed' });
      return bytes ? fileObjects.readRange({ accountId, sha256, start: 0, end: bytes - 1 }).bytes : Buffer.alloc(0);
    },
  });
}
