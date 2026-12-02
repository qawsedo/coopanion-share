import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: { dataDir: string; bootstrapToken: string; encryptionKey: Buffer }): Server;
};
const roots: string[] = [];
const servers: Server[] = [];
const bootstrapToken = 'fixture-bootstrap-token-32-characters';

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function start() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-admin-'));
  roots.push(root);
  const server = createSyncServer({ dataDir: root, bootstrapToken, encryptionKey: Buffer.alloc(32, 41) });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  return `http://127.0.0.1:${address.port}`;
}

describe('sync web administration', () => {
  it('requires a short-lived browser session and CSRF token to revoke devices', async () => {
    const baseUrl = await start();
    const enrolledResponse = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST', headers: { authorization: `Bearer ${bootstrapToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture device' }),
    });
    const enrolled = await enrolledResponse.json() as { device: { id: string } };

    const denied = await fetch(`${baseUrl}/api/v1/admin/devices`);
    expect(denied.status).toBe(401);
    expect(await (await fetch(`${baseUrl}/api/v1/admin/session`)).json()).toMatchObject({ authenticated: false });
    const page = await fetch(baseUrl);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await page.text()).toContain('<title>Coopanion</title>');
    expect(await fetch(`${baseUrl}/assets/app.js`).then(response => response.status)).toBe(200);
    const login = await fetch(`${baseUrl}/api/v1/admin/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: bootstrapToken }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    if (!cookie) throw new Error('session cookie was not set');
    const session = await login.json() as { csrfToken: string };
    expect(cookie).toContain('coopanion_sync_session=');
    const listed = await fetch(`${baseUrl}/api/v1/admin/devices`, { headers: { cookie } });
    expect(await listed.json()).toMatchObject({ devices: [{ id: enrolled.device.id, label: 'fixture device' }] });
    const snapshotList = await (await fetch(`${baseUrl}/api/v1/admin/snapshots`, { headers: { cookie } })).json() as { snapshots: unknown[] };
    expect(snapshotList.snapshots).toEqual([]);

    const deniedMutation = await fetch(`${baseUrl}/api/v1/admin/devices/${enrolled.device.id}`, {
      method: 'DELETE', headers: { cookie },
    });
    expect(deniedMutation.status).toBe(403);
    const revoked = await fetch(`${baseUrl}/api/v1/admin/devices/${enrolled.device.id}`, {
      method: 'DELETE', headers: { cookie, 'x-csrf-token': session.csrfToken },
    });
    expect(revoked.status).toBe(204);
  });

  it('rejects invalid bootstrap tokens without setting a browser session', async () => {
    const baseUrl = await start();
    const response = await fetch(`${baseUrl}/api/v1/admin/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'incorrect-token' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.has('set-cookie')).toBe(false);
  });
});
