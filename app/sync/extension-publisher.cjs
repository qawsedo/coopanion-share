const { createHash, randomUUID } = require('node:crypto');
const { existsSync, lstatSync, readdirSync, readFileSync } = require('node:fs');
const { join, relative } = require('node:path');
const { zipSync } = require('fflate');
const { validateExtensionArchive } = require('./extension-manifest.cjs');

function collect(root, current = root, output = {}) {
  for (const name of readdirSync(current)) {
    if (['node_modules', '.git'].includes(name)) continue;
    const file = join(current, name), stat = lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error('extension_symlink_forbidden');
    if (stat.isDirectory()) collect(root, file, output);
    else if (stat.isFile()) output[relative(root, file).split('\\').join('/')] = readFileSync(file);
    else throw new Error('extension_file_forbidden');
  }
  return output;
}

function archiveExtension(directory) {
  if (!existsSync(directory)) throw new Error('extension_not_found');
  return Buffer.from(zipSync(collect(directory)));
}

function installedExtensionDirectory(extensionsDir, name) {
  const nodeModule = join(extensionsDir, 'node_modules', ...name.split('/'));
  return existsSync(nodeModule) ? nodeModule : join(extensionsDir, ...name.split('/'));
}

function installedPackages(extensionsDir) {
  const manifestFile = join(extensionsDir, 'package.json');
  if (!existsSync(manifestFile)) return [];
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8').replace(/^\uFEFF/u, ''));
  const dependencies = manifest?.dependencies ?? {};
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) throw new Error('invalid_extensions_manifest');
  return Object.keys(dependencies).sort().map(name => {
    const archive = archiveExtension(installedExtensionDirectory(extensionsDir, name));
    const parsed = validateExtensionArchive(archive);
    if (parsed.name !== name) throw new Error('extension_identity_mismatch');
    return { ...parsed, archive };
  });
}

function createExtensionPublisher({ extensionsDir, connection, publish }) {
  if (typeof extensionsDir !== 'string' || typeof connection !== 'function' || typeof publish !== 'function') throw new TypeError('invalid extension publisher');
  return Object.freeze({
    installed: () => installedPackages(extensionsDir),
    async publishInstalled(name) {
      if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)) throw new TypeError('invalid extension name');
      const archive = archiveExtension(installedExtensionDirectory(extensionsDir, name));
      const manifest = validateExtensionArchive(archive);
      if (manifest.name !== name) throw new Error('extension_identity_mismatch');
      const current = await connection();
      if (!current?.connected) throw new Error('sync_device_not_connected');
      return publish({ ...manifest, archive, source: 'market', idempotencyKey: `extension-${manifest.sha256}-${randomUUID()}` });
    },
  });
}

module.exports = { archiveExtension, createExtensionPublisher, installedExtensionDirectory, installedPackages };
