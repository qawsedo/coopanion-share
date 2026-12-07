import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { archiveExtension, createExtensionPublisher, installedExtensionDirectory, installedPackages } = require('../app/sync/extension-publisher.cjs');
const roots = [];
afterEach(() => { vi.useRealTimers(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('archives a built-in installed package and publishes it as market source', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-publisher-')); roots.push(root);
  const dir = join(root, 'fixture-tools'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture-tools', version: '1.0.0', main: 'index.js' }));
  writeFileSync(join(dir, 'index.js'), 'module.exports = {}');
  const calls = [];
  const publisher = createExtensionPublisher({ extensionsDir: root, connection: async () => ({ connected: true }), publish: async input => { calls.push(input); return { ok: true }; } });
  expect(await publisher.publishInstalled('fixture-tools')).toMatchObject({ ok: true });
  expect(calls[0]).toMatchObject({ name: 'fixture-tools', version: '1.0.0', source: 'market' });
});

it('rejects unavailable devices before publishing', async () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-publisher-')); roots.push(root);
  const dir = join(root, 'fixture-tools'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture-tools', version: '1.0.0' }));
  const publisher = createExtensionPublisher({ extensionsDir: root, connection: async () => ({ connected: false }), publish: async () => { throw new Error('must not publish'); } });
  await expect(publisher.publishInstalled('fixture-tools')).rejects.toThrow('sync_device_not_connected');
});

it('reports packages declared as installed in the extension root', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-publisher-')); roots.push(root);
  const dir = join(root, 'node_modules', 'fixture-world'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { 'fixture-world': '1.0.0' } }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture-world', version: '1.0.0' }));
  writeFileSync(join(dir, 'index.js'), 'module.exports = {}');
  expect(installedPackages(root)).toMatchObject([{ name: 'fixture-world', version: '1.0.0', sha256: expect.any(String) }]);
});

expect(archiveExtension).toBeTypeOf('function');
expect(installedExtensionDirectory).toBeTypeOf('function');
expect(installedPackages).toBeTypeOf('function');

it('produces identical package bytes when the clock changes', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-stable-')); roots.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture-tools', version: '1.0.0' }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T00:00:00Z'));
  const first = archiveExtension(root);
  vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
  expect(archiveExtension(root)).toEqual(first);
  writeFileSync(join(root, 'index.js'), 'new content');
  expect(archiveExtension(root)).not.toEqual(first);
});
