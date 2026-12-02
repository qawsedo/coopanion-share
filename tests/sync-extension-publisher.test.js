import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { archiveExtension, createExtensionPublisher, installedExtensionDirectory } = require('../app/sync/extension-publisher.cjs');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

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

expect(archiveExtension).toBeTypeOf('function');
expect(installedExtensionDirectory).toBeTypeOf('function');
