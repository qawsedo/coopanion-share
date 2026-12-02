import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { zipSync } from 'fflate';
import type { Server } from 'node:http';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as { createSyncServer(options: Record<string, unknown>): Server };
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const roots: string[] = [];
const servers: Server[] = [];
const ownerEmail = 'owner@example.test';
const ownerPassword = 'correct horse battery staple';
const ownerPasswordHash = await hashPassword(ownerPassword);

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function archive(name = 'fixture-tools', version = '1.0.0', sharedData: string[] = []) {
  return Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name, version, main: 'index.js', coopanion: { sharedData } })), 'index.js': Buffer.from('module.exports = {}') }));
}

async function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-server-'));
  roots.push(root);
  const server = createSyncServer({ dataDir: root, encryptionKey: Buffer.alloc(32, 41), ownerEmail, ownerPasswordHash });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const login = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ownerEmail, password: ownerPassword }) });
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const { csrfToken } = await login.json() as { csrfToken: string };
  const pairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
  const { code } = await pairing.json() as { code: string };
  const enrolled = await fetch(`${baseUrl}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'fixture desktop' }) });
  const device = await enrolled.json() as { device: { id: string }; token: string };
  return { baseUrl, cookie, csrfToken, device };
}

describe('server extension repository', () => {
  it('publishes immutable package versions, deduplicates retries, and scopes downloads to devices', async () => {
    const { baseUrl, cookie, csrfToken, device } = await setup();
    const bytes = archive();
    const digest = createHash('sha256').update(bytes).digest('hex');
    const headers = { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '1.0.0', 'x-extension-source': 'market', 'idempotency-key': 'extension-publish-1' };
    const published = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers, body: bytes });
    expect(published.status).toBe(201);
    expect(await published.json()).toMatchObject({ package: { name: 'fixture-tools', version: '1.0.0', sha256: digest, bytes: bytes.length, source: 'market' } });
    const retry = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers, body: bytes });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ duplicate: true });
    const listed = await fetch(`${baseUrl}/api/v1/extensions`, { headers: { cookie } });
    expect(await listed.json()).toMatchObject({ extensions: [{ name: 'fixture-tools', versions: [{ version: '1.0.0', sha256: digest }] }] });
    const downloaded = await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/1.0.0`, { headers: { authorization: `Bearer ${device.token}` } });
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get('x-extension-sha256')).toBe(digest);
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(bytes);
    expect((await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/1.0.0`)).status).toBe(401);
  });

  it('supports device policies and logical withdrawal without deleting immutable bytes', async () => {
    const { baseUrl, cookie, csrfToken, device } = await setup();
    const bytes = archive('fixture-tools', '2.0.0');
    const published = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '2.0.0', 'x-extension-source': 'upload', 'idempotency-key': 'extension-publish-2' }, body: bytes });
    expect(published.status).toBe(201);
    const policy = await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/devices/${device.device.id}`, { method: 'PUT', headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false, lockedVersion: '2.0.0' }) });
    expect(policy.status).toBe(200);
    expect(await policy.json()).toMatchObject({ enabled: false, lockedVersion: '2.0.0' });
    const withdrawn = await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/2.0.0/withdraw`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    expect(withdrawn.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/2.0.0`, { headers: { authorization: `Bearer ${device.token}` } })).status).toBe(404);
  });

  it('accepts declared shared extension data and rejects private or unlisted paths', async () => {
    const { baseUrl, cookie, csrfToken, device } = await setup();
    const bytes = archive('fixture-tools', '3.0.0', ['data']);
    const published = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken,
      'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '3.0.0', 'x-extension-source': 'import', 'idempotency-key': 'extension-publish-3' }, body: bytes });
    expect(published.status).toBe(201);
    const payload = { kind: 'file', path: 'data/settings.json', contentBase64: Buffer.from('shared').toString('base64') };
    const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const accepted = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'extension-data-1' },
      body: JSON.stringify({ objectId: 'extension/fixture-tools/data/settings.json', objectType: 'extension-data', baseVersion: null, operationId: 'extension-data-1', payload, payloadDigest: digest }) });
    expect(accepted.status).toBe(201);
    const privatePayload = { kind: 'file', path: 'auth/token.json', contentBase64: Buffer.from('secret').toString('base64') };
    const privateResponse = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'extension-data-2' },
      body: JSON.stringify({ objectId: 'extension/fixture-tools/auth/token.json', objectType: 'extension-data', baseVersion: null, operationId: 'extension-data-2', payload: privatePayload, payloadDigest: createHash('sha256').update(JSON.stringify(privatePayload)).digest('hex') }) });
    expect(privateResponse.status).toBe(400);
    const unlistedPayload = { kind: 'file', path: 'logs/debug.json', contentBase64: Buffer.from('unlisted').toString('base64') };
    const unlistedResponse = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'extension-data-3' },
      body: JSON.stringify({ objectId: 'extension/fixture-tools/logs/debug.json', objectType: 'extension-data', baseVersion: null, operationId: 'extension-data-3', payload: unlistedPayload, payloadDigest: createHash('sha256').update(JSON.stringify(unlistedPayload)).digest('hex') }) });
    expect(unlistedResponse.status).toBe(400);
  });
});
