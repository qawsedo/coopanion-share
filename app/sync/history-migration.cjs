'use strict';
const { existsSync, mkdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { createSyncHistoryStore } = require('./history-store.cjs');
const { canonicalJson } = require('./protocol.cjs');

function migrateLegacyHistory({ filePath, directory, safeStorage }) {
  if (!existsSync(filePath)) return null;
  if (!safeStorage.isEncryptionAvailable()) throw new Error('sync_encryption_unavailable');
  mkdirSync(directory, { recursive: true });
  const backupFile = join(directory, 'history-v1.backup.bin');
  const file = join(directory, 'legacy.bin');
  const publish = (target, bytes) => {
    const temporary = `${target}.${randomUUID()}.tmp`; const fd = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(fd, bytes); fsyncSync(fd); }
    finally { closeSync(fd); }
    try { renameSync(temporary, target); }
    finally { if (existsSync(temporary)) unlinkSync(temporary); }
  };
  // Keep the original queue for v1 acknowledgments; this snapshot preserves its original coverage.
  if (!existsSync(backupFile)) {
    createSyncHistoryStore({ filePath, safeStorage }).pending(500);
    publish(backupFile, readFileSync(filePath));
  }
  const events = createSyncHistoryStore({ filePath: backupFile, safeStorage }).pending(500);
  const value = { protocolVersion: 2, records: events.map(event => ({ format: 'legacy', event })) };
  if (existsSync(file)) {
    let saved;
    try { saved = JSON.parse(safeStorage.decryptString(readFileSync(file))); }
    catch { throw new Error('sync_history_migration_corrupt'); }
    if (canonicalJson(saved) !== canonicalJson(value)) throw new Error('sync_history_migration_corrupt');
  } else publish(file, safeStorage.encryptString(JSON.stringify(value)));
  return { file, backupFile };
}

module.exports = { migrateLegacyHistory };
