import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { acquireDataLock } = require('../sync-server/process-lock.mjs') as any;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('allows one server process to own the data directory and releases its own lock', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-process-lock-')); roots.push(root);
  const lock = acquireDataLock(root);
  expect(() => acquireDataLock(root)).toThrow(/already_running/u);
  lock.release();
  const next = acquireDataLock(root);
  next.release();
});

it('removes a stale process lock left by a stopped server', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-stale-lock-')); roots.push(root);
  require('node:fs').writeFileSync(join(root, '.sync-server.pid'), '2147483647\n');
  const lock = acquireDataLock(root);
  lock.release();
});

it('replaces a legacy lock whose PID was reused after a container restart', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-reused-pid-lock-')); roots.push(root);
  require('node:fs').writeFileSync(join(root, '.sync-server.pid'), `${process.pid}\n`);
  const lock = acquireDataLock(root);
  lock.release();
});
