// Owner: sync-server/backup-store.mjs and sync-server/process-lock.mjs.
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { createBackupStore } from './backup-store.mjs';
import { acquireDataLock } from './process-lock.mjs';

function readKey(value) {
  if (typeof value !== 'string') throw new Error('missing encryption key');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) throw new Error('invalid encryption key');
  return key;
}

const backupId = process.argv[2];
if (typeof backupId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/u.test(backupId)) throw new Error('usage: node restore-backup.mjs <backup-id>');
const dataDir = resolve(process.env.SYNC_DATA_DIR ?? './data');
const backupRoot = resolve(process.env.SYNC_BACKUP_DIR ?? './backups');
const backupRoots = {
  'core-data': resolve(process.env.SYNC_CORE_DATA_DIR ?? './core-data'),
  'shared-extensions': resolve(process.env.SYNC_EXTENSIONS_DIR ?? './extensions'),
  downloads: resolve(process.env.SYNC_DOWNLOADS_DIR ?? './downloads'),
};
const encryptionKey = readKey(process.env.SYNC_ENCRYPTION_KEY);
const keyId = createHash('sha256').update(encryptionKey).digest('hex').slice(0, 16);
const lock = acquireDataLock(dataDir);
try {
  const backupStore = createBackupStore({ dataDir, backupRoot, keyId, encryptionKey, extraSources: backupRoots, restoreTargets: backupRoots });
  const result = backupStore.restore(backupId, { stopped: true });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  lock.release();
}
