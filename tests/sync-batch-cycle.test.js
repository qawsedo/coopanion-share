import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
const require = createRequire(import.meta.url);
const { archiveExtension, createExtensionPublisher } = require('../app/sync/extension-publisher.cjs');
const { createExtensionSync } = require('../app/sync/extension-sync.cjs');
const { createExtensionAgent } = require('../app/sync/extension-agent.cjs');
const { createSyncClient } = require('../app/sync/client.cjs');
const { createChangeQueue } = require('../app/sync/change-queue.cjs');
const { createDesktopSyncManager } = require('../app/sync/desktop-manager.cjs');
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs');
const { createSyncSourceState, createSyncCoordinator } = require('../app/sync/source-coordinator.cjs');
const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
const { runBatchSession } = require('../app/sync/batch-session.cjs');
const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() };

it('retains an extension conflict beside a real Memory upload through server and desktop restarts', async () => {
  const f = await createSyncFixture();
  try {
    const extensionsDir = join(f.root, 'extensions'); const packageDir = join(extensionsDir, 'node_modules', 'fixture-world');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(join(extensionsDir, 'package.json'), JSON.stringify({ dependencies: { 'fixture-world': '1.0.0' } }));
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: 'fixture-world', version: '1.0.0', main: 'index.js' }));
    writeFileSync(join(packageDir, 'index.js'), 'module.exports = {}');
    const client = () => createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
    await client().publishExtension({ name: 'fixture-world', version: '1.0.0', archive: archiveExtension(packageDir), idempotencyKey: 'fixture-first-publish' });
    writeFileSync(join(packageDir, 'index.js'), 'module.exports = { local: true }');
    const publisher = createExtensionPublisher({ extensionsDir, connection: async () => ({ connected: true }), publish: value => client().publishExtension(value) });
    const agent = createExtensionAgent({ extensionsDir, stateFile: join(f.root, 'extension-state.json') });
    const extensions = createExtensionSync({ publisher, agent });
    const homeDir = join(f.root, 'home'); const workspace = join(homeDir, 'companion', 'workspace');
    mkdirSync(workspace, { recursive: true }); writeFileSync(join(workspace, 'note.md'), 'fixture Memory');
    const queue = createChangeQueue({ filePath: join(f.root, 'changes.bin'), safeStorage });
    let connection = { serverUrl: f.baseUrl, token: f.token, deviceId: f.device.id, phase: 'authorized' };
    const manager = createDesktopSyncManager({ dataDir: f.root, changeQueue: queue,
      store: { read: () => connection, write: value => { connection = value; } }, withCoreStopped: run => run() });
    const coordinator = createSyncCoordinator({ source: createSyncSourceAdapter({ homeDir, extensionsDir }), queue, manager,
      state: createSyncSourceState({ filePath: join(f.root, 'sources.bin'), safeStorage }) });
    const directory = join(f.root, 'batches');
    const run = () => runBatchSession({ journal: createBatchJournal({ directory, safeStorage }), client: client(), trigger: 'manual',
      syncOnce: async ({ onItem }) => {
        const extensionResult = await extensions.sync({ serverUrl: f.baseUrl, deviceToken: f.token });
        for (const item of extensionResult.items) await onItem(item);
        const ordinary = await coordinator.syncOnce({ onItem });
        return { ...ordinary, items: [...extensionResult.items, ...(ordinary.items ?? [])] };
      } });
    const first = await run();
    expect(first.batch).toMatchObject({ status: 'conflict', counts: { uploaded: expect.any(Number), conflicts: 1 } });
    const history = await client().listBatchItems({ batchId: first.batch.batchId });
    expect(history.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ objectType: 'memory', path: 'note.md', status: 'uploaded' }),
      expect.objectContaining({ objectType: 'extension-package', status: 'conflict' }),
    ]));
    expect(readFileSync(join(packageDir, 'index.js'), 'utf8')).toContain('local: true');
    await f.restart(); connection.serverUrl = f.baseUrl;
    const second = await run();
    const again = await client().listBatchItems({ batchId: second.batch.batchId });
    expect(again.items.filter(item => item.objectType === 'memory' && item.status === 'uploaded')).toEqual([]);
    expect(again.items.find(item => item.objectType === 'extension-package' && item.status === 'conflict').itemId)
      .toBe(history.items.find(item => item.objectType === 'extension-package' && item.status === 'conflict').itemId);
  } finally { await f.close(); }
});
