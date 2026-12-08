import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { createBackupStore } = require('../sync-server/backup-store.mjs') as any;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function writeDatabase(path: string, value: string) {
  const database = new DatabaseSync(path);
  try {
    database.exec('CREATE TABLE IF NOT EXISTS fixture_value (value TEXT); DELETE FROM fixture_value');
    database.prepare('INSERT INTO fixture_value VALUES (?)').run(value);
  } finally { database.close(); }
}
function readDatabase(bytes: Buffer) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'backup-snapshot-read-')); roots.push(root);
  const file = join(root, 'snapshot.sqlite'); writeFileSync(file, bytes);
  const database = new DatabaseSync(file, { readOnly: true });
  try { return database.prepare('SELECT value FROM fixture_value').get()?.value; } finally { database.close(); }
}

it('creates an immutable staged backup and verifies it from disk', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-store-')); roots.push(root);
  const source = join(root, 'source');
  writeFileSync(join(root, 'source.txt'), 'ignored');
  const backupRoot = join(root, 'backups');
  const dataDir = join(source, 'data');
  require('node:fs').mkdirSync(join(dataDir, 'objects'), { recursive: true });
  writeDatabase(join(dataDir, 'sync.sqlite'), 'sqlite');
  writeFileSync(join(dataDir, 'objects', 'one.bin'), 'object');
  const store = createBackupStore({ dataDir, backupRoot, keyId: 'key-1', encryptionKey: Buffer.alloc(32, 4) });
  const created = store.create({ now: '2026-12-01T00:00:00.000Z' });
  expect(created.manifest.files.map((file: any) => file.path)).toEqual(['objects/one.bin', 'sync.sqlite']);
  expect(store.verify(created.backupId)).toMatchObject({ valid: true });
  expect(existsSync(join(backupRoot, created.backupId, 'manifest.json'))).toBe(true);
  expect(() => store.create({ backupId: created.backupId })).toThrow(/immutable/iu);
  expect(readDatabase(store.readFile(created.backupId, 'sync.sqlite'))).toBe('sqlite');
});

it('encrypts backup file contents and rejects an incorrect decryption key', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-crypto-')); roots.push(root);
  const source = join(root, 'source');
  require('node:fs').mkdirSync(source, { recursive: true });
  writeDatabase(join(source, 'sync.sqlite'), 'private metadata');
  const key = Buffer.alloc(32, 41);
  const store = createBackupStore({ dataDir: source, backupRoot: join(root, 'backups'), keyId: 'key-1', encryptionKey: key });
  const created = store.create();
  expect(created.manifest).toMatchObject({ encryption: 'aes-256-gcm' });
  expect(readFileSync(join(root, 'backups', created.backupId, 'sync.sqlite'), 'utf8')).not.toContain('private metadata');
  expect(readDatabase(store.readFile(created.backupId, 'sync.sqlite'))).toBe('private metadata');
  const wrongKey = createBackupStore({ dataDir: source, backupRoot: join(root, 'backups'), keyId: 'key-2', encryptionKey: Buffer.alloc(32, 42) });
  expect(() => wrongKey.readFile(created.backupId, 'sync.sqlite')).toThrow();
});

it('protects the current state before restoring a verified backup and rolls invalid archives back', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-restore-')); roots.push(root);
  const dataDir = join(root, 'data');
  require('node:fs').mkdirSync(dataDir, { recursive: true });
  writeDatabase(join(dataDir, 'sync.sqlite'), 'before');
  const backupRoot = join(root, 'backups');
  const store = createBackupStore({ dataDir, backupRoot, keyId: 'key-1', encryptionKey: Buffer.alloc(32, 9) });
  const saved = store.create({ backupId: 'backup-saved-0001' });
  writeDatabase(join(dataDir, 'sync.sqlite'), 'current');
  const restored = store.restore(saved.backupId, { stopped: true });
  expect(readDatabase(readFileSync(join(dataDir, 'sync.sqlite')))).toBe('before');
  expect(readDatabase(store.readFile(restored.protectionBackupId, 'sync.sqlite'))).toBe('current');

  const corrupted = store.create({ backupId: 'backup-bad-archive' });
  writeFileSync(join(backupRoot, corrupted.backupId, 'sync.sqlite'), 'invalid bytes');
  const protectionBefore = store.list().length;
  expect(() => store.restore(corrupted.backupId, { stopped: true })).toThrow(/digest|integrity/iu);
  expect(readDatabase(readFileSync(join(dataDir, 'sync.sqlite')))).toBe('before');
  expect(store.list()).toHaveLength(protectionBefore);
});

it('backs up and restores Core data and shared extension packages as separate roots', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-backup-roots-')); roots.push(root);
  const dataDir = join(root, 'sync-data');
  const coreData = join(root, 'core-data');
  const extensions = join(root, 'extensions');
  require('node:fs').mkdirSync(join(dataDir, 'objects'), { recursive: true });
  require('node:fs').mkdirSync(join(coreData, 'home'), { recursive: true });
  require('node:fs').mkdirSync(join(extensions, 'package'), { recursive: true });
  writeDatabase(join(dataDir, 'sync.sqlite'), 'db');
  writeFileSync(join(coreData, 'home', 'chat.jsonl'), 'conversation');
  writeFileSync(join(extensions, 'package', 'index.js'), 'extension');
  const store = createBackupStore({ dataDir, backupRoot: join(root, 'backups'), keyId: 'key-1', encryptionKey: Buffer.alloc(32, 23),
    extraSources: { 'core-data': coreData, 'shared-extensions': extensions }, restoreTargets: { 'core-data': coreData, 'shared-extensions': extensions } });
  const backup = store.create({ backupId: 'backup-all-roots-01' });
  expect(backup.manifest.files.map((file: any) => file.path)).toEqual(['sync.sqlite', 'core-data/home/chat.jsonl', 'shared-extensions/package/index.js']);
  writeFileSync(join(coreData, 'home', 'chat.jsonl'), 'changed');
  writeFileSync(join(extensions, 'package', 'index.js'), 'changed');
  store.restore(backup.backupId, { stopped: true });
  expect(readFileSync(join(coreData, 'home', 'chat.jsonl'), 'utf8')).toBe('conversation');
  expect(readFileSync(join(extensions, 'package', 'index.js'), 'utf8')).toBe('extension');
});
