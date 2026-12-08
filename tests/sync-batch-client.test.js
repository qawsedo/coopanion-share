import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
const { createSyncClient } = createRequire(import.meta.url)('../app/sync/client.cjs');

it('transfers and reads v2 results through the desktop client', async () => {
  const f = await createSyncFixture();
  try {
    const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
    expect(await client.capabilities()).toMatchObject({ batches: 2 });
    const batch = { protocolVersion: 2, batchId: randomUUID(), parentBatchId: null,
      kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() };
    await client.beginBatch(batch);
    const item = { itemId: 'extension-content', objectId: 'extension/fixture/data.json',
      objectType: 'extension-data', direction: 'download', action: 'update', extensionName: 'fixture-extension',
      scopeId: 'data', path: 'data.json', bytes: 10, sha256: null, version: 1,
      status: 'uploaded', applyStatus: 'pending', errorCode: null };
    const accepted = await client.putBatchPage({ batchId: batch.batchId, page: 0, items: [item] });
    expect(accepted.accepted).toBe(true);
    const finished = await client.finishBatch({ batchId: batch.batchId, pageCount: 1, finishedAt: new Date().toISOString() });
    expect(finished.batch).toMatchObject({ status: 'partial', itemCount: 1 });
    expect(await client.listBatchItems({ batchId: batch.batchId })).toMatchObject({ items: [item], cursor: null });
    expect(await client.listBatches()).toMatchObject({ batches: [{ batchId: batch.batchId }] });
  } finally { await f.close(); }
});
