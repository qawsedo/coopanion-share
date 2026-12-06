const { createHash } = require('node:crypto');
const { unzipSync } = require('fflate');
const { classifyExtensionPath } = require('./extension-policy.cjs');

const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;
const MAX_ENTRIES = 50_000;
const PACKAGE_NAME = /^(?:@([a-z0-9][a-z0-9._~-]{0,63})\/)?([a-z0-9][a-z0-9._~-]{0,127})$/u;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

function invalid(message) { throw Object.assign(new Error(message), { code: 'invalid_extension_package' }); }

function safePath(name) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/u.test(name)) invalid('invalid extension path');
  const parts = name.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) invalid('invalid extension path');
  return name;
}

function packageJson(entries) {
  const bytes = entries['package.json'];
  if (!bytes) invalid('extension package.json is required');
  let value;
  try { value = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { invalid('invalid extension package.json'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.name !== 'string' || !PACKAGE_NAME.test(value.name)
    || typeof value.version !== 'string' || !VERSION.test(value.version)) invalid('invalid extension identity');
  for (const [name, spec] of Object.entries(value.dependencies ?? {})) {
    if (typeof spec !== 'string' || /^(?:file|link):/iu.test(spec)) invalid(`local dependency ${name} is not shareable`);
  }
  for (const [name, spec] of Object.entries(value.optionalDependencies ?? {})) {
    if (typeof spec !== 'string' || /^(?:file|link):/iu.test(spec)) invalid(`local dependency ${name} is not shareable`);
  }
  const sharedData = value.coopanion?.sharedData ?? value.coopanion?.sharedPaths ?? [];
  if (!Array.isArray(sharedData)) invalid('invalid extension shared data');
  for (const path of sharedData) {
    if (typeof path !== 'string' || !path || path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/u.test(path)
      || path.split('/').some(part => !part || part === '.' || part === '..')
      || classifyExtensionPath(`${value.name}/${path}`) !== 'shared') invalid('invalid extension shared data');
  }
  const kind = value.cortico?.kind ?? null;
  if (kind !== null && !['world', 'provider', 'bot'].includes(kind)) invalid('invalid extension kind');
  return { name: value.name, version: value.version, dependencies: value.dependencies ?? {}, optionalDependencies: value.optionalDependencies ?? {}, sharedData, kind };
}

function readExtensionManifest(archive) {
  if (!Buffer.isBuffer(archive) || archive.length < 1 || archive.length > MAX_PACKAGE_BYTES) invalid('invalid extension archive');
  let unzipped;
  try { unzipped = unzipSync(archive); } catch { invalid('invalid extension archive'); }
  const names = Object.keys(unzipped);
  if (!names.length || names.length > MAX_ENTRIES) invalid('invalid extension entries');
  for (const name of names) safePath(name);
  const identity = packageJson(unzipped);
  return { ...identity, bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex'), entries: names.length };
}

function validateExtensionArchive(archive) { return readExtensionManifest(archive); }

module.exports = { MAX_PACKAGE_BYTES, MAX_ENTRIES, readExtensionManifest, validateExtensionArchive };
