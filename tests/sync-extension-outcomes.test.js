import { afterEach, expect, it } from 'vitest';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createSyncFixture } from './helpers/sync-fixture.mjs';

const require = createRequire(import.meta.url);
const { archiveExtension, createExtensionPublisher } = require('../app/sync/extension-publisher.cjs');
const { createExtensionAgent } = require('../app/sync/extension-agent.cjs');
const { createExtensionSync } = require('../app/sync/extension-sync.cjs');
const { createSyncClient } = require('../app/sync/client.cjs');
const { validateBatchItem } = require('../app/sync/protocol.cjs');
const fixtures = [];
afterEach(async () => { for (const fixture of fixtures.splice(0)) await fixture.close(); });

async function fixture() {
  const f = await createSyncFixture();
  fixtures.push(f);
  return f;
}

function packageDirectory(root, name, content = 'module.exports = {}') {
  const directory = join(root, 'node_modules', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
  writeFileSync(join(directory, 'index.js'), content);
  return directory;
}

function copyTree(source, target) {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name), to = join(target, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else copyFileSync(from, to);
  }
}

function localExtensions(root, names = [], failInstall = null, installError = 'fixture_install_failed') {
  mkdirSync(root, { recursive: true });
  const manifestFile = join(root, 'package.json');
  writeFileSync(manifestFile, JSON.stringify({ dependencies: Object.fromEntries(names.map(name => [name, '1.0.0'])) }));
  for (const name of names) packageDirectory(root, name);
  const publisher = createExtensionPublisher({ extensionsDir: root,
    connection: async () => ({ connected: true }), publish: async () => { throw new Error('unexpected direct publication'); } });
  const agent = createExtensionAgent({ extensionsDir: root, stateFile: join(root, 'state.json'),
    installer: async ({ name, version, directory }) => {
      if (name === failInstall) throw new Error(installError);
      copyTree(directory, join(root, 'node_modules', name));
      const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
      manifest.dependencies[name] = version;
      writeFileSync(manifestFile, JSON.stringify(manifest));
    } });
  return { publisher, agent };
}

async function publish(f, directory, name) {
  return createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token }).publishExtension({ name, version: '1.0.0',
    archive: archiveExtension(directory), idempotencyKey: `fixture-${name}` });
}

it('retains a real immutable-version conflict while publishing, installing and reporting other packages', async () => {
  const f = await fixture();
  const local = join(f.root, 'local');
  const dependencies = localExtensions(local, ['fixture-conflict', 'fixture-valid']);
  await publish(f, join(local, 'node_modules', 'fixture-conflict'), 'fixture-conflict');
  await publish(f, packageDirectory(join(f.root, 'remote'), 'fixture-remote'), 'fixture-remote');
  writeFileSync(join(local, 'node_modules', 'fixture-conflict', 'index.js'), 'module.exports = { changed: true }');
  const attempts = [];
  const fetcher = async (url, options) => {
    const response = await fetch(url, options);
    if (options?.method === 'POST' && url.endsWith('/extensions/packages')) {
      attempts.push({ name: options.headers['x-extension-name'], key: options.headers['idempotency-key'], status: response.status });
    }
    return response;
  };
  const result = await createExtensionSync({ ...dependencies, fetcher }).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.published).toBe(1);
  expect(result.installed).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'fixture-remote', installed: true })]));
  expect(result.reported).toBeDefined();
  expect(result.items.every(validateBatchItem)).toBe(true);
  const failure = result.items.find(item => item.extensionName === 'fixture-conflict' && item.direction === 'upload');
  expect(failure).toMatchObject({ objectType: 'extension-package', objectId: 'extension/fixture-conflict/1.0.0',
    status: 'conflict', errorCode: 'extension_version_conflict', version: null });
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ extensionName: 'fixture-valid', status: 'uploaded', bytes: expect.any(Number), sha256: expect.any(String) }),
    expect.objectContaining({ extensionName: 'fixture-remote', direction: 'download', status: 'applied', action: 'install' }),
  ]));
  const catalog = await createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token }).listExtensions();
  expect(catalog.extensions.find(item => item.name === 'fixture-valid').installations).toEqual(expect.arrayContaining([
    expect.objectContaining({ deviceId: f.device.id }),
  ]));
  expect(catalog.extensions.find(item => item.name === 'fixture-conflict').installations).toEqual([]);

  const restarted = await createExtensionSync({ ...dependencies, fetcher }).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(restarted.published).toBe(0);
  expect(restarted.items.find(item => item.extensionName === 'fixture-conflict' && item.direction === 'upload').itemId).toBe(failure.itemId);
  const conflictAttempts = attempts.filter(item => item.name === 'fixture-conflict');
  expect(conflictAttempts.map(item => item.status)).toEqual([409, 409]);
  expect(new Set(conflictAttempts.map(item => item.key)).size).toBe(1);
  expect(attempts.filter(item => item.name === 'fixture-valid')).toHaveLength(1);

  writeFileSync(join(local, 'node_modules', 'fixture-conflict', 'index.js'), 'module.exports = { changed: 2 }');
  await createExtensionSync({ ...dependencies, fetcher }).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(attempts.at(-1).key).not.toBe(conflictAttempts[0].key);
});

