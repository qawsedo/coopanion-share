'use strict';
const { createExtensionScopeStore } = require('./extension-scope-store.cjs');
const { discoverExtensionData } = require('./extension-discovery.cjs');

function createExtensionDiscoveryService({ filePath, safeStorage, currentReport = null }) {
  const scopes = createExtensionScopeStore({ filePath, safeStorage });
  let context = null;
  const service = {
    scopes() { return scopes.read().scopes; },
    scan({ inventory, localContext }) {
      if (!inventory || !Array.isArray(inventory.extensions) || !localContext || typeof localContext !== 'object') throw new Error('extension_inventory_unavailable');
      context = { inventory, localContext };
      const saved = scopes.read();
      const result = discoverExtensionData({ inventory, localContext, approvedScopes: saved.scopes, externalBindings: saved.bindings });
      scopes.remember(result);
      return result.flatMap(report => report.scopes.length ? report.scopes.map(scope => ({ extensionName: report.extensionName, extensionVersion: scope.extensionVersion,
        scopeId: scope.scopeId, scanDigest: report.scanDigest, rootKind: scope.rootKind, relativeRoot: scope.relativeRoot,
        state: scope.state, reason: scope.reason, scanComplete: scope.scanComplete, fileCount: scope.files.length,
        bytes: scope.files.reduce((sum, file) => sum + file.size, 0), unresolved: report.unresolved.length })) : [{ extensionName: report.extensionName,
          state: 'unavailable', reason: 'no_data_scope', scanComplete: false, fileCount: 0, bytes: 0, unresolved: report.unresolved.length }]);
    },
    bindExternal(input) { scopes.bindExternal(input); return service.refresh(); },
    approve(input) {
      service.refresh();
      const scope = scopes.approve(input);
      return { extensionName: scope.extensionName, scopeId: scope.scopeId, state: scope.state };
    },
    refresh() {
      const report = currentReport ? currentReport() : context;
      if (!report) throw new Error('extension_inventory_unavailable');
      return service.scan(report);
    },
    acceptAccountScopes(remoteScopes) {
      if (!Array.isArray(remoteScopes)) throw new Error('invalid_extension_scopes');
      const local = scopes.read().scopes;
      return remoteScopes.filter(scope => local.some(item => item.extensionName === scope?.name && item.scopeId === scope?.scopeId
        && item.extensionVersion === scope?.version && item.scopeProof === scope?.scopeProof
        && item.scanComplete && !['blocked', 'unavailable'].includes(item.state)))
        .map(scope => scopes.approveAccountScope({ extensionName: scope.name, scopeId: scope.scopeId }));
    },
  };
  return Object.freeze(service);
}

module.exports = { createExtensionDiscoveryService };
