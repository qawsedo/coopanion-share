import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../sync-server/public/app.js', import.meta.url), 'utf8');
const windows = [];

afterEach(() => {
  for (const dom of windows.splice(0)) dom.window.close();
});

it('shows pending pairing separately from authorized devices in the browser portal', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'https://sync.example.test/',
    runScripts: 'outside-only',
  });
  windows.push(dom);
  Object.defineProperty(dom.window.navigator, 'language', { value: 'zh-CN' });
  dom.window.fetch = async path => {
    const body = path === '/api/v1/auth/session'
      ? { authenticated: true, csrfToken: 'fixture' }
      : path === '/api/v1/auth/devices'
        ? { devices: [
          { id: 'pending-device', label: 'new desktop', createdAt: '2026-12-01T00:00:00.000Z', status: 'pending', revokedAt: null },
          { id: 'authorized-device', label: 'desktop', createdAt: '2026-12-01T00:00:00.000Z', status: 'authorized', revokedAt: null },
        ] }
        : path === '/api/v1/admin/snapshots'
          ? { snapshots: [], latestRevision: null }
          : { conflicts: [] };
    return { ok: true, status: 200, json: async () => body };
  };

  dom.window.eval(source);
  await new Promise(resolve => setTimeout(resolve, 0));

  const rows = [...dom.window.document.querySelector('.section tbody').querySelectorAll('tr')].map(row => row.textContent);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain('待验证');
  expect(rows[0]).not.toContain('可用');
  expect(rows[1]).toContain('已授权');
});
