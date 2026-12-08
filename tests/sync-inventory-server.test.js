import { it, expect } from 'vitest';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
const entry = { name: 'fixture-library', version: '1.0.0', kind: 'world', source: 'installed', worldIds: ['fixture'],
  platforms: [], installedState: 'installed', runningVersion: '1.0.0', reason: null };
const report = (extensions = [entry], generation = 1) => ({ protocolVersion: 2, generation, extensions });
const put = (f, token, body) => fetch(`${f.baseUrl}/api/v1/extensions/inventory`, { method: 'PUT',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const directory = async f => (await fetch(`${f.baseUrl}/api/v1/extensions`, { headers: { cookie: f.cookie } })).json();
const inventory = async f => (await fetch(`${f.baseUrl}/api/v1/extensions/inventory`, { headers: { cookie: f.cookie } })).json();

it('persists unpublished inventory with immutable generations across server restarts', async () => {
  const f = await createSyncFixture();
  try {
    expect((await put(f, f.token, report())).status).toBe(200);
    expect((await put(f, f.token, report())).status).toBe(200);
    expect(await directory(f)).toMatchObject({ extensions: [{ name: entry.name, packageStatus: 'unpublished', versions: [],
      installations: [{ deviceId: f.device.id, version: '1.0.0', runningVersion: '1.0.0', installedState: 'installed' }] }] });
    expect(await inventory(f)).toMatchObject({ extensions: [{ name: entry.name, deviceName: 'fixture desktop', version: '1.0.0', installedState: 'installed' }] });
    expect(await (await put(f, f.token, report([], 1))).json()).toMatchObject({ error: 'inventory_generation_reused' });
    expect((await put(f, f.token, report([entry], 2))).status).toBe(200);
    expect(await (await put(f, f.token, report([], 1))).json()).toMatchObject({ error: 'inventory_generation_stale' });
    expect((await put(f, f.token, { ...report([], 3), localContext: { dataDir: '/private' } })).status).toBe(400);
    expect((await put(f, f.token, report([{ ...entry, packageRoot: '/private' }], 3))).status).toBe(400);
    expect((await put(f, f.token, report([entry, entry], 3))).status).toBe(400);
    await f.restart(); expect((await directory(f)).extensions).toHaveLength(1);
    expect((await put(f, f.token, report([], 3))).status).toBe(200);
    expect((await directory(f)).extensions).toHaveLength(0);
  } finally { await f.close(); }
});

it('keeps devices independent and excludes revoked and pending-uninstall entries', async () => {
  const f = await createSyncFixture();
  try {
    const second = await f.enroll('second desktop');
    expect((await put(f, f.token, report())).status).toBe(200);
    expect((await put(f, second.token, report([{ ...entry, version: '2.0.0', runningVersion: '1.0.0', installedState: 'pending-install' }]))).status).toBe(200);
    expect((await directory(f)).extensions[0].installations).toHaveLength(2);
    expect((await put(f, f.token, report([{ ...entry, version: null, installedState: 'pending-uninstall' }], 2))).status).toBe(200);
    expect((await directory(f)).extensions[0].installations).toEqual([expect.objectContaining({ deviceId: second.device.id, version: '2.0.0' })]);
    expect((await fetch(`${f.baseUrl}/api/v1/auth/devices/${second.device.id}`, { method: 'DELETE', headers: { cookie: f.cookie, 'x-csrf-token': f.csrfToken } })).status).toBe(204);
    expect((await put(f, second.token, report([], 2))).status).toBe(401);
    expect((await inventory(f)).extensions).toEqual([]);
    expect((await directory(f)).extensions).toHaveLength(0);
  } finally { await f.close(); }
});

it('does not let legacy reports override a device with complete v2 inventory', async () => {
  const f = await createSyncFixture();
  try {
    expect((await put(f, f.token, report())).status).toBe(200);
    const old = await fetch(`${f.baseUrl}/api/v1/extensions/installations`, { method: 'PUT', headers: {
      authorization: `Bearer ${f.token}`, 'content-type': 'application/json',
    }, body: JSON.stringify({ installations: [] }) });
    expect(old.status).toBe(200);
    expect((await directory(f)).extensions[0].installations).toHaveLength(1);
    const anonymous = await fetch(`${f.baseUrl}/api/v1/extensions/inventory`, { method: 'PUT', headers: { cookie: f.cookie }, body: JSON.stringify(report()) });
    expect(anonymous.status).toBe(401);
  } finally { await f.close(); }
});
