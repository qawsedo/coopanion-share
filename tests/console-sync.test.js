import { afterEach, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { syncPage } from '../console/features/sync.ts';
import { createConsoleUi } from '../console/base/ui/index.ts';

const windows = [];
afterEach(() => {
  for (const dom of windows.splice(0)) dom.window.close();
});

it('keeps a pending device out of the connected state and exposes retry', async () => {
  const dom = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  let pending = true;
  const bridge = {
    status: async () => pending
      ? { connected: false, pending: true, serverUrl: 'https://sync.example.test', deviceId: 'fixture-device', deviceName: 'fixture desktop', baseRevision: null, needsRestore: false, lastSyncedAt: null }
      : { connected: true, pending: false, serverUrl: 'https://sync.example.test', deviceId: 'fixture-device', deviceName: 'fixture desktop', baseRevision: null, needsRestore: false, lastSyncedAt: null },
    retryConnection: async () => { pending = false; return bridge.status(); },
    cancelPendingConnection: async () => { pending = false; },
  };
  Object.assign(dom.window, { coopanionSync: bridge });
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set: () => {} },
    overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });

  await vi.waitFor(() => expect(root.textContent).toContain('等待服务器验证'));
  expect(root.querySelector('form')).toBeNull();
  const retry = [...root.querySelectorAll('button')].find(button => button.textContent === '重试验证');
  expect(retry).toBeTruthy();
  retry.click();
  await vi.waitFor(() => expect(root.textContent).toContain('已连接'));
  expect(root.querySelector('form')).toBeNull();
});

it('replaces the pairing form with retry controls after device verification fails', async () => {
  const dom = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  let pending = false;
  const bridge = {
    status: async () => pending
      ? { connected: false, pending: true, serverUrl: 'https://sync.example.test', deviceId: 'fixture-device', deviceName: 'fixture desktop', baseRevision: null, needsRestore: false, lastSyncedAt: null }
      : { connected: false, pending: false, serverUrl: null, deviceId: null, deviceName: null, baseRevision: null, needsRestore: false, lastSyncedAt: null },
    connect: async () => { pending = true; throw Object.assign(new Error('unauthorized'), { stage: 'device-verification', status: 401 }); },
    retryConnection: async () => bridge.status(),
    cancelPendingConnection: async () => { pending = false; },
  };
  Object.assign(dom.window, { coopanionSync: bridge });
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set: () => {} },
    overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect(root.querySelector('form')).not.toBeNull());
  const inputs = [...root.querySelectorAll('form input')];
  inputs[0].value = 'https://sync.example.test';
  inputs[1].value = '001122334455';
  inputs[2].value = 'fixture desktop';
  root.querySelector('form button').click();

  await vi.waitFor(() => expect(root.querySelector('form')).toBeNull());
  expect(root.textContent).toContain('设备验证失败');
  expect([...root.querySelectorAll('button')].some(button => button.textContent === '重试验证')).toBe(true);
});

it('loads account sync history and opens a single item preview on selection', async () => {
  const dom = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  const event = { eventId: '00000000-0000-4000-8000-000000000201', kind: 'incremental', status: 'success',
    startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:00:01.000Z', deviceName: 'fixture desktop',
    counts: { uploaded: 1 }, items: [{ itemIndex: 0, objectId: 'memory/example', objectType: 'memory', direction: 'upload', version: 1, status: 'uploaded' }] };
  const previewHistory = vi.fn(async () => ({ content: { text: 'preview value' }, redacted: true }));
  const bridge = {
    status: async () => ({ connected: true, pending: false, serverUrl: 'https://sync.example.test', deviceId: 'fixture-device',
      deviceName: 'fixture desktop', baseRevision: null, needsRestore: false, lastSyncedAt: null }),
    listHistory: async () => ({ events: [event], cursor: null, hasMore: false }),
    listSnapshots: async () => ({ snapshots: [], cursor: null, hasMore: false }),
    listSnapshotEntries: async () => ({ entries: [], cursor: null, hasMore: false }),
    previewHistory,
    downloadHistory: async () => ({ path: 'fixture.bin' }),
    syncNow: async () => ({}), checkRemote: async () => ({}), publish: async () => ({}), restore: async () => ({}), disconnect: async () => {},
  };
  Object.assign(dom.window, { coopanionSync: bridge });
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set: () => {} },
    overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect(root.textContent).toContain('同步历史'));
  expect(previewHistory).not.toHaveBeenCalled();
  const row = [...root.querySelectorAll('button')].find(button => button.textContent?.includes('memory/example'));
  expect(row).toBeTruthy();
  row.click();
  await vi.waitFor(() => expect(previewHistory).toHaveBeenCalledWith({ kind: 'change', eventId: event.eventId, itemIndex: 0 }, { reveal: false }));
  expect(root.textContent).toContain('preview value');
});
