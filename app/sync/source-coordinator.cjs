const { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { sharedExtensionPathFromObjectId } = require('./extension-policy.cjs');

function createSyncSourceState({ filePath, safeStorage }) {
  const empty = () => ({ version: 1, heads: {}, pending: {} });
  function read() {
    if (!existsSync(filePath)) return empty();
    if (!safeStorage.isEncryptionAvailable()) throw new Error('sync_encryption_unavailable');
    const value = JSON.parse(safeStorage.decryptString(readFileSync(filePath)));
    if (value.version !== 1 || !value.heads || typeof value.heads !== 'object' || Array.isArray(value.heads)
      || !value.pending || typeof value.pending !== 'object' || Array.isArray(value.pending)) throw new Error('sync_source_state_corrupt');
    return value;
  }
  function write(value) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('sync_encryption_unavailable');
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = join(dirname(filePath), `.sources-${randomUUID()}`);
    const descriptor = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(descriptor, safeStorage.encryptString(JSON.stringify(value))); fsyncSync(descriptor); }
    catch (error) { closeSync(descriptor); rmSync(temporary, { force: true }); throw error; }
    closeSync(descriptor);
    try { renameSync(temporary, filePath); }
    catch (error) { rmSync(temporary, { force: true }); throw error; }
  }
  return Object.freeze({ read, write });
}

