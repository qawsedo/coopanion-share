'use strict';
const { createExtensionScopeStore } = require('./extension-scope-store.cjs');
const { discoverExtensionData } = require('./extension-discovery.cjs');

function createExtensionDiscoveryService({ filePath, safeStorage }) {
  const scopes = createExtensionScopeStore({ filePath, safeStorage });
  return Object.freeze({
    scopes() { return scopes.read().scopes; },
    scan({ inventory, localContext }) {
      if (!inventory || !Array.isArray(inventory.extensions) || !localContext || typeof localContext !== 'object') throw new Error('extension_inventory_unavailable');
      const result = discoverExtensionData({ inventory, localContext, approvedScopes: scopes.read().scopes });
      scopes.remember(result);
      return result.flatMap(report => report.scopes.map(scope => ({ extensionName: report.extensionName, extensionVersion: scope.extensionVersion,
        scopeId: scope.scopeId, scanDigest: report.scanDigest, rootKind: scope.rootKind, relativeRoot: scope.relativeRoot,
        state: scope.state, reason: scope.reason, scanComplete: scope.scanComplete, fileCount: scope.files.length,
        bytes: scope.files.reduce((sum, file) => sum + file.size, 0), unresolved: report.unresolved.length })));
    },
    approve(input) {
      const scope = scopes.approve(input);
      return { extensionName: scope.extensionName, scopeId: scope.scopeId, state: scope.state };
    },
    acceptAccountScopes(remoteScopes) {
      if (!Array.isArray(remoteScopes)) throw new Error('invalid_extension_scopes');
      const local = scopes.read().scopes;
      return remoteScopes.filter(scope => local.some(item => item.extensionName === scope?.name && item.scopeId === scope?.scopeId
        && item.scanComplete && !['blocked', 'unavailable'].includes(item.state)))
        .map(scope => scopes.approveAccountScope({ extensionName: scope.name, scopeId: scope.scopeId }));
    },
  });
}

module.exports = { createExtensionDiscoveryService };
