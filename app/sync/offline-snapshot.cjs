/** Offline data-root backups. The caller stops all writers; restore publishes a new directory. */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const {
  SNAPSHOT_VERSION, SNAPSHOT_LIMITS, fail, portablePath, fileBytes,
  validateManifest, decodeSnapshot, snapshotReport,
} = require('./snapshot-format.cjs');
const { createInventory } = require('./data-inventory.cjs');
const { writeSnapshot: writeStreamSnapshot, isStreamSnapshotFile, validateSnapshotFileSync,
  restoreSnapshotFile } = require('./snapshot-stream.cjs');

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

function instanceLockIsActive(file) {
  let pid;
  try { pid = JSON.parse(fs.readFileSync(file, 'utf8')).pid; }
  catch { return true; }
  if (!Number.isSafeInteger(pid) || pid < 1) return true;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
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
    if (path.posix.basename(relative).toLowerCase() === 'instance.lock') {
      if (instanceLockIsActive(absolute)) fail('snapshot_source_locked');
      excluded.push({ path: relative, kind: 'file', bytes: stat.size, reason: 'stale_instance_lock', category: 'runtime', recovery: 'rebuildable' });
      return;
    }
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

async function createOfflineSnapshotIndex({ sourceDir, stopped, limits = SNAPSHOT_LIMITS }) {
  if (stopped !== true) fail('snapshot_stop_required');
  const root = sourceRoot(sourceDir);
  const entries = [];
  async function visit(relative) {
    portablePath(relative, limits);
    if (entries.length >= limits.maxEntries) fail('snapshot_limit_exceeded');
    const absolute = path.join(root, ...relative.split('/'));
    const stat = await fsp.lstat(absolute);
    if (stat.isSymbolicLink()) fail('snapshot_symlink');
    if (path.posix.basename(relative).toLowerCase() === 'instance.lock') {
      if (instanceLockIsActive(absolute)) fail('snapshot_source_locked');
      return;
    }
    if (isLocalSnapshotRoot(relative) || relative === 'extensions/node_modules') return;
    if (stat.isDirectory()) {
      entries.push({ path: relative, kind: 'directory' });
      for (const name of (await fsp.readdir(absolute)).sort()) await visit(`${relative}/${name}`);
    } else if (stat.isFile()) {
      const descriptor = await fsp.open(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      let bytes = 0;
      const hash = createHash('sha256');
      try {
        const before = await descriptor.stat();
        if (!before.isFile() || before.dev !== stat.dev || before.ino !== stat.ino
          || before.size !== stat.size || before.mtimeMs !== stat.mtimeMs || before.ctimeMs !== stat.ctimeMs) fail('snapshot_source_changed');
        const buffer = Buffer.alloc(256 * 1024);
        while (true) {
          const { bytesRead } = await descriptor.read(buffer, 0, buffer.length, bytes);
          if (!bytesRead) break;
          hash.update(buffer.subarray(0, bytesRead));
          bytes += bytesRead;
        }
        const after = await descriptor.stat();
        if (bytes !== before.size || after.dev !== before.dev || after.ino !== before.ino
          || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) fail('snapshot_source_changed');
      } finally { await descriptor.close(); }
      entries.push({ path: relative, kind: 'file', bytes, sha256: hash.digest('hex') });
    } else fail('snapshot_unsupported_file');
  }
  for (const name of (await fsp.readdir(root)).sort()) await visit(name);
  return { version: SNAPSHOT_VERSION, entries };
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
  if (isStreamSnapshotFile(archiveFile)) return validateSnapshotFileSync(archiveFile);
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
  if (isStreamSnapshotFile(archiveFile)) return restoreSnapshotFile({ archiveFile, targetDir });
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

module.exports = { SNAPSHOT_VERSION, SNAPSHOT_LIMITS, createOfflineSnapshot, createOfflineSnapshotIndex,
  writeOfflineSnapshot, writeStreamSnapshot, readSnapshot, restoreOfflineSnapshot, isLocalSnapshotRoot };
