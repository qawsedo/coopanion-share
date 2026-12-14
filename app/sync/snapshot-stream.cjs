/** File-backed snapshot container shared by desktop export and server verification. */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { STREAM_SNAPSHOT_VERSION, SNAPSHOT_LIMITS, fail, portablePath, fileBytes, validateManifest, snapshotReport } = require('./snapshot-format.cjs');
const { createInventory } = require('./data-inventory.cjs');

const MAGIC = Buffer.from('COOSNP3\n');
const HEADER_BYTES = 16;
const MAX_CONFIG_BYTES = 1024 * 1024;
const SAFE_LIMITS = Object.freeze({ ...SNAPSHOT_LIMITS, maxFileBytes: Number.MAX_SAFE_INTEGER,
  maxTotalBytes: Number.MAX_SAFE_INTEGER });
const REBUILDABLE = new Set(['Cache', 'Code Cache', 'GPUCache', 'ShaderCache', 'GrShaderCache',
  'DawnGraphiteCache', 'DawnWebGPUCache', 'tmp', 'pnpm', '.pnpm-store', 'sync-local',
  'blob_storage', 'Crashpad', 'Dictionaries', 'GPUPersistentCache', 'Local Storage', 'Network',
  'Partitions', 'Shared Dictionary', 'Session Storage', 'Service Worker', 'WebStorage', 'pet-window']);
const REBUILDABLE_FILES = new Set(['.updaterId', 'declarative_performance_observer.db',
  'declarative_performance_observer.db-journal', 'Local State', 'lockfile', 'Preferences']);
const LOCAL_ROOTS = new Set([...REBUILDABLE, ...REBUILDABLE_FILES].map(name => name.toLowerCase()));

function isExcludedRoot(name) { return LOCAL_ROOTS.has(name.toLowerCase()); }

function hashFile(file) {
  return new Promise((resolveHash, reject) => {
    let descriptor;
    try { descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); }
    catch (error) { reject(error); return; }
    const before = fs.fstatSync(descriptor);
    const hash = createHash('sha256');
    const stream = fs.createReadStream(null, { fd: descriptor, autoClose: false, highWaterMark: 1024 * 1024 });
    stream.on('data', chunk => hash.update(chunk));
    stream.once('error', error => { fs.closeSync(descriptor); reject(error); });
    stream.once('end', () => {
      const after = fs.fstatSync(descriptor);
      fs.closeSync(descriptor);
      if (!before.isFile() || before.size !== after.size || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs) {
        reject(Object.assign(new Error('snapshot_source_changed'), { code: 'snapshot_source_changed' }));
      } else resolveHash(hash.digest('hex'));
    });
  });
}

async function inspectFile(file, relative) {
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink()) fail('snapshot_unsupported_file');
  const sha256 = await hashFile(file);
  const after = fs.lstatSync(file);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) fail('snapshot_source_changed');
  return { path: relative, kind: 'file', bytes: before.size, sha256 };
}

