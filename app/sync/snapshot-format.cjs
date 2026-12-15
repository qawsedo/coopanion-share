/** Versioned offline archives: bounded decoding, portable paths and byte integrity. */
const { createHash } = require('node:crypto');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

const SNAPSHOT_VERSION = 2;
const LEGACY_SNAPSHOT_VERSION = 1;
const STREAM_SNAPSHOT_VERSION = 3;
const INVENTORY_VERSION = 1;
const INVENTORY_CATEGORIES = new Set(['memory', 'deployment-data', 'configuration', 'extensions',
  'extension-data', 'appearance', 'logs', 'runtime', 'unclassified']);
const RECOVERY_LEVELS = new Set(['byte-copy', 'reinstall-required', 'unverified', 'rebuildable']);
const SNAPSHOT_LIMITS = Object.freeze({
  maxFileBytes: 32 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  maxArchiveBytes: 768 * 1024 * 1024,
  maxManifestBytes: 768 * 1024 * 1024,
  maxEntries: 50000,
  maxPathBytes: 1024,
  maxDepth: 64,
});

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function portablePath(value, limits = SNAPSHOT_LIMITS) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > limits.maxPathBytes
    || /[\\\x00-\x1f\x7f<>:"|?*]/u.test(value)) fail('snapshot_invalid_path');
  const parts = value.split('/');
  if (parts.length > limits.maxDepth || parts.some(part => !part || part === '.' || part === '..'
    || /[. ]$/u.test(part) || Buffer.byteLength(part) > 255
    || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/iu.test(part))) {
    fail('snapshot_invalid_path');
  }
  return value.normalize('NFC').toLowerCase();
}

function fileBytes(entry, limits = SNAPSHOT_LIMITS) {
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > limits.maxFileBytes) {
    fail('snapshot_limit_exceeded');
  }
  if (typeof entry.content !== 'string' || entry.content.length !== Math.ceil(entry.bytes / 3) * 4
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(entry.content)
    || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(entry.sha256)) {
    fail('snapshot_integrity_failed');
  }
  const bytes = Buffer.from(entry.content, 'base64');
  if (bytes.length !== entry.bytes || bytes.toString('base64') !== entry.content
    || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) fail('snapshot_integrity_failed');
  return bytes;
}

