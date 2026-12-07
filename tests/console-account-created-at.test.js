/// <reference lib="dom" />
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { LANGUAGE } from '../console/base/language.ts';
import { createConsoleUi } from '../console/base/ui/index.ts';
import { accountPage } from '../console/features/account.ts';

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('shows each connected device creation date and keeps revoked devices read-only', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path) => {
    if (path !== '/api/v1/auth/devices') throw new Error(`Unexpected request: ${path}`);
    return new Response(JSON.stringify({ devices: [
      { id: 'device-active', label: 'Office desktop', createdAt: '2026-12-05T00:00:00Z', revokedAt: null },
      { id: 'device-revoked', label: 'Old laptop', createdAt: '2026-11-20T00:00:00Z', revokedAt: '2026-12-01T00:00:00Z' },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));

  const controller = new AbortController();
  const root = document.createElement('main');
  const ui = createConsoleUi({ doc: document, overlayHost: document.body, signal: controller.signal, memo: { get: (_, fallback) => fallback, set() {} } });
  await accountPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect(root.textContent).toContain('Office desktop'));

  const rows = Array.from(root.querySelectorAll('tbody tr'));
  const activeRow = rows.find(row => row.textContent?.includes('device-active'));
  const revokedRow = rows.find(row => row.textContent?.includes('device-revoked'));
  expect(root.textContent).toContain('Office desktop');
  expect(root.textContent).toContain('device-active');
  expect(activeRow?.textContent).toContain(new Date('2026-12-05T00:00:00Z').toLocaleString(LANGUAGE));
  const authorized = LANGUAGE === 'zh-Hant' ? '已授權' : LANGUAGE === 'zh' ? '已授权' : 'Authorized';
  expect(activeRow?.textContent).toContain(authorized);
  expect(activeRow?.querySelector('button')?.textContent).toBe(LANGUAGE === 'zh' || LANGUAGE === 'zh-Hant' ? '撤销' : 'Revoke');
  expect(revokedRow?.textContent).toContain('device-revoked');
  expect(revokedRow?.textContent).toContain(LANGUAGE === 'zh' || LANGUAGE === 'zh-Hant' ? '已撤销' : 'Revoked');
  expect(revokedRow?.querySelector('button')).toBeNull();
  controller.abort();
});
