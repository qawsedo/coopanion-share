import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readExtensionManifest, validateExtensionArchive } = require('../app/sync/extension-manifest.cjs');
const { classifyExtensionPath, sharedExtensionObjectId } = require('../app/sync/extension-policy.cjs');

function archive(files) {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, Buffer.from(value)]))));
}

describe('extension package contract', () => {
  it('reads package identity and digest', () => {
    const bytes = archive({
      'package.json': JSON.stringify({ name: '@fixture/calendar-tools', version: '1.2.3', main: 'index.js' }),
      'index.js': 'module.exports = {}',
    });
    const manifest = readExtensionManifest(bytes);
    expect(manifest).toMatchObject({ name: '@fixture/calendar-tools', version: '1.2.3', bytes: bytes.length });
    expect(manifest.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(validateExtensionArchive(bytes)).toEqual(manifest);
  });

  it('rejects traversal and unsupported package dependencies', () => {
    expect(() => validateExtensionArchive(archive({ 'package.json': JSON.stringify({ name: 'fixture', version: '1.0.0', dependencies: { local: 'file:../local' } }), 'index.js': '' }))).toThrow(/local dependency/iu);
    expect(() => validateExtensionArchive(archive({ '../escape.js': 'bad', 'package.json': JSON.stringify({ name: 'fixture', version: '1.0.0' }) }))).toThrow(/path/iu);
  });

  it('classifies shared and private data paths and creates stable object ids', () => {
    expect(classifyExtensionPath('calendar-tools/data/templates.json')).toBe('shared');
    expect(classifyExtensionPath('calendar-tools/auth/session.json')).toBe('private');
    expect(classifyExtensionPath('calendar-tools/cache/index.json')).toBe('private');
    expect(sharedExtensionObjectId('calendar-tools', 'data/templates.json')).toBe('extension/calendar-tools/data/templates.json');
    expect(() => sharedExtensionObjectId('calendar-tools', '../secrets')).toThrow(/path/iu);
  });
});
