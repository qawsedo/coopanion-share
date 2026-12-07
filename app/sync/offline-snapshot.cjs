/** Offline data-root backups. The caller stops all writers; restore publishes a new directory. */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const {
  SNAPSHOT_VERSION, SNAPSHOT_LIMITS, fail, portablePath, fileBytes,
  validateManifest, decodeSnapshot, snapshotReport,
} = require('./snapshot-format.cjs');
const { createInventory } = require('./data-inventory.cjs');

const REBUILDABLE = new Set(['Cache', 'Code Cache', 'GPUCache', 'ShaderCache', 'GrShaderCache',
  'DawnGraphiteCache', 'DawnWebGPUCache', 'tmp', 'pnpm', '.pnpm-store', 'sync-local',
  'blob_storage', 'Crashpad', 'Dictionaries', 'GPUPersistentCache', 'Local Storage', 'Network',
  'Partitions', 'Shared Dictionary', 'Session Storage', 'Service Worker', 'WebStorage', 'pet-window']);
const REBUILDABLE_FILES = new Set(['.updaterId', 'declarative_performance_observer.db',
  'declarative_performance_observer.db-journal', 'Local State', 'lockfile', 'Preferences']);
const LOCAL_ROOTS = new Set([...REBUILDABLE, ...REBUILDABLE_FILES].map(name => name.toLowerCase()));
function isLocalSnapshotRoot(name) { return LOCAL_ROOTS.has(name.toLowerCase()); }

function exists(file) {
  try { fs.lstatSync(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function removeGeneratedTree(directory) {
  if (!exists(directory)) return;
  for (const name of fs.readdirSync(directory)) {
    const child = path.join(directory, name);
    const stat = fs.lstatSync(child);
    if (stat.isDirectory() && !stat.isSymbolicLink()) removeGeneratedTree(child);
    else fs.unlinkSync(child);
  }
  fs.chmodSync(directory, 0o700);
  fs.rmdirSync(directory);
}

function inDirectory(directory, file) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function sourceRoot(sourceDir) {
  if (fs.lstatSync(sourceDir).isSymbolicLink()) fail('snapshot_symlink');
  const root = fs.realpathSync(sourceDir);
  if (!fs.statSync(root).isDirectory()) fail('snapshot_invalid_source');
  return root;
}

function createOfflineSnapshot({ sourceDir, stopped, limits = SNAPSHOT_LIMITS }) {
  if (stopped !== true) fail('snapshot_stop_required');
  const root = sourceRoot(sourceDir);
  const entries = [];
  const excluded = [];
  const limitations = ['unencrypted_archive', 'device_settings_not_separated', 'extension_reinstallation_required'];
  let totalBytes = 0;
  function visit(relative) {
    portablePath(relative, limits);
    if (entries.length + excluded.length >= limits.maxEntries) fail('snapshot_limit_exceeded');
    const absolute = path.join(root, ...relative.split('/'));
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) fail('snapshot_symlink');
    if (path.posix.basename(relative).toLowerCase() === 'instance.lock') fail('snapshot_source_locked');
    if (isLocalSnapshotRoot(relative) || relative === 'extensions/node_modules') {
      excluded.push({ path: relative, kind: stat.isDirectory() ? 'directory' : 'file',
        bytes: stat.isFile() ? stat.size : 0, reason: 'rebuildable_cache_or_dependencies', category: 'runtime', recovery: 'rebuildable' });
      return;
    }
    if (stat.isDirectory()) {
      entries.push({ path: relative, kind: 'directory' });
      for (const name of fs.readdirSync(absolute).sort()) visit(`${relative}/${name}`);
    } else if (stat.isFile()) {
      if (stat.size > limits.maxFileBytes || totalBytes + stat.size > limits.maxTotalBytes) fail('snapshot_limit_exceeded');
      const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      let content;
      try {
        const before = fs.fstatSync(descriptor);
        if (!before.isFile() || before.size !== stat.size || before.ino !== stat.ino || before.mtimeMs !== stat.mtimeMs) {
          fail('snapshot_source_changed');
        }
        // Bound the read even if a writer ignores the stopped-writer precondition.
        content = Buffer.alloc(before.size + 1);
        let length = 0;
        while (length < content.length) {
          const read = fs.readSync(descriptor, content, length, content.length - length, null);
          if (!read) break;
          length += read;
        }
        const after = fs.fstatSync(descriptor);
        if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) fail('snapshot_source_changed');
        content = content.subarray(0, length);
      } finally { fs.closeSync(descriptor); }
      totalBytes += content.length;
      entries.push({ path: relative, kind: 'file', bytes: content.length,
        sha256: createHash('sha256').update(content).digest('hex'), content: content.toString('base64') });
      if (relative === 'extensions/package.json') {
        let manifest;
        try { manifest = JSON.parse(content.toString('utf8').replace(/^\uFEFF/u, '')); }
        catch { fail('snapshot_invalid_manifest'); }
        const dependencies = Object.values({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies });
        if (dependencies.some(spec => typeof spec === 'string' && /^(?:link|file):/u.test(spec))) {
          limitations.push('local_extension_sources_not_archived');
        }
      }
    } else fail('snapshot_unsupported_file');
  }
  for (const name of fs.readdirSync(root).sort()) visit(name);
  const inventory = createInventory(entries);
  const byPath = new Map(inventory.map(item => [portablePath(item.path, limits), item]));
  for (const entry of entries) {
    const item = byPath.get(portablePath(entry.path, limits));
    entry.category = item.category;
    entry.recovery = item.recovery;
  }
  return validateManifest({ version: SNAPSHOT_VERSION, inventoryVersion: 1, entries, excluded, limitations }, limits);
}

function writeOfflineSnapshot({ sourceDir, archiveFile, stopped }) {
  const root = sourceRoot(sourceDir);
  const output = path.join(fs.realpathSync(path.dirname(path.resolve(archiveFile))), path.basename(archiveFile));
  if (inDirectory(root, output)) fail('snapshot_archive_in_source');
  const manifest = createOfflineSnapshot({ sourceDir: root, stopped });
  const json = Buffer.from(JSON.stringify(manifest));
  if (json.length > SNAPSHOT_LIMITS.maxManifestBytes) fail('snapshot_limit_exceeded');
  const archive = gzipSync(json);
  if (archive.length > SNAPSHOT_LIMITS.maxArchiveBytes) fail('snapshot_limit_exceeded');
  const descriptor = fs.openSync(output, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, archive);
    fs.fsyncSync(descriptor);
  } catch (error) {
    fs.closeSync(descriptor);
    fs.unlinkSync(output);
    throw error;
  }
  fs.closeSync(descriptor);
  return snapshotReport(manifest);
}

