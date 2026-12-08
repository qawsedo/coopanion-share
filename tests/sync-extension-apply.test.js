import { expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const { createExtensionApply } = require('../app/sync/extension-apply.cjs');
const { createDeviceStore } = require('../app/sync/device-store.cjs');
const storage = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: bytes => bytes.toString() };
it('persists an unavailable target and applies the received version once after installation', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'extension-apply-')); const data = join(root, 'data'); mkdirSync(data);
  const pendingStore = createDeviceStore({ filePath: join(root, 'pending'), safeStorage: storage });
  let scopes = []; let downloads = 0; const bytes = Buffer.from('shared data');
  const scopeStore = { read: () => ({ scopes }) };
  const fileTransfer = { async download({ destination }) { downloads++; writeFileSync(destination, bytes); return { verified: true }; } };
  const change = { objectId: 'extension/fixture/sample.txt', objectType: 'extension-data', version: 1,
    payload: { kind: 'file-reference', scopeId: 'scope-1', path: 'sample.txt', object: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }, formatVersion: 2 } };
  await expect(createExtensionApply({ scopeStore, pendingStore, fileTransfer }).receive(change)).resolves.toMatchObject({ status: 'pending', reason: 'target_unavailable' });
  scopes = [{ scopeId: 'scope-1', state: 'approved', scanComplete: true, extensionName: 'fixture', absoluteRoot: data }];
  const restarted = createExtensionApply({ scopeStore, pendingStore, fileTransfer });
  expect(await restarted.retryPending()).toMatchObject([{ status: 'applied' }]);
  expect(readFileSync(join(data, 'sample.txt'), 'utf8')).toBe('shared data');
  await restarted.receive(change); expect(downloads).toBe(1);
  await restarted.receive({ ...change, version: 2 });
  expect(await restarted.receive(change)).toMatchObject({ status: 'applied' }); expect(downloads).toBe(2);
});
it('preserves files after a corrupt download and requires an adapter for databases', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'extension-apply-')); const data = join(root, 'data'); mkdirSync(data); writeFileSync(join(data, 'sample.db'), 'previous');
  const apply = createExtensionApply({ scopeStore: { read: () => ({ scopes: [{ scopeId: 'scope-1', state: 'approved', scanComplete: true, extensionName: 'fixture', absoluteRoot: data }] }) },
    pendingStore: createDeviceStore({ filePath: join(root, 'pending'), safeStorage: storage }),
    fileTransfer: { async download({ destination }) { writeFileSync(destination, 'corrupt'); return { verified: true }; } } });
  const change = { objectId: 'extension/fixture/sample.db', objectType: 'extension-data', version: 1,
    payload: { kind: 'file-reference', scopeId: 'scope-1', path: 'sample.db', object: { sha256: 'a'.repeat(64), bytes: 7 }, formatVersion: 2 } };
  expect(await apply.receive(change)).toMatchObject({ status: 'unsupported', reason: 'adapter_required' });
  expect(readFileSync(join(data, 'sample.db'), 'utf8')).toBe('previous');
  expect(await apply.receive({ ...change, objectId: 'extension/fixture/sample.txt', payload: { ...change.payload, path: 'sample.txt' } })).toMatchObject({ status: 'failed', reason: 'object_integrity_failed' });
});
