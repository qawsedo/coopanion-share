import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SyncStore } = require('../sync-server/store.mjs') as { SyncStore: new (options: Record<string, unknown>) => any };
const { createRemoteAgent } = require('../sync-server/remote-agent.mjs') as { createRemoteAgent: (options: Record<string, unknown>) => any };
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };

const roots: string[] = [];
const stores: Array<{ close(): void }> = [];
afterEach(() => { for (const store of stores.splice(0)) store.close(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

async function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-remote-agent-')); roots.push(root);
  const ownerEmail = 'owner@example.test';
  const store = new SyncStore({ dataDir: root, encryptionKey: randomBytes(32), ownerEmail, ownerPasswordHash: await hashPassword('fixture-password') });
  stores.push(store);
  const account = store.ownerAccount(ownerEmail);
  const device = store.createCoreDevice(account.id);
  const agent = createRemoteAgent({ store });
  return { agent, account, device, store };
}

describe('remote agent relay', () => {
  it('creates account-scoped requests and requires the target device to respond', async () => {
    const { agent, account, device, store } = await setup();
    const request = agent.createRequest({ accountId: account.id, targetDeviceId: device.id, request: { requestId: 'remote-12345678', capability: 'screen', summary: '查看屏幕', payload: {} } });
    expect(request).toMatchObject({ status: 'pending', targetDeviceId: device.id });
    expect(agent.respond({ accountId: account.id, deviceId: 'wrong-device', requestId: request.requestId, decision: { mode: 'once' } })).toMatchObject({ kind: 'forbidden' });
    expect(agent.respond({ accountId: account.id, deviceId: device.id, requestId: request.requestId, decision: { mode: 'once' } })).toMatchObject({ kind: 'granted', grant: { capability: 'screen' } });
    const audit = store.db.prepare('SELECT action, media_payload FROM remote_audit WHERE request_id = ? ORDER BY created_at DESC, id DESC').get(request.requestId);
    expect(audit).toMatchObject({ action: 'granted', media_payload: null });
  });

  it('expires timed grants, cancels pending requests and revokes active grants', async () => {
    const { agent, account, device } = await setup();
    const request = agent.createRequest({ accountId: account.id, targetDeviceId: device.id, request: { requestId: 'remote-22345678', capability: 'input', summary: '移动鼠标', payload: { x: 1, y: 2 } } });
    expect(agent.respond({ accountId: account.id, deviceId: device.id, requestId: request.requestId, decision: { mode: 'timed', minutes: 10 }, now: Date.parse('2026-12-01T09:00:00Z') })).toMatchObject({ kind: 'granted' });
    expect(agent.activeGrants({ accountId: account.id, now: Date.parse('2026-12-01T09:11:00Z') })).toEqual([]);
    const pending = agent.createRequest({ accountId: account.id, targetDeviceId: device.id, request: { requestId: 'remote-32345678', capability: 'camera', summary: '打开摄像头', payload: {} } });
    expect(agent.cancel({ accountId: account.id, requestId: pending.requestId })).toBe(true);
    expect(agent.revoke({ accountId: account.id, grantId: 'missing-grant' })).toBe(false);
  });
});
