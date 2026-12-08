import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncCoordinator } = require('../app/sync/source-coordinator.cjs');

describe('desktop sync coordinator', () => {
  it('counts the same conflicting object once across exchange passes', async () => {
    const conflict = { objectId: 'memory/shared', conflictId: 'fixture-conflict' };
    const coordinator = createSyncCoordinator({ source: { scan: () => [] },
      state: { read: () => ({ heads: {}, pending: {} }) }, queue: { pending: () => [] },
      manager: { status: () => ({ connected: true }), syncChanges: async () => ({ uploaded: 0, applied: 0, conflicts: [conflict] }) } });
    expect((await coordinator.syncOnce()).conflicts).toEqual([conflict]);
  });

  it('retains completed transfers when the second exchange goes offline', async () => {
    const uploaded = { objectId: 'memory/local', objectType: 'memory', direction: 'upload', status: 'uploaded' };
    let exchanges = 0;
    const coordinator = createSyncCoordinator({ source: { scan: () => [] },
      state: { read: () => ({ heads: {}, pending: {} }) }, queue: { pending: () => [] },
      manager: { status: () => ({ connected: true }), syncChanges: async () => {
        if (exchanges++) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
        return { uploaded: 1, applied: 0, items: [uploaded], conflicts: [] };
      } } });
    expect(await coordinator.syncOnce()).toMatchObject({ offline: true, uploaded: 1, items: [uploaded] });
  });

  it('preserves object outcomes from both exchange passes', async () => {
    const uploaded = { objectId: 'memory/local', objectType: 'memory', direction: 'upload', status: 'uploaded' };
    const applied = { objectId: 'memory/remote', objectType: 'memory', direction: 'download', status: 'applied' };
    const exchanges = [{ uploaded: 1, applied: 0, items: [uploaded], conflicts: [] }, { uploaded: 0, applied: 1, items: [applied], conflicts: [] }];
    const coordinator = createSyncCoordinator({ source: { scan: () => [] },
      state: { read: () => ({ heads: {}, pending: {} }) }, queue: { pending: () => [] },
      manager: { status: () => ({ connected: true }), syncChanges: async () => exchanges.shift() } });
    const result = await coordinator.syncOnce();
    expect(result).toMatchObject({ uploaded: 1, applied: 1, items: [uploaded, applied] });
  });
  it('does not record or acknowledge a remote version that the source could not apply', async () => {
    const stateValue = { version: 1, heads: {}, pending: {} };
    const state = { read: () => structuredClone(stateValue), write: value => Object.assign(stateValue, value) };
    const change = { objectId: 'extension/fixture-tools/scope/items.json', objectType: 'extension-data',
      version: 4, payload: { kind: 'file', path: 'scope/items.json', contentBase64: 'e30=' } };
    const source = { scan: () => [], apply: () => false };
    const manager = { status: () => ({ connected: true, needsRestore: false }),
      async syncChanges({ applyChange }) {
        const applied = await applyChange(change);
        return applied === false ? { uploaded: 0, applied: 0, pending: change } : { uploaded: 0, applied: 1 };
      } };
    const coordinator = createSyncCoordinator({ source, state, queue: { pending: () => [] }, manager });
    const result = await coordinator.syncOnce();
    expect(result).toMatchObject({ pending: change, applied: 0 });
    expect(stateValue.heads).toEqual({});
  });
  it('queues a deletion for a previously synchronized shared extension file', () => {
    const pending = [];
    const queue = { pending: () => [...pending], enqueue: change => pending.push(change) };
    const stateValue = { version: 1, heads: { 'extension/fixture-tools/data/config.json': {
      version: 3, digest: 'previous', deleted: false, objectType: 'extension-data',
    } }, pending: {} };
    const state = { read: () => structuredClone(stateValue), write: value => Object.assign(stateValue, value) };
    const source = { scan: () => [], canDeleteMissingExtensionObject: () => true, apply: () => true };
    const coordinator = createSyncCoordinator({ source, state, queue, manager: {} });
    expect(coordinator.collect()).toBe(1);
    expect(pending[0]).toMatchObject({ objectId: 'extension/fixture-tools/data/config.json', objectType: 'extension-data', baseVersion: 3, payload: { kind: 'deleted', path: 'data/config.json' } });
  });

  it('keeps shared extension data when its local source is unavailable', () => {
    const pending = [];
    const queue = { pending: () => [...pending], enqueue: change => pending.push(change) };
    const stateValue = { version: 1, heads: { 'extension/fixture-tools/data/config.json': {
      version: 3, digest: 'previous', deleted: false, objectType: 'extension-data',
    } }, pending: {} };
    const state = { read: () => structuredClone(stateValue), write: value => Object.assign(stateValue, value) };
    const source = { scan: () => [], canDeleteMissingExtensionObject: () => false, apply: () => true };
    const coordinator = createSyncCoordinator({ source, state, queue, manager: {} });
    expect(coordinator.collect()).toBe(0);
    expect(pending).toEqual([]);
  });

  it('queues a local edit before applying a remote version of the same Memory object', async () => {
    let local = { value: 'local edit' };
    let remoteApplied = false;
    const pending = [];
    const queue = {
      pending: () => [...pending],
      enqueue: change => { pending.push(change); },
    };
    const stateValue = { version: 1, heads: {}, pending: {} };
    const state = { read: () => structuredClone(stateValue), write: value => Object.assign(stateValue, value) };
    const source = {
      scan: () => [{ objectId: 'memory/shared', objectType: 'memory', payload: local }],
      apply: change => { local = change.payload; remoteApplied = true; return true; },
    };
    const manager = {
      status: () => ({ connected: true, needsRestore: false }),
      async syncChanges({ applyChange }) {
        if (pending.length) return { uploaded: 0, applied: 0, conflict: { objectId: pending[0].objectId } };
        await applyChange({ objectId: 'memory/shared', objectType: 'memory', version: 2, payload: { value: 'remote edit' } });
        return { uploaded: 0, applied: 1 };
      },
    };
    const coordinator = createSyncCoordinator({ source, state, queue, manager });

    const result = await coordinator.syncOnce();

    expect(result.conflict).toMatchObject({ objectId: 'memory/shared' });
    expect(remoteApplied).toBe(false);
    expect(local).toEqual({ value: 'local edit' });
    expect(pending[0]?.payload).toEqual({ value: 'local edit' });
  });

  it('keeps edits made after a conflict branch and requeues them against the old base', async () => {
    let local = { text: 'submitted branch' };
    const pending = [];
    const queue = {
      pending: () => [...pending],
      enqueue: change => { pending.push(change); },
    };
    const stateValue = { version: 1, heads: { 'memory/shared': { version: 2, digest: 'previous', objectType: 'memory' } }, pending: {} };
    const state = { read: () => structuredClone(stateValue), write: value => Object.assign(stateValue, value) };
    const source = {
      scan: () => [{ objectId: 'memory/shared', objectType: 'memory', payload: local }],
      apply: change => { local = change.payload; return true; },
    };
    let resolutionDelivered = false;
    const manager = {
      status: () => ({ connected: true, needsRestore: false }),
      async syncChanges({ onUploaded, applyResolution }) {
        if (resolutionDelivered) return { uploaded: 0, applied: 0, conflicts: [] };
        resolutionDelivered = true;
        const branch = pending[0];
        await applyResolution({ objectId: branch.objectId, objectType: 'memory', version: 4, baseVersion: 2,
          payloadDigest: 'merged-digest', branchOperationIds: [branch.operationId], payload: { text: 'web merge' } }, [branch]);
        return { uploaded: 0, applied: 0, conflicts: [] };
      },
    };
    const coordinator = createSyncCoordinator({ source, state, queue, manager });
    coordinator.collect();
    const submitted = pending[0];
    local = { text: 'edited while waiting' };

    await coordinator.syncOnce();

    expect(local).toEqual({ text: 'edited while waiting' });
    expect(pending).toHaveLength(2);
    expect(pending[1]).toMatchObject({ objectId: 'memory/shared', baseVersion: 2, payload: { text: 'edited while waiting' } });
    expect(pending[1].operationId).not.toBe(submitted.operationId);
  });
});
