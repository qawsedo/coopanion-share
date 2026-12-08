import { createHash } from 'node:crypto';

export function isExtensionDataMachinePath(path) {
  let decoded; try { decoded = decodeURIComponent(path); } catch { return true; }
  return /^\/api\/(?:webui|console)\/providers\/world:coopanion\/panels\/extension-data\/(?:apply|capture)\/?$/u.test(decoded);
}

/** Only adapters declared by the running Core can consume account data. */
export function createExtensionBridge({ coreOrigin, serviceToken, repository, fetcher = fetch }) {
  const origin = new URL(coreOrigin);
  const panel = '/api/webui/providers/world%3Acoopanion/panels/extension-data/';
  let tail = Promise.resolve();
  const serial = run => { const next = tail.then(run, run); tail = next.catch(() => {}); return next; };
  async function invoke(method, value = {}) {
    const response = await fetcher(new URL(`${panel}${method}`, origin), { method: 'POST',
      headers: { 'content-type': 'application/json', origin: origin.origin }, body: JSON.stringify({ args: [{ ...value, serviceToken }] }) });
    if (!response.ok) throw Object.assign(new Error(`extension_data_${response.status}`), { code: response.status === 404 || response.status === 503 ? 'bridge_unavailable' : `extension_data_${response.status}` });
    return response.json();
  }
  const capabilities = () => invoke('capabilities');
  async function apply(payload, identity) {
    const bytes = Buffer.from(JSON.stringify(payload));
    if (bytes.length <= 32 * 1024 * 1024) return invoke('apply', { ...identity, payload });
    const digest = createHash('sha256').update(bytes).digest('hex'); const total = Math.ceil(bytes.length / (16 * 1024 * 1024));
    let result;
    for (let index = 0; index < total; index++) result = await invoke('apply', { ...identity,
      part: { digest, bytes: bytes.length, index, total, contentBase64: bytes.subarray(index * 16 * 1024 * 1024, (index + 1) * 16 * 1024 * 1024).toString('base64') } });
    return result;
  }
  async function receive({ accountId, targetId, change }) {
    const identity = { accountId, targetId, objectId: change.objectId, version: change.version };
    const previous = await repository.status(identity);
    if (previous?.status === 'applied') return previous;
    const save = (status, reason = null) => repository.record({ ...identity, change, status, reason,
      appliedAt: status === 'applied' ? new Date().toISOString() : null });
    await save('pending');
    try {
      const payload = change.payload;
      if (payload?.kind !== 'resource-group') return save('unsupported', 'adapter_required');
      const declared = await capabilities();
      const adapter = declared.adapters?.find(item => item.scopeId === payload.adapterScope && item.extensionName === payload.extensionName);
      if (!adapter) return save('pending', 'extension_unavailable');
      const entries = [];
      for (const entry of payload.entries) {
        const bytes = Buffer.from(await repository.readObject({ accountId, sha256: entry.sha256, bytes: entry.bytes }));
        if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Object.assign(new Error('object_integrity_failed'), { code: 'object_integrity_failed' });
        entries.push({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes, contentBase64: bytes.toString('base64') });
      }
      const result = await apply({ ...payload, entries }, { scopeId: payload.adapterScope, objectId: change.objectId, version: change.version });
      return save(result?.status ?? 'applied', result?.reason ?? null);
    } catch (error) {
      return save(['bridge_unavailable', 'object_not_found', 'group_incomplete'].includes(error.code) ? 'pending' : 'failed', error.code ?? 'apply_failed');
    }
  }
  return Object.freeze({
    capabilities,
    async capture({ accountId, targetId }) {
      const declared = await capabilities(); const groups = [];
      for (const adapter of declared.adapters ?? []) {
        const captured = await invoke('capture', { scopeId: adapter.scopeId });
        for (const group of captured.groups ?? []) {
          groups.push(group); if (repository.publishGroup) await repository.publishGroup({ accountId, targetId, group });
        }
      }
      return groups;
    },
    receive: value => serial(() => receive(value)),
    retryPending: () => serial(async () => {
      const receipts = await repository.pending(); const results = [];
      for (const item of receipts) results.push(await receive(item)); return results;
    }),
  });
}
