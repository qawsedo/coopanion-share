import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
const require = createRequire(import.meta.url);
const { createChangeQueue } = require('../app/sync/change-queue.cjs');
const { createDesktopSyncManager } = require('../app/sync/desktop-manager.cjs');
const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() };

it('records stable transfer identity before acknowledging the queue and preserves prior receipts on failure', async () => {
  const f = await createSyncFixture();
  try {
    const queue = createChangeQueue({ filePath: join(f.root, 'queue.bin'), safeStorage });
    let connection = { serverUrl: f.baseUrl, token: f.token, deviceId: f.device.id, phase: 'authorized' };
    const manager = createDesktopSyncManager({ dataDir: join(f.root, 'desktop'), changeQueue: queue,
      store: { read: () => connection, write: value => { connection = value; } }, withCoreStopped: run => run(),
      fetcher: async (url, options) => {
        if (options?.headers?.['idempotency-key'] === 'fixture-operation-2') throw new TypeError('offline');
        return fetch(url, options);
      } });
    for (let i = 1; i <= 2; i++) queue.enqueue({ operationId: `fixture-operation-${i}`,
      objectId: `memory/file-${i}`, objectType: 'memory', baseVersion: null, payload: i === 1 ? { kind: 'deleted' } : { text: `content-${i}` } });
    const recorded = [];
    let error;
    try { await manager.syncChanges({ applyChange: async () => true, onItem: async item => {
      if (item.operationId === 'fixture-operation-1') expect(queue.pending(500).map(change => change.operationId)).toContain('fixture-operation-1');
      recorded.push(item);
    } }); } catch (value) { error = value; }
    expect(recorded).toMatchObject([{ operationId: 'fixture-operation-1', action: 'delete', status: 'uploaded' },
      { operationId: 'fixture-operation-2', status: 'failed' }]);
    expect(error.partialResult).toMatchObject({ uploaded: 1, items: [{ operationId: 'fixture-operation-1' }, { operationId: 'fixture-operation-2' }] });
    expect(queue.pending(500)).toHaveLength(1);
  } finally { await f.close(); }
});
