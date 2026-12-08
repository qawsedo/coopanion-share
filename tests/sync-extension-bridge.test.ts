import { afterEach, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { noticeDefinition } from '../core/notice.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const closes: Array<() => Promise<void> | void> = [];
const { createExtensionBridge, isExtensionDataMachinePath } = createRequire(import.meta.url)('../sync-server/extension-bridge.mjs');
afterEach(async () => { for (const close of closes.splice(0).reverse()) await close(); });
it('requires a machine token before a panel adapter can apply data', async () => {
  expect(isExtensionDataMachinePath('/api/webui/providers/world%3Acoopanion/panels/extension-data/apply')).toBe(true);
  expect(isExtensionDataMachinePath('/api/console/providers/world%3Acoopanion/panels/extension-data/capture')).toBe(true);
  expect(isExtensionDataMachinePath('/api/webui/providers/world%3Acoopanion/panels/extension-data/capabilities')).toBe(false);
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'bridge-')); closes.push(() => rmSync(root, { recursive: true, force: true }));
  const world = noticeDefinition({ version: 'dev', notesDir: root, stateFile: join(root, 'notice.json'), alarmsFile: join(root, 'alarms.json'),
    newInstall: () => true, read: () => undefined, petConnected: () => false, guiding: () => false, refreshTools: async () => {}, label: () => 'notice',
    extensionData: { serviceToken: () => 'fixture-service-token'.repeat(2), adapters: () => [] },
  }).create({ timezone: 'UTC' } as never);
  closes.push(() => world.stop());
  await expect(world.webUi!().invoke!('extension-data', 'apply', [{}])).rejects.toThrow('extension_data_forbidden');
  expect(await world.webUi!().invoke!('extension-data', 'capabilities', [])).toEqual({ adapters: [] });
});
it('leaves an unknown extension pending and retries an installed adapter without reapplying a successful version', async () => {
  let installed = false; let applications = 0; const receipts = new Map<string, any>();
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const args = JSON.parse(body || '{"args":[]}').args;
    if (req.url?.endsWith('/capabilities')) res.end(JSON.stringify({ adapters: installed ? [{ scopeId: 'meme-manager/packs', extensionName: 'cortico-world-meme-manager' }] : [] }));
    else { if (args[0].serviceToken !== 'fixture-token') { res.writeHead(403); res.end('{}'); return; } applications++; res.end('{"status":"applied"}'); }
  }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  closes.push(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address() as { port: number };
  const repository = { status: (value: any) => receipts.get(`${value.accountId}:${value.objectId}:${value.version}`),
    record(value: any) { receipts.set(`${value.accountId}:${value.objectId}:${value.version}`, value); return value; },
    pending: () => [...receipts.values()].filter(value => value.status !== 'applied'), readObject: async () => Buffer.from('') };
  const bridge = createExtensionBridge({ coreOrigin: `http://127.0.0.1:${address.port}`, serviceToken: 'fixture-token', repository });
  const change = { objectId: 'extension/meme/group/sample', objectType: 'extension-data', version: 1,
    payload: { kind: 'resource-group', extensionName: 'cortico-world-meme-manager', adapterScope: 'meme-manager/packs', scopeId: 'approved', entries: [] } };
  expect(await bridge.receive({ accountId: 'account', targetId: 'core', change })).toMatchObject({ status: 'pending', reason: 'extension_unavailable' });
  installed = true; expect(await bridge.retryPending()).toMatchObject([{ status: 'applied' }]);
  await bridge.receive({ accountId: 'account', targetId: 'core', change }); expect(applications).toBe(1);
});
