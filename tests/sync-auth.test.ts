import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: {
    dataDir: string;
    encryptionKey: Buffer;
    bootstrapToken?: string;
    ownerEmail?: string;
    ownerPasswordHash?: string;
    consoleDir?: string;
    coreOrigin?: string;
  }): Server;
};
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const roots: string[] = [];
const servers: Server[] = [];
const passwordHash = await hashPassword('correct horse battery staple');

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function start(options: { consoleDir?: string; coreOrigin?: string } = {}) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-auth-'));
  roots.push(root);
  const server = createSyncServer({
    dataDir: root,
    encryptionKey: Buffer.alloc(32, 23),
    ownerEmail: 'owner@example.test',
    ownerPasswordHash: passwordHash,
    ...options,
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  return `http://127.0.0.1:${address.port}`;
}

async function login(baseUrl: string, password = 'correct horse battery staple') {
  return fetch(`${baseUrl}/api/v1/auth/session`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.test', password }),
  });
}

describe('account authentication and device pairing', () => {
  it('creates a CSRF-bound revocable browser session only after password verification', async () => {
    const baseUrl = await start();
    const rejected = await login(baseUrl, 'incorrect');
    expect(rejected.status).toBe(401);
    expect(rejected.headers.has('set-cookie')).toBe(false);

    const accepted = await login(baseUrl);
    expect(accepted.status).toBe(200);
    const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0];
    if (!cookie) throw new Error('session cookie missing');
    const session = await accepted.json() as { csrfToken: string };
    const codeResponse = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, {
      method: 'POST', headers: { cookie, 'x-csrf-token': session.csrfToken },
    });
    expect(codeResponse.status).toBe(201);
    const code = await codeResponse.json() as { code: string; expiresAt: string };
    expect(Date.parse(code.expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(Date.parse(code.expiresAt) - Date.now()).toBeLessThanOrEqual(10 * 60_000);

    const logout = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'DELETE', headers: { cookie, 'x-csrf-token': session.csrfToken } });
    expect(logout.status).toBe(204);
    expect((await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': session.csrfToken } })).status).toBe(401);
  });

  it('serves the console only in an authenticated session and proxies Core writes with CSRF', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-console-'));
    roots.push(root);
    const consoleDir = join(root, 'console');
    mkdirSync(consoleDir);
    writeFileSync(join(consoleDir, 'index.html'), '<main>workspace</main>');
    writeFileSync(join(consoleDir, 'index.js'), 'export {};');
    const core = createServer((req, res) => {
      if (req.url === '/api/capabilities') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ capabilities: { chat: true } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ cookieForwarded: !!req.headers.cookie, method: req.method }));
    });
    servers.push(core);
    await new Promise<void>(resolve => core.listen(0, '127.0.0.1', resolve));
    const coreAddress = core.address();
    if (!coreAddress || typeof coreAddress === 'string') throw new Error('Core fixture did not bind a TCP port');
    const baseUrl = await start({ consoleDir, coreOrigin: `http://127.0.0.1:${coreAddress.port}` });

    expect((await fetch(`${baseUrl}/`)).status).toBe(200);
    expect(await (await fetch(`${baseUrl}/index.js`)).text()).toContain('unauthorized');
    const accepted = await login(baseUrl);
    const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    expect(accepted.headers.get('set-cookie')).toContain('Path=/;');
    const { csrfToken } = await accepted.json() as { csrfToken: string };
    const page = await fetch(`${baseUrl}/`, { headers: { cookie } });
    expect(await page.text()).toContain('workspace');

    const unauthenticated = await fetch(`${baseUrl}/api/capabilities`);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('x-cortico-auth')).toBe('required');
    const capabilities = await fetch(`${baseUrl}/api/capabilities`, { headers: { cookie } });
    expect(await capabilities.json()).toMatchObject({ capabilities: { chat: true, 'sync-account': true } });
    const rejectedWrite = await fetch(`${baseUrl}/api/config`, { method: 'POST', headers: { cookie } });
    expect(rejectedWrite.status).toBe(403);
    const acceptedWrite = await fetch(`${baseUrl}/api/config`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    expect(await acceptedWrite.json()).toEqual({ cookieForwarded: false, method: 'POST' });
  });

  it('consumes pairing codes once, scopes them to the account, and revokes device credentials', async () => {
    const baseUrl = await start();
    const accepted = await login(baseUrl);
    const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const { csrfToken } = await accepted.json() as { csrfToken: string };
    const created = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    const { code } = await created.json() as { code: string };

    const pairingRequestId = '1b5f75d9-5be7-4e10-b777-ea6908dfb49d';
    const requestLog = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const generatedRequestId = await fetch(`${baseUrl}/healthz`, { headers: { 'x-request-id': 'invalid-fixture-id' } });
    expect(generatedRequestId.headers.get('x-request-id')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu);
    const paired = await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': pairingRequestId },
      body: JSON.stringify({ code, label: 'fixture desktop' }),
    });
    expect(paired.status).toBe(201);
    expect(paired.headers.get('x-request-id')).toBe(pairingRequestId);
    const credential = await paired.json() as { token: string; device: { id: string } };
    expect((await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': pairingRequestId }, body: JSON.stringify({ code, label: 'second desktop' }),
    })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': pairingRequestId },
      body: JSON.stringify({ code: 'DEADBEEF0001', label: 'invalid desktop' }),
    })).status).toBe(401);
    expect(JSON.stringify(requestLog.mock.calls)).not.toContain(code);
    expect(JSON.stringify(requestLog.mock.calls)).not.toContain(credential.token);
    expect(JSON.stringify(requestLog.mock.calls)).not.toContain('fixture-invalid-device-token');
    expect(JSON.stringify(requestLog.mock.calls)).toContain('pairing');
    const pendingList = await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie } });
    expect(await pendingList.json()).toMatchObject({ devices: [{ id: credential.device.id, status: 'pending' }] });
    const rejectedVerification = await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: {
      authorization: 'Bearer fixture-invalid-device-token', 'x-request-id': pairingRequestId,
    } });
    expect(rejectedVerification.status).toBe(401);
    expect(rejectedVerification.headers.get('x-request-id')).toBe(pairingRequestId);
    expect(JSON.stringify(requestLog.mock.calls)).toContain(pairingRequestId);
    expect(JSON.stringify(requestLog.mock.calls)).toContain('device-verification');
    expect(await (await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie } })).json())
      .toMatchObject({ devices: [{ id: credential.device.id, status: 'pending' }] });
    const expiring = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    const expiredCode = await expiring.json() as { code: string };
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    const expired = await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: expiredCode.code, label: 'expired desktop' }),
    });
    vi.restoreAllMocks();
    expect(expired.status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: { authorization: `Bearer ${credential.token}` } })).status).toBe(404);

    const listed = await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie } });
    const listedText = await listed.text();
    expect(JSON.parse(listedText)).toMatchObject({ devices: [{ id: credential.device.id, label: 'fixture desktop', status: 'authorized' }] });
    expect(listedText).not.toContain(credential.token);
    const revoke = await fetch(`${baseUrl}/api/v1/auth/devices/${credential.device.id}`, {
      method: 'DELETE', headers: { cookie, 'x-csrf-token': csrfToken },
    });
    expect(revoke.status).toBe(204);
    expect(await (await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie } })).json())
      .toMatchObject({ devices: [{ id: credential.device.id, status: 'revoked' }] });
    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: { authorization: `Bearer ${credential.token}` } })).status).toBe(401);
  });

  it('routes device sync requests past the Core WebUI proxy', async () => {
    const baseUrl = await start({ coreOrigin: 'http://127.0.0.1:1' });
    const accepted = await login(baseUrl);
    const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const { csrfToken } = await accepted.json() as { csrfToken: string };
    const created = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, {
      method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken },
    });
    const { code } = await created.json() as { code: string };
    const paired = await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label: 'fixture desktop' }),
    });
    const credential = await paired.json() as { token: string };

    const latest = await fetch(`${baseUrl}/api/v1/snapshots/latest`, {
      headers: { authorization: `Bearer ${credential.token}` },
    });
    expect(latest.status).toBe(404);
    expect(latest.headers.get('x-cortico-auth')).toBeNull();

    const changes = await fetch(`${baseUrl}/api/v1/changes`, {
      headers: { authorization: `Bearer ${credential.token}` },
    });
    expect(changes.status).toBe(200);
    expect(changes.headers.get('x-cortico-auth')).toBeNull();
  });

  it('expires pending devices without authorizing them', async () => {
    const baseUrl = await start();
    const accepted = await login(baseUrl);
    const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const { csrfToken } = await accepted.json() as { csrfToken: string };
    const created = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    const { code } = await created.json() as { code: string };
    const paired = await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'fixture desktop' }),
    });
    const credential = await paired.json() as { token: string; device: { id: string } };
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    try {
      expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: { authorization: `Bearer ${credential.token}` } })).status).toBe(401);
      expect(await (await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie } })).json()).toEqual({ devices: [] });
    } finally { vi.restoreAllMocks(); }
  });

  it('migrates legacy devices as authorized and records authenticated requests', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-auth-legacy-device-'));
    roots.push(root);
    const token = 'fixture-legacy-device-token';
    const database = new DatabaseSync(join(root, 'sync.sqlite'));
    database.exec(`CREATE TABLE devices (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, token_hash TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT
    )`);
    database.prepare('INSERT INTO devices (id, label, token_hash, created_at) VALUES (?, ?, ?, ?)')
      .run('fixture-legacy-device', 'existing desktop', createHash('sha256').update(token).digest('hex'), new Date().toISOString());
    database.close();

    const server = createSyncServer({ dataDir: root, encryptionKey: Buffer.alloc(32, 31),
      ownerEmail: 'owner@example.test', ownerPasswordHash: passwordHash });
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(404);
    const accepted = await login(baseUrl);
    const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const listed = await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie } });
    expect(await listed.json()).toMatchObject({ devices: [{ id: 'fixture-legacy-device', status: 'authorized', lastAuthenticatedAt: expect.any(String) }] });
  });

  it('assigns existing device rows to the configured owner during the forward migration', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-auth-migration-'));
    roots.push(root);
    const legacy = createSyncServer({ dataDir: root, bootstrapToken: 'fixture-legacy-bootstrap-token', encryptionKey: Buffer.alloc(32, 29) });
    servers.push(legacy);
    await new Promise<void>(resolve => legacy.listen(0, '127.0.0.1', resolve));
    const address = legacy.address();
    if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const created = await fetch(`${baseUrl}/api/v1/devices`, { method: 'POST', headers: {
      authorization: 'Bearer fixture-legacy-bootstrap-token', 'content-type': 'application/json',
    }, body: JSON.stringify({ label: 'existing desktop' }) });
    const { device } = await created.json() as { device: { id: string } };
    await new Promise<void>(resolve => legacy.close(() => resolve()));
    servers.splice(servers.indexOf(legacy), 1);

    const migrated = createSyncServer({ dataDir: root, encryptionKey: Buffer.alloc(32, 29),
      ownerEmail: 'owner@example.test', ownerPasswordHash: passwordHash });
    servers.push(migrated);
    await new Promise<void>(resolve => migrated.listen(0, '127.0.0.1', resolve));
    const migratedAddress = migrated.address();
    if (!migratedAddress || typeof migratedAddress === 'string') throw new Error('sync server did not bind a TCP port');
    const migratedUrl = `http://127.0.0.1:${migratedAddress.port}`;
    const loginResponse = await login(migratedUrl);
    const cookie = loginResponse.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const devices = await fetch(`${migratedUrl}/api/v1/auth/devices`, { headers: { cookie } });
    expect(await devices.json()).toMatchObject({ devices: [{ id: device.id, label: 'existing desktop' }] });
  });
});
