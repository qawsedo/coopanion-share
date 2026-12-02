import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createBackupScheduler, nextBackupTime } = require('../sync-server/backup-scheduler.mjs') as any;

describe('backup scheduler', () => {
  it('schedules the next daily run at 03:00 in Asia/Shanghai', () => {
    expect(nextBackupTime(Date.parse('2026-12-01T18:00:00.000Z'), 'Asia/Shanghai')).toBe('2026-12-01T19:00:00.000Z');
    expect(nextBackupTime(Date.parse('2026-12-01T20:00:00.000Z'), 'Asia/Shanghai')).toBe('2026-12-02T19:00:00.000Z');
  });

  it('runs manual jobs and preserves the last successful backup on failure', async () => {
    const jobs: any[] = [];
    const records: any[] = [{ backupId: 'backup-previous', createdAt: '2026-11-30T19:00:00.000Z' }];
    let fail = true;
    const scheduler = createBackupScheduler({
      store: {
        settings: () => ({ enabled: true, timezone: 'Asia/Shanghai', retentionDays: 30 }),
        createJob: (job: any) => { jobs.push(job); return job; },
        finishJob: (jobId: string, result: any) => { Object.assign(jobs.find(job => job.id === jobId), result); },
        list: () => records,
        remove: () => {},
      },
      backups: {
        create: ({ backupId }: any) => { if (fail) throw new Error('disk unavailable'); const record = { backupId, createdAt: new Date().toISOString(), manifest: { keyId: 'key-1', files: [{ bytes: 12 }] } }; records.push(record); return record; },
        verify: () => ({ valid: true }),
        list: () => records,
        delete: () => {},
      },
      now: () => Date.parse('2026-12-01T20:00:00.000Z'),
    });
    await expect(scheduler.runNow()).rejects.toThrow('disk unavailable');
    expect(jobs[0]).toMatchObject({ status: 'failed', attempts: 1, error: 'disk unavailable', nextAttemptAt: '2026-12-01T20:01:00.000Z' });
    expect(records.map(record => record.backupId)).toEqual(['backup-previous']);
    fail = false;
    const result = await scheduler.runNow();
    expect(result.backupId).toMatch(/^backup-/u);
    expect(jobs[1]).toMatchObject({ status: 'succeeded', attempts: 1 });
  });

  it('keeps a local backup when S3 upload fails and records the remote failure', async () => {
    const jobs: any[] = [];
    const stored: any[] = [];
    const scheduler = createBackupScheduler({
      store: {
        settings: () => ({ enabled: false, retentionDays: 30 }),
        createJob: (job: any) => jobs.push(job),
        finishJob: (_id: string, result: any) => Object.assign(jobs[0], result),
        recordBackup: (record: any) => stored.push(record),
      },
      backups: { create: ({ backupId }: any) => ({ backupId, manifest: { keyId: 'key-1', files: [{ bytes: 8 }] } }), list: () => [], delete: () => {} },
      remote: { enabled: () => true, upload: async () => { throw new Error('s3_upload_failed:503'); } },
      now: () => Date.parse('2026-12-01T20:00:00.000Z'),
    });
    const backup = await scheduler.runNow();
    expect(backup.remoteStatus).toBe('failed');
    expect(stored).toMatchObject([{ bytes: 8, remoteStatus: 'failed' }]);
    expect(jobs[0]).toMatchObject({ status: 'succeeded', remoteStatus: 'failed', backupId: backup.backupId });
  });

  it('unrefs its timer and clears it on stop', () => {
    const scheduler = createBackupScheduler({ store: { settings: () => ({ enabled: false }) }, backups: {}, setTimer: () => ({ unref() { unrefCalled = true; } }), clearTimer: () => { cleared = true; } });
    let unrefCalled = false;
    let cleared = false;
    scheduler.start();
    scheduler.stop();
    expect(unrefCalled).toBe(true);
    expect(cleared).toBe(true);
  });
});
