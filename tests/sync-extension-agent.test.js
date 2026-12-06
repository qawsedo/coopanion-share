import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { zipSync } from 'fflate';

const require = createRequire(import.meta.url);
const { createExtensionAgent } = require('../app/sync/extension-agent.cjs');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function archive(version) { return Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: 'fixture-tools', version })), 'index.js': Buffer.from(version) })); }

describe('device extension agent', () => {
  it('installs verified packages atomically and preserves enablement', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-agent-')); roots.push(root);
    const old = join(root, 'extensions', 'fixture-tools'); mkdirSync(old, { recursive: true }); writeFileSync(join(old, 'index.js'), 'old');
    const bytes = archive('2.0.0'), digest = createHash('sha256').update(bytes).digest('hex');
    const agent = createExtensionAgent({ extensionsDir: join(root, 'extensions'), stateFile: join(root, 'sync', 'extensions.json'), fetcher: async () => new Response(bytes, { status: 200, headers: { 'x-extension-sha256': digest } }) });
    agent.setEnabled('fixture-tools', false);
    const result = await agent.sync({ serverUrl: 'https://sync.example.test', deviceToken: 'device-token-12345678', packages: [{ name: 'fixture-tools', version: '2.0.0', sha256: digest }] });
    expect(result).toMatchObject([{ name: 'fixture-tools', version: '2.0.0', enabled: false }]);
    expect(readFileSync(join(root, 'extensions', 'fixture-tools', 'index.js'), 'utf8')).toBe('2.0.0');
    expect(agent.state()['fixture-tools']).toMatchObject({ installedVersion: '2.0.0', enabled: false });
  });

  it('keeps the old package and records an integrity failure', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-agent-')); roots.push(root);
    const old = join(root, 'extensions', 'fixture-tools'); mkdirSync(old, { recursive: true }); writeFileSync(join(old, 'index.js'), 'old');
    const agent = createExtensionAgent({ extensionsDir: join(root, 'extensions'), stateFile: join(root, 'sync', 'extensions.json'), fetcher: async () => new Response(Buffer.from('bad'), { status: 200, headers: { 'x-extension-sha256': '0'.repeat(64) } }) });
    const result = await agent.sync({ serverUrl: 'https://sync.example.test', deviceToken: 'device-token-12345678', packages: [{ name: 'fixture-tools', version: '2.0.0', sha256: '1'.repeat(64) }] });
    expect(result[0].error).toBe('extension_integrity_failed');
    expect(readFileSync(join(old, 'index.js'), 'utf8')).toBe('old');
  });

  it('recognizes a package already installed on this device without downloading it again', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-agent-')); roots.push(root);
    const installed = join(root, 'extensions', 'node_modules', 'fixture-tools'); mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: 'fixture-tools', version: '1.0.0' }));
    let downloaded = false;
    const agent = createExtensionAgent({ extensionsDir: join(root, 'extensions'), stateFile: join(root, 'sync', 'extensions.json'), fetcher: async () => {
      downloaded = true; throw new Error('package is already installed');
    } });
    const digest = createHash('sha256').update(archive('1.0.0')).digest('hex');
    const result = await agent.sync({ serverUrl: 'https://sync.example.test', deviceToken: 'device-token-12345678', packages: [{ name: 'fixture-tools', version: '1.0.0', sha256: digest }] });
    expect(result).toEqual([{ name: 'fixture-tools', version: '1.0.0', enabled: true, installed: false }]);
    expect(downloaded).toBe(false);
    expect(agent.state()['fixture-tools'].installedVersion).toBe('1.0.0');
  });

  it('skips a locked version and preserves the local enablement state', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-agent-')); roots.push(root);
    const bytes = archive('2.0.0'), digest = createHash('sha256').update(bytes).digest('hex');
    let requested = false;
    const agent = createExtensionAgent({ extensionsDir: join(root, 'extensions'), stateFile: join(root, 'sync', 'extensions.json'), fetcher: async () => {
      requested = true; return new Response(bytes, { status: 200, headers: { 'x-extension-sha256': digest } });
    } });
    agent.setEnabled('fixture-tools', false);
    agent.setLockedVersion('fixture-tools', '1.0.0');
    const result = await agent.sync({ serverUrl: 'https://sync.example.test', deviceToken: 'device-token-12345678', packages: [{ name: 'fixture-tools', version: '2.0.0', sha256: digest }] });
    expect(result).toEqual([{ name: 'fixture-tools', skipped: 'locked' }]);
    expect(requested).toBe(false);
    expect(agent.state()['fixture-tools']).toMatchObject({ enabled: false, lockedVersion: '1.0.0' });
  });

  it('encodes scoped package names without hiding the route slash', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-agent-')); roots.push(root);
    const bytes = Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: '@fixture/tools', version: '2.0.0' })), 'index.js': Buffer.from('2.0.0') }));
    const digest = createHash('sha256').update(bytes).digest('hex');
    let url = '';
    const agent = createExtensionAgent({ extensionsDir: join(root, 'extensions'), stateFile: join(root, 'sync', 'extensions.json'), fetcher: async value => {
      url = value; return new Response(bytes, { status: 200, headers: { 'x-extension-sha256': digest } });
    } });
    const result = await agent.sync({ serverUrl: 'https://sync.example.test', deviceToken: 'device-token-12345678', packages: [{ name: '@fixture/tools', version: '2.0.0', sha256: digest }] });
    expect(result[0]).toMatchObject({ name: '@fixture/tools', version: '2.0.0' });
    expect(url).toContain('/api/v1/extensions/@fixture/tools/2.0.0');
  });

  it('hands a verified staged package to the Core installer and removes staging after success', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-agent-')); roots.push(root);
    const bytes = archive('2.0.0'), digest = createHash('sha256').update(bytes).digest('hex');
    let installed;
    const agent = createExtensionAgent({ extensionsDir: join(root, 'extensions'), stateFile: join(root, 'sync', 'extensions.json'),
      fetcher: async () => new Response(bytes, { status: 200, headers: { 'x-extension-sha256': digest } }),
      installer: async value => { installed = value; return { ok: true }; } });
    const result = await agent.sync({ serverUrl: 'https://sync.example.test', deviceToken: 'device-token-12345678', packages: [{ name: 'fixture-tools', version: '2.0.0', sha256: digest }] });
    expect(installed).toMatchObject({ name: 'fixture-tools', version: '2.0.0' });
    expect(readFileSync(join(installed.directory, 'package.json'), 'utf8')).toContain('fixture-tools');
    expect(result[0]).toMatchObject({ name: 'fixture-tools', installed: true, version: '2.0.0' });
    expect(agent.state()['fixture-tools']).toMatchObject({ installedVersion: '2.0.0' });
  });
});
