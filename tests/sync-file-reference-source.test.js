import { afterEach, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
import { createSyncClient } from '../app/sync/client.cjs';
import { zipSync } from 'fflate';

const require = createRequire(import.meta.url);
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs');
const { createFileTransfer } = require('../app/sync/file-transfer.cjs');
const roots = [], scopeId = 'c'.repeat(64);
const safeStorage = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() };
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function sourceFixture(fileTransfer) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'file-reference-source-')); roots.push(root);
  const extension = join(root, 'extensions', 'fixture-files'), data = join(root, 'data');
  mkdirSync(extension, { recursive: true }); mkdirSync(data);
  writeFileSync(join(extension, 'package.json'), JSON.stringify({ name: 'fixture-files', version: '1.0.0' }));
  const scope = { extensionName: 'fixture-files', scopeId, state: 'approved', absoluteRoot: data };
  return { root, data, source: createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions'),
    extensionScopes: () => [scope], stagingDir: join(root, 'capture'), fileTransfer }) };
}

it('publishes a Unicode large-file reference only after the real object upload completes', async () => {
  const f = await createSyncFixture();
  try {
    const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
    const archive = Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: 'fixture-files', version: '1.0.0', main: 'index.js' })), 'index.js': Buffer.from('module.exports={}') }));
    const receipt = await client.publishExtension({ name: 'fixture-files', version: '1.0.0', archive, idempotencyKey: 'reference-source-package' });
    await client.reportExtensionInstallations([{ name: 'fixture-files', version: '1.0.0', sha256: receipt.package.sha256 }]);
    await client.reportExtensionScopes([{ name: 'fixture-files', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) }]);
    const transfer = createFileTransfer({ client, spoolDir: join(f.root, 'spool'), safeStorage });
    const { source, data } = sourceFixture(transfer), bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 81);
    writeFileSync(join(data, '共享.bin'), bytes);
    const [record] = await source.prepareScan();
    expect(record.payload).toEqual({ kind: 'file-reference', scopeId, path: `scope-${scopeId}/共享.bin`, formatVersion: 2,
      object: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, mediaType: 'application/octet-stream' } });
    expect(await client.downloadFileObject({ sha256: record.payload.object.sha256, start: 0, end: bytes.length - 1 })).toEqual(bytes);
    expect(source.canDeleteMissingExtensionObject(record.objectId)).toBe(true);
  } finally { await f.close(); }
});

it('captures WAL commits once and excludes SQLite sidecars from prepared data', async () => {
  const fixture = sourceFixture(null), databaseFile = join(fixture.data, 'records.bin');
  const writer = new DatabaseSync(databaseFile); let saved;
  const fileTransfer = { async capture(input) {
    const { captureFile } = require('../app/sync/file-snapshot.cjs');
    const destination = join(fixture.root, 'captured.sqlite');
    const result = await captureFile({ file: input.file, destination }); saved = readFileSync(destination);
    return result;
  }, async upload(input) { return { sha256: input.sha256, bytes: input.bytes }; }, pending: () => [] };
  const live = createSyncSourceAdapter({ homeDir: fixture.root, extensionsDir: join(fixture.root, 'extensions'),
    extensionScopes: () => [{ extensionName: 'fixture-files', scopeId, state: 'approved', absoluteRoot: fixture.data }], fileTransfer });
  try {
    writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE notes(value TEXT); INSERT INTO notes VALUES('committed'); BEGIN; INSERT INTO notes VALUES('uncommitted')");
    const records = await live.prepareScan();
    expect(records).toHaveLength(1); expect(saved).toBeDefined();
    const captured = new DatabaseSync(join(fixture.root, 'captured.sqlite'), { readOnly: true });
    try { expect(captured.prepare('SELECT value FROM notes').all().map(row => row.value)).toEqual(['committed']); }
    finally { captured.close(); }
    writer.exec('ROLLBACK');
  } finally { writer.close(); }
});
