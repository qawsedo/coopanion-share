import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { syncPage } from '../console/features/sync.ts';
import { createConsoleUi } from '../console/base/ui/index.ts';

vi.hoisted(() => { vi.stubGlobal('navigator', { language: 'zh-CN' }); });
afterAll(() => { vi.unstubAllGlobals(); });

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
  const event = { eventId: '00000000-0000-4000-8000-000000000201', kind: 'incremental', status: 'failed', errorCode: 'sync_operation_in_progress',
    startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:00:01.000Z', deviceName: 'fixture desktop',
    counts: { uploaded: 1 }, items: [{ itemIndex: 0, objectId: 'memory/example', objectType: 'memory', direction: 'upload', version: 1, status: 'uploaded' }] };
  const previewHistory = vi.fn(async () => ({ content: { text: 'preview value' }, redacted: true }));
  const historyQueries = [];
  const bridge = {
    status: async () => ({ connected: true, pending: false, serverUrl: 'https://sync.example.test', deviceId: 'fixture-device',
      deviceName: 'fixture desktop', baseRevision: null, needsRestore: false, lastSyncedAt: '2026-12-06T01:00:02Z' }),
    listHistory: async query => { historyQueries.push(query); return { events: [event], cursor: null, hasMore: false }; },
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
  expect(root.textContent).toContain('2026-12-06 09:00:01 UTC+8');
  expect(root.textContent).toContain('2026-12-06 09:00:02 UTC+8');
  expect(root.textContent).toContain('sync_operation_in_progress');
  expect(root.textContent).toContain('已上传: 1');
  const dates = root.querySelectorAll('input[type="datetime-local"]');
  dates[0].value = '2026-12-06T09:00';
  dates[1].value = '2026-12-07T00:00';
  [...root.querySelectorAll('button')].find(button => button.textContent === '搜索').click();
  await vi.waitFor(() => expect(historyQueries.at(-1)).toMatchObject({ from: '2026-12-06T01:00:00.000Z', to: '2026-12-06T16:00:00.000Z' }));
  expect(previewHistory).not.toHaveBeenCalled();
  const row = [...root.querySelectorAll('button')].find(button => button.textContent?.includes('memory/example'));
  expect(row).toBeTruthy();
  row.click();
  await vi.waitFor(() => expect(previewHistory).toHaveBeenCalledWith({ kind: 'change', eventId: event.eventId, itemIndex: 0 }, { reveal: false }));
  expect(root.textContent).toContain('preview value');
});

it('disables immediate sync while the server snapshot requires restoration', async () => {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  dom.window.coopanionSync = { status: async () => ({ connected: true, needsRestore: true, deviceName: 'fixture desktop' }) };
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set() {} }, overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect(root.textContent).toContain('恢复服务器数据'));
  expect([...root.querySelectorAll('button')].find(button => button.textContent === '立即同步').disabled).toBe(true);
});

it('shows confirmed snapshot upload progress while publishing', async () => {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test/' }); windows.push(dom);
  const root = dom.window.document.querySelector('main'); const controller = new dom.window.AbortController();
  let resolvePublish;
  let progressReads = 0;
  const bridge = {
    status: async () => ({ connected: true, needsRestore: false, deviceName: 'fixture desktop', uploadProgress:
      ++progressReads === 1 ? null : { completedBytes: 2048, totalBytes: 4096, completedChunks: 1, totalChunks: 2 } }),
    publish: () => new Promise(resolve => { resolvePublish = resolve; }),
    extensionData: async () => [],
    listHistory: async () => ({ events: [], cursor: null, hasMore: false }),
    listSnapshots: async () => ({ snapshots: [], cursor: null, hasMore: false }),
    listSnapshotEntries: async () => ({ entries: [], cursor: null, hasMore: false }),
  };
  dom.window.coopanionSync = bridge;
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set() {} }, overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect([...root.querySelectorAll('button')].find(button => button.textContent === '同步到服务器')).toBeTruthy());
  [...root.querySelectorAll('button')].find(button => button.textContent === '同步到服务器').click();
  await vi.waitFor(() => expect(root.textContent).toContain('2,048 / 4,096 字节'));
  resolvePublish({ published: true, unchanged: false, snapshot: { revision: 'fixture-revision' } });
  await vi.waitFor(() => expect([...root.querySelectorAll('button')].find(button => button.textContent === '同步到服务器').disabled).toBe(false));
});

