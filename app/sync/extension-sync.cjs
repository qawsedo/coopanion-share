const { randomUUID } = require('node:crypto');
const { createSyncClient } = require('./client.cjs');

function createExtensionSync({ publisher, agent, fetcher = fetch }) {
  if (!publisher || typeof publisher.installed !== 'function' || !agent || typeof agent.syncFromServer !== 'function') {
    throw new TypeError('invalid extension sync dependencies');
  }
  return Object.freeze({
    async sync({ serverUrl, deviceToken }) {
      const client = createSyncClient({ baseUrl: serverUrl, deviceToken, fetcher });
      let catalog = await client.listExtensions();
      const versions = new Map((catalog.extensions ?? []).map(item => [item.name, new Map((item.versions ?? []).map(version => [version.version, version.sha256]))]));
      let published = 0;
      for (const item of publisher.installed()) {
        const known = versions.get(item.name)?.get(item.version);
        if (known === item.sha256) continue;
        const result = await client.publishExtension({ name: item.name, version: item.version, source: 'import', archive: item.archive,
          idempotencyKey: `extension-${item.sha256}-${randomUUID()}` });
        if (!versions.has(item.name)) versions.set(item.name, new Map());
        versions.get(item.name).set(item.version, result.package.sha256);
        published++;
      }

      const installations = () => publisher.installed().filter(item => versions.get(item.name)?.get(item.version) === item.sha256)
        .map(({ name, version, sha256 }) => ({ name, version, sha256 }));
      const installed = await agent.syncFromServer({ serverUrl, deviceToken });
      catalog = await client.listExtensions();
      versions.clear();
      for (const item of catalog.extensions ?? []) versions.set(item.name, new Map((item.versions ?? []).map(version => [version.version, version.sha256])));
      const reported = await client.reportExtensionInstallations(installations());
      return { published, installed, reported };
    },
  });
}

module.exports = { createExtensionSync };
