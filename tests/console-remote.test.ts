/// <reference lib="dom" />
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { remotePage } from '../console/features/remote.ts';

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('shows remote actions as unavailable until the Cortico CUA interface is connected', async () => {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    const result = path.endsWith('/remote/devices') ? { devices: [{ id: 'device-123', label: 'Fixture', online: true, lastSeenAt: null, revokedAt: null }] }
      : path.endsWith('/remote/grants') ? { grants: [] }
        : path.endsWith('/remote/audit') ? { events: [] }
          : path.endsWith('/remote/requests') ? { requestId: 'request-12345678', status: 'pending', targetDeviceId: 'device-123', capability: 'screen', summary: '查看当前屏幕', createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-01T00:10:00Z' }
            : { request: { requestId: 'request-12345678', status: 'pending', targetDeviceId: 'device-123', capability: 'screen', summary: '查看当前屏幕', createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-01T00:10:00Z' } };
    return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  Object.defineProperty(window.crypto, 'randomUUID', { configurable: true, value: () => 'request-12345678' });
  const root = document.createElement('main'); document.body.append(root);
  const controller = new AbortController();
  await remotePage.mount({ root, signal: controller.signal } as any);
  expect(root.textContent).toContain('Desktop actions are waiting for the Cortico CUA interface.');
  expect(root.querySelector<HTMLButtonElement>('form button[type="submit"]')?.disabled).toBe(true);
  expect(calls.some(call => call.path === '/api/v1/remote/requests')).toBe(false);
  controller.abort();
});
