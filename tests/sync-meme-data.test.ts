import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createBot, type BotDefinition, type Bot } from 'cortico/bot.ts';
import { loadDeployment } from 'cortico/deploy.ts';
import { loadExtensions } from 'cortico/extensions.ts';
import { withWorlds, type WorldDefinition } from 'cortico/world.ts';
import { CONSOLE } from 'cortico/worlds/console/definition.ts';
import type { CoreConfig } from 'cortico/core/types.ts';
import { MemeManagerWorld } from '../packages/cortico-world-meme-manager/src/world.ts';
import { MemeInstaller } from '../packages/cortico-world-meme-manager/src/meme-install.ts';
import { createMemeSyncAdapter } from '../packages/cortico-world-meme-manager/src/sync-data.ts';
import { noticeDefinition } from '../core/notice.ts';
const require = createRequire(import.meta.url);
const { createCoreExtensionAdapters } = require('../app/sync/extension-core.cjs');
const { createDeviceStore } = require('../app/sync/device-store.cjs');
const { createExtensionBridge } = require('../sync-server/extension-bridge.mjs');
const storage = { isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(text), decryptString: (bytes: Buffer) => bytes.toString() };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOuoAAAAASUVORK5CYII=', 'base64');
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
it('skips the Core bridge when no approved Meme Manager data scope exists', async () => {
  const local = createCoreExtensionAdapters({ coreOrigin: null, serviceToken: 'fixture-token',
    scopeStore: { read: () => ({ scopes: [] }) },
    stateStore: createDeviceStore({ filePath: join(process.cwd(), 'scratch', `empty-groups-${Date.now()}`), safeStorage: storage }) });
  await expect(local.capture()).resolves.toEqual([]);
});

it('makes a verified group available through real Core installed and image panels and captures browser deletion', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'meme-core-sync-')); cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source'); const pack = join(source, 'packs/sample-pack'); mkdirSync(join(pack, 'memes/greetings'), { recursive: true });
  writeFileSync(join(pack, 'manifest.json'), JSON.stringify({ id: 'sample-pack', name: 'Sample', categories: { greetings: { name: 'Greetings' } } }));
  writeFileSync(join(pack, 'source.json'), JSON.stringify({ source: { type: 'github', repo: 'sample/assets', ref: 'main', subpath: '' }, license: 'CC0-1.0' }));
  writeFileSync(join(pack, 'memes/greetings/hello.png'), png);
  const [group] = await createMemeSyncAdapter({ dataDir: source, installer: new MemeInstaller(source) }).capture();
  const coreRoot = join(root, 'core'); mkdirSync(join(coreRoot, 'providers/fixture'), { recursive: true });
  writeFileSync(join(coreRoot, 'providers/fixture/config.json'), JSON.stringify({ kind: 'openai-responses-compat', baseUrl: 'http://127.0.0.1:9/v1', spec: { model: 'sample-model', thinking: false } }));
  writeFileSync(join(coreRoot, 'config.json'), JSON.stringify({ activeProvider: 'fixture' }));
  const token = 'fixture-core-bridge-token'.repeat(2); const dataDir = join(coreRoot, 'data');
  const meme = new MemeManagerWorld({ dataDir, timezone: 'UTC' });
  const notice = noticeDefinition({ version: 'dev', notesDir: root, stateFile: join(root, 'notice.json'), alarmsFile: join(root, 'alarms.json'),
    newInstall: () => true, read: () => undefined, petConnected: () => false, guiding: () => false, refreshTools: async () => {}, label: () => 'notice',
    extensionData: { serviceToken: () => token, adapters: () => [meme.syncData()] } });
  const memeDefinition: WorldDefinition = { id: 'meme-manager', label: 'Meme', defaults: () => ({ enabled: true }), create: () => meme };
  const cortico = resolve(import.meta.dirname, '../vendor/cortico');
  const cormini = (await import(join(cortico, 'bots/cormini/index.ts'))).default as BotDefinition<CoreConfig>;
  const definition = withWorlds({ ...cormini, declares: [CONSOLE.id, notice.id, memeDefinition.id] }, [CONSOLE, notice, memeDefinition]);
  const loaded = loadDeployment(definition, coreRoot, cortico); loaded.config.web.port = 0;
  const before = process.env.CORTICO_EXTENSIONS_DIR; process.env.CORTICO_EXTENSIONS_DIR = join(root, 'extensions');
  cleanups.push(() => { if (before === undefined) delete process.env.CORTICO_EXTENSIONS_DIR; else process.env.CORTICO_EXTENSIONS_DIR = before; });
  const bot: Bot<CoreConfig> = createBot(loaded, definition, { extensions: await loadExtensions(cortico, { reserved: [CONSOLE.id, notice.id, memeDefinition.id] }) });
  cleanups.push(() => bot.stop()); bot.core.bus.setPaused(true);
  const base = `http://127.0.0.1:${(await bot.start()).port}`;
  const receiptMap = new Map();
  const bridge = createExtensionBridge({ coreOrigin: base, serviceToken: token, repository: {
    status: ({ objectId, version }: any) => receiptMap.get(`${objectId}:${version}`),
    record(receipt: any) { receiptMap.set(`${receipt.objectId}:${receipt.version}`, receipt); return receipt; },
    pending: () => [...receiptMap.values()].filter(receipt => receipt.status !== 'applied'),
    readObject: ({ sha256 }: any) => Buffer.from(group.entries.find(entry => entry.sha256 === sha256)!.contentBase64!, 'base64'),
  } });
  const payload = { ...group, scopeId: 'a'.repeat(64), entries: group.entries.map(({ contentBase64, ...entry }) => entry) };
  expect(await bridge.receive({ accountId: 'fixture-account', targetId: 'core', change: { objectId: 'extension/cortico-world-meme-manager/scope-fixture/groups/sample-pack', objectType: 'extension-data', version: 1, payload } })).toMatchObject({ status: 'applied' });
  const panel = `${base}/api/webui/providers/world%3Ameme-manager/panels/market/`;
  const installed = await fetch(`${panel}installed`).then(response => response.json()) as any[];
  expect(installed).toMatchObject([{ id: 'sample-pack', license: 'CC0-1.0', categories: [{ key: 'greetings', imageCount: 1 }] }]);
  const image = await fetch(`${panel}image`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ args: ['sample-pack', 'greetings', 'hello.png'] }) });
  expect(image.headers.get('content-type')).toContain('image/png'); expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
  expect(meme.envPromptVars()['meme.categories']).toContain('sample-pack/greetings');
  const local = createCoreExtensionAdapters({ coreOrigin: base, serviceToken: token,
    scopeStore: { read: () => ({ scopes: [{ extensionName: 'cortico-world-meme-manager', scopeId: 'a'.repeat(64), rootKind: 'deployment-data', relativeRoot: 'meme-manager', state: 'approved', scanComplete: true }] }) },
    stateStore: createDeviceStore({ filePath: join(root, 'groups'), safeStorage: storage }) });
  expect((await local.capture())[0].payload.version).toBe(group.version);
  const removed = await fetch(`${panel}remove`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ args: ['sample-pack'] }) }); expect(removed.ok).toBe(true);
  const deletion = (await local.capture())[0]; expect(deletion.payload).toMatchObject({ deleted: true, entries: [], baseVersion: group.version });
  expect(readFileSync(join(root, 'groups'), 'utf8')).not.toContain(png.toString('base64'));
}, 30000);
