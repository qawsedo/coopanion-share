import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { zipSync } from 'fflate';
import type { Server } from 'node:http';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as { createSyncServer(options: Record<string, unknown>): Server };
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const { createSyncClient } = require('../app/sync/client.cjs') as { createSyncClient(options: Record<string, unknown>): any };
const { createExtensionPublisher } = require('../app/sync/extension-publisher.cjs') as { createExtensionPublisher(options: Record<string, unknown>): any };
const { createExtensionAgent } = require('../app/sync/extension-agent.cjs') as { createExtensionAgent(options: Record<string, unknown>): any };
const { createExtensionSync } = require('../app/sync/extension-sync.cjs') as { createExtensionSync(options: Record<string, unknown>): any };
const roots: string[] = [];
const servers: Server[] = [];
const ownerEmail = 'owner@example.test';
const ownerPassword = 'correct horse battery staple';
const coreServiceToken = 'fixture-core-service-token-at-least-32-characters';
const ownerPasswordHash = await hashPassword(ownerPassword);

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function archive(name = 'fixture-tools', version = '1.0.0', sharedData: string[] = []) {
  return Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name, version, main: 'index.js', coopanion: { sharedData } })), 'index.js': Buffer.from('module.exports = {}') }));
}

function copyTree(source: string, target: string) {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name), to = join(target, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else copyFileSync(from, to);
  }
}