it('shows upload progress after confirming the snapshot plan', async () => {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test/' }); windows.push(dom);
  const root = dom.window.document.querySelector('main'); const controller = new dom.window.AbortController();
  let resolveExecution;
  let progressReads = 0;
  const bridge = {
    status: async () => ({ connected: true, needsRestore: false, deviceName: 'fixture desktop', uploadProgress:
      ++progressReads < 2 ? null : { completedBytes: 2048, totalBytes: 4096, completedChunks: 1, totalChunks: 2 } }),
    prepare: async () => ({ planId: 'fixture-plan', kind: 'snapshot-publish', createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(), totalBytes: 4096, items: [], excluded: [] }),
    execute: () => new Promise(resolve => { resolveExecution = resolve; }),
    cancelPlan: async () => {}, extensionData: async () => [],
    listHistory: async () => ({ events: [], cursor: null, hasMore: false }),
    listSnapshots: async () => ({ snapshots: [], cursor: null, hasMore: false }),
    listSnapshotEntries: async () => ({ entries: [], cursor: null, hasMore: false }),
  };
  dom.window.coopanionSync = bridge;
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set() {} }, overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect([...root.querySelectorAll('button')].find(button => button.textContent === '同步到服务器')).toBeTruthy());
  [...root.querySelectorAll('button')].find(button => button.textContent === '同步到服务器').click();
  await vi.waitFor(() => expect(root.querySelector('.sync-plan')).toBeTruthy());
  [...root.querySelectorAll('.sync-plan button')].find(button => button.textContent === '开始同步').click();
  await vi.waitFor(() => expect(root.textContent).toContain('2,048 / 4,096 字节'));
  resolveExecution({});
  await vi.waitFor(() => expect(root.querySelector('.sync-plan')).toBeNull());
});

it('shows discovered extension data and lets the desktop approve a complete scope', async () => {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test/' }); windows.push(dom);
  const root = dom.window.document.querySelector('main'); const controller = new dom.window.AbortController();
  let approved = false;
  const bridge = { status: async () => ({ connected: true, needsRestore: false, deviceName: 'fixture desktop' }),
    extensionData: async () => [{ extensionName: 'fixture-gallery', extensionVersion: '1.0.0', scopeId: 'a'.repeat(64), scanDigest: 'b'.repeat(64),
      rootKind: 'package', relativeRoot: 'data', state: approved ? 'approved' : 'candidate', reason: null, scanComplete: true, fileCount: 2, bytes: 40, unresolved: 0 }],
    approveExtensionData: async () => { approved = true; return { state: 'approved' }; }, syncNow: async () => ({}),
    listHistory: async () => ({ events: [], cursor: null, hasMore: false }), listSnapshots: async () => ({ snapshots: [], cursor: null, hasMore: false }),
    listSnapshotEntries: async () => ({ entries: [], cursor: null, hasMore: false }), disconnect: async () => {} };
  dom.window.coopanionSync = bridge;
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set() {} }, overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  await vi.waitFor(() => expect(root.textContent).toContain('fixture-gallery'));
  expect(root.textContent).toContain('data'); expect(root.textContent).toContain('2 个文件');
  [...root.querySelectorAll('button')].find(button => button.textContent === '允许同步').click();
  await vi.waitFor(() => expect(approved).toBe(true));
});

it('allows retrying a failed manual sync without reloading the page', async () => {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  let attempts = 0;
  dom.window.coopanionSync = {
    status: async () => ({ connected: true, needsRestore: false, deviceName: 'fixture desktop' }),
    syncNow: async () => { if (++attempts === 1) throw new Error('fixture failure'); return { uploaded: 1 }; },
  };
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set() {} }, overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  const syncButton = () => [...root.querySelectorAll('button')].find(button => button.textContent === '立即同步');
  await vi.waitFor(() => expect(syncButton()).toBeTruthy());
  syncButton().click();
  await vi.waitFor(() => expect(root.textContent).toContain('fixture failure'));
  expect(syncButton().disabled).toBe(false);
  syncButton().click();
  await vi.waitFor(() => expect(root.querySelector('[role="status"]').textContent).toBe('同步完成。'));
  expect(attempts).toBe(2);
});

it('shows returned object conflicts instead of reporting manual sync complete', async () => {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test/' });
  windows.push(dom);
  const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController();
  dom.window.coopanionSync = {
    status: async () => ({ connected: true, needsRestore: false }),
    syncNow: async () => ({ conflicts: [{ objectId: 'memory/shared' }] }),
  };
  const ui = createConsoleUi({ memo: { get: (_key, fallback) => fallback, set() {} }, overlayHost: dom.window.document.body, signal: controller.signal, doc: dom.window.document });
  syncPage.mount({ root, signal: controller.signal, ui });
  const syncButton = () => [...root.querySelectorAll('button')].find(button => button.textContent === '立即同步');
  await vi.waitFor(() => expect(syncButton()).toBeTruthy());
  syncButton().click();
  await vi.waitFor(() => expect(root.querySelector('[role="status"]').textContent).toContain('同步冲突'));
});