async function collect({ sourceDir, stopped }) {
  if (stopped !== true) fail('snapshot_stop_required');
  if (fs.lstatSync(sourceDir).isSymbolicLink()) fail('snapshot_symlink');
  const root = fs.realpathSync(sourceDir);
  if (!fs.statSync(root).isDirectory()) fail('snapshot_invalid_source');
  const entries = [];
  const excluded = [];
  const limitations = ['unencrypted_archive', 'device_settings_not_separated', 'extension_reinstallation_required'];
  async function visit(relative) {
    portablePath(relative, SAFE_LIMITS);
    if (entries.length + excluded.length >= SAFE_LIMITS.maxEntries) fail('snapshot_limit_exceeded');
    const absolute = path.join(root, ...relative.split('/'));
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) fail('snapshot_symlink');
    if (path.posix.basename(relative).toLowerCase() === 'instance.lock') {
      let pid;
      try { pid = JSON.parse(fs.readFileSync(absolute, 'utf8')).pid; } catch { fail('snapshot_source_locked'); }
      if (!Number.isSafeInteger(pid) || pid < 1) fail('snapshot_source_locked');
      try { process.kill(pid, 0); fail('snapshot_source_locked'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
      excluded.push({ path: relative, kind: 'file', bytes: stat.size, reason: 'stale_instance_lock', category: 'runtime', recovery: 'rebuildable' });
      return;
    }
    if (isExcludedRoot(relative) || relative === 'extensions/node_modules') {
      excluded.push({ path: relative, kind: stat.isDirectory() ? 'directory' : 'file',
        bytes: stat.isFile() ? stat.size : 0, reason: 'rebuildable_cache_or_dependencies', category: 'runtime', recovery: 'rebuildable' });
      return;
    }
    if (stat.isDirectory()) {
      entries.push({ path: relative, kind: 'directory' });
      for (const name of fs.readdirSync(absolute).sort()) await visit(`${relative}/${name}`);
    } else if (stat.isFile()) {
      entries.push(await inspectFile(absolute, relative));
      if (relative === 'extensions/package.json') {
        let manifest;
        try { manifest = JSON.parse(fs.readFileSync(absolute, 'utf8').replace(/^\uFEFF/u, '')); }
        catch { fail('snapshot_invalid_manifest'); }
        const dependencies = Object.values({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies });
        if (dependencies.some(spec => typeof spec === 'string' && /^(?:link|file):/u.test(spec))) limitations.push('local_extension_sources_not_archived');
      }
    } else fail('snapshot_unsupported_file');
  }
  for (const name of fs.readdirSync(root).sort()) await visit(name);
  const entriesByPath = new Map(entries.map(entry => [entry.path.toLowerCase(), entry]));
  for (const entry of entries) {
    if (entry.kind !== 'file' || path.posix.basename(entry.path).toLowerCase() !== 'deployment.json') continue;
    const configPath = path.posix.join(path.posix.dirname(entry.path), 'config.json');
    const config = entriesByPath.get(configPath.toLowerCase());
    if (!config || config.kind !== 'file') continue;
    if (config.bytes > MAX_CONFIG_BYTES) fail('snapshot_config_too_large');
    config.content = fs.readFileSync(path.join(root, ...config.path.split('/'))).toString('base64');
  }
  const inventory = createInventory(entries);
  const byPath = new Map(inventory.map(item => [portablePath(item.path, SAFE_LIMITS), item]));
  for (const entry of entries) Object.assign(entry, byPath.get(portablePath(entry.path, SAFE_LIMITS)));
  return { root, manifest: { version: STREAM_SNAPSHOT_VERSION, inventoryVersion: 1, entries, excluded, limitations } };
}

function validateMetadata(manifest) {
  for (const entry of manifest?.entries ?? []) {
    if (entry?.content === undefined) continue;
    if (entry.kind !== 'file' || path.posix.basename(entry.path ?? '').toLowerCase() !== 'config.json'
      || !Number.isSafeInteger(entry.bytes) || entry.bytes > MAX_CONFIG_BYTES) fail('snapshot_invalid_manifest');
    fileBytes(entry, { ...SAFE_LIMITS, maxFileBytes: MAX_CONFIG_BYTES });
  }
  validateManifest(manifest, SAFE_LIMITS, { metadataOnly: true });
  let offset = 0;
  for (const entry of manifest.entries) {
    if (entry.kind === 'directory') continue;
    if (!Number.isSafeInteger(entry.offset) || entry.offset !== offset) fail('snapshot_invalid_manifest');
    offset += entry.bytes;
    if (!Number.isSafeInteger(offset)) fail('snapshot_limit_exceeded');
  }
  if (manifest.dataBytes !== offset) fail('snapshot_invalid_manifest');
  return manifest;
}

function validateSnapshotManifestMetadata(manifest) { return validateMetadata(manifest); }

async function writeSnapshot({ sourceDir, archiveFile, stopped }) {
  const { root, manifest } = await collect({ sourceDir, stopped });
  let offset = 0;
  for (const entry of manifest.entries) {
    if (entry.kind !== 'file') continue;
    entry.offset = offset;
    offset += entry.bytes;
    if (!Number.isSafeInteger(offset)) fail('snapshot_limit_exceeded');
  }
  manifest.dataBytes = offset;
  validateMetadata(manifest);
  const json = Buffer.from(JSON.stringify(manifest));
  if (json.length > SNAPSHOT_LIMITS.maxManifestBytes) fail('snapshot_limit_exceeded');
  const outputPath = path.resolve(archiveFile);
  const relativeOutput = path.relative(root, outputPath);
  if (relativeOutput === '' || (!relativeOutput.startsWith(`..${path.sep}`) && relativeOutput !== '..' && !path.isAbsolute(relativeOutput))) fail('snapshot_archive_in_source');
  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(header);
  header.writeBigUInt64BE(BigInt(json.length), 8);
  const output = fs.createWriteStream(outputPath, { flags: 'wx', mode: 0o600, autoClose: false });
  try {
    await new Promise((resolveOpen, reject) => { output.once('open', resolveOpen); output.once('error', reject); });
    await writeChunk(output, header);
    await writeChunk(output, json);
    for (const entry of manifest.entries) {
      if (entry.kind !== 'file') continue;
      const file = path.join(root, ...entry.path.split('/'));
      const hash = createHash('sha256');
      const sourceDescriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      const before = fs.fstatSync(sourceDescriptor);
      if (!before.isFile() || before.size !== entry.bytes) { fs.closeSync(sourceDescriptor); fail('snapshot_source_changed'); }
      try {
        for await (const bytes of fs.createReadStream(null, { fd: sourceDescriptor, autoClose: false, highWaterMark: 1024 * 1024 })) {
          hash.update(bytes);
          await writeChunk(output, bytes);
        }
        const after = fs.fstatSync(sourceDescriptor);
        if (before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) fail('snapshot_source_changed');
      } finally { fs.closeSync(sourceDescriptor); }
      if (hash.digest('hex') !== entry.sha256) fail('snapshot_source_changed');
    }
    output.end();
    await new Promise((resolveEnd, reject) => { output.once('finish', resolveEnd); output.once('error', reject); });
    fs.fsyncSync(output.fd);
    fs.closeSync(output.fd);
  } catch (error) {
    output.destroy();
    if (Number.isInteger(output.fd)) fs.closeSync(output.fd);
    fs.rmSync(outputPath, { force: true });
    throw error;
  }
  return snapshotReport(manifest);
}

function writeChunk(stream, bytes) {
  return new Promise((resolveWrite, reject) => stream.write(bytes, error => error ? reject(error) : resolveWrite()));
}

function readExact(descriptor, length, position) {
  const bytes = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const read = fs.readSync(descriptor, bytes, offset, length - offset, position + offset);
    if (!read) fail('snapshot_invalid_archive');
    offset += read;
  }
  return bytes;
}

