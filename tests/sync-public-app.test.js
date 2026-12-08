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

it('opens an authenticated data browser with on-demand previews', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'https://sync.example.test/', runScripts: 'outside-only',
  });
  windows.push(dom);
  Object.defineProperty(dom.window.navigator, 'language', { value: 'en' });
  const requests = [];
  dom.window.fetch = async (path, init = {}) => {
    requests.push(String(path));
    const body = String(path).includes('/auth/session') ? { authenticated: true, csrfToken: 'fixture' }
      : String(path).includes('/auth/devices') ? { devices: [{ id: 'device-1', label: 'desktop', status: 'authorized', createdAt: '2026-12-01T00:00:00Z' }] }
        : String(path).includes('/auth/data/history') ? { events: [{ eventId: '00000000-0000-4000-8000-000000000001', kind: 'incremental', status: 'success',
          startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:00:01.000Z', deviceName: 'desktop', errorCode: 'sync_offline', counts: { uploaded: 1 },
          items: [{ itemIndex: 0, objectId: 'memory/example', objectType: 'memory', direction: 'upload', status: 'uploaded' }] }], cursor: null, hasMore: false }
          : String(path).includes('/auth/data/snapshots') ? { snapshots: [], entries: [], cursor: null, hasMore: false }
            : { snapshots: [], latestRevision: null, conflicts: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  dom.window.eval(source);
  await new Promise(resolve => setTimeout(resolve, 0));
  const nav = [...dom.window.document.querySelectorAll('.nav button')].find(button => button.textContent === 'Data');
  expect(nav).toBeTruthy();
  nav.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(dom.window.document.querySelector('h1').textContent).toBe('Data');
  expect(requests.some(path => path.startsWith('/api/v1/auth/data/history'))).toBe(true);
  expect(dom.window.document.querySelector('.data-event').textContent).toContain('2026-12-06 09:00:01 UTC+8');
  expect(dom.window.document.querySelector('.data-event').textContent).toContain('sync_offline');
  expect(dom.window.document.querySelector('.data-event').textContent).toContain('Uploaded: 1');
  const dates = dom.window.document.querySelectorAll('input[type="datetime-local"]');
  dates[0].value = '2026-12-06T09:00';
  dates[1].value = '2026-12-07T00:00';
  [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Search').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  const query = new URL(requests.filter(path => path.includes('/data/history')).at(-1), 'https://sync.example.test').searchParams;
  expect(query.get('from')).toBe('2026-12-06T01:00:00.000Z');
  expect(query.get('to')).toBe('2026-12-06T16:00:00.000Z');
  expect(source).not.toMatch(/innerHTML\s*=/u);
});

it('keeps the data navigation label present in every supported locale', async () => {
  const locales = ['zh-CN', 'en-US', 'zh-TW', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-419', 'pt-BR', 'it-IT', 'ru-RU'];
  for (const language of locales) {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'https://sync.example.test/', runScripts: 'outside-only',
    });
    windows.push(dom);
    Object.defineProperty(dom.window.navigator, 'language', { value: language });
    dom.window.fetch = async path => {
      const body = String(path).includes('/auth/session') ? { authenticated: true, csrfToken: 'fixture' }
        : String(path).includes('/auth/devices') ? { devices: [] }
          : String(path).includes('/admin/snapshots') ? { snapshots: [], latestRevision: null }
            : { conflicts: [] };
      return { ok: true, status: 200, json: async () => body };
    };
    dom.window.eval(source);
    await new Promise(resolve => setTimeout(resolve, 0));
    const label = [...dom.window.document.querySelectorAll('.nav button')].find(button => button.dataset.view === 'data')?.textContent;
    expect(label).toBeTruthy();
    expect(label).not.toBe('undefined');
  }
});

it('shows the installed extension inventory as a read-only portal page', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: 'https://sync.example.test/', runScripts: 'outside-only' });
  windows.push(dom); Object.defineProperty(dom.window.navigator, 'language', { value: 'zh-CN' });
  dom.window.fetch = async path => {
    const body = String(path).includes('/auth/session') ? { authenticated: true, csrfToken: 'fixture' }
      : String(path).includes('/auth/devices') ? { devices: [] }
        : String(path).includes('/admin/snapshots') ? { snapshots: [], latestRevision: null }
      : String(path).includes('/extensions/inventory') ? { extensions: [{ name: 'fixture-gallery', version: '1.2.0', kind: 'world', deviceName: 'desktop one', installedState: 'installed' }] }
        : String(path).includes('/extensions/data') ? { objects: [{ objectId: 'extension/fixture-gallery/scope-abc/items.json', version: 1, deviceName: 'desktop one', preview: { content: '{"items":[]}' } }] }
            : { conflicts: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  dom.window.eval(source); await new Promise(resolve => setTimeout(resolve, 0));
  const nav = [...dom.window.document.querySelectorAll('nav button')].find(button => button.textContent === '已安装扩展');
  expect(nav).toBeTruthy(); nav.click(); await new Promise(resolve => setTimeout(resolve, 0));
  expect(dom.window.document.querySelector('.content').textContent).toContain('fixture-gallery');
  expect(dom.window.document.querySelector('.content').textContent).toContain('desktop one');
  expect(dom.window.document.querySelector('.content').textContent).toContain('共享扩展数据');
  expect(dom.window.document.querySelector('.content').textContent).toContain('{"items":[]}');
  expect([...dom.window.document.querySelectorAll('.content button')].map(button => button.textContent)).not.toContain('安装');
});
