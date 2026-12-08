const { createHash } = require('node:crypto');
const { createSyncClient } = require('./client.cjs');
const { validateExtensionArchive } = require('./extension-manifest.cjs');
const { sameExtensionContents } = require('./extension-publisher.cjs');
const { normalizeTransferItem } = require('./batch-result.cjs');

const operationId = (action, identity) => `extension-${action}-${createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`;
const packageIdentity = item => [item.name, item.version ?? null, item.sha256 ?? null];
function errorCode(error, fallback) {
  const value = String(error?.code ?? error?.message ?? error);
  return /^[a-z0-9_-]{1,80}$/u.test(value) ? value : fallback;
}
function packageOutcome(item, action, outcome) {
  return normalizeTransferItem({ itemId: operationId(action, packageIdentity(item)),
    objectId: `extension/${item.name}${item.version ? `/${item.version}` : ''}`, objectType: 'extension-package',
    direction: action === 'install' ? 'download' : 'upload', action, extensionName: item.name,
    bytes: item.bytes ?? null, sha256: item.sha256 ?? null, ...outcome });
}

function createExtensionSync({ publisher, agent, fetcher = fetch, reportInventory = null, extensionScopes = () => [], receiveExtensionScopes = () => {} }) {
  if (!publisher || typeof publisher.installed !== 'function' || !agent || typeof agent.syncFromServer !== 'function') {
    throw new TypeError('invalid extension sync dependencies');
  }
  const verifiedContents = new Set();
  return Object.freeze({
    async sync({ serverUrl, deviceToken, onItem = async () => {} }) {
      const client = createSyncClient({ baseUrl: serverUrl, deviceToken, fetcher });
      const items = [];
      const emit = async item => { items.push(item); await onItem(item); };
      if (reportInventory) {
        try {
          const reported = await reportInventory({ serverUrl, deviceToken });
          if (reported) await emit(normalizeTransferItem({
            itemId: operationId('report-inventory', reported.generation ?? 'unsupported'), objectId: 'extension-inventory',
            objectType: 'extension-inventory', direction: 'upload', action: 'report',
            status: reported.supported === false ? 'skipped' : 'uploaded',
          }));
        } catch (error) {
          await emit(normalizeTransferItem({ itemId: operationId('report-inventory', 'failed'), objectId: 'extension-inventory',
            objectType: 'extension-inventory', direction: 'upload', action: 'report', status: 'failed',
            errorCode: errorCode(error, 'extension_inventory_failed') }));
        }
      }
      let catalog = await client.listExtensions();
      const unpublished = new Set();
      const scanInstalled = () => publisher.scanInstalled ? publisher.scanInstalled() : publisher.installed();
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
      for (const item of scanInstalled()) {
        try {
          if (item.error) throw item.error;
          const known = versions.get(item.name)?.get(item.version);
          if (await matchesRemote(item, known)) continue;
          const result = await client.publishExtension({ name: item.name, version: item.version, source: 'import', archive: item.archive,
            idempotencyKey: operationId('update', packageIdentity(item)) });
          if (!versions.has(item.name)) versions.set(item.name, new Map());
          versions.get(item.name).set(item.version, result.package.sha256);
          await emit(packageOutcome(item, 'update', { status: 'uploaded' }));
          published++;
        } catch (error) {
          unpublished.add(item.name);
          await emit(packageOutcome(item, 'update', { status: error?.status === 409 ? 'conflict' : 'failed',
            errorCode: errorCode(error, 'extension_publish_failed') }));
        }
      }

      let installed = [];
      try {
        catalog = await client.listExtensions();
        installed = await agent.syncFromServer({ serverUrl, deviceToken, excludeNames: [...unpublished] });
        for (const result of installed) {
          const extension = catalog.extensions?.find(item => item.name === result.name);
          const selected = extension?.device?.lockedVersion
            ? extension.versions.find(item => item.version === extension.device.lockedVersion) : extension?.versions?.[0];
          const version = result.version ?? selected?.version;
          const metadata = extension?.versions?.find(item => item.version === version);
          await emit(packageOutcome({ ...metadata, name: result.name, version }, 'install', result.error
            ? { status: 'failed', applyStatus: 'failed', errorCode: errorCode(result.error, 'extension_install_failed') }
            : result.installed ? { status: 'applied', applyStatus: 'applied' } : { status: 'skipped' }));
        }
      } catch (error) {
        await emit(normalizeTransferItem({ itemId: operationId('install', 'inventory'), objectId: 'extension-inventory',
          objectType: 'extension-inventory', direction: 'download', action: 'install', status: 'failed',
          applyStatus: 'failed', errorCode: errorCode(error, 'extension_install_failed') }));
      }
      const installations = [];
      let reported = null;
      try {
        catalog = await client.listExtensions();
        versions.clear();
        for (const item of catalog.extensions ?? []) versions.set(item.name, new Map((item.versions ?? []).map(version => [version.version, version.sha256])));
        for (const item of scanInstalled()) {
          try {
            if (item.error) throw item.error;
            const known = versions.get(item.name)?.get(item.version);
            if (await matchesRemote(item, known)) installations.push({ name: item.name, version: item.version, sha256: known });
          } catch (error) {
            await emit(packageOutcome(item, 'report', { status: 'failed', errorCode: errorCode(error, 'extension_inventory_failed') }));
          }
        }
        reported = await client.reportExtensionInstallations(installations);
        await emit(normalizeTransferItem({ itemId: operationId('report', installations), objectId: 'extension-inventory',
          objectType: 'extension-inventory', direction: 'upload', action: 'report', status: 'uploaded' }));
        const approvedScopes = extensionScopes().filter(scope => scope.state === 'approved').map(scope => ({ name: scope.extensionName,
          scopeId: scope.scopeId, version: scope.extensionVersion, scopeProof: scope.scopeProof }));
        {
          try {
            await client.reportExtensionScopes(approvedScopes);
            for (const scope of approvedScopes) await emit(normalizeTransferItem({
              itemId: operationId('scope', [scope.name, scope.scopeId]), objectId: `extension/${scope.name}/scope-${scope.scopeId}`,
              objectType: 'extension-scope', direction: 'upload', action: 'report', extensionName: scope.name,
              scopeId: scope.scopeId, status: 'uploaded' }));
          } catch (error) {
            for (const scope of approvedScopes) await emit(normalizeTransferItem({
              itemId: operationId('scope', [scope.name, scope.scopeId]), objectId: `extension/${scope.name}/scope-${scope.scopeId}`,
              objectType: 'extension-scope', direction: 'upload', action: 'report', extensionName: scope.name,
              scopeId: scope.scopeId, status: 'failed', errorCode: errorCode(error, 'extension_scope_publish_failed') }));
          }
        }
        const sharedScopes = await client.listExtensionScopes();
        receiveExtensionScopes(sharedScopes.scopes ?? []);
      } catch (error) {
        await emit(normalizeTransferItem({ itemId: operationId('report', installations), objectId: 'extension-inventory',
          objectType: 'extension-inventory', direction: 'upload', action: 'report', status: 'failed',
          errorCode: errorCode(error, 'extension_inventory_failed') }));
      }
      return { published, installed, reported, items };
    },
  });
}

module.exports = { createExtensionSync };
