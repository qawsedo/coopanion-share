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

  const status = root.querySelector('[role="status"]');
  await vi.waitFor(() => expect(status.textContent).not.toBe(''));
  const pendingStatus = status.textContent;
  expect(root.querySelector('form')).toBeNull();
  const retry = root.querySelector('.sync-content button');
  expect(retry).toBeTruthy();
  retry.click();
  await vi.waitFor(() => expect(status.textContent).not.toBe(pendingStatus));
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
  expect(root.querySelector('[role="status"]').textContent).toContain('unauthorized');
  expect(root.querySelector('.sync-content button')).toBeTruthy();
});
