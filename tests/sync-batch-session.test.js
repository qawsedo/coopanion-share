import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() };
const transfer = i => ({ objectId: `memory/file-${i}`, objectType: 'memory', direction: 'upload', status: 'uploaded', version: 1 });

it('starts the journal before transfer and keeps all results through report failure', async () => {
  const { runBatchSession } = require('../app/sync/batch-session.cjs');
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'batch-session-'));
  try {
    const journal = createBatchJournal({ directory, safeStorage });
    const result = await runBatchSession({ journal, trigger: 'manual',
      client: { capabilities: async () => { throw new Error('offline'); } },
      syncOnce: async () => {
        expect(journal.unfinished()).toMatchObject([{ finishedAt: null }]);
        return { uploaded: 501, items: Array.from({ length: 501 }, (_, i) => transfer(i)) };
      } });
    expect(result).toMatchObject({ uploaded: 501, batchReportError: 'sync_batch_report_failed',
      batch: { status: 'success', itemCount: 501 } });
    expect(journal.pendingPages()).toHaveLength(3);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('keeps partial results when a later stage fails and suppresses empty background cycles', async () => {
  const { runBatchSession } = require('../app/sync/batch-session.cjs');
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'batch-session-'));
  try {
    const journal = createBatchJournal({ directory, safeStorage });
    const client = { capabilities: async () => ({ batches: 0 }) };
    const error = Object.assign(new Error('offline'), { code: 'ECONNREFUSED', partialResult: { items: [transfer(0)], uploaded: 1 } });
    await expect(runBatchSession({ journal, client, trigger: 'manual', syncOnce: async () => { throw error; } })).rejects.toBe(error);
    expect(error.partialResult.batch).toMatchObject({ status: 'partial', itemCount: 2 });
    const before = journal.unfinished().length;
    await runBatchSession({ journal, client, trigger: 'background', syncOnce: async ({ onItem }) => {
      const item = { objectId: 'extension-inventory', objectType: 'extension-inventory', direction: 'upload', action: 'report', status: 'uploaded' };
      await onItem(item); return { uploaded: 0, items: [item] };
    } });
    expect(journal.unfinished()).toHaveLength(before);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('marks an offline exchange as pending even when prior uploads succeeded', async () => {
  const { runBatchSession } = require('../app/sync/batch-session.cjs');
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'batch-session-'));
  try {
    const journal = createBatchJournal({ directory, safeStorage });
    const result = await runBatchSession({ journal, client: { capabilities: async () => ({ batches: 0 }) }, trigger: 'manual',
      syncOnce: async () => ({ uploaded: 1, offline: true, pending: 1, items: [transfer(0)] }) });
    expect(result.batch).toMatchObject({ status: 'partial', counts: { uploaded: 1, pending: 1 } });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('closes interrupted attempts with an unknown outcome before linking the recovery batch', async () => {
  const { runBatchSession } = require('../app/sync/batch-session.cjs');
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const { randomUUID } = require('node:crypto');
  const { normalizeTransferItem } = require('../app/sync/batch-result.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'batch-session-'));
  try {
    const old = createBatchJournal({ directory, safeStorage });
    const batch = { protocolVersion: 2, batchId: randomUUID(), parentBatchId: null,
      kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() };
    old.begin(batch); old.append(batch.batchId, normalizeTransferItem(transfer(0)));
    const journal = createBatchJournal({ directory, safeStorage });
    const result = await runBatchSession({ journal, client: { capabilities: async () => ({ batches: 0 }) },
      trigger: 'manual', syncOnce: async () => ({ items: [] }) });
    expect(result.batch.parentBatchId).toBe(batch.batchId);
    expect(journal.unfinished().every(batch => batch.finishedAt !== null)).toBe(true);
    expect(journal.listItems(batch.batchId).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'pending', errorCode: 'sync_interrupted' }),
    ]));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('recovers a full interrupted batch without exceeding the immutable item limit', async () => {
  const { runBatchSession } = require('../app/sync/batch-session.cjs');
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const { randomUUID } = require('node:crypto');
  const { normalizeTransferItem } = require('../app/sync/batch-result.cjs');
  const { SYNC_V2_LIMITS, batchPageDigest } = require('../app/sync/protocol.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'batch-full-'));
  try {
    const batch = { protocolVersion: 2, batchId: randomUUID(), parentBatchId: null,
      kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() };
    const root = join(directory, batch.batchId); mkdirSync(root);
    writeFileSync(join(root, 'batch.bin'), safeStorage.encryptString(JSON.stringify({ batch, finishedAt: null, reported: false })));
    for (let page = 0; page < SYNC_V2_LIMITS.batchMaxItems / SYNC_V2_LIMITS.batchPageItems; page++) {
      const items = Array.from({ length: SYNC_V2_LIMITS.batchPageItems }, (_, i) => normalizeTransferItem(transfer(page * SYNC_V2_LIMITS.batchPageItems + i)));
      writeFileSync(join(root, `page-${String(page).padStart(4, '0')}.bin`), safeStorage.encryptString(JSON.stringify({
        sealed: true, body: { items, pageDigest: batchPageDigest(items) },
      })));
    }
    const journal = createBatchJournal({ directory, safeStorage });
    const result = await runBatchSession({ journal, client: { capabilities: async () => ({ batches: 0 }) },
      trigger: 'background', syncOnce: async () => ({ items: [] }) });
    expect(journal.unfinished().find(saved => saved.batchId === batch.batchId)).toMatchObject({ itemCount: SYNC_V2_LIMITS.batchMaxItems });
    expect(result.batch).toMatchObject({ parentBatchId: batch.batchId, status: 'partial', counts: { pending: 1 } });
    expect(journal.listItems(result.batch.batchId).items).toEqual([
      expect.objectContaining({ status: 'pending', errorCode: 'sync_interrupted' }),
    ]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
