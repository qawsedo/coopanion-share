/** Installed package metadata for account sync; paths and configuration stay in the local context. */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

type Kind = 'world' | 'provider' | 'bot';
export interface SyncInventoryEntry {
  name: string;
  version: string | null;
  kind: Kind | null;
  source: 'bundled' | 'installed';
  worldIds: string[];
  platforms: string[];
  installedState: 'installed' | 'failed' | 'pending-install' | 'pending-uninstall';
  runningVersion: string | null;
  reason: string | null;
}
interface PackageMetadata { name?: string; version?: string; os?: string[]; cortico?: { kind?: Kind } }
interface BundledPackage { name: string; packageRoot: string; kind: Kind; worldIds: string[] }
interface RunningExtension { name: string; version: string | null; kind?: Kind; loaded: boolean; worldId?: string; idle?: true }
interface InventoryOptions {
  bundled: BundledPackage[];
  extensions: { dir: string; records: RunningExtension[]; worldOwners: Readonly<Record<string, string>> };
  config: { worlds?: Record<string, unknown> };
  dataDir: string;
}

function metadata(root: string, name: string): { value: PackageMetadata | null; reason: string | null } {
  try {
    const value = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/u, '')) as PackageMetadata;
    if (!value || value.name !== name) return { value: null, reason: 'package_identity_mismatch' };
    if (typeof value.version !== 'string' || !value.version || value.version.length > 128) return { value: null, reason: 'package_version_unknown' };
    return { value, reason: null };
  } catch (error) { return { value: null, reason: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'package_missing' : 'package_metadata_unreadable' }; }
}

export function buildSyncInventory({ bundled, extensions, config, dataDir }: InventoryOptions) {
  const entries = new Map<string, SyncInventoryEntry>();
  const context: { extensions: Record<string, { packageRoot: string; config: Record<string, unknown> }>;
    bindings: Record<string, { roots: Record<string, { rootKind: string; absoluteRoot: string }> }> } = { extensions: {}, bindings: {} };
  const add = (name: string, root: string, kind: Kind | null, worldIds: string[], source: SyncInventoryEntry['source'], running?: RunningExtension) => {
    const { value, reason } = metadata(root, name);
    const version = value?.version ?? null;
    const runningVersion = source === 'bundled' ? version : running?.loaded ? running.version : null;
    const installedState = !version ? 'failed' : source === 'installed' && running && !running.loaded && !running.idle ? 'failed'
      : source === 'installed' && version !== running?.version ? 'pending-install' : 'installed';
    const packageKind = value?.cortico?.kind;
    entries.set(name, { name, version, kind: packageKind && ['world', 'provider', 'bot'].includes(packageKind) ? packageKind : kind, source, worldIds: [...new Set(worldIds)].sort(),
      platforms: Array.isArray(value?.os) ? value.os.filter(v => typeof v === 'string') : [], installedState, runningVersion,
      reason: reason ?? (installedState === 'failed' ? 'extension_load_failed' : installedState === 'pending-install' ? 'restart_required' : null) });
    context.extensions[name] = { packageRoot: existsSync(root) ? realpathSync(root) : root,
      config: Object.fromEntries(worldIds.filter(id => config.worlds?.[id] !== undefined).map(id => [id, config.worlds![id]])) };
    context.bindings[name] = { roots: { 'ctx.dataDir': { rootKind: 'deployment-data', absoluteRoot: dataDir } } };
  };
  for (const item of bundled) add(item.name, item.packageRoot, item.kind, item.worldIds, 'bundled');
  const manifestFile = join(extensions.dir, 'package.json');
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8').replace(/^\uFEFF/u, '')) : {};
  const dependencies = manifest.dependencies ?? {};
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) throw new Error('invalid_extensions_manifest');
  const records = new Map(extensions.records.map(item => [item.name, item]));
  for (const name of Object.keys(dependencies).sort()) {
    if (!/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)) throw new Error('invalid_extension_name');
    const running = records.get(name);
    const worldIds = Object.entries(extensions.worldOwners).filter(([, owner]) => owner === name).map(([id]) => id);
    if (running?.kind === 'world' && running.worldId) worldIds.push(running.worldId);
    const moduleRoot = join(extensions.dir, 'node_modules', ...name.split('/'));
    add(name, existsSync(moduleRoot) ? moduleRoot : join(extensions.dir, ...name.split('/')), running?.kind ?? null, worldIds, 'installed', running);
  }
  for (const record of extensions.records) if (!Object.hasOwn(dependencies, record.name)) {
    entries.set(record.name, { name: record.name, version: null, kind: record.kind ?? null, source: 'installed',
      worldIds: record.kind === 'world' && record.worldId ? [record.worldId] : [], platforms: [],
      installedState: 'pending-uninstall', runningVersion: record.loaded ? record.version : null, reason: 'restart_required' });
  }
  return { generation: 1, extensions: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)),
    localContext: { dataDir, ...context } };
}
