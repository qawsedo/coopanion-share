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
