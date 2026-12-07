const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { unzipSync } = require('fflate');
const { validateExtensionArchive } = require('./extension-manifest.cjs');
const { createSyncClient } = require('./client.cjs');
const extensionSegment = value => encodeURIComponent(value).replace(/^%40/u, '@');
const extensionPath = (name, version) => `${name.split('/').map(extensionSegment).join('/')}/${encodeURIComponent(version)}`;

function createExtensionAgent({ extensionsDir, stateFile, fetcher = fetch, installer = null }) {
  mkdirSync(extensionsDir, { recursive: true, mode: 0o700 });
  const readState = () => existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
  const writeState = value => { mkdirSync(join(stateFile, '..'), { recursive: true, mode: 0o700 }); writeFileSync(stateFile, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); };
  const safeName = name => { if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)) throw new TypeError('invalid extension name'); return name; };
  const safeVersion = version => { if (typeof version !== 'string' || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version)) throw new TypeError('invalid extension version'); return version; };
  const diskVersion = name => {
    for (const directory of [join(extensionsDir, 'node_modules', ...name.split('/')), join(extensionsDir, ...name.split('/'))]) {
      const manifestFile = join(directory, 'package.json');
      if (!existsSync(manifestFile)) continue;
      const manifest = JSON.parse(readFileSync(manifestFile, 'utf8').replace(/^\uFEFF/u, ''));
      if (manifest.name === name && typeof manifest.version === 'string') return manifest.version;
    }
    return null;
  };
  return Object.freeze({
    state: readState,
    async sync({ serverUrl, deviceToken, packages }) {
      const state = readState();
      const results = [];
      for (const item of packages) {
        const name = safeName(item.name), version = safeVersion(String(item.version)), target = join(extensionsDir, ...name.split('/'));
        const current = state[name] ?? { installedVersion: null, enabled: true, autoUpdate: true, lockedVersion: null, lastError: null };
        if (current.lockedVersion && current.lockedVersion !== version) { results.push({ name, skipped: 'locked' }); continue; }
        if (!current.autoUpdate && current.installedVersion && current.installedVersion !== version) { results.push({ name, skipped: 'auto-update-disabled' }); continue; }
        if (diskVersion(name) === version) {
          state[name] = { ...current, installedVersion: version, lastError: null };
          results.push({ name, version, enabled: current.enabled, installed: false });
          continue;
        }
        try {
          const response = await fetcher(`${serverUrl.replace(/\/$/u, '')}/api/v1/extensions/${extensionPath(name, version)}`, { headers: { authorization: `Bearer ${deviceToken}` } });
          if (!response.ok) throw new Error(`extension_download_${response.status}`);
          const archive = Buffer.from(await response.arrayBuffer());
          const digest = createHash('sha256').update(archive).digest('hex');
          if (digest !== item.sha256 || response.headers.get('x-extension-sha256') !== item.sha256) throw new Error('extension_integrity_failed');
          const manifest = validateExtensionArchive(archive);
          if (manifest.name !== name || manifest.version !== version) throw new Error('extension_identity_mismatch');
          const packageDir = join(extensionsDir, '.coopanion', 'shared-packages', ...name.split('/'), version);
          const packageDigest = `${packageDir}.sha256`;
          mkdirSync(join(packageDir, '..'), { recursive: true, mode: 0o700 });
          let installDirectory = packageDir;
          if (existsSync(packageDir)) {
            if (!existsSync(packageDigest) || readFileSync(packageDigest, 'utf8') !== digest) throw new Error('extension_cached_version_conflict');
          } else {
            const staging = mkdtempSync(join(join(packageDir, '..'), '.sync-'));
            for (const [path, bytes] of Object.entries(unzipSync(archive))) {
              const destination = join(staging, ...path.split('/'));
              mkdirSync(join(destination, '..'), { recursive: true });
              writeFileSync(destination, Buffer.from(bytes));
            }
            try {
              renameSync(staging, packageDir);
              writeFileSync(packageDigest, digest, { flag: 'wx', mode: 0o600 });
            } catch (error) { rmSync(staging, { recursive: true, force: true }); throw error; }
          }
          if (installer) {
            await installer({ name, version, directory: installDirectory });
          } else {
            const staging = mkdtempSync(join(extensionsDir, '.sync-'));
            for (const [path, bytes] of Object.entries(unzipSync(archive))) {
              const destination = join(staging, ...path.split('/'));
              mkdirSync(join(destination, '..'), { recursive: true });
              writeFileSync(destination, Buffer.from(bytes));
            }
            const backup = `${target}.previous`;
            mkdirSync(join(target, '..'), { recursive: true, mode: 0o700 });
            rmSync(backup, { recursive: true, force: true });
            if (existsSync(target)) renameSync(target, backup);
            try { renameSync(staging, target); } catch (error) { if (existsSync(backup)) renameSync(backup, target); throw error; }
            rmSync(backup, { recursive: true, force: true });
          }
          state[name] = { ...current, installedVersion: version, lastError: null };
          results.push({ name, version, enabled: current.enabled, installed: current.installedVersion !== version });
        } catch (error) {
          state[name] = { ...current, lastError: String(error?.message ?? error) };
          results.push({ name, error: state[name].lastError });
        }
      }
      writeState(state);
      return results;
    },
    async syncFromServer({ serverUrl, deviceToken, excludeNames = [] }) {
      const client = createSyncClient({ baseUrl: serverUrl, deviceToken, fetcher });
      const listed = await client.listExtensions();
      const excluded = new Set(excludeNames);
      const packages = [];
      for (const extension of listed.extensions ?? []) {
        if (excluded.has(extension.name)) continue;
        const selected = extension.device?.lockedVersion
          ? extension.versions.find(item => item.version === extension.device.lockedVersion)
          : extension.versions[0];
        if (selected) packages.push({ name: extension.name, version: selected.version, sha256: selected.sha256 });
      }
      return this.sync({ serverUrl, deviceToken, packages });
    },
    setEnabled(name, enabled) { name = safeName(name); const state = readState(); state[name] = { ...(state[name] ?? { installedVersion: null, autoUpdate: true, lockedVersion: null, lastError: null }), enabled: enabled === true }; writeState(state); return state[name]; },
    setLockedVersion(name, version) { name = safeName(name); const state = readState(); state[name] = { ...(state[name] ?? { installedVersion: null, enabled: true, autoUpdate: true, lastError: null }), lockedVersion: version ?? null }; writeState(state); return state[name]; },
  });
}

module.exports = { createExtensionAgent };