async function validateSnapshotFile(archiveFile) {
  const descriptor = fs.openSync(archiveFile, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size < HEADER_BYTES) fail('snapshot_invalid_archive');
    const header = readExact(descriptor, HEADER_BYTES, 0);
    if (!header.subarray(0, 8).equals(MAGIC)) fail('snapshot_invalid_archive');
    const manifestBytes = Number(header.readBigUInt64BE(8));
    if (!Number.isSafeInteger(manifestBytes) || manifestBytes < 2 || manifestBytes > SNAPSHOT_LIMITS.maxManifestBytes) fail('snapshot_limit_exceeded');
    const manifest = JSON.parse(readExact(descriptor, manifestBytes, HEADER_BYTES).toString('utf8'));
    validateMetadata(manifest);
    if (HEADER_BYTES + manifestBytes + manifest.dataBytes !== stat.size) fail('snapshot_invalid_archive');
    for (const entry of manifest.entries) {
      if (entry.kind !== 'file') continue;
      const hash = createHash('sha256');
      const start = HEADER_BYTES + manifestBytes + entry.offset;
      if (entry.bytes > 0) {
        const input = fs.createReadStream(archiveFile, { start, end: start + entry.bytes - 1 });
        for await (const chunk of input) hash.update(chunk);
      }
      if (hash.digest('hex') !== entry.sha256) fail('snapshot_integrity_failed');
    }
    return manifest;
  } catch (error) {
    if (error instanceof SyntaxError) fail('snapshot_invalid_archive');
    throw error;
  } finally { fs.closeSync(descriptor); }
}

function validateSnapshotFileSync(archiveFile) {
  const descriptor = fs.openSync(archiveFile, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size < HEADER_BYTES) fail('snapshot_invalid_archive');
    const header = readExact(descriptor, HEADER_BYTES, 0);
    if (!header.subarray(0, 8).equals(MAGIC)) fail('snapshot_invalid_archive');
    const manifestBytes = Number(header.readBigUInt64BE(8));
    if (!Number.isSafeInteger(manifestBytes) || manifestBytes < 2 || manifestBytes > SNAPSHOT_LIMITS.maxManifestBytes) fail('snapshot_limit_exceeded');
    let manifest;
    try { manifest = JSON.parse(readExact(descriptor, manifestBytes, HEADER_BYTES).toString('utf8')); }
    catch { fail('snapshot_invalid_archive'); }
    validateMetadata(manifest);
    if (HEADER_BYTES + manifestBytes + manifest.dataBytes !== stat.size) fail('snapshot_invalid_archive');
    const buffer = Buffer.alloc(1024 * 1024);
    for (const entry of manifest.entries) {
      if (entry.kind !== 'file') continue;
      const hash = createHash('sha256');
      let remaining = entry.bytes;
      let offset = HEADER_BYTES + manifestBytes + entry.offset;
      while (remaining > 0) {
        const length = fs.readSync(descriptor, buffer, 0, Math.min(buffer.length, remaining), offset);
        if (!length) fail('snapshot_invalid_archive');
        hash.update(buffer.subarray(0, length));
        remaining -= length;
        offset += length;
      }
      if (hash.digest('hex') !== entry.sha256) fail('snapshot_integrity_failed');
    }
    return manifest;
  } finally { fs.closeSync(descriptor); }
}

