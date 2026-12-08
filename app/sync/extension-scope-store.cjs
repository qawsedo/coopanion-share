'use strict';
const { isAbsolute, resolve } = require('node:path');
const { createDeviceStore } = require('./device-store.cjs');
const validName = value => typeof value === 'string' && /^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(value);

function createExtensionScopeStore({ filePath, safeStorage }) {
  const storage = createDeviceStore({ filePath, safeStorage });
  const read = () => storage.read() ?? { version: 1, reports: [], scopes: [], bindings: [] };
  const write = value => { storage.write(value); return value; };
  return Object.freeze({
    read,
    remember(reports) {
      if (!Array.isArray(reports)) throw new Error('invalid_discovery_reports');
      const current = read(); const scopes = new Map(current.scopes.map(scope => [scope.scopeId, scope]));
      const present = new Set();
      const saved = reports.map(report => {
        if (!report || !validName(report.extensionName) || !/^[a-f0-9]{64}$/u.test(report.scanDigest ?? '') || !Array.isArray(report.scopes)) throw new Error('invalid_discovery_reports');
        for (const scope of report.scopes) {
          present.add(scope.scopeId);
          if (!/^[a-f0-9]{64}$/u.test(scope.scopeId ?? '') || !['candidate', 'approved', 'blocked', 'unavailable'].includes(scope.state)
            || !isAbsolute(scope.absoluteRoot ?? '') || !['package', 'deployment-data', 'confirmed-external'].includes(scope.rootKind)) throw new Error('invalid_discovery_scope');
          const previous = scopes.get(scope.scopeId);
          scopes.set(scope.scopeId, { ...scope, state: !['blocked', 'unavailable'].includes(scope.state) && scope.scanComplete
            && previous?.state === 'approved' && previous.approvedScopeProof === scope.scopeProof ? 'approved' : scope.state,
            approvedScopeProof: previous?.approvedScopeProof === scope.scopeProof ? previous.approvedScopeProof : null });
        }
        return { extensionName: report.extensionName, scanDigest: report.scanDigest, scopeIds: report.scopes.map(scope => scope.scopeId) };
      });
      for (const [scopeId, scope] of scopes) if (!present.has(scopeId) && scope.state !== 'unavailable') {
        scopes.set(scopeId, { ...scope, state: 'unavailable', reason: 'scope_no_longer_discovered', scanComplete: false });
      }
      return write({ ...current, reports: saved, scopes: [...scopes.values()] });
    },
    approve({ scopeId, scanDigest }) {
      const current = read();
      const report = current.reports.find(item => item.scanDigest === scanDigest);
      const scope = current.scopes.find(item => item.scopeId === scopeId);
      if (!report || !report.scopeIds.includes(scopeId) || !scope || scope.state === 'blocked' || scope.state === 'unavailable') throw new Error('discovery_changed');
      const next = { ...scope, state: 'approved', approvedScopeProof: scope.scopeProof, approvedReportDigest: report.scanDigest };
      write({ ...current, scopes: current.scopes.map(item => item.scopeId === scopeId ? next : item) });
      return next;
    },
    approveAccountScope({ extensionName, scopeId }) {
      const current = read();
      const scope = current.scopes.find(item => item.scopeId === scopeId && item.extensionName === extensionName);
      if (!scope || !scope.scanComplete || ['blocked', 'unavailable'].includes(scope.state)) throw new Error('discovery_changed');
      const next = { ...scope, state: 'approved', approvedScopeProof: scope.scopeProof };
      write({ ...current, scopes: current.scopes.map(item => item.scopeId === scopeId ? next : item) });
      return next;
    },
    bindExternal({ extensionName, absoluteRoot }) {
      if (!validName(extensionName) || !isAbsolute(absoluteRoot)) throw new Error('invalid_external_scope');
      const current = read(); const binding = { extensionName, absoluteRoot: resolve(absoluteRoot) };
      return write({ ...current, bindings: [...current.bindings.filter(item => item.extensionName !== extensionName), binding] });
    },
    markUnavailable(scopeId, reason) {
      if (!/^[a-f0-9]{64}$/u.test(scopeId) || !/^[a-z0-9_-]{1,80}$/u.test(reason)) throw new Error('invalid_scope_state');
      const current = read(); const scope = current.scopes.find(item => item.scopeId === scopeId);
      if (!scope) return null;
      const next = { ...scope, state: 'unavailable', reason, scanComplete: false };
      write({ ...current, scopes: current.scopes.map(item => item.scopeId === scopeId ? next : item) });
      return next;
    },
  });
}
module.exports = { createExtensionScopeStore };
