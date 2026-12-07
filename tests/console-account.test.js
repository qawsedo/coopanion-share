import { afterEach, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { accountPage } from '../console/features/account.ts';
import { createConsoleUi } from '../console/base/ui/index.ts';
import { LANGUAGE } from '../console/base/language.ts';

const windows = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dom of windows.splice(0)) dom.window.close();
});

it('renders pending, authorized and revoked devices with their last authenticated time', async () => {
  const dom = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  const ui = createConsoleUi({
    memo: { get: (_key, fallback) => fallback, set: () => {} },
    overlayHost: dom.window.document.body,
    signal: controller.signal,
    doc: dom.window.document,
  });
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ devices: [
    { id: 'device-pending', label: 'new desktop', createdAt: '2026-12-01T00:00:00.000Z', revokedAt: null, status: 'pending', lastAuthenticatedAt: null },
    { id: 'device-authorized', label: 'desktop', createdAt: '2026-12-01T00:00:00.000Z', revokedAt: null, status: 'authorized', lastAuthenticatedAt: '2026-12-02T12:30:00.000Z' },
    { id: 'device-revoked', label: 'old desktop', createdAt: '2026-12-01T00:00:00.000Z', revokedAt: '2026-12-02T00:00:00.000Z', status: 'revoked', lastAuthenticatedAt: null },
  ] }), { status: 200, headers: { 'content-type': 'application/json' } }));

  accountPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect(root.querySelector('tbody')).not.toBeNull());

  const table = root.querySelector('.account-device-table');
  const rows = [...table.querySelectorAll('tbody tr')];
  const headers = [...table.querySelectorAll('th')].map(cell => cell.textContent);
  const labels = LANGUAGE === 'zh' ? ['状态', '最近认证'] : LANGUAGE === 'zh-Hant' ? ['狀態', '最近驗證'] : ['Status', 'Last authenticated'];
  const statusColumn = headers.indexOf(labels[0]);
  const authenticatedColumn = headers.indexOf(labels[1]);
  expect(statusColumn).toBeGreaterThanOrEqual(0);
  expect(authenticatedColumn).toBeGreaterThanOrEqual(0);
  expect(rows).toHaveLength(3);
  expect(rows.map(row => row.children[1].textContent)).toEqual(['device-pending', 'device-authorized', 'device-revoked']);
  expect(new Set(rows.map(row => row.children[statusColumn].textContent)).size).toBe(3);
  expect(rows[1].children[authenticatedColumn].textContent).toBe(new Date('2026-12-02T12:30:00.000Z').toLocaleString());
  expect(rows[0].querySelector('button')).toBeTruthy();
  expect(rows[1].querySelector('button')).toBeTruthy();
  expect(rows[2].querySelector('button')).toBeNull();
});
