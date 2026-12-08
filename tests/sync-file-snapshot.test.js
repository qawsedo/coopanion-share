import { afterEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const fixture = () => { const root = mkdtempSync(join(process.cwd(), 'scratch', 'file-snapshot-')); roots.push(root); return root; };

it('freezes ordinary bytes without replacing an existing destination', async () => {
  const { captureFile } = require('../app/sync/file-snapshot.cjs');
  const root = fixture(), file = join(root, 'notes.json'), destination = join(root, 'frozen');
  const bytes = Buffer.from('{"notes":["saved"]}'); writeFileSync(file, bytes);
  expect(await captureFile({ file, destination })).toMatchObject({ bytes: bytes.length, format: 'file',
    sha256: createHash('sha256').update(bytes).digest('hex') });
  writeFileSync(file, 'later');
  await expect(captureFile({ file, destination })).rejects.toMatchObject({ code: 'EEXIST' });
  expect(readFileSync(destination)).toEqual(bytes);
});

it('captures committed SQLite WAL content while retaining the live writer and excluding its transaction', async () => {
  const { captureFile } = require('../app/sync/file-snapshot.cjs');
  const root = fixture(), file = join(root, 'records.bin'), destination = join(root, 'frozen.sqlite');
  const writer = new DatabaseSync(file); let restored;
  try {
    writer.exec('PRAGMA journal_mode=WAL; CREATE TABLE notes (value TEXT); INSERT INTO notes VALUES (\'committed\')');
    writer.exec('BEGIN; INSERT INTO notes VALUES (\'uncommitted\')');
    const result = await captureFile({ file, destination, writersStopped: false });
    writer.exec('ROLLBACK');
    expect(result).toMatchObject({ format: 'sqlite' });
    restored = new DatabaseSync(destination, { readOnly: true });
    expect(restored.prepare('SELECT value FROM notes').all().map(row => row.value)).toEqual(['committed']);
    expect(Object.values(restored.prepare('PRAGMA integrity_check').get())).toEqual(['ok']);
    writer.exec('INSERT INTO notes VALUES (\'later\')');
    expect(restored.prepare('SELECT count(*) AS count FROM notes').get().count).toBe(1);
  } finally { restored?.close(); writer.close(); }
});

it('does not publish a corrupt SQLite database or an unrecognized database format', async () => {
  const { captureFile } = require('../app/sync/file-snapshot.cjs');
  const root = fixture(), file = join(root, 'notes.db'), destination = join(root, 'frozen');
  writeFileSync(file, 'opaque database');
  await expect(captureFile({ file, destination })).rejects.toMatchObject({ code: 'unsupported_database' });
  writeFileSync(file, Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(100)]));
  await expect(captureFile({ file, destination })).rejects.toThrow();
  expect(existsSync(destination)).toBe(false);
});

it('rejects a source reached through a directory link', async () => {
  const { captureFile } = require('../app/sync/file-snapshot.cjs');
  const root = fixture(), target = join(root, 'target'), link = join(root, 'link');
  mkdirSync(target); writeFileSync(join(target, 'notes'), 'private');
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  const destination = join(root, 'frozen');
  await expect(captureFile({ file: join(link, 'notes'), destination })).rejects.toMatchObject({ code: 'snapshot_symlink' });
  expect(existsSync(destination)).toBe(false);
});
