import { afterEach, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { SyncStore } = require('../sync-server/store.mjs') as any;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('persists backup defaults, settings, job retry state and verified backup records', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-registry-')); roots.push(root);
  const store = new SyncStore({ dataDir: root, encryptionKey: Buffer.alloc(32, 5) });
  expect(store.backupSettings()).toMatchObject({ enabled: true, timezone: 'Asia/Shanghai', hour: 3, minute: 0, retentionDays: 30 });
  store.updateBackupSettings({ enabled: false, timezone: 'Asia/Tokyo', hour: 4, minute: 30, retentionDays: 60 });
  expect(store.backupSettings()).toMatchObject({ enabled: false, timezone: 'Asia/Tokyo', hour: 4, minute: 30, retentionDays: 60 });
  store.createBackupJob({ id: 'job-12345678', trigger: 'manual', startedAt: '2026-12-01T00:00:00.000Z' });
  store.finishBackupJob('job-12345678', { status: 'failed', attempts: 1, error: 'disk unavailable', nextAttemptAt: '2026-12-01T00:01:00.000Z' });
  expect(store.dueBackupRetries('2026-12-01T00:02:00.000Z')).toMatchObject([{ id: 'job-12345678', attempts: 1 }]);
  store.recordBackup({ backupId: 'backup-12345678', createdAt: '2026-12-01T00:00:00.000Z', keyId: 'key-1', bytes: 12, fileCount: 2 });
  store.markBackupVerified('backup-12345678', '2026-12-01T00:03:00.000Z');
  expect(store.listBackups()).toMatchObject([{ backupId: 'backup-12345678', verifiedAt: '2026-12-01T00:03:00.000Z' }]);
  store.close();
});