function readSnapshotFileMetadata(archiveFile) {
  const descriptor = fs.openSync(archiveFile, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    const header = readExact(descriptor, HEADER_BYTES, 0);
    if (!stat.isFile() || !header.subarray(0, 8).equals(MAGIC)) fail('snapshot_invalid_archive');
    const manifestBytes = Number(header.readBigUInt64BE(8));
    if (!Number.isSafeInteger(manifestBytes) || manifestBytes < 2 || manifestBytes > SNAPSHOT_LIMITS.maxManifestBytes) fail('snapshot_limit_exceeded');
    let manifest;
    try { manifest = JSON.parse(readExact(descriptor, manifestBytes, HEADER_BYTES).toString('utf8')); }
    catch { fail('snapshot_invalid_archive'); }
    validateMetadata(manifest);
    if (HEADER_BYTES + manifestBytes + manifest.dataBytes !== stat.size) fail('snapshot_invalid_archive');
    return manifest;
  } finally { fs.closeSync(descriptor); }
}

function snapshotEntryRange(archiveFile, entry) {
  const descriptor = fs.openSync(archiveFile, 'r');
  try {
    const header = readExact(descriptor, HEADER_BYTES, 0);
    if (!header.subarray(0, 8).equals(MAGIC) || !Number.isSafeInteger(entry.offset) || !Number.isSafeInteger(entry.bytes)) {
      fail('snapshot_invalid_archive');
    }
    const start = HEADER_BYTES + Number(header.readBigUInt64BE(8)) + entry.offset;
    return { start, end: start + entry.bytes - 1 };
  } finally { fs.closeSync(descriptor); }
}

function readSnapshotEntryBytes(archiveFile, entry, maxBytes = 32 * 1024 * 1024) {
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes > maxBytes) return null;
  const { start } = snapshotEntryRange(archiveFile, entry);
  const descriptor = fs.openSync(archiveFile, 'r');
  try { return readExact(descriptor, entry.bytes, start); }
  finally { fs.closeSync(descriptor); }
}

function isStreamSnapshotFile(file) {
  const descriptor = fs.openSync(file, 'r');
  try { return fs.readSync(descriptor, Buffer.alloc(8), 0, 8, 0) === 8 && readExact(descriptor, 8, 0).equals(MAGIC); }
  finally { fs.closeSync(descriptor); }
}

function restoreSnapshotFile({ archiveFile, targetDir }) {
  const manifest = validateSnapshotFileSync(archiveFile);
  const target = path.resolve(targetDir);
  if (fs.existsSync(target)) fail('snapshot_target_exists');
  portablePath(path.basename(target), SAFE_LIMITS);
  const parent = fs.realpathSync(path.dirname(target));
  const staging = fs.mkdtempSync(path.join(parent, '.coo-restore-'));
  fs.chmodSync(staging, 0o700);
  let reserved = false;
  let published = false;
  try {
    const directories = manifest.entries.filter(entry => entry.kind === 'directory')
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
    for (const entry of directories) fs.mkdirSync(path.join(staging, ...entry.path.split('/')), { mode: 0o700 });
    const descriptor = fs.openSync(archiveFile, 'r');
    const header = readExact(descriptor, HEADER_BYTES, 0);
    fs.closeSync(descriptor);
    const dataStart = HEADER_BYTES + Number(header.readBigUInt64BE(8));
    for (const entry of manifest.entries) {
      if (entry.kind !== 'file') continue;
      const start = dataStart + entry.offset;
      const source = fs.openSync(archiveFile, 'r');
      const destination = fs.openSync(path.join(staging, ...entry.path.split('/')), 'wx', 0o600);
      try {
        const buffer = Buffer.alloc(1024 * 1024);
        const hash = createHash('sha256');
        let remaining = entry.bytes;
        let position = start;
        while (remaining > 0) {
          const length = fs.readSync(source, buffer, 0, Math.min(buffer.length, remaining), position);
          if (!length) fail('snapshot_invalid_archive');
          hash.update(buffer.subarray(0, length));
          fs.writeSync(destination, buffer, 0, length);
          remaining -= length;
          position += length;
        }
        if (hash.digest('hex') !== entry.sha256) fail('snapshot_integrity_failed');
        fs.fsyncSync(destination);
      } finally { fs.closeSync(source); fs.closeSync(destination); }
    }
    try { fs.mkdirSync(target, { mode: 0o700 }); }
    catch (error) { if (error.code === 'EEXIST') fail('snapshot_target_exists'); throw error; }
    reserved = true;
    for (const name of fs.readdirSync(staging)) fs.renameSync(path.join(staging, name), path.join(target, name));
    published = true;
  } finally {
    if (reserved && !published) fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(staging, { recursive: true, force: true });
  }
  return snapshotReport(manifest);
}

module.exports = { MAGIC, HEADER_BYTES, writeSnapshot, validateSnapshotFile, validateSnapshotFileSync,
  validateSnapshotManifestMetadata, readSnapshotFileMetadata, snapshotEntryRange, readSnapshotEntryBytes,
  isStreamSnapshotFile, restoreSnapshotFile };