function readSnapshot(archiveFile) {
  const descriptor = fs.openSync(archiveFile, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile()) fail('snapshot_invalid_archive');
    if (stat.size > SNAPSHOT_LIMITS.maxArchiveBytes) fail('snapshot_limit_exceeded');
    const bytes = Buffer.alloc(stat.size);
    let length = 0;
    while (length < bytes.length) {
      const read = fs.readSync(descriptor, bytes, length, bytes.length - length, null);
      if (!read) break;
      length += read;
    }
    if (length !== stat.size || fs.fstatSync(descriptor).size !== stat.size) fail('snapshot_invalid_archive');
    return decodeSnapshot(bytes);
  } finally { fs.closeSync(descriptor); }
}

function restoreOfflineSnapshot({ archiveFile, targetDir }) {
  const target = path.resolve(targetDir);
  if (exists(target)) fail('snapshot_target_exists');
  portablePath(path.basename(target));
  const manifest = readSnapshot(archiveFile);
  const parent = fs.realpathSync(path.dirname(target));
  const destination = path.join(parent, path.basename(target));
  if (exists(destination)) fail('snapshot_target_exists');
  const staging = fs.mkdtempSync(path.join(parent, '.coo-restore-'));
  fs.chmodSync(staging, 0o700);
  let reserved = false;
  let published = false;
  try {
    const directories = manifest.entries.filter(entry => entry.kind === 'directory').sort((a, b) => a.path.split('/').length - b.path.split('/').length);
    for (const entry of directories) fs.mkdirSync(path.join(staging, ...entry.path.split('/')), { mode: 0o700 });
    for (const entry of manifest.entries) {
      if (entry.kind === 'file') fs.writeFileSync(path.join(staging, ...entry.path.split('/')), fileBytes(entry), { flag: 'wx', mode: 0o600 });
    }
    // Exclusive creation also refuses a target created while staging was written.
    try { fs.mkdirSync(destination, { mode: 0o700 }); }
    catch (error) { if (error.code === 'EEXIST') fail('snapshot_target_exists'); throw error; }
    reserved = true;
    for (const name of fs.readdirSync(staging)) fs.renameSync(path.join(staging, name), path.join(destination, name));
    published = true;
  } finally {
    if (reserved && !published) fs.rmSync(destination, { recursive: true, force: true });
    removeGeneratedTree(staging);
  }
  return snapshotReport(manifest);
}

module.exports = { SNAPSHOT_VERSION, SNAPSHOT_LIMITS, createOfflineSnapshot, writeOfflineSnapshot, readSnapshot, restoreOfflineSnapshot, isLocalSnapshotRoot };
