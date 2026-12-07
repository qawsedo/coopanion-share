const { createHash, randomUUID } = require('node:crypto');
const { createSyncClient } = require('./client.cjs');
const { validateExtensionArchive } = require('./extension-manifest.cjs');
const { sameExtensionContents } = require('./extension-publisher.cjs');

function createExtensionSync({ publisher, agent, fetcher = fetch }) {
  if (!publisher || typeof publisher.installed !== 'function' || !agent || typeof agent.syncFromServer !== 'function') {
    throw new TypeError('invalid extension sync dependencies');
  }
  const verifiedContents = new Set();
  return Object.freeze({
    async sync({ serverUrl, deviceToken }) {
      const client = createSyncClient({ baseUrl: serverUrl, deviceToken, fetcher });
      let catalog = await client.listExtensions();
      const versions = new Map((catalog.extensions ?? []).map(item => [item.name, new Map((item.versions ?? []).map(version => [version.version, version.sha256]))]));
      const matchesRemote = async (item, known) => {
        if (!known) return false;
        if (known === item.sha256) return true;
        const key = `${item.sha256}:${known}`;
        if (verifiedContents.has(key)) return true;
        const remote = await client.downloadExtension(item.name, item.version);
        if (remote.sha256 !== known || createHash('sha256').update(remote.archive).digest('hex') !== known) {
          throw new Error('extension_integrity_failed');
        }
        const manifest = validateExtensionArchive(remote.archive);
        if (manifest.name !== item.name || manifest.version !== item.version) throw new Error('extension_identity_mismatch');
        if (!sameExtensionContents(item.archive, remote.archive)) return false;
        verifiedContents.add(key);
        return true;
      };
      let published = 0;
      for (const item of publisher.installed()) {
        const known = versions.get(item.name)?.get(item.version);
        if (await matchesRemote(item, known)) continue;
        const result = await client.publishExtension({ name: item.name, version: item.version, source: 'import', archive: item.archive,
          idempotencyKey: `extension-${item.sha256}-${randomUUID()}` });
        if (!versions.has(item.name)) versions.set(item.name, new Map());
        versions.get(item.name).set(item.version, result.package.sha256);
        published++;
      }

      const installed = await agent.syncFromServer({ serverUrl, deviceToken });
      catalog = await client.listExtensions();
      versions.clear();
      for (const item of catalog.extensions ?? []) versions.set(item.name, new Map((item.versions ?? []).map(version => [version.version, version.sha256])));
      const installations = [];
      for (const item of publisher.installed()) {
        const known = versions.get(item.name)?.get(item.version);
        if (await matchesRemote(item, known)) installations.push({ name: item.name, version: item.version, sha256: known });
      }
      const reported = await client.reportExtensionInstallations(installations);
      return { published, installed, reported };
    },
  });
}

module.exports = { createExtensionSync };
