import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);

export const batch = () => ({ protocolVersion: 2, batchId: randomUUID(), parentBatchId: null,
  kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() });
export const item = (index = 0) => ({ itemId: `item-${index}`, objectId: `memory/file-${index}`,
  objectType: 'memory', direction: 'upload', action: 'update', extensionName: null, scopeId: null,
  path: `fixture/content-${index}.json`, bytes: index, sha256: null, version: null,
  status: 'uploaded', applyStatus: null, errorCode: null });

it('validates batch boundaries and preserves all v2 metadata', () => {
  const p = require('../app/sync/protocol.cjs');
  expect(p.validateBatchStart(batch())).toBe(true);
  expect(p.validateBatchStart({ ...batch(), protocolVersion: 1 })).toBe(false);
  const items = Array.from({ length: p.SYNC_V2_LIMITS.batchPageItems }, (_, i) => item(i));
  const page = { items, pageDigest: p.batchPageDigest(items) };
  expect(p.validateBatchPage(page)).toBe(true);
  expect(p.validateBatchPage({ ...page, items: [...items, item(201)] })).toBe(false);
  expect(p.validateBatchPage({ ...page, pageDigest: '0'.repeat(64) })).toBe(false);
  for (const path of ['../secret', 'C:/secret', '/secret', 'folder\\secret', 'a/../../b']) {
    expect(p.validateBatchItem({ ...item(), path })).toBe(false);
  }
  expect(p.validateBatchItem({ ...item(), bytes: -1 })).toBe(false);
  expect(p.validateBatchItem({ ...item(), objectId: 'x'.repeat(4097) })).toBe(false);
  expect(p.validateBatchItem({ ...item(), status: 'invented' })).toBe(false);
  expect(p.validateBatchItem({ ...item(), extensionName: '@fixture~scope/fixture~extension' })).toBe(true);
  expect(p.validateBatchFinish({ pageCount: 3, finishedAt: new Date().toISOString() })).toBe(true);
});

it('hashes page content independently of object property order', () => {
  const { batchPageDigest } = require('../app/sync/protocol.cjs');
  const original = item();
  const reordered = Object.fromEntries(Object.entries(original).reverse());
  expect(batchPageDigest([reordered])).toBe(batchPageDigest([original]));
  expect(batchPageDigest([{ ...original, status: 'failed' }])).not.toBe(batchPageDigest([original]));
});
