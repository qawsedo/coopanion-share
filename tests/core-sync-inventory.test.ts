import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSyncInventory } from '../core/sync-inventory.ts';

it('reports real bundled and direct extension versions with local paths kept separate', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'core-inventory-'));
  try {
    const pkg = (name: string, data: object) => {
      const dir = join(root, name); mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify(data)); return dir;
    };
    const bundledRoot = pkg('bundled', { name: 'fixture-bundled', version: '2.0.0', os: ['win32'] });
    const extensionsDir = join(root, 'extensions');
    mkdirSync(extensionsDir); writeFileSync(join(extensionsDir, 'package.json'), JSON.stringify({ dependencies: {
      'fixture-world': '1.0.0', 'fixture-missing': '1.0.0',
    } }));
    pkg('extensions/node_modules/fixture-world', { name: 'fixture-world', version: '1.0.0', cortico: { kind: 'world' } });
    pkg('extensions/node_modules/fixture-transitive', { name: 'fixture-transitive', version: '7.0.0' });
    const report = buildSyncInventory({ bundled: [{ name: 'fixture-bundled', packageRoot: bundledRoot, kind: 'world', worldIds: ['gallery'] }],
      extensions: { dir: extensionsDir, records: [
        { name: 'fixture-world', version: '1.0.0', kind: 'world', loaded: true, worldId: 'notes' },
        { name: 'fixture-missing', version: null, loaded: false },
      ], worldOwners: { notes: 'fixture-world' } },
      config: { worlds: { gallery: { dataDir: 'local-gallery' } } }, dataDir: join(root, 'data') });
    expect(report.extensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'fixture-bundled', version: '2.0.0', platforms: ['win32'], source: 'bundled', runningVersion: '2.0.0' }),
      expect.objectContaining({ name: 'fixture-world', version: '1.0.0', worldIds: ['notes'], source: 'installed', runningVersion: '1.0.0' }),
      expect.objectContaining({ name: 'fixture-missing', version: null, installedState: 'failed', reason: 'package_missing' }),
    ]));
    expect(report.extensions).toHaveLength(3);
    expect(JSON.stringify(report.extensions)).not.toContain(root.replaceAll('\\', '\\\\'));
    expect(report.localContext.dataDir).toBe(join(root, 'data'));
    expect(report.localContext.extensions['fixture-bundled']).toMatchObject({ packageRoot: bundledRoot, config: { gallery: { dataDir: 'local-gallery' } } });
    expect(report.localContext.bindings['fixture-bundled'].roots['ctx.dataDir']).toEqual({ rootKind: 'deployment-data', absoluteRoot: join(root, 'data') });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('preserves installed and running versions separately across an on-disk upgrade', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'core-upgrade-'));
  try {
    mkdirSync(join(root, 'node_modules', 'fixture-world'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { 'fixture-world': '^2' } }));
    writeFileSync(join(root, 'node_modules', 'fixture-world', 'package.json'), JSON.stringify({ name: 'fixture-world', version: '2.0.0', cortico: { kind: 'world' } }));
    const report = buildSyncInventory({ bundled: [], extensions: { dir: root, records: [
      { name: 'fixture-world', version: '1.0.0', loaded: true, kind: 'world', worldId: 'fixture' },
    ], worldOwners: {} }, config: {}, dataDir: join(root, 'data') });
    expect(report.extensions[0]).toMatchObject({ version: '2.0.0', runningVersion: '1.0.0', installedState: 'pending-install' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('does not flag an installed idle bot package as waiting for restart', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'core-idle-'));
  try {
    mkdirSync(join(root, 'node_modules', 'fixture-bot'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { 'fixture-bot': '^1' } }));
    writeFileSync(join(root, 'node_modules', 'fixture-bot', 'package.json'), JSON.stringify({ name: 'fixture-bot', version: '1.0.0', cortico: { kind: 'bot' } }));
    const report = buildSyncInventory({ bundled: [], extensions: { dir: root, records: [
      { name: 'fixture-bot', version: '1.0.0', loaded: false, idle: true, kind: 'bot' },
    ], worldOwners: {} }, config: {}, dataDir: join(root, 'data') });
    expect(report.extensions[0]).toMatchObject({ version: '1.0.0', runningVersion: null, installedState: 'installed', reason: null });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
