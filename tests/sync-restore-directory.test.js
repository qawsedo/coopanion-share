import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const require = createRequire(import.meta.url);
const { replaceRestoredEntries } = require('../app/sync/restore-directory.cjs');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it.skipIf(process.platform !== 'win32')('restores while Windows holds the active data directory as a process working directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'coo-restore-locked-'));
  roots.push(root);
  const dataDir = join(root, 'data');
  const restoredDir = join(root, 'restored');
  const backupDir = join(root, 'data.sync-backup');
  mkdirSync(join(dataDir, 'home'), { recursive: true });
  mkdirSync(join(restoredDir, 'home'), { recursive: true });
  writeFileSync(join(dataDir, 'home', 'memory.md'), 'local');
  writeFileSync(join(restoredDir, 'home', 'memory.md'), 'server');
  const holder = spawn(process.execPath, ['-e', "process.send('ready'); setInterval(() => {}, 1000)"], { cwd: dataDir, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  try {
    await once(holder, 'message');
    expect(() => require('node:fs').renameSync(dataDir, join(root, 'renamed'))).toThrow();
    replaceRestoredEntries({ dataDir, restoredDir, backupDir });
    expect(readFileSync(join(dataDir, 'home', 'memory.md'), 'utf8')).toBe('server');
    expect(readFileSync(join(backupDir, 'home', 'memory.md'), 'utf8')).toBe('local');
  } finally {
    const exited = once(holder, 'exit'); holder.kill(); await exited;
  }
});

it('replaces snapshot entries while retaining the active data directory and Electron profile', () => {
  const root = mkdtempSync(join(tmpdir(), 'coo-restore-directory-'));
  roots.push(root);
  const dataDir = join(root, 'data');
  const restoredDir = join(root, 'restored');
  const backupDir = join(root, 'data.sync-backup');
  mkdirSync(join(dataDir, 'home'), { recursive: true });
  mkdirSync(join(dataDir, 'Local Storage'), { recursive: true });
  mkdirSync(join(dataDir, 'sync-local'), { recursive: true });
  mkdirSync(join(restoredDir, 'Local Storage'), { recursive: true });
  mkdirSync(join(restoredDir, 'sync-local'), { recursive: true });
  mkdirSync(join(restoredDir, 'home'), { recursive: true });
  writeFileSync(join(dataDir, 'home', 'memory.md'), 'local');
  writeFileSync(join(dataDir, 'Local Storage', 'profile'), 'electron');
  writeFileSync(join(dataDir, 'sync-local', 'credential'), 'local-credential');
  writeFileSync(join(restoredDir, 'Local Storage', 'profile'), 'old-snapshot-profile');
  writeFileSync(join(restoredDir, 'sync-local', 'credential'), 'remote-credential');
  writeFileSync(join(restoredDir, 'home', 'memory.md'), 'server');

  replaceRestoredEntries({ dataDir, restoredDir, backupDir });

  expect(readFileSync(join(dataDir, 'home', 'memory.md'), 'utf8')).toBe('server');
  expect(readFileSync(join(backupDir, 'home', 'memory.md'), 'utf8')).toBe('local');
  expect(readFileSync(join(dataDir, 'Local Storage', 'profile'), 'utf8')).toBe('electron');
  expect(readFileSync(join(dataDir, 'sync-local', 'credential'), 'utf8')).toBe('local-credential');
  expect(readdirSync(dataDir)).toContain('Local Storage');
});

it('rolls replaced entries back if installing a later snapshot entry fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'coo-restore-rollback-'));
  roots.push(root);
  const dataDir = join(root, 'data');
  const restoredDir = join(root, 'restored');
  const backupDir = join(root, 'data.sync-backup');
  for (const name of ['a', 'b']) {
    mkdirSync(join(dataDir, name), { recursive: true });
    mkdirSync(join(restoredDir, name), { recursive: true });
    writeFileSync(join(dataDir, name, 'value'), `local-${name}`);
    writeFileSync(join(restoredDir, name, 'value'), `server-${name}`);
  }
  let renames = 0;
  const rename = (...args) => {
    renames++;
    if (renames === 4) throw Object.assign(new Error('injected install failure'), { code: 'EPERM' });
    return require('node:fs').renameSync(...args);
  };
  expect(() => replaceRestoredEntries({ dataDir, restoredDir, backupDir, rename }))
    .toThrow(expect.objectContaining({ code: 'EPERM' }));

  expect(readFileSync(join(dataDir, 'a', 'value'), 'utf8')).toBe('local-a');
  expect(readFileSync(join(dataDir, 'b', 'value'), 'utf8')).toBe('local-b');
  expect(existsSync(backupDir)).toBe(false);
});

it.each(['Session Storage', 'Service Worker', 'WebStorage'])('preserves the live Electron %s directory from older snapshots', name => {
  const root = mkdtempSync(join(tmpdir(), 'coo-restore-profile-')); roots.push(root);
  const dataDir = join(root, 'data'), restoredDir = join(root, 'restored');
  for (const dir of [dataDir, restoredDir]) mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dataDir, name, 'state'), 'live');
  writeFileSync(join(restoredDir, name, 'state'), 'snapshot');
  replaceRestoredEntries({ dataDir, restoredDir, backupDir: join(root, 'backup') });
  expect(readFileSync(join(dataDir, name, 'state'), 'utf8')).toBe('live');
});

it('backs up local-only persistent roots that the restored snapshot omits', () => {
  const root = mkdtempSync(join(tmpdir(), 'coo-restore-omitted-')); roots.push(root);
  const dataDir = join(root, 'data'), restoredDir = join(root, 'restored'), backupDir = join(root, 'backup');
  mkdirSync(join(dataDir, 'extensions'), { recursive: true }); mkdirSync(restoredDir);
  writeFileSync(join(dataDir, 'extensions', 'package.json'), '{"dependencies":{"fixture-world":"1.0.0"}}');
  replaceRestoredEntries({ dataDir, restoredDir, backupDir });
  expect(existsSync(join(dataDir, 'extensions'))).toBe(false);
  expect(readFileSync(join(backupDir, 'extensions', 'package.json'), 'utf8')).toContain('fixture-world');
});