function deploymentPaths(entries, excluded) {
  const byPath = new Map(entries.map(entry => [portablePath(entry.path), entry]));
  for (const entry of entries) {
    const foldedPath = portablePath(entry.path);
    if (entry.kind !== 'file' || path.posix.basename(foldedPath) !== 'deployment.json') continue;
    const directory = path.posix.dirname(foldedPath);
    const config = byPath.get(path.posix.join(directory, 'config.json'));
    if (!config || config.kind !== 'file') continue;
    let value;
    try { value = JSON.parse(Buffer.from(config.content, 'base64').toString('utf8').replace(/^\uFEFF/u, '')); }
    catch { fail('snapshot_invalid_manifest'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('snapshot_invalid_manifest');
    if (value.paths === undefined) continue;
    if (!value.paths || typeof value.paths !== 'object' || Array.isArray(value.paths)) fail('snapshot_invalid_manifest');
    for (const key of ['memory', 'data']) {
      const configured = value.paths[key];
      if (configured === undefined) continue;
      if (typeof configured !== 'string' || !configured || /\x00/u.test(configured)
        || path.win32.isAbsolute(configured) || /^[A-Za-z]:/u.test(configured)) fail('snapshot_external_path');
      const relative = configured.replace(/\\/gu, '/');
      const resolved = path.posix.normalize(path.posix.join(directory, relative));
      if (path.posix.isAbsolute(relative) || resolved === '..' || resolved.startsWith('../')) fail('snapshot_external_path');
      if (resolved !== '.') portablePath(resolved);
      const folded = resolved.normalize('NFC').toLowerCase();
      if (excluded.some(item => folded === item.path.normalize('NFC').toLowerCase()
        || folded.startsWith(`${item.path.normalize('NFC').toLowerCase()}/`))) fail('snapshot_external_path');
    }
  }
}

function validateManifest(manifest, limits = SNAPSHOT_LIMITS, { metadataOnly = false } = {}) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('snapshot_invalid_manifest');
  if (![LEGACY_SNAPSHOT_VERSION, SNAPSHOT_VERSION, ...(metadataOnly ? [STREAM_SNAPSHOT_VERSION] : [])].includes(manifest.version)) fail('snapshot_unsupported_version');
  if (manifest.version >= SNAPSHOT_VERSION && manifest.inventoryVersion !== INVENTORY_VERSION) fail('snapshot_invalid_manifest');
  if (manifest.version === LEGACY_SNAPSHOT_VERSION && manifest.inventoryVersion !== undefined) fail('snapshot_invalid_manifest');
  if (!Array.isArray(manifest.entries) || !Array.isArray(manifest.excluded)
    || !Array.isArray(manifest.limitations) || manifest.limitations.some(item => typeof item !== 'string')) {
    fail('snapshot_invalid_manifest');
  }
  if (manifest.entries.length + manifest.excluded.length > limits.maxEntries) fail('snapshot_limit_exceeded');
  const paths = new Map();
  let total = 0;
  for (const entry of manifest.entries) {
    if (!entry || !['file', 'directory'].includes(entry.kind)) fail('snapshot_invalid_manifest');
    const key = portablePath(entry.path, limits);
    if (paths.has(key)) fail('snapshot_path_conflict');
    paths.set(key, entry.kind);
    if (entry.kind === 'file') {
      if (metadataOnly) {
        if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0
          || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(entry.sha256)) fail('snapshot_integrity_failed');
      } else fileBytes(entry, limits);
      total += entry.bytes;
      if (total > limits.maxTotalBytes) fail('snapshot_limit_exceeded');
    }
  }
  for (const key of paths.keys()) {
    let parent = path.posix.dirname(key);
    while (parent !== '.') {
      if (paths.get(parent) !== 'directory') fail('snapshot_path_conflict');
      parent = path.posix.dirname(parent);
    }
  }
  for (const entry of manifest.entries) {
    if (manifest.version >= SNAPSHOT_VERSION) {
      if (!INVENTORY_CATEGORIES.has(entry.category) || !RECOVERY_LEVELS.has(entry.recovery)) fail('snapshot_invalid_inventory');
    } else if (entry.category !== undefined || entry.recovery !== undefined) fail('snapshot_invalid_inventory');
  }
  for (const entry of manifest.excluded) {
    if (!entry || typeof entry.reason !== 'string') fail('snapshot_invalid_manifest');
    portablePath(entry.path, limits);
    if (manifest.version >= SNAPSHOT_VERSION && !['file', 'directory'].includes(entry.kind)) fail('snapshot_invalid_manifest');
    if (manifest.version >= SNAPSHOT_VERSION
      && (!INVENTORY_CATEGORIES.has(entry.category) || !RECOVERY_LEVELS.has(entry.recovery))) fail('snapshot_invalid_inventory');
  }
  for (const entry of manifest.entries) {
    const foldedPath = portablePath(entry.path, limits);
    if (entry.kind === 'file' && (path.posix.basename(foldedPath) === '.git'
      || /(?:^|\/)\.git\/(?:commondir|objects\/info\/alternates)$/u.test(foldedPath))) fail('snapshot_external_path');
  }
  deploymentPaths(manifest.entries, manifest.excluded);
  if (manifest.version >= SNAPSHOT_VERSION) {
    const { createInventory } = require('./data-inventory.cjs');
    const expected = createInventory(manifest.entries);
    const byPath = new Map(expected.map(item => [portablePath(item.path, limits), item]));
    for (const entry of manifest.entries) {
      const item = byPath.get(portablePath(entry.path, limits));
      if (entry.category !== item.category || entry.recovery !== item.recovery) fail('snapshot_invalid_inventory');
    }
    for (const entry of manifest.excluded) {
      if (entry.category !== 'runtime' || entry.recovery !== 'rebuildable') fail('snapshot_invalid_inventory');
    }
  }
  return manifest;
}

function decodeSnapshot(archive) {
  if (archive.length > SNAPSHOT_LIMITS.maxArchiveBytes) fail('snapshot_limit_exceeded');
  let value;
  try {
    value = gunzipSync(archive, { maxOutputLength: SNAPSHOT_LIMITS.maxManifestBytes });
  } catch (error) {
    fail(error.code === 'ERR_BUFFER_TOO_LARGE' ? 'snapshot_limit_exceeded' : 'snapshot_invalid_archive');
  }
  let manifest;
  try { manifest = JSON.parse(value.toString('utf8')); }
  catch { fail('snapshot_invalid_archive'); }
  return validateManifest(manifest);
}

function snapshotReport(manifest) {
  const { inventoryReport } = require('./data-inventory.cjs');
  const inventoryAvailable = manifest.version >= SNAPSHOT_VERSION;
  const records = inventoryAvailable
    ? [...manifest.entries, ...manifest.excluded]
    : manifest.entries.map(entry => ({ ...entry, category: 'unclassified', recovery: 'unverified' }));
  return {
    version: manifest.version,
    inventoryAvailable,
    complete: inventoryAvailable && records.every(entry => entry.category !== 'unclassified'
      && ['byte-copy', 'rebuildable'].includes(entry.recovery)),
    coverage: inventoryReport(records),
    fileCount: manifest.entries.filter(entry => entry.kind === 'file').length,
    directoryCount: manifest.entries.filter(entry => entry.kind === 'directory').length,
    totalBytes: manifest.entries.reduce((total, entry) => total + (entry.bytes ?? 0), 0),
    excluded: manifest.excluded,
    limitations: manifest.limitations,
    encrypted: false,
  };
}

module.exports = { SNAPSHOT_VERSION, STREAM_SNAPSHOT_VERSION, SNAPSHOT_LIMITS, fail, portablePath,
  fileBytes, validateManifest, decodeSnapshot, snapshotReport };
