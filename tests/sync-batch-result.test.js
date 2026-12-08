import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

it('keeps extension failures and unapplied downloads visible beside uploaded Memory', () => {
  const { summarizeBatchItems } = require('../app/sync/batch-result.cjs');
  expect(summarizeBatchItems([{ status: 'failed', applyStatus: null }, { status: 'uploaded', applyStatus: null }]))
    .toMatchObject({ status: 'partial', counts: { uploaded: 1, failed: 1 } });
  expect(summarizeBatchItems([{ status: 'uploaded', applyStatus: 'pending' }]).status).toBe('partial');
  expect(summarizeBatchItems([{ status: 'conflict', applyStatus: null }]).status).toBe('conflict');
  expect(summarizeBatchItems([{ status: 'failed', applyStatus: null }]).status).toBe('failed');
});

it('normalizes source results with stable ids and decoded display paths', () => {
  const { normalizeTransferItem } = require('../app/sync/batch-result.cjs');
  const { validateBatchItem } = require('../app/sync/protocol.cjs');
  const source = { objectId: 'memory/p74657374/p612e6d64', objectType: 'memory', direction: 'upload', status: 'uploaded', version: 1 };
  const first = normalizeTransferItem(source);
  expect(validateBatchItem(first)).toBe(true);
  expect(first).toMatchObject({ path: 'test/a.md', bytes: null, sha256: null, action: 'update' });
  expect(normalizeTransferItem(source).itemId).toBe(first.itemId);
  expect(normalizeTransferItem({ ...source, status: 'failed', errorCode: 'offline' }).itemId).toBe(first.itemId);
  expect(normalizeTransferItem({ ...source, version: 2 }).itemId).not.toBe(first.itemId);
  expect(normalizeTransferItem({ ...source, operationId: 'same-operation', version: null }).itemId)
    .toBe(normalizeTransferItem({ ...source, operationId: 'same-operation' }).itemId);
});