function createSyncCoordinator({ source, state, queue, manager }) {
  let active = false;
  let restartRequired = false;
  let preparedRecords = null;

  function digest(payload) {
    return require('node:crypto').createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  function recordHead(current, change, version) {
    current.heads[change.objectId] = {
      version,
      digest: digest(change.payload),
      deleted: change.payload?.kind === 'deleted',
      objectType: change.objectType,
      ...(change.payload?.scopeId ? { scopeId: change.payload.scopeId } : {}),
    };
    delete current.pending[change.objectId];
    state.write(current);
  }

  async function applyRemote(change) {
    const result = await source.apply(change);
    if (result !== true && result !== 'restart-required') return false;
    if (result === 'restart-required') restartRequired = true;
    const current = state.read();
    recordHead(current, change, change.version);
    return true;
  }

  async function applyResolution(resolution, localBranches) {
    if (!localBranches.length) return applyRemote(resolution);
    const current = (preparedRecords ?? await (source.prepareScan?.() ?? source.scan())).find(record => record.objectId === resolution.objectId);
    const currentDigest = current ? digest(current.payload) : digest({ kind: 'deleted' });
    if (localBranches.some(branch => digest(branch.payload) === currentDigest)) return applyRemote(resolution);
    const next = current ?? { objectId: resolution.objectId, objectType: resolution.objectType, payload: { kind: 'deleted' } };
    const branch = { ...next, baseVersion: resolution.baseVersion ?? null, operationId: randomUUID() };
    queue.enqueue(branch);
    const saved = state.read();
    saved.pending[resolution.objectId] = { digest: currentDigest, operationId: branch.operationId };
    state.write(saved);
    return 'branched';
  }

  function collectRecords(records, onlyObjectIds = null) {
    const selected = onlyObjectIds ? new Set(onlyObjectIds) : null;
    const current = state.read();
    const queuedByObject = new Map(queue.pending(500).map(change => [change.objectId, change]));
    let stateChanged = false;
    for (const [objectId, change] of queuedByObject) {
      if (!current.pending[objectId]) {
        current.pending[objectId] = { digest: digest(change.payload), operationId: change.operationId };
        stateChanged = true;
      }
    }
    const seen = new Set();
    let queued = 0;
    for (const record of records) {
      if (selected && !selected.has(record.objectId)) continue;
      seen.add(record.objectId);
      const valueDigest = digest(record.payload);
      const head = current.heads[record.objectId];
      if (head?.digest === valueDigest || current.pending[record.objectId] || queuedByObject.has(record.objectId)) continue;
      const change = { ...record, baseVersion: head?.version ?? null, operationId: randomUUID(), payload: record.payload };
      queue.enqueue(change);
      current.pending[record.objectId] = { digest: valueDigest, operationId: change.operationId };
      queued++;
      stateChanged = true;
    }
    for (const [objectId, head] of Object.entries(current.heads)) {
      if (selected && !selected.has(objectId)) continue;
      if (!['memory', 'extension-data'].includes(head.objectType) || head.deleted || seen.has(objectId) || current.pending[objectId] || queuedByObject.has(objectId)) continue;
      if (head.objectType === 'extension-data' && source.canDeleteMissingExtensionObject?.(objectId) !== true) continue;
      const payload = head.objectType === 'extension-data'
        ? { kind: 'deleted', path: sharedExtensionPathFromObjectId(objectId),
          ...((head.scopeId ?? /^scope-([a-f0-9]{64})\//u.exec(sharedExtensionPathFromObjectId(objectId))?.[1])
            ? { scopeId: head.scopeId ?? /^scope-([a-f0-9]{64})\//u.exec(sharedExtensionPathFromObjectId(objectId))[1] } : {}) }
        : { kind: 'deleted' };
      const change = { objectId, objectType: head.objectType, baseVersion: head.version, operationId: randomUUID(), payload };
      queue.enqueue(change);
      current.pending[objectId] = { digest: digest(change.payload), operationId: change.operationId };
      queued++;
      stateChanged = true;
    }
    if (stateChanged) state.write(current);
    return queued;
  }

  async function exchange(onItem, options = {}) {
    return manager.syncChanges({
      ...options, onItem,
      applyChange: applyRemote,
      applyResolution,
      onUploaded: async (change, receipt) => {
        const current = state.read();
        recordHead(current, change, receipt.version);
      },
    });
  }

  return Object.freeze({
    collect() { return collectRecords(source.scan()); },
    async preview() { const current = state.read(); return { ...await (source.preview?.() ?? { records: source.scan(), files: source.scanFiles?.() ?? [] }), heads: current.heads, pending: queue.pending(500), cursor: manager.status?.().changeCursor ?? current.cursor ?? 0 }; },
    async executePrepared({ records, remote, onlyObjectIds = null, onItem } = {}) {
      if (active) return { busy: true, queued: 0, uploaded: 0, applied: 0 };
      active = true;
      try {
        const ready = [];
        for (const record of records) {
          if (onlyObjectIds && !onlyObjectIds.includes(record.objectId)) continue;
          ready.push(record.file || record.payload?.kind === 'file' && record.payload.scopeId || record.payload?.kind === 'resource-group' ? await source.prepareRecord(record) : record);
        }
        preparedRecords = ready;
        const queued = collectRecords(ready, onlyObjectIds);
        return { ...await exchange(onItem, { remoteSnapshot: remote, onlyObjectIds }), queued, restartRequired };
      } finally { active = false; preparedRecords = null; }
    },
    async syncOnce({ onItem } = {}) {
      if (active) return { busy: true, queued: 0, uploaded: 0, applied: 0 };
      active = true;
      try {
        restartRequired = false;
        const before = manager.status();
        if (!before.connected) return { disconnected: true, queued: 0, uploaded: 0, applied: 0 };
        if (before.needsRestore) return { needsRestore: true, queued: 0, uploaded: 0, applied: 0 };
        const queuedBefore = collectRecords(await (source.prepareScan?.() ?? source.scan()));
        let initial;
        try { initial = await exchange(onItem); }
        catch (error) {
          if (error instanceof TypeError || error?.code === 'ECONNREFUSED' || error?.code === 'ETIMEDOUT') {
            return { ...(error.partialResult ?? {}), offline: true, queued: queuedBefore,
              pending: queue.pending(500).length, uploaded: error.partialResult?.uploaded ?? 0, applied: error.partialResult?.applied ?? 0 };
          }
          throw error;
        }
        if (initial.conflict || initial.pending) return { ...initial, queued: queuedBefore, restartRequired };
        const queued = queuedBefore + collectRecords(await (source.prepareScan?.() ?? source.scan()));
        let after;
        try { after = await exchange(onItem); }
        catch (error) {
          if (error instanceof TypeError || error?.code === 'ECONNREFUSED' || error?.code === 'ETIMEDOUT') {
            return { offline: true, queued, pending: queue.pending(500).length,
              uploaded: initial.uploaded + (error.partialResult?.uploaded ?? 0), applied: initial.applied + (error.partialResult?.applied ?? 0),
              cursor: initial.cursor, items: [...(initial.items ?? []), ...(error.partialResult?.items ?? [])],
              conflicts: [...(initial.conflicts ?? []), ...(error.partialResult?.conflicts ?? [])], restartRequired };
          }
          error.partialResult = { ...(error.partialResult ?? {}),
            uploaded: initial.uploaded + (error.partialResult?.uploaded ?? 0), applied: initial.applied + (error.partialResult?.applied ?? 0),
            items: [...(initial.items ?? []), ...(error.partialResult?.items ?? [])] };
          throw error;
        }
        return { ...after, queued, uploaded: initial.uploaded + after.uploaded, applied: initial.applied + after.applied,
          items: [...(initial.items ?? []), ...(after.items ?? [])],
          conflicts: [...new Map([...(initial.conflicts ?? []), ...(after.conflicts ?? [])]
            .map(conflict => [conflict.objectId, conflict])).values()],
          conflict: after.conflict ?? initial.conflict, pending: after.pending ?? initial.pending,
          cursor: after.cursor ?? initial.cursor, restartRequired };
      } finally { active = false; }
    },
  });
}

module.exports = { createSyncCoordinator, createSyncSourceState };
