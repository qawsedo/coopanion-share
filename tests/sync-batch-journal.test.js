import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
const require = createRequire(import.meta.url);
const key = randomBytes(32);
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString(value) {
    const nonce = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
  },
  decryptString(value) {
    const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
    decipher.setAuthTag(value.subarray(12, 28));
    return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
  },
};
const batch = () => ({ protocolVersion: 2, batchId: randomUUID(), parentBatchId: null,
  kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() });
const item = i => ({ itemId: `item-${i}`, objectId: `memory/file-${i}`, objectType: 'memory',
  direction: 'upload', action: 'update', extensionName: null, scopeId: null, path: `fixture/${i}.json`,
  bytes: i, sha256: null, version: null, status: 'uploaded', applyStatus: null, errorCode: null });

it('recovers encrypted pages and acknowledgments without truncating 501 results', () => {
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'journal-'));
  try {
    const first = createBatchJournal({ directory, safeStorage }); const started = batch();
    first.begin(started);
    for (let i = 0; i < 501; i++) first.append(started.batchId, item(i));
    const finishedAt = new Date().toISOString(); first.seal(started.batchId, { finishedAt });
    const reopened = createBatchJournal({ directory, safeStorage });
    expect(reopened.listItems(started.batchId, { limit: 200 }).items).toHaveLength(200);
    expect(reopened.pendingPages()).toHaveLength(3);
    const [page] = reopened.pendingPages();
    expect(readFileSync(page.file).includes(Buffer.from('fixture/0.json'))).toBe(false);
    expect(() => reopened.acknowledgePage(page.batchId, page.page, '0'.repeat(64))).toThrow('batch_page_digest_mismatch');
    reopened.acknowledgePage(page.batchId, page.page, page.pageDigest);
    reopened.acknowledgePage(page.batchId, page.page, page.pageDigest);
    const again = createBatchJournal({ directory, safeStorage });
    expect(again.pendingPages()).toHaveLength(2);
    expect(again.unfinished()).toMatchObject([{ ...started, finishedAt, pageCount: 3, itemCount: 501 }]);
    expect(() => again.append(started.batchId, item(502))).toThrow('batch_finished');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('recovers an unsealed page, deduplicates retries and keeps parent results', () => {
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'journal-'));
  try {
    let journal = createBatchJournal({ directory, safeStorage }); const started = batch();
    journal.begin(started); journal.append(started.batchId, { ...item(0), status: 'failed' });
    journal = createBatchJournal({ directory, safeStorage });
    expect(journal.pendingPages()).toHaveLength(0);
    journal.append(started.batchId, { ...item(0), status: 'failed' });
    expect(() => journal.append(started.batchId, item(0))).toThrow('batch_item_reused');
    journal.seal(started.batchId, { finishedAt: new Date().toISOString() });
    const retry = { ...batch(), parentBatchId: started.batchId };
    journal.begin(retry); journal.append(retry.batchId, item(0));
    expect(journal.listItems(started.batchId, {}).items[0].status).toBe('failed');
    expect(journal.listItems(retry.batchId, {}).items[0].status).toBe('uploaded');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('fails before transport when encryption, ciphertext or journal capacity is unavailable', () => {
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'journal-'));
  try {
    expect(() => createBatchJournal({ directory, safeStorage: { isEncryptionAvailable: () => false } })).toThrow('batch_encryption_unavailable');
    const journal = createBatchJournal({ directory, safeStorage }); const started = batch();
    journal.begin(started); journal.append(started.batchId, item(0));
    journal.seal(started.batchId, { finishedAt: new Date().toISOString() });
    const [page] = journal.pendingPages(); writeFileSync(page.file, Buffer.alloc(100, 5));
    expect(() => createBatchJournal({ directory, safeStorage }).pendingPages()).toThrow('batch_journal_corrupt');
    const full = createBatchJournal({ directory: join(directory, 'full'), safeStorage, maxBytes: 10 });
    expect(() => full.begin(batch())).toThrow('batch_journal_full');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('resumes only unacknowledged pages against a real server', async () => {
  const { createBatchJournal, reportBatchJournal } = require('../app/sync/batch-journal.cjs');
  const { createSyncClient } = require('../app/sync/client.cjs');
  const f = await createSyncFixture();
  try {
    const directory = join(f.root, 'journal'); const started = batch();
    const journal = createBatchJournal({ directory, safeStorage }); journal.begin(started);
    journal.append(started.batchId, item(0)); journal.seal(started.batchId, { finishedAt: new Date().toISOString() });
    const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
    await reportBatchJournal({ journal, client });
    const reopened = createBatchJournal({ directory, safeStorage });
    expect(reopened.pendingPages()).toHaveLength(0);
    expect(reopened.unfinished()).toHaveLength(0);
    expect((await client.listBatchItems({ batchId: started.batchId })).items).toEqual([item(0)]);
  } finally { await f.close(); }
});

it('reports a retry after its parent even when the child directory sorts first', async () => {
  const { createBatchJournal, reportBatchJournal } = require('../app/sync/batch-journal.cjs');
  const { createSyncClient } = require('../app/sync/client.cjs');
  const f = await createSyncFixture();
  try {
    const journal = createBatchJournal({ directory: join(f.root, 'journal'), safeStorage });
    const parent = { ...batch(), batchId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' };
    const child = { ...batch(), batchId: '00000000-0000-4000-8000-000000000000', parentBatchId: parent.batchId };
    for (const started of [parent, child]) {
      journal.begin(started); journal.append(started.batchId, item(0));
      journal.seal(started.batchId, { finishedAt: new Date().toISOString() });
    }
    const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
    await reportBatchJournal({ journal, client });
    expect(journal.unfinished()).toEqual([]);
    expect((await client.listBatches()).batches).toHaveLength(2);
  } finally { await f.close(); }
});

it('bounds historical ciphertext reads while appending and ignores an interrupted empty begin', () => {
  const { createBatchJournal } = require('../app/sync/batch-journal.cjs');
  const directory = mkdtempSync(join(process.cwd(), 'scratch', 'journal-'));
  try {
    mkdirSync(join(directory, randomUUID()));
    let decryptedBytes = 0;
    const measuredStorage = { ...safeStorage, decryptString(bytes) { decryptedBytes += bytes.length; return safeStorage.decryptString(bytes); } };
    const journal = createBatchJournal({ directory, safeStorage: measuredStorage }); const started = batch();
    journal.begin(started);
    for (let i = 0; i < 300; i++) journal.append(started.batchId, item(i));
    const before = decryptedBytes;
    for (let i = 300; i < 600; i++) journal.append(started.batchId, item(i));
    expect(decryptedBytes - before).toBeLessThan(5 * 1024 * 1024);
    journal.seal(started.batchId, { finishedAt: new Date().toISOString() });
    expect(journal.pendingPages()).toHaveLength(3);
    expect(journal.unfinished()).toHaveLength(1);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
