/** Classifies snapshot paths without interpreting extension-owned file contents. */
const path = require('node:path');

function fail(code) { throw Object.assign(new Error(code), { code }); }

const RECOVERY = Object.freeze({
  memory: 'byte-copy',
  'deployment-data': 'byte-copy',
  configuration: 'byte-copy',
  extensions: 'reinstall-required',
  'extension-data': 'unverified',
  appearance: 'byte-copy',
  logs: 'byte-copy',
  runtime: 'rebuildable',
  unclassified: 'unverified',
});
const ELECTRON_RUNTIME_ROOTS = new Set(['blob_storage', 'crashpad', 'dictionaries', 'gpupersistentcache',
  'local storage', 'network', 'partitions', 'shared dictionary', 'pet-window']);
const ELECTRON_RUNTIME_FILES = new Set(['.updaterid', 'declarative_performance_observer.db',
  'declarative_performance_observer.db-journal', 'local state', 'lockfile', 'preferences']);

function folded(value) { return value.normalize('NFC').toLowerCase(); }

function isWithin(candidate, root) {
  return candidate === root || candidate.startsWith(`${root}/`);
}

function deploymentOptions(entries, options) {
  const deployments = [];
  const byPath = new Map(entries.map(entry => [folded(entry.path), entry]));
  for (const entry of entries) {
    const deploymentPath = folded(entry.path);
    if (entry.kind !== 'file' || path.posix.basename(deploymentPath) !== 'deployment.json') continue;
    const root = path.posix.dirname(deploymentPath);
    const config = byPath.get(path.posix.join(root, 'config.json'));
    if (!config || config.kind !== 'file') continue;
    let value;
    try { value = JSON.parse(Buffer.from(config.content, 'base64').toString('utf8').replace(/^\uFEFF/u, '')); }
    catch { fail('snapshot_invalid_manifest'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('snapshot_invalid_manifest');
    const paths = value.paths ?? {};
    if (!paths || typeof paths !== 'object' || Array.isArray(paths)) fail('snapshot_invalid_manifest');
    deployments.push({
      root,
      memory: configuredPath(root, options.memoryPath ?? paths.memory ?? 'workspace'),
      data: configuredPath(root, options.dataPath ?? paths.data ?? 'data'),
    });
  }
  return deployments;
}

function configuredPath(root, configured) {
  if (typeof configured !== 'string' || !configured || path.posix.isAbsolute(configured)
    || /^[A-Za-z]:/u.test(configured)) fail('snapshot_external_path');
  const resolved = path.posix.normalize(path.posix.join(root, configured.replace(/\\/gu, '/')));
  if (resolved === '..' || resolved.startsWith('../')) fail('snapshot_external_path');
  if (resolved !== '.' && /[\\\x00-\x1f\x7f<>:"|?*]/u.test(resolved)) fail('snapshot_invalid_path');
  return folded(resolved);
}

function createInventory(entries, options = {}) {
  const deployments = deploymentOptions(entries, options);
  const inventory = entries.map(entry => {
    const candidate = folded(entry.path);
    let category = 'unclassified';
    const deployment = deployments.find(item => isWithin(candidate, item.memory)
      || isWithin(candidate, item.data) || isWithin(candidate, item.root));
    if (deployment) {
      if (isWithin(candidate, deployment.memory)) category = 'memory';
      else if (isWithin(candidate, deployment.data)) {
        const relative = candidate.slice(deployment.data.length).replace(/^\//u, '');
        const runtimeFiles = new Set(['instance.lock', '.restart-request']);
        const coreFiles = new Set(['session-main.jsonl', 'usage.jsonl', 'core-state.json', 'timers.json']);
        if (runtimeFiles.has(relative)) category = 'runtime';
        else if (!relative || relative.startsWith('runs/') || coreFiles.has(relative)) category = 'deployment-data';
        else category = 'extension-data';
      } else if (candidate === `${deployment.root}/config.json`) category = 'configuration';
      else if (candidate === `${deployment.root}/deployment.json`) category = 'deployment-data';
      else if (candidate === `${deployment.root}/avatar.png` || candidate === `${deployment.root}/theme.json`) category = 'appearance';
    }
    if (deployments.some(item => candidate === item.root)) category = 'deployment-data';
    if (category === 'unclassified') {
      if (candidate === 'home' || candidate === 'home/providers' || /^home\/providers(?:\/|$)/u.test(candidate)) category = 'configuration';
      else if (/^extensions(?:\/|$)/u.test(candidate)) category = 'extensions';
      else if (/(?:^|\/)logs?(?:\/|$)/u.test(candidate)) category = 'logs';
      else if (ELECTRON_RUNTIME_FILES.has(candidate) || ELECTRON_RUNTIME_ROOTS.has(candidate.split('/')[0])) category = 'runtime';
      else if (/(?:^|\/)(?:cache|code cache|gpucache|shadercache|grshadercache|dawngraphitecache|dawnwebgpucache|tmp|pnpm|\.pnpm-store|node_modules)(?:\/|$)/u.test(candidate)) category = 'runtime';
    }
    return { path: entry.path, kind: entry.kind, bytes: entry.bytes ?? 0, category, recovery: RECOVERY[category] };
  });
  return inventory;
}

function inventoryReport(inventory) {
  const groups = new Map();
  for (const item of inventory) {
    const group = groups.get(item.category) ?? { category: item.category, fileCount: 0, directoryCount: 0, bytes: 0, recovery: item.recovery };
    if (item.kind === 'directory') group.directoryCount += 1;
    else group.fileCount += 1;
    group.bytes += item.bytes ?? 0;
    groups.set(item.category, group);
  }
  return [...groups.values()].sort((a, b) => a.category < b.category ? -1 : a.category > b.category ? 1 : 0);
}

module.exports = { createInventory, inventoryReport, RECOVERY };
