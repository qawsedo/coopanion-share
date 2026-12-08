import { afterEach, beforeAll, afterAll, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { syncPage } from '../console/features/sync.ts';
vi.hoisted(() => vi.stubGlobal('navigator', { language: 'zh-CN' }));
afterAll(() => vi.unstubAllGlobals());
const cleanups = [];
afterEach(() => { for (const close of cleanups.splice(0)) close(); });
function mount(bridge, capabilities = {}) {
  const dom = new JSDOM('<!doctype html><main></main>', { url: 'https://console.example.test' }); const root = dom.window.document.querySelector('main');
  const controller = new dom.window.AbortController(); cleanups.push(() => { controller.abort(); dom.window.close(); });
  dom.window.coopanionSync = bridge;
  syncPage.mount({ root, signal: controller.signal, capabilities });
  return { root, controller };
}
const status = async () => ({ connected: true, deviceId: 'fixture-desktop', serverUrl: 'https://sync.example.test', needsRestore: false });
it('shows frozen paths before transmission and displays partial results', async () => {
  let transferred = false;
  const bridge = { status, extensionData: async () => [], listHistory: async () => ({ events: [], cursor: null }),
    prepare: async () => ({ planId: 'fixture-plan', kind: 'incremental', expiresAt: new Date(Date.now() + 600000).toISOString(), totalBytes: 120,
      items: [{ path: 'notes.json', objectType: 'memory', action: 'create', direction: 'upload', bytes: 120, extensionName: 'fixture-gallery' }], excluded: [] }),
    execute: async () => { transferred = true; return { uploaded: 1, batch: { status: 'partial', counts: { failed: 1 } } }; }, cancelPlan: async () => ({ cancelled: true }) };
  const { root } = mount(bridge);
  await vi.waitFor(() => expect(root.textContent).toContain('查看同步内容'));
  [...root.querySelectorAll('button')].find(button => button.textContent === '查看同步内容').click();
  await vi.waitFor(() => expect(root.textContent).toContain('notes.json'));
  expect(root.textContent).toContain('待上传'); expect(root.textContent).toContain('新增'); expect(transferred).toBe(false);
  [...root.querySelectorAll('button')].find(button => button.textContent === '开始同步').click();
  await vi.waitFor(() => expect(root.querySelector('[role=status]').textContent).toContain('部分完成')); expect(root.textContent).toContain('应用失败'); expect(transferred).toBe(true);
});
it('cancels a prepared preview when leaving the page', async () => {
  let reserved = false;
  const bridge = { status, extensionData: async () => [], prepare: async () => { reserved = true; return { planId: 'fixture-plan', expiresAt: new Date(Date.now() + 600000).toISOString(), totalBytes: 0, items: [], excluded: [] }; }, cancelPlan: async () => { reserved = false; } };
  const { root, controller } = mount(bridge);
  await vi.waitFor(() => expect(root.textContent).toContain('查看同步内容'));
  [...root.querySelectorAll('button')].find(button => button.textContent === '查看同步内容').click();
  await vi.waitFor(() => expect(root.textContent).toContain('没有需要传输的变化'));
  expect(reserved).toBe(true); controller.abort(); await vi.waitFor(() => expect(reserved).toBe(false));
});
it('shows readable paginated batch items and retries only checked failures', async () => {
  const rows = Array.from({ length: 201 }, (_, index) => ({ itemId: `item-${index}`, objectId: `memory/encoded-${index}`, path: `notes-${index}.json`, objectType: 'memory', direction: 'upload', status: index === 0 ? 'failed' : 'uploaded', version: 1 }));
  let retried = [];
  const bridge = { status, extensionData: async () => [], listHistory: async () => ({ events: [{ batchId: 'fixture-batch', status: 'partial', counts: { failed: 1, uploaded: 200 }, finishedAt: '2026-12-07T00:00:00Z' }], cursor: null }),
    listBatchItems: async ({ cursor }) => ({ items: cursor ? rows.slice(200) : rows.slice(0, 200), cursor: cursor ? null : 'next', hasMore: !cursor }),
    retryBatchItems: async ({ itemIds }) => { retried = itemIds; return { batch: { status: 'success' } }; } };
  const { root } = mount(bridge);
  await vi.waitFor(() => expect(root.textContent).toContain('部分完成'));
  [...root.querySelectorAll('button')].find(button => button.textContent === '预览').click();
  await vi.waitFor(() => expect(root.textContent).toContain('notes-199.json'));
  expect(root.textContent).not.toContain('encoded-199');
  [...root.querySelectorAll('button')].find(button => button.textContent === '下一页').click();
  await vi.waitFor(() => expect(root.textContent).toContain('notes-200.json'));
  const selected = root.querySelector('input[type=checkbox]'); selected.checked = true; selected.dispatchEvent(new root.ownerDocument.defaultView.Event('change'));
  [...root.querySelectorAll('button')].find(button => button.textContent === '重试选中失败项').click();
  await vi.waitFor(() => expect(retried).toEqual(['item-0']));
});