it('records a valid batch result when it reports an approved scope', async () => {
  const f = await fixture();
  const local = join(f.root, 'local');
  const dependencies = localExtensions(local, ['fixture-scoped']);
  const directory = join(local, 'node_modules', 'fixture-scoped');
  await publish(f, directory, 'fixture-scoped');
  const emitted = [];
  const result = await createExtensionSync({ ...dependencies,
    extensionScopes: () => [{ extensionName: 'fixture-scoped', extensionVersion: '1.0.0', scopeProof: 'b'.repeat(64), scopeId: 'a'.repeat(64), state: 'approved' }],
  }).sync({ serverUrl: f.baseUrl, deviceToken: f.token, onItem: async item => emitted.push(item) });
  expect(result.items.every(validateBatchItem)).toBe(true);
  expect(emitted).toEqual(result.items);
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ objectType: 'extension-scope', action: 'report', status: 'uploaded' }),
  ]));
});

it('records a real installer error returned by the agent beside successful installations', async () => {
  const f = await fixture();
  for (const name of ['fixture-broken', 'fixture-working']) {
    await publish(f, packageDirectory(join(f.root, 'remote'), name), name);
  }
  const dependencies = localExtensions(join(f.root, 'local'), [], 'fixture-broken');
  const result = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ extensionName: 'fixture-broken', objectType: 'extension-package', direction: 'download',
      action: 'install', status: 'failed', applyStatus: 'failed', errorCode: 'fixture_install_failed' }),
    expect.objectContaining({ extensionName: 'fixture-working', status: 'applied', applyStatus: 'applied' }),
  ]));
  expect(result.items.every(validateBatchItem)).toBe(true);
  expect(result.reported).toBeDefined();
  const failed = result.items.find(item => item.extensionName === 'fixture-broken');
  const recovered = localExtensions(join(f.root, 'local'), ['fixture-working']);
  const retry = await createExtensionSync(recovered).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(retry.items.find(item => item.extensionName === 'fixture-broken')).toMatchObject({
    itemId: failed.itemId, status: 'applied', applyStatus: 'applied', errorCode: null,
  });
});

it('returns an inventory failure when the device is revoked during reporting', async () => {
  const f = await fixture();
  const dependencies = localExtensions(join(f.root, 'local'));
  const fetcher = async (url, options) => {
    if (url.endsWith('/extensions/installations')) {
      const revoked = await fetch(`${f.baseUrl}/api/v1/auth/devices/${f.device.id}`, { method: 'DELETE',
        headers: { cookie: f.cookie, 'x-csrf-token': f.csrfToken } });
      expect(revoked.status).toBe(204);
    }
    return fetch(url, options);
  };
  const result = await createExtensionSync({ ...dependencies, fetcher }).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.reported).toBeNull();
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ objectType: 'extension-inventory', action: 'report', direction: 'upload', status: 'failed' }),
  ]));
  expect(result.items.every(validateBatchItem)).toBe(true);
});

it('keeps an unavailable initial catalog as a rejected sync', async () => {
  const f = await fixture();
  const dependencies = localExtensions(join(f.root, 'local'));
  await f.close();
  fixtures.splice(fixtures.indexOf(f), 1);
  await expect(createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token })).rejects.toThrow();
});

it.each(['missing', 'malformed', 'symlink'])('keeps other package stages running when one local package is %s', async kind => {
  const f = await fixture();
  const root = join(f.root, 'local');
  const dependencies = localExtensions(root, ['fixture-working']);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { 'fixture-broken': '1.0.0', 'fixture-working': '1.0.0' } }));
  const broken = join(root, 'node_modules', 'fixture-broken');
  if (kind === 'malformed') {
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, 'package.json'), '{invalid json');
  }
  if (kind === 'symlink') symlinkSync(packageDirectory(join(f.root, 'linked'), 'fixture-broken'), broken, 'junction');
  expect(() => dependencies.publisher.installed()).toThrow();
  await publish(f, packageDirectory(join(f.root, 'remote'), 'fixture-broken'), 'fixture-broken');
  await publish(f, packageDirectory(join(f.root, 'remote'), 'fixture-remote'), 'fixture-remote');
  const result = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.published).toBe(1);
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ extensionName: 'fixture-broken', direction: 'upload', status: 'failed' }),
    expect.objectContaining({ extensionName: 'fixture-working', status: 'uploaded' }),
    expect.objectContaining({ extensionName: 'fixture-remote', status: 'applied' }),
    expect.objectContaining({ objectType: 'extension-inventory', status: 'uploaded' }),
  ]));
  expect(result.items.every(validateBatchItem)).toBe(true);
  expect(result.installed.some(item => item.name === 'fixture-broken')).toBe(false);
  const catalog = await createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token }).listExtensions();
  expect(catalog.extensions.find(item => item.name === 'fixture-working').installations).toEqual(expect.arrayContaining([
    expect.objectContaining({ deviceId: f.device.id }),
  ]));
});

