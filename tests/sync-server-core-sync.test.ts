import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as { createSyncServer(options: Record<string, unknown>): Server };
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const roots: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('server Core shared data', () => {
  it('applies an accepted desktop Memory change into the mounted server Core data root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'coo-server-core-sync-'));
    roots.push(root);
    const coreDataDir = join(root, 'core');
    mkdirSync(join(coreDataDir, 'home', 'companion', 'workspace'), { recursive: true });
    const server = createSyncServer({ dataDir: join(root, 'sync'), coreDataDir, coreSyncIntervalMs: 20,
      encryptionKey: randomBytes(32), ownerEmail: 'owner@example.test', ownerPasswordHash: await hashPassword('fixture-password') });
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const login = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.test', password: 'fixture-password' }) });
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const { csrfToken } = await login.json() as { csrfToken: string };
    const pairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    const { code } = await pairing.json() as { code: string };
    const enrollment = await fetch(`${baseUrl}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label: 'fixture desktop' }) });
    const { token } = await enrollment.json() as { token: string };
    const path = 'p706172746e65722e6d64';
    const payload = { kind: 'file', path, contentBase64: Buffer.from('shared from desktop\n').toString('base64') };
    const { createHash } = await import('node:crypto');
    await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${token}`,
      'content-type': 'application/json', 'idempotency-key': 'fixture-core-memory-write' },
    body: JSON.stringify({ objectId: `memory/${path}`, objectType: 'memory', baseVersion: null,
      operationId: 'fixture-core-memory-write', payload, payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }) });

    expect(readFileSync(join(coreDataDir, 'home', 'companion', 'workspace', 'partner.md'), 'utf8')).toBe('shared from desktop\n');
    writeFileSync(join(coreDataDir, 'home', 'companion', 'workspace', 'server.md'), 'written in web Core\n');
    await expect.poll(async () => {
      const response = await fetch(`${baseUrl}/api/v1/changes?after=0&limit=20`, { headers: { authorization: `Bearer ${token}` } });
      const body = await response.json() as { changes: Array<{ objectId: string; payload: { contentBase64: string } }> };
      return body.changes.find(change => change.objectId === 'memory/p7365727665722e6d64')?.payload.contentBase64;
    }, { timeout: 3000 }).toBe(Buffer.from('written in web Core\n').toString('base64'));
  });
});
