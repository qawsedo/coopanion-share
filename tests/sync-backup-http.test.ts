import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as { createSyncServer(options: Record<string, unknown>): Server };
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const roots: string[] = [];
const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('protects backup administration and runs, records, and verifies a manual backup', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-http-')); roots.push(root);
  const key = Buffer.alloc(32, 19);
  const server = createSyncServer({ dataDir: join(root, 'data'), backupDir: join(root, 'backups'), bootstrapToken: 'long-backup-bootstrap-token-123', encryptionKey: key,
    ownerEmail: 'owner@example.test', ownerPasswordHash: await hashPassword('fixture-password') });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('server did not bind');
  const base = `http://127.0.0.1:${address.port}/api/v1/admin`;
  expect((await fetch(`${base}/backups/run`, { method: 'POST' })).status).toBe(401);
  const login = await fetch(`${base}/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'long-backup-bootstrap-token-123' }) });
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const { csrfToken } = await login.json() as { csrfToken: string };
  const headers = { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' };
  const invalid = await fetch(`${base}/backups/settings`, { method: 'PUT', headers, body: JSON.stringify({ enabled: true, timezone: 'UTC', hour: 3, minute: 0, retentionDays: 0 }) });
  expect(invalid.status).toBe(400);
  const updated = await fetch(`${base}/backups/settings`, { method: 'PUT', headers, body: JSON.stringify({ enabled: false, timezone: 'Asia/Shanghai', hour: 2, minute: 15, retentionDays: 45 }) });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toMatchObject({ settings: { enabled: false, retentionDays: 45, hour: 2, minute: 15 } });
  const ran = await fetch(`${base}/backups/run`, { method: 'POST', headers });
  expect(ran.status).toBe(201);
  const { backup } = await ran.json() as { backup: { backupId: string } };
  const verified = await fetch(`${base}/backups/${backup.backupId}/verify`, { method: 'POST', headers });
  expect(verified.status).toBe(200);
  expect(await verified.json()).toMatchObject({ valid: true });
  const listing = await fetch(`${base}/backups`, { headers: { cookie } });
  expect(await listing.json()).toMatchObject({ backups: [{ backupId: backup.backupId, verifiedAt: expect.any(String) }] });
});

it('keeps backup administration on the sync service when Core proxying is enabled', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-proxy-http-')); roots.push(root);
  const upstream = createServer((_req, res) => { res.writeHead(418).end('Core proxy'); });
  servers.push(upstream);
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamAddress = upstream.address(); if (!upstreamAddress || typeof upstreamAddress === 'string') throw new Error('Core did not bind');
  const server = createSyncServer({ dataDir: join(root, 'data'), bootstrapToken: 'long-backup-bootstrap-token-123', encryptionKey: Buffer.alloc(32, 31),
    ownerEmail: 'owner@example.test', ownerPasswordHash: await hashPassword('fixture-password'), coreOrigin: `http://127.0.0.1:${upstreamAddress.port}` });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('sync server did not bind');
  const login = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/session`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.test', password: 'fixture-password' }),
  });
  expect(login.status).toBe(200);
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/admin/backups`, { headers: { cookie } });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ backups: [], jobs: [] });
});