it('keeps private installer paths out of transferable outcome errors', async () => {
  const f = await fixture();
  const privatePath = 'C:\\private\\person\\documents\\secret.json';
  await publish(f, packageDirectory(join(f.root, 'remote'), 'fixture-broken'), 'fixture-broken');
  const dependencies = localExtensions(join(f.root, 'local'), [], 'fixture-broken', `Cannot open ${privatePath}`);
  const result = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.items.find(item => item.extensionName === 'fixture-broken')).toMatchObject({
    status: 'failed', errorCode: 'extension_install_failed',
  });
  expect(JSON.stringify(result.items)).not.toContain('private');
  expect(result.items.every(item => item.errorCode === null || /^[a-z0-9_-]{1,80}$/u.test(item.errorCode))).toBe(true);
});

it('keeps newly published package installation identity stable on the next cycle', async () => {
  const f = await fixture();
  const dependencies = localExtensions(join(f.root, 'local'), ['fixture-new']);
  const first = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  const second = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  const firstInstall = first.items.find(item => item.action === 'install' && item.extensionName === 'fixture-new');
  expect(firstInstall.sha256).toMatch(/^[a-f0-9]{64}$/u);
  expect(second.items.find(item => item.action === 'install' && item.extensionName === 'fixture-new').itemId).toBe(firstInstall.itemId);
});

it('preserves unpublished local bytes after a publication conflict while installing unrelated packages', async () => {
  const f = await fixture();
  const localRoot = join(f.root, 'local');
  const dependencies = localExtensions(localRoot, ['fixture-conflict', 'fixture-working']);
  const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
  const remote = packageDirectory(join(f.root, 'remote'), 'fixture-conflict');
  await publish(f, remote, 'fixture-conflict');
  writeFileSync(join(remote, 'package.json'), JSON.stringify({ name: 'fixture-conflict', version: '2.0.0', main: 'index.js' }));
  writeFileSync(join(remote, 'index.js'), 'module.exports = { remote: 2 }');
  await client.publishExtension({ name: 'fixture-conflict', version: '2.0.0', archive: archiveExtension(remote), idempotencyKey: 'fixture-conflict-v2' });
  await publish(f, packageDirectory(join(f.root, 'remote'), 'fixture-unrelated'), 'fixture-unrelated');
  const localFile = join(localRoot, 'node_modules', 'fixture-conflict', 'index.js');
  const unpublished = 'module.exports = { unpublished: true }';
  writeFileSync(localFile, unpublished);

  const result = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ extensionName: 'fixture-conflict', direction: 'upload', status: 'conflict' }),
    expect.objectContaining({ extensionName: 'fixture-working', status: 'uploaded' }),
    expect.objectContaining({ extensionName: 'fixture-unrelated', status: 'applied' }),
  ]));
  expect(readFileSync(localFile, 'utf8')).toBe(unpublished);
  expect(JSON.parse(readFileSync(join(localRoot, 'node_modules', 'fixture-conflict', 'package.json'), 'utf8')).version).toBe('1.0.0');
  expect(result.installed.some(item => item.name === 'fixture-conflict')).toBe(false);
});

it('publishes established package names containing a tilde with valid batch outcomes', async () => {
  const f = await fixture();
  const dependencies = localExtensions(join(f.root, 'local'), ['fixture~tools']);
  const result = await createExtensionSync(dependencies).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.published).toBe(1);
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ extensionName: 'fixture~tools', direction: 'upload', status: 'uploaded' }),
  ]));
  expect(result.items.every(validateBatchItem)).toBe(true);
});

it('reports the complete installed inventory before package publication and includes unpublished extensions', async () => {
  const f = await fixture();
  const local = localExtensions(join(f.root, 'local'), []);
  const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
  const inventory = { protocolVersion: 2, generation: 1, extensions: [{ name: 'fixture-unpublished', version: '1.2.0',
    kind: 'world', source: 'installed', worldIds: ['fixture-world'], platforms: [], installedState: 'installed',
    runningVersion: '1.2.0', reason: null }] };
  const result = await createExtensionSync({ ...local, reportInventory: async () => {
    if ((await client.capabilities()).inventory !== 2) return { supported: false };
    const receipt = await client.reportExtensionInventory(inventory);
    return { generation: receipt.generation };
  } }).sync({ serverUrl: f.baseUrl, deviceToken: f.token });
  expect(result.items).toEqual(expect.arrayContaining([expect.objectContaining({ objectId: 'extension-inventory', status: 'uploaded', action: 'report' })]));
  const listed = await fetch(`${f.baseUrl}/api/v1/extensions`, { headers: { cookie: f.cookie } });
  expect(await listed.json()).toMatchObject({ extensions: [{ name: 'fixture-unpublished', packageStatus: 'unpublished', versions: [],
    installations: [{ version: '1.2.0', runningVersion: '1.2.0', installedState: 'installed' }] }] });
});
