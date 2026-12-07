import { expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createSyncOperationQueue } = require('../app/sync/operation-queue.cjs');

it('waits for an active restore before starting another sync operation', async () => {
  const run = createSyncOperationQueue();
  const steps = [];
  let finishRestore;
  const restored = new Promise(resolve => { finishRestore = resolve; });
  const first = run(async () => { steps.push('restore start'); await restored; steps.push('restore finish'); return 'restored'; });
  const second = run(async () => { steps.push('sync'); return 'synced'; });
  await Promise.resolve();
  expect(steps).toEqual(['restore start']);
  finishRestore();
  await expect(first).resolves.toBe('restored');
  await expect(second).resolves.toBe('synced');
  expect(steps).toEqual(['restore start', 'restore finish', 'sync']);
});

it('allows a queued operation to run after an earlier operation fails', async () => {
  const run = createSyncOperationQueue();
  const first = run(async () => { throw new Error('restore failed'); });
  const second = run(async () => 'synced');
  await expect(first).rejects.toThrow('restore failed');
  await expect(second).resolves.toBe('synced');
});
