import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs');
const { classifyExtensionPath, sharedExtensionObjectId } = require('../app/sync/extension-policy.cjs');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function extension(root, name, sharedData) {
  const directory = join(root, 'extensions', ...name.split('/'));
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', coopanion: { sharedData } }));
  return directory;
}

describe('shared extension data', () => {
  it('does not upload sensitive content added under an approved or declared data root', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-data-')); roots.push(root);
    const directory = extension(root, 'fixture-tools', ['data']); const data = join(directory, 'data'); mkdirSync(data);
    writeFileSync(join(data, 'settings.json'), '{"password":"private-value"}');
    const source = createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions') });
    expect(source.scan()).toEqual([]);
    expect(source.canDeleteMissingExtensionObject('extension/fixture-tools/data/previous.json')).toBe(false);
  });
  it('scans only declared shared paths and rejects private declarations', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-data-')); roots.push(root);
    const directory = extension(root, 'fixture-tools', ['data']);
    mkdirSync(join(directory, 'data'), { recursive: true });
    writeFileSync(join(directory, 'data', 'templates.json'), '{"shared":true}');
    mkdirSync(join(directory, 'auth'), { recursive: true });
    writeFileSync(join(directory, 'auth', 'token.json'), '{"secret":true}');
    const source = createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions') });
    expect(source.scan()).toEqual([expect.objectContaining({ objectId: 'extension/fixture-tools/data/templates.json', objectType: 'extension-data' })]);
    expect(source.canDeleteMissingExtensionObject('extension/fixture-tools/data/removed.json')).toBe(true);
    expect(source.canDeleteMissingExtensionObject('extension/fixture-tools/auth/token.json')).toBe(false);
    expect(classifyExtensionPath('fixture-tools/auth/token.json')).toBe('private');
    expect(() => sharedExtensionObjectId('fixture-tools', 'auth/token.json')).toThrow(/private/iu);
  });

  it('applies shared changes while preserving private files', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-data-')); roots.push(root);
    const directory = extension(root, '@fixture/tools', ['data']);
    mkdirSync(join(directory, 'auth'), { recursive: true });
    writeFileSync(join(directory, 'auth', 'token.json'), 'keep-local');
    const source = createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions') });
    const objectId = 'extension/@fixture/tools/data/settings.json';
    source.apply({ objectId, objectType: 'extension-data', payload: { kind: 'file', path: 'data/settings.json', contentBase64: Buffer.from('shared').toString('base64') } });
    expect(readFileSync(join(directory, 'data', 'settings.json'), 'utf8')).toBe('shared');
    source.apply({ objectId, objectType: 'extension-data', payload: { kind: 'deleted', path: 'data/settings.json' } });
    expect(() => readFileSync(join(directory, 'data', 'settings.json'))).toThrow();
    expect(readFileSync(join(directory, 'auth', 'token.json'), 'utf8')).toBe('keep-local');
  });

  it('uses portable object ids for scoped extension names and Unicode file paths', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-data-')); roots.push(root);
    const name = '@fixture/tools'; const directory = extension(root, name, ['data']);
    mkdirSync(join(directory, 'data'), { recursive: true }); writeFileSync(join(directory, 'data', '共享.json'), 'local');
    const source = createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions') });
    const [change] = source.scan();
    expect(change.objectId).toMatch(/^extension-v2\//u);
    expect(Buffer.byteLength(change.objectId)).toBeLessThanOrEqual(4096);
    source.apply({ ...change, payload: { kind: 'file', path: 'data/共享.json', contentBase64: Buffer.from('remote').toString('base64') } });
    expect(readFileSync(join(directory, 'data', '共享.json'), 'utf8')).toBe('remote');
  });

  it('scans and applies an explicitly approved discovered scope', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-data-')); roots.push(root);
    const directory = extension(root, 'fixture-tools', []); const dataRoot = join(root, 'external', 'gallery');
    mkdirSync(dataRoot, { recursive: true }); writeFileSync(join(dataRoot, 'items.json'), '{"local":true}');
    const scope = { extensionName: 'fixture-tools', scopeId: 'a'.repeat(64), state: 'approved', absoluteRoot: dataRoot };
    const source = createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions'), extensionScopes: () => [scope] });
    const { sharedExtensionObjectId } = require('../app/sync/extension-policy.cjs');
    const objectId = sharedExtensionObjectId('fixture-tools', `scope-${scope.scopeId}/items.json`);
    expect(source.scan()).toEqual([expect.objectContaining({ objectId, objectType: 'extension-data' })]);
    source.apply({ objectId, objectType: 'extension-data', payload: { kind: 'file', path: `scope-${scope.scopeId}/items.json`, contentBase64: Buffer.from('{"remote":true}').toString('base64') } });
    expect(readFileSync(join(dataRoot, 'items.json'), 'utf8')).toBe('{"remote":true}');
  });

  it('does not authorize deletion when an approved extension data root is unavailable', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-extension-data-')); roots.push(root);
    extension(root, 'fixture-tools', []);
    const scope = { extensionName: 'fixture-tools', scopeId: 'b'.repeat(64), state: 'unavailable', absoluteRoot: join(root, 'external', 'missing') };
    const source = createSyncSourceAdapter({ homeDir: root, extensionsDir: join(root, 'extensions'), extensionScopes: () => [scope] });
    source.scan();
    expect(source.canDeleteMissingExtensionObject(`extension/fixture-tools/scope-${scope.scopeId}/items.json`)).toBe(false);
  });
});
