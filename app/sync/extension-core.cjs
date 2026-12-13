'use strict';
const { createHash } = require('node:crypto');
const { sharedExtensionObjectId } = require('./extension-policy.cjs');

/** Tracks complete resource versions independently from individual file discovery. */
function createCoreExtensionAdapters({ coreOrigin, serviceToken, scopeStore, stateStore, fetcher = fetch }) {
  const value = input => typeof input === 'function' ? input() : input;
  let available = false;
  const compatible = scope => scope.extensionName === 'cortico-world-meme-manager' && scope.rootKind === 'deployment-data'
    && ['meme-manager', 'meme-manager/packs'].includes(scope.relativeRoot);
  const handles = scope => available && compatible(scope);
  const read = () => stateStore.read() ?? { version: 1, groups: {} };
  async function invoke(method, request = {}) {
    const origin = value(coreOrigin); const token = value(serviceToken);
    if (!origin || !token) throw Object.assign(new Error('bridge_unavailable'), { code: 'bridge_unavailable' });
    const url = new URL(`/api/webui/providers/world%3Acoopanion/panels/extension-data/${method}`, origin);
    const response = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.origin },
      body: JSON.stringify({ args: [{ ...request, serviceToken: token }] }) });
    if (!response.ok) throw Object.assign(new Error('bridge_unavailable'), { code: 'bridge_unavailable' });
    return response.json();
  }
  return Object.freeze({
    handles,
    async capture({ preview = false } = {}) {
      const scopes = scopeStore.read().scopes.filter(scope => compatible(scope) && scope.state === 'approved' && scope.scanComplete);
      if (!scopes.length) return [];
      const state = read(); const records = []; const capabilities = await invoke('capabilities');
      available = capabilities.adapters?.some(adapter => adapter.scopeId === 'meme-manager/packs' && adapter.extensionName === 'cortico-world-meme-manager') === true;
      for (const scope of scopes) {
        if (!capabilities.adapters?.some(adapter => adapter.scopeId === 'meme-manager/packs' && adapter.extensionName === scope.extensionName)) continue;
        const captured = await invoke('capture', { scopeId: 'meme-manager/packs' }); const seen = new Set();
        for (const group of captured.groups ?? []) {
          const objectId = sharedExtensionObjectId(scope.extensionName, `scope-${scope.scopeId}/groups/${group.groupId}`); seen.add(objectId);
          const previous = state.groups[objectId];
          const baseVersion = previous?.group.version === group.version ? previous.group.baseVersion : previous?.group.version ?? null;
          const payload = { ...group, scopeId: scope.scopeId, baseVersion };
          state.groups[objectId] = { scopeId: scope.scopeId, group: { ...payload, entries: payload.entries.map(({ contentBase64, ...entry }) => entry) } };
          records.push({ objectId, objectType: 'extension-data', payload });
        }
        for (const [objectId, previous] of Object.entries(state.groups)) {
          if (previous.scopeId !== scope.scopeId || seen.has(objectId)) continue;
          const group = previous.group.deleted ? previous.group : { ...previous.group, entries: [], deleted: true, baseVersion: previous.group.version,
            version: createHash('sha256').update(JSON.stringify([previous.group.groupId, previous.group.version, 'deleted'])).digest('hex') };
          state.groups[objectId] = { ...previous, group }; records.push({ objectId, objectType: 'extension-data', payload: group });
        }
      }
      if (!preview) stateStore.write(state); return records;
    },
    async apply(payload, change) {
      const identity = { scopeId: payload.adapterScope, objectId: change.objectId, version: change.version };
      const bytes = Buffer.from(JSON.stringify(payload)); let result;
      if (bytes.length <= 32 * 1024 * 1024) result = await invoke('apply', { ...identity, payload });
      else {
        const digest = createHash('sha256').update(bytes).digest('hex'); const total = Math.ceil(bytes.length / (16 * 1024 * 1024));
        for (let index = 0; index < total; index++) result = await invoke('apply', { ...identity,
          part: { digest, bytes: bytes.length, index, total, contentBase64: bytes.subarray(index * 16 * 1024 * 1024, (index + 1) * 16 * 1024 * 1024).toString('base64') } });
      }
      if (result?.status === 'applied') {
        const state = read(); state.groups[change.objectId] = { scopeId: payload.scopeId,
          group: { ...payload, entries: payload.entries.map(({ contentBase64, ...entry }) => entry) } }; stateStore.write(state);
      }
      return result;
    },
  });
}
module.exports = { createCoreExtensionAdapters };
