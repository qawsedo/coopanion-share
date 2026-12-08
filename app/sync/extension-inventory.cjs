'use strict';
const { existsSync, readFileSync, realpathSync } = require('node:fs');
const { join, isAbsolute } = require('node:path');
const { createHash } = require('node:crypto');
const { createDeviceStore } = require('./device-store.cjs');
const { canonicalJson } = require('./protocol.cjs');

const nameIsValid = value => typeof value === 'string' && /^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(value);
const text = (value, max = 128) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const entryKeys = ['name', 'version', 'kind', 'source', 'worldIds', 'platforms', 'installedState', 'runningVersion', 'reason'];
function validInventoryEntries(entries) {
  return Array.isArray(entries) && entries.length <= 1000 && new Set(entries.map(item => item?.name)).size === entries.length
    && entries.every(item => record(item) && Object.keys(item).every(key => entryKeys.includes(key))
      && nameIsValid(item.name) && (item.version === null || text(item.version)) && (item.runningVersion === null || text(item.runningVersion))
      && [null, 'world', 'provider', 'bot'].includes(item.kind) && ['bundled', 'installed'].includes(item.source)
      && Array.isArray(item.worldIds) && item.worldIds.length <= 100 && item.worldIds.every(id => text(id) && /^[a-z0-9][a-z0-9._-]*$/u.test(id))
      && Array.isArray(item.platforms) && item.platforms.length <= 32 && item.platforms.every(platform => text(platform, 32) && /^!?[a-z0-9_-]+$/u.test(platform))
      && ['installed', 'failed', 'pending-install', 'pending-uninstall'].includes(item.installedState)
      && (item.reason == null || /^[a-z0-9_-]{1,80}$/u.test(item.reason)));
}
function validLocalReport(report) {
  return record(report) && Number.isSafeInteger(report.generation) && report.generation > 0
    && validInventoryEntries(report.extensions) && record(report.localContext) && typeof report.localContext.dataDir === 'string'
    && isAbsolute(report.localContext.dataDir) && record(report.localContext.extensions)
    && (report.localContext.bindings === undefined || record(report.localContext.bindings)
      && Object.entries(report.localContext.bindings).every(([name, binding]) => nameIsValid(name) && record(binding) && record(binding.roots)
        && Object.entries(binding.roots).every(([key, root]) => text(key) && record(root) && text(root.rootKind, 80)
          && typeof root.absoluteRoot === 'string' && isAbsolute(root.absoluteRoot))))
    && Object.entries(report.localContext.extensions).every(([name, item]) => nameIsValid(name) && record(item)
      && typeof item.packageRoot === 'string' && isAbsolute(item.packageRoot) && record(item.config));
}

/** Merge direct installed metadata with the immutable running Core report. Never import package code. */
function mergeInstalledInventory({ report, extensionsDir }) {
  const file = join(extensionsDir, 'package.json');
  const manifest = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) : {};
  const dependencies = manifest.dependencies ?? {};
  if (!record(dependencies) || Object.keys(dependencies).some(name => !nameIsValid(name))) throw new Error('invalid_extensions_manifest');
  const entries = new Map(report.extensions.map(item => [item.name, structuredClone(item)]));
  const localContext = structuredClone(report.localContext);
  for (const name of Object.keys(dependencies)) {
    const running = entries.get(name);
    const moduleRoot = join(extensionsDir, 'node_modules', ...name.split('/'));
    const root = existsSync(moduleRoot) ? moduleRoot : join(extensionsDir, ...name.split('/'));
    let metadata = null; let reason = null;
    try {
      metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/u, ''));
      if (metadata?.name !== name || !text(metadata.version)) { metadata = null; reason = 'package_metadata_invalid'; }
    } catch (error) { reason = error.code === 'ENOENT' ? 'package_missing' : 'package_metadata_unreadable'; }
    const version = metadata?.version ?? null;
    const pending = !running || version !== running.version || running.installedState === 'pending-install';
    entries.set(name, { name, version, kind: ['world', 'provider', 'bot'].includes(metadata?.cortico?.kind) ? metadata.cortico.kind : running?.kind ?? null,
      source: 'installed', worldIds: running?.worldIds ?? [], platforms: Array.isArray(metadata?.os) ? metadata.os : [],
      installedState: !version ? 'failed' : pending ? 'pending-install' : running?.installedState === 'failed' ? 'failed' : 'installed',
      runningVersion: running?.runningVersion ?? null, reason: reason ?? (pending ? 'restart_required' : running?.reason ?? null) });
    localContext.extensions[name] = { packageRoot: existsSync(root) ? realpathSync(root) : root, config: localContext.extensions[name]?.config ?? {} };
  }
  for (const [name, item] of entries) if (item.source === 'installed' && !Object.hasOwn(dependencies, name)) {
    entries.set(name, { ...item, version: null, installedState: 'pending-uninstall', reason: 'restart_required' });
  }
  return { generation: report.generation, extensions: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)), localContext };
}

/** The encrypted local context is never included in pending account reports. */
function createExtensionInventory({ filePath, safeStorage }) {
  const storage = createDeviceStore({ filePath, safeStorage });
  const read = () => {
    const value = storage.read();
    if (value && (value.format !== 1 || !validLocalReport(value) || !record(value.acknowledged))) throw new Error('extension_inventory_corrupt');
    return value;
  };
  return Object.freeze({
    update(report) {
      const previous = read();
      if (report?.complete === false) {
        if (previous) storage.write({ ...previous, stale: true, reason: /^[a-z0-9_-]{1,80}$/u.test(report.reason ?? '') ? report.reason : 'inventory_unavailable' });
        return;
      }
      if (!validLocalReport(report)) throw new Error('invalid_extension_inventory');
      const content = { extensions: report.extensions, localContext: report.localContext };
      const digest = createHash('sha256').update(canonicalJson(content)).digest('hex');
      storage.write({ format: 1, generation: previous?.digest === digest ? previous.generation : (previous?.generation ?? 0) + 1,
        ...content, digest, acknowledged: previous?.acknowledged ?? {}, stale: false, reason: null });
    },
    current() { return read(); },
    pending(target = 'default') {
      const value = read();
      if (!value || value.stale || (value.acknowledged[target] ?? 0) >= value.generation) return null;
      return { protocolVersion: 2, generation: value.generation, extensions: value.extensions };
    },
    acknowledge(generation, target = 'default') {
      const value = read();
      if (!value || !Number.isSafeInteger(generation) || generation < 1 || generation > value.generation) throw new Error('invalid_inventory_acknowledgement');
      storage.write({ ...value, acknowledged: { ...value.acknowledged, [target]: Math.max(value.acknowledged[target] ?? 0, generation) } });
    },
  });
}
function createInventoryCollector({ inventory, extensionsDir }) {
  let running = null;
  const refresh = () => {
    if (!running) return;
    try { inventory.update(mergeInstalledInventory({ report: running, extensionsDir })); }
    catch { inventory.update({ complete: false, reason: 'inventory_unavailable' }); }
  };
  return Object.freeze({
    accept(report) {
      if (report.complete === false) { running = null; inventory.update(report); return; }
      running = report; refresh();
    },
    refresh,
    coreState(state) {
      if (state !== 'running') { running = null; inventory.update({ complete: false, reason: 'core_unavailable' }); }
    },
  });
}
module.exports = { createExtensionInventory, createInventoryCollector, mergeInstalledInventory, validInventoryEntries, validLocalReport };