async function setup(options: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-server-'));
  roots.push(root);
  const server = createSyncServer({ dataDir: root, encryptionKey: Buffer.alloc(32, 41), ownerEmail, ownerPasswordHash, coreServiceToken, ...options });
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
    const headers = { authorization: `Bearer ${device.token}`, 'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '1.0.0', 'x-extension-source': 'market', 'idempotency-key': 'extension-publish-1' };
    const browserPublish = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken,
      'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '1.0.0',
      'x-extension-source': 'market', 'idempotency-key': 'extension-browser-publish' }, body: bytes });
    expect(browserPublish.status).toBe(403);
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

  it('rejects browser policy changes and withdrawal while retaining the package', async () => {
    const { baseUrl, cookie, csrfToken, device } = await setup();
    const bytes = archive('fixture-tools', '2.0.0');
    const published = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '2.0.0', 'x-extension-source': 'upload', 'idempotency-key': 'extension-publish-2' }, body: bytes });
    expect(published.status).toBe(201);
    const policy = await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/devices/${device.device.id}`, { method: 'PUT', headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false, lockedVersion: '2.0.0' }) });
    expect(policy.status).toBe(403);
    const withdrawn = await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/2.0.0/withdraw`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    expect(withdrawn.status).toBe(403);
    const withdrawnByDevice = await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/2.0.0/withdraw`, { method: 'POST', headers: { authorization: `Bearer ${device.token}` } });
    expect(withdrawnByDevice.status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/extensions/fixture-tools/2.0.0`, { headers: { authorization: `Bearer ${device.token}` } })).status).toBe(200);
  });

  it('aggregates device installation reports by extension and removes only the reporting device', async () => {
    const { baseUrl, cookie, csrfToken, device: first } = await setup();
    const bytes1 = archive('fixture-tools', '1.0.0');
    const bytes2 = archive('fixture-tools', '2.0.0');
    const digest1 = createHash('sha256').update(bytes1).digest('hex');
    const digest2 = createHash('sha256').update(bytes2).digest('hex');
    for (const [version, bytes, key] of [['1.0.0', bytes1, 'inventory-publish-1'], ['2.0.0', bytes2, 'inventory-publish-2']] as const) {
      const response = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { authorization: `Bearer ${first.token}`,
        'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': version, 'x-extension-source': 'import', 'idempotency-key': key }, body: bytes });
      expect(response.status).toBe(201);
    }
    const login = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ownerEmail, password: ownerPassword }) });
    const secondCookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const secondCsrf = (await login.json() as { csrfToken: string }).csrfToken;
    const pairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie: secondCookie, 'x-csrf-token': secondCsrf } });
    const code = (await pairing.json() as { code: string }).code;
    const enrolled = await fetch(`${baseUrl}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'second desktop' }) });
    const second = await enrolled.json() as { device: { id: string }; token: string };
    const firstClient = createSyncClient({ baseUrl, deviceToken: first.token });
    const secondClient = createSyncClient({ baseUrl, deviceToken: second.token });
    await firstClient.reportExtensionInstallations([{ name: 'fixture-tools', version: '1.0.0', sha256: digest1 }]);
    await secondClient.reportExtensionInstallations([{ name: 'fixture-tools', version: '2.0.0', sha256: digest2 }]);
    const listed = await fetch(`${baseUrl}/api/v1/extensions`, { headers: { cookie: secondCookie } });
    expect(await listed.json()).toMatchObject({ extensions: [{ name: 'fixture-tools', installations: [
      { deviceId: first.device.id, deviceName: 'fixture desktop', version: '1.0.0', sha256: digest1 },
      { deviceId: second.device.id, deviceName: 'second desktop', version: '2.0.0', sha256: digest2 },
    ] }] });
    await firstClient.reportExtensionInstallations([]);
    const remaining = await fetch(`${baseUrl}/api/v1/extensions`, { headers: { cookie: secondCookie } });
    expect(await remaining.json()).toMatchObject({ extensions: [{ installations: [{ deviceId: second.device.id, version: '2.0.0' }] }] });
  });

  it.each([false, true])('syncs packages across devices with legacy archive timestamps: %s', async legacyArchive => {
    const { baseUrl, cookie, csrfToken, device: first } = await setup();
    const secondPairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    const secondCode = (await secondPairing.json() as { code: string }).code;
    const secondEnrollment = await fetch(`${baseUrl}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: secondCode, label: 'receiver desktop' }) });
    const second = await secondEnrollment.json() as { device: { id: string }; token: string };
    const firstRoot = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-local-first-')); roots.push(firstRoot);
    const firstPackage = join(firstRoot, 'node_modules', 'fixture-world'); mkdirSync(firstPackage, { recursive: true });
    writeFileSync(join(firstRoot, 'package.json'), JSON.stringify({ dependencies: { 'fixture-world': '1.0.0' } }));
    writeFileSync(join(firstPackage, 'package.json'), JSON.stringify({ name: 'fixture-world', version: '1.0.0' }));
    writeFileSync(join(firstPackage, 'index.js'), 'module.exports = { source: "first" }');
    const firstClient = createSyncClient({ baseUrl, deviceToken: first.token });
    if (legacyArchive) {
      const archive = Buffer.from(zipSync({ 'package.json': readFileSync(join(firstPackage, 'package.json')),
        'index.js': readFileSync(join(firstPackage, 'index.js')) }, { mtime: new Date(1985, 0, 1) }));
      await firstClient.publishExtension({ name: 'fixture-world', version: '1.0.0', source: 'import', archive,
        idempotencyKey: 'fixture-legacy-extension-0001' });
    }
    const publisher = createExtensionPublisher({ extensionsDir: firstRoot, connection: async () => ({ connected: true }),
      publish: (input: unknown) => firstClient.publishExtension(input) });
    const firstAgent = createExtensionAgent({ extensionsDir: firstRoot, stateFile: join(firstRoot, 'state.json') });
    const offlineSync = createExtensionSync({ publisher, agent: firstAgent, fetcher: async () => { throw new TypeError('offline'); } });
    await expect(offlineSync.sync({ serverUrl: baseUrl, deviceToken: first.token })).rejects.toThrow('offline');
    const firstSync = createExtensionSync({ publisher, agent: firstAgent });
    const firstResult = await firstSync.sync({ serverUrl: baseUrl, deviceToken: first.token });
    expect(firstResult.published).toBe(legacyArchive ? 0 : 1);
    expect((await firstSync.sync({ serverUrl: baseUrl, deviceToken: first.token })).published).toBe(0);
    expect(firstAgent.state()['fixture-world'].installedVersion).toBe('1.0.0');

    const secondRoot = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-local-second-')); roots.push(secondRoot);
    writeFileSync(join(secondRoot, 'package.json'), JSON.stringify({ dependencies: {} }));
    mkdirSync(join(secondRoot, 'node_modules'), { recursive: true });
    const secondAgent = createExtensionAgent({ extensionsDir: secondRoot, stateFile: join(secondRoot, 'state.json'), installer: async ({ name, version, directory }: { name: string; version: string; directory: string }) => {
      const target = join(secondRoot, 'node_modules', name);
      copyTree(directory, target);
      const manifestPath = join(secondRoot, 'package.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      manifest.dependencies[name] = version;
      writeFileSync(manifestPath, JSON.stringify(manifest));
    } });
    const secondPublisher = createExtensionPublisher({ extensionsDir: secondRoot, connection: async () => ({ connected: true }), publish: async () => { throw new Error('nothing new to publish'); } });
    const secondSync = createExtensionSync({ publisher: secondPublisher, agent: secondAgent });
    const secondResult = await secondSync.sync({ serverUrl: baseUrl, deviceToken: second.token });
    expect(secondResult.installed).toMatchObject([{ name: 'fixture-world', version: '1.0.0', installed: true }]);
    const directory = await (await fetch(`${baseUrl}/api/v1/extensions`, { headers: { cookie } })).json() as { extensions: Array<{ installations: Array<{ deviceId: string; version: string }> }> };
    expect(directory.extensions[0].installations).toEqual(expect.arrayContaining([
      expect.objectContaining({ deviceId: first.device.id, version: '1.0.0' }),
      expect.objectContaining({ deviceId: second.device.id, version: '1.0.0' }),
    ]));
  });

  it('accepts declared shared extension data and rejects private or unlisted paths', async () => {
    const { baseUrl, cookie, csrfToken, device } = await setup();
    const bytes = archive('fixture-tools', '3.0.0', ['data']);
    const newerBytes = archive('fixture-tools', '4.0.0', ['preferences']);
    const published = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`,
      'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '3.0.0', 'x-extension-source': 'import', 'idempotency-key': 'extension-publish-3' }, body: bytes });
    expect(published.status).toBe(201);
    const newer = await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`,
      'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '4.0.0', 'x-extension-source': 'import', 'idempotency-key': 'extension-publish-4' }, body: newerBytes });
    expect(newer.status).toBe(201);
    const archiveDigest = createHash('sha256').update(bytes).digest('hex');
    expect((await fetch(`${baseUrl}/api/v1/extensions/installations`, { method: 'PUT', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ installations: [{ name: 'fixture-tools', version: '3.0.0', sha256: archiveDigest }] }) })).status).toBe(200);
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
    const wrongVersionPayload = { kind: 'file', path: 'preferences/layout.json', contentBase64: Buffer.from('local version lacks this declaration').toString('base64') };
    const wrongVersionResponse = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'extension-data-4' },
      body: JSON.stringify({ objectId: 'extension/fixture-tools/preferences/layout.json', objectType: 'extension-data', baseVersion: null, operationId: 'extension-data-4', payload: wrongVersionPayload, payloadDigest: createHash('sha256').update(JSON.stringify(wrongVersionPayload)).digest('hex') }) });
    expect(wrongVersionResponse.status).toBe(400);
    await createSyncClient({ baseUrl, deviceToken: device.token }).reportExtensionInstallations([]);
    const uninstalledResponse = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'extension-data-5' },
      body: JSON.stringify({ objectId: 'extension/fixture-tools/data/settings.json', objectType: 'extension-data', baseVersion: null, operationId: 'extension-data-5', payload, payloadDigest: digest }) });
    expect(uninstalledResponse.status).toBe(400);
  });

  it('accepts discovered data scopes only after the desktop grants the installed package scope', async () => {
    const { baseUrl, cookie, csrfToken, device } = await setup();
    const bytes = archive('fixture-tools', '1.0.0');
    await fetch(`${baseUrl}/api/v1/extensions/packages`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`,
      'content-type': 'application/zip', 'x-extension-name': 'fixture-tools', 'x-extension-version': '1.0.0', 'x-extension-source': 'import', 'idempotency-key': 'scope-package' }, body: bytes });
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await fetch(`${baseUrl}/api/v1/extensions/installations`, { method: 'PUT', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ installations: [{ name: 'fixture-tools', version: '1.0.0', sha256 }] }) });
    const scopeId = 'a'.repeat(64);
    const granted = await fetch(`${baseUrl}/api/v1/extensions/scopes`, { method: 'PUT', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ scopes: [{ name: 'fixture-tools', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) }] }) });
    expect(granted.status).toBe(200);
    const payload = { kind: 'file', path: `scope-${scopeId}/items.json`, contentBase64: Buffer.from('{}').toString('base64') };
    const objectId = `extension/fixture-tools/scope-${scopeId}/items.json`;
    const result = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'scoped-data-1' },
      body: JSON.stringify({ objectId, objectType: 'extension-data', baseVersion: null, operationId: 'scoped-data-1', payload,
        payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }) });
    expect(result.status).toBe(201);
    const secondPayload = { kind: 'file', path: `scope-${scopeId}/more.json`, contentBase64: Buffer.from('[]').toString('base64') };
    const secondObjectId = `extension/fixture-tools/scope-${scopeId}/more.json`;
    expect((await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json', 'idempotency-key': 'scoped-data-2' },
      body: JSON.stringify({ objectId: secondObjectId, objectType: 'extension-data', baseVersion: null, operationId: 'scoped-data-2', payload: secondPayload,
        payloadDigest: createHash('sha256').update(JSON.stringify(secondPayload)).digest('hex') }) })).status).toBe(201);
    const listed = await fetch(`${baseUrl}/api/v1/extensions/scopes`, { headers: { cookie } });
    expect(await listed.json()).toEqual({ scopes: [{ name: 'fixture-tools', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) }] });
    const sharedData = await fetch(`${baseUrl}/api/v1/auth/extensions/data?limit=1`, { headers: { cookie } });
    const page = await sharedData.json();
    expect(page).toMatchObject({ objects: [{ objectId, path: `scope-${scopeId}/items.json`, deviceName: 'fixture desktop', preview: { content: {} } }], cursor: objectId, hasMore: true });
    expect((await fetch(`${baseUrl}/api/v1/auth/extensions/data`)).status).toBe(401);
  });

  it('serves the account directory to the authenticated Core over the internal route', async () => {
    const { baseUrl } = await setup();
    const unauthorized = await fetch(`${baseUrl}/api/v1/internal/extensions`);
    expect(unauthorized.status).toBe(401);
    const authorized = await fetch(`${baseUrl}/api/v1/internal/extensions`, { headers: { authorization: `Bearer ${coreServiceToken}` } });
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toMatchObject({ host: 'server', extensions: [] });
  });

  it('rejects extension installation and removal through the hosted Core proxy', async () => {
    const { baseUrl, cookie, csrfToken } = await setup({ coreOrigin: 'http://127.0.0.1:1' });
    const headers = { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' };
    const install = await fetch(`${baseUrl}/api/extensions/install`, { method: 'POST', headers, body: JSON.stringify({ name: 'fixture-tools', version: '1.0.0' }) });
    expect(install.status).toBe(403);
    expect(await install.json()).toEqual({ error: 'extension_install_unavailable' });
    const remove = await fetch(`${baseUrl}/api/extensions/uninstall`, { method: 'POST', headers, body: JSON.stringify({ name: 'fixture-tools' }) });
    expect(remove.status).toBe(403);
  });
});
