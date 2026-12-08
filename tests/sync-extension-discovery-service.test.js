import { afterEach, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const require = createRequire(import.meta.url);
const key = randomBytes(32);
const safeStorage = { isEncryptionAvailable: () => true,
  encryptString(s) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([iv, c.update(s), c.final(), c.getAuthTag()]); },
  decryptString(b) { const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString(); } };
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('lists safe discovery summaries and approves only a current complete scope', () => {
  const { createExtensionDiscoveryService } = require('../app/sync/extension-discovery-service.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'discovery-service-')); roots.push(root);
  const packageRoot = join(root, 'extensions', 'fixture-tools'); const dataRoot = join(packageRoot, 'data');
  mkdirSync(dataRoot, { recursive: true });
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'fixture-tools', version: '1.0.0' }));
  writeFileSync(join(packageRoot, 'index.js'), "import {join} from 'node:path';\nconst data = join(__dirname, 'data');\n");
  writeFileSync(join(dataRoot, 'items.json'), '{"items":[]}');
  const service = createExtensionDiscoveryService({ filePath: join(root, 'state.bin'), safeStorage });
  const inventory = { extensions: [{ name: 'fixture-tools', version: '1.0.0', source: 'installed', installedState: 'installed' }] };
  const localContext = { extensions: { 'fixture-tools': { packageRoot } } };
  const scopes = service.scan({ inventory, localContext });
  expect(scopes).toEqual([expect.objectContaining({ extensionName: 'fixture-tools', relativeRoot: 'data', state: 'candidate', fileCount: 1 })]);
  expect(scopes[0]).not.toHaveProperty('absoluteRoot');
  expect(service.approve({ scopeId: scopes[0].scopeId, scanDigest: scopes[0].scanDigest })).toMatchObject({ state: 'approved' });
  writeFileSync(join(dataRoot, 'settings.json'), '{"password":"private-value"}');
  service.scan({ inventory, localContext });
  expect(service.scopes()[0]).toMatchObject({ state: 'blocked', reason: 'sensitive_content' });
  expect(() => service.approve({ scopeId: scopes[0].scopeId, scanDigest: scopes[0].scanDigest })).toThrow('discovery_changed');
});

it('rescans the source before approving a saved discovery result', () => {
  const { createExtensionDiscoveryService } = require('../app/sync/extension-discovery-service.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'discovery-service-')); roots.push(root);
  const packageRoot = join(root, 'fixture-tools'), data = join(packageRoot, 'data'); mkdirSync(data, { recursive: true });
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'fixture-tools', version: '1.0.0', coopanion: { sharedData: ['data'] } }));
  writeFileSync(join(data, 'items.json'), '{}');
  const service = createExtensionDiscoveryService({ filePath: join(root, 'state.bin'), safeStorage });
  const reports = service.scan({ inventory: { extensions: [{ name: 'fixture-tools', version: '1.0.0', source: 'installed' }] }, localContext: { extensions: { 'fixture-tools': { packageRoot } } } });
  writeFileSync(join(data, 'new.json'), '{"new":true}');
  expect(() => service.approve({ scopeId: reports[0].scopeId, scanDigest: reports[0].scanDigest })).toThrow('discovery_changed');
});
