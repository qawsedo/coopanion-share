/// <reference lib="dom" />
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { backupsPage } from '../console/features/backups.ts';

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); document.cookie = 'coopanion_sync_csrf=; Max-Age=0'; });

it('saves validated schedule settings and triggers a manual backup through the session API', async () => {
  document.cookie = `coopanion_sync_csrf=${'c'.repeat(40)}`;
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    const body = path.endsWith('/run') ? { backup: { backupId: 'backup-12345678' } }
      : path.endsWith('/settings') ? { settings: { enabled: true, timezone: 'Asia/Shanghai', hour: 3, minute: 0, retentionDays: 30 } }
        : { settings: { enabled: true, timezone: 'Asia/Shanghai', hour: 3, minute: 0, retentionDays: 30 }, backups: [], jobs: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  const root = document.createElement('main'); document.body.append(root);
  const controller = new AbortController();
  await backupsPage.mount({ root, signal: controller.signal } as any);
  root.querySelector<HTMLButtonElement>('button')?.click();
  await vi.waitFor(() => expect(calls.some(call => call.path.endsWith('/settings'))).toBe(true));
  await vi.waitFor(() => expect(root.textContent).toContain('Settings saved'));
  const run = Array.from(root.querySelectorAll('button')).find(button => button.textContent === 'Back up now');
  run?.click();
  await vi.waitFor(() => expect(calls.some(call => call.path.endsWith('/run'))).toBe(true));
  expect(calls.find(call => call.path.endsWith('/settings'))?.init?.method).toBe('PUT');
  expect(calls.find(call => call.path.endsWith('/settings'))?.init?.headers).toMatchObject({ 'x-csrf-token': 'c'.repeat(40) });
  await vi.waitFor(() => expect(root.textContent).toContain('Backup completed'));
  controller.abort();
});

it('shows local verification, remote upload state, failed jobs, and server migration requirements', async () => {
  const data = {
    settings: { enabled: true, timezone: 'Asia/Shanghai', hour: 3, minute: 0, retentionDays: 30, nextRunAt: '2026-12-07T03:00:00Z' },
    backups: [{ backupId: 'backup-20261206', createdAt: '2026-12-06T03:00:00Z', bytes: 2400, fileCount: 8, verifiedAt: '2026-12-06T03:01:00Z', remoteStatus: 'failed', remoteError: 'upload unavailable' }],
    jobs: [{ id: 'job-failed-1234', trigger: 'scheduled', status: 'failed', attempts: 3, createdAt: '2026-12-06T03:00:00Z', nextAttemptAt: null, error: 'upload unavailable' }],
  };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })));
  const root = document.createElement('main'); document.body.append(root);
  const controller = new AbortController();
  await backupsPage.mount({ root, signal: controller.signal } as any);
  await vi.waitFor(() => expect(root.textContent).toContain('backup-20261206'));

  expect(root.textContent).toContain('Verified');
  expect(root.textContent).toContain('Remote upload failed');
  expect(root.textContent).toContain('Retry');
  expect(root.textContent).toContain('another server');
  expect(root.textContent).toContain('SYNC_ENCRYPTION_KEY');
  controller.abort();
});
