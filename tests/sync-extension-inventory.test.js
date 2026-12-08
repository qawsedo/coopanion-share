import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
const require = createRequire(import.meta.url);
const key = randomBytes(32);
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString(value) { const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]); },
  decryptString(value) { const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
    decipher.setAuthTag(value.subarray(-16)); return Buffer.concat([decipher.update(value.subarray(12, -16)), decipher.final()]).toString(); },
};
const entry = { name: 'fixture-world', version: '1.0.0', kind: 'world', source: 'installed', worldIds: ['fixture'],
  platforms: [], installedState: 'installed', runningVersion: '1.0.0', reason: null };
const privateData = join(process.cwd(), 'private-data');
const report = { generation: 1, extensions: [entry], localContext: { dataDir: privateData, extensions: {
  'fixture-world': { packageRoot: join(process.cwd(), 'private-program'), config: {} },
}, bindings: { 'fixture-world': { roots: { 'ctx.dataDir': { rootKind: 'deployment-data', absoluteRoot: privateData } } } } } };

it('encrypts local context and persists monotonic generations without acknowledging newer content', () => {
  const { createExtensionInventory } = require('../app/sync/extension-inventory.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'inventory-')); const filePath = join(root, 'inventory.bin');
  try {
    let store = createExtensionInventory({ filePath, safeStorage });
    expect(store.current()).toBeNull();
    store.update(report); expect(store.pending()).toMatchObject({ protocolVersion: 2, generation: 1, extensions: [entry] });
    expect(store.pending()).not.toHaveProperty('localContext');
    expect(readFileSync(filePath).includes(Buffer.from('private-data'))).toBe(false);
    store.update(report); expect(store.current().generation).toBe(1);
    store.update({ ...report, extensions: [{ ...entry, version: '2.0.0', installedState: 'pending-install' }] });
    store.acknowledge(1); expect(store.pending().generation).toBe(2);
    store = createExtensionInventory({ filePath, safeStorage });
    expect(store.current().localContext).toEqual(report.localContext);
    store.update({ complete: false, reason: 'manifest_unreadable' });
    expect(store.current()).toMatchObject({ generation: 2, stale: true, extensions: [{ version: '2.0.0' }] });
    expect(store.pending()).toBeNull();
    store.update({ ...report, extensions: [{ ...entry, version: '2.0.0', installedState: 'pending-install' }] });
    store.acknowledge(2); expect(store.pending()).toBeNull();
    store.update({ ...report, extensions: [] }); expect(store.pending()).toMatchObject({ generation: 3, extensions: [] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('merges pending installations and removals using only direct package metadata', () => {
  const { mergeInstalledInventory } = require('../app/sync/extension-inventory.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'inventory-merge-'));
  try {
    mkdirSync(join(root, 'node_modules', 'fixture-world'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'fixture-new'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { 'fixture-new': '^3', 'fixture-world': '^2' } }));
    writeFileSync(join(root, 'node_modules', 'fixture-world', 'package.json'), JSON.stringify({ name: 'fixture-world', version: '2.0.0', cortico: { kind: 'world' } }));
    writeFileSync(join(root, 'node_modules', 'fixture-new', 'package.json'), JSON.stringify({ name: 'fixture-new', version: '3.0.0', cortico: { kind: 'provider' }, os: ['linux'] }));
    const merged = mergeInstalledInventory({ report, extensionsDir: root });
    expect(merged.extensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'fixture-world', version: '2.0.0', runningVersion: '1.0.0', installedState: 'pending-install' }),
      expect.objectContaining({ name: 'fixture-new', version: '3.0.0', runningVersion: null, installedState: 'pending-install', platforms: ['linux'] }),
    ]));
    const idle = mergeInstalledInventory({ report: { ...report, extensions: [{ ...entry, runningVersion: null }] }, extensionsDir: root });
    expect(idle.extensions.find(item => item.name === entry.name)).toMatchObject({ version: '2.0.0', runningVersion: null, installedState: 'pending-install' });
    expect(idle.localContext.bindings).toEqual(report.localContext.bindings);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: {} }));
    const removed = mergeInstalledInventory({ report, extensionsDir: root });
    expect(removed.extensions).toEqual([expect.objectContaining({ name: 'fixture-world', version: null, runningVersion: '1.0.0', installedState: 'pending-uninstall' })]);
    writeFileSync(join(root, 'package.json'), '{broken');
    expect(() => mergeInstalledInventory({ report, extensionsDir: root })).toThrow();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('rejects malformed complete reports without replacing the previous inventory', () => {
  const { createExtensionInventory } = require('../app/sync/extension-inventory.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'inventory-invalid-'));
  try {
    const store = createExtensionInventory({ filePath: join(root, 'state.bin'), safeStorage }); store.update(report);
    expect(() => store.update({ ...report, extensions: [entry, entry] })).toThrow('invalid_extension_inventory');
    expect(store.current().extensions).toEqual([entry]);
    expect(() => store.acknowledge(2)).toThrow('invalid_inventory_acknowledgement');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('invalidates the running child snapshot until a fresh Core inventory arrives', () => {
  const { createExtensionInventory, createInventoryCollector } = require('../app/sync/extension-inventory.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'inventory-lifecycle-'));
  try {
    const store = createExtensionInventory({ filePath: join(root, 'state.bin'), safeStorage });
    const collector = createInventoryCollector({ inventory: store, extensionsDir: join(root, 'extensions') });
    collector.accept({ ...report, extensions: [{ ...entry, source: 'bundled' }] });
    expect(store.pending()).not.toBeNull();
    collector.coreState('restarting'); collector.refresh();
    expect(store.current()).toMatchObject({ stale: true, reason: 'core_unavailable' });
    expect(store.pending()).toBeNull();
    collector.coreState('running'); collector.refresh(); expect(store.pending()).toBeNull();
    collector.accept({ ...report, extensions: [{ ...entry, source: 'bundled' }] });
    expect(store.current().stale).toBe(false);
    collector.coreState('stopped'); expect(store.pending()).toBeNull();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

