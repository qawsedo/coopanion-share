import { expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';
const require = createRequire(import.meta.url);
const { createSyncFixture } = await import(new URL('./helpers/sync-fixture.mjs', import.meta.url).href);
const { createSyncClient } = require('../app/sync/client.cjs');
const { createChangeQueue } = require('../app/sync/change-queue.cjs');
const { createDesktopSyncManager } = require('../app/sync/desktop-manager.cjs');
const { createExtensionApply } = require('../app/sync/extension-apply.cjs');
const { createFileTransfer } = require('../app/sync/file-transfer.cjs');
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs');
const { createSyncCoordinator, createSyncSourceState } = require('../app/sync/source-coordinator.cjs');

const safeStorage = { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() };
const scopeId = 'd'.repeat(64), extensionName = 'fixture-gallery';

function peer({ root, device, serverUrl, content, apply }: { root: string; device: any; serverUrl: string; content?: string; apply: any }) {
  const dataDir = join(root, 'home', 'extensions', 'node_modules', extensionName, 'data');
  const extensionsDir = join(root, 'home', 'extensions');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(extensionsDir, 'package.json'), JSON.stringify({ dependencies: { [extensionName]: '1.0.0' } }));
  writeFileSync(join(extensionsDir, 'node_modules', extensionName, 'package.json'), JSON.stringify({
    name: extensionName, version: '1.0.0', coopanion: { sharedData: ['data'] },
  }));
  if (content !== undefined) writeFileSync(join(dataDir, 'gallery.json'), content);

  const scope = { extensionName, scopeId, state: 'approved', scanComplete: true, absoluteRoot: dataDir };
  const client = createSyncClient({ baseUrl: serverUrl, deviceToken: device.token });
  const transfer = createFileTransfer({ client, spoolDir: join(root, 'sync-local', 'file-spool'), safeStorage });
  const source = createSyncSourceAdapter({ homeDir: join(root, 'home'), extensionsDir,
    extensionScopes: () => [scope], fileTransfer: transfer, extensionApply: apply });
  const queue = createChangeQueue({ filePath: join(root, 'sync-local', 'queue.bin'), safeStorage });
  let connection = { phase: 'authorized', serverUrl, token: device.token, deviceId: device.device.id,
    deviceName: device.device.label, baseRevision: null, changeCursor: 0, needsRestore: false };
  const manager = createDesktopSyncManager({ dataDir: root, store: { read: () => connection, write: (value: any) => { connection = value; } },
    changeQueue: queue, safeStorage, withCoreStopped: async (run: () => Promise<unknown>) => run() });
  const state = createSyncSourceState({ filePath: join(root, 'sync-local', 'sources.bin'), safeStorage });
  const coordinator = createSyncCoordinator({ source, state, queue, manager });
  return { dataDir, scope, client, transfer, source, queue, manager, coordinator };
}

it('shares extension files between paired desktops, preserves conflicts and keeps cloud data after uninstall', async () => {
  const server = await createSyncFixture();
  try {
    const firstClient = createSyncClient({ baseUrl: server.baseUrl, deviceToken: server.token });
    const archive = Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: extensionName, version: '1.0.0' })),
      'index.js': Buffer.from('module.exports = {}') }));
    const published = await firstClient.publishExtension({ name: extensionName, version: '1.0.0', archive, idempotencyKey: 'journey-package' });
    const second = await server.enroll('fixture laptop');
    const devices = [server, second];
    for (const device of devices) {
      await createSyncClient({ baseUrl: server.baseUrl, deviceToken: device.token }).reportExtensionInstallations([
        { name: extensionName, version: '1.0.0', sha256: published.package.sha256 },
      ]);
      await createSyncClient({ baseUrl: server.baseUrl, deviceToken: device.token }).reportExtensionScopes([
        { name: extensionName, scopeId, version: '1.0.0', scopeProof: 'e'.repeat(64) },
      ]);
    }

    const applyStates: any[] = devices.map(() => ({ version: 1, items: {}, heads: {} }));
    const peers = devices.map((device, index) => {
      const root = join(server.root, `desktop-${index}`);
      const transferClient = createSyncClient({ baseUrl: server.baseUrl, deviceToken: device.token });
      const transfer = createFileTransfer({ client: transferClient, spoolDir: join(root, 'sync-local', 'file-spool'), safeStorage });
      const pendingStore = { read: () => applyStates[index], write: (value: any) => { applyStates[index] = value; } };
      const scope = { extensionName, scopeId, state: 'approved', scanComplete: true,
        absoluteRoot: join(root, 'home', 'extensions', 'node_modules', extensionName, 'data') };
      const apply = createExtensionApply({ scopeStore: { read: () => ({ scopes: [scope] }) }, pendingStore, fileTransfer: transfer, targetId: device.device.id });
      return peer({ root, device, serverUrl: server.baseUrl, content: index === 0 ? '{"items":["hello"]}' : undefined, apply });
    });

    const firstSync = await peers[0].coordinator.syncOnce();
    expect(firstSync.uploaded).toBe(1);
    const secondSync = await peers[1].coordinator.syncOnce();
    expect(secondSync.applied).toBe(1);
    const sharedFile = join(peers[1].dataDir, 'gallery.json');
    expect(readFileSync(sharedFile, 'utf8')).toBe('{"items":["hello"]}');
    expect(Object.values(applyStates[1].items as Record<string, any>).map(item => item.receipt.status)).toEqual(['applied']);

    writeFileSync(join(peers[0].dataDir, 'gallery.json'), '{"items":["first"]}');
    writeFileSync(sharedFile, '{"items":["second"]}');
    expect((await peers[0].coordinator.syncOnce()).uploaded).toBe(1);
    const conflict = await peers[1].coordinator.syncOnce();
    expect(conflict.conflicts).toHaveLength(1);
    expect(readFileSync(sharedFile, 'utf8')).toBe('{"items":["second"]}');

    rmSync(join(server.root, 'desktop-1', 'home', 'extensions', 'node_modules', extensionName), { recursive: true, force: true });
    await peers[1].coordinator.syncOnce();
    const remote = await peers[1].client.listChanges({ after: 0, limit: 50 });
    expect(remote.changes.some((change: any) => change.objectType === 'extension-data' && change.payload.kind !== 'deleted')).toBe(true);
  } finally { await server.close(); }
}, 60000);
