'use strict';

const { mkdirSync, readdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync,
  renameSync, rmSync, statSync, existsSync, unlinkSync, rmdirSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { validateBatchStart, validateBatchItem, validateBatchPage, validateBatchFinish,
  batchPageDigest, canonicalJson, SYNC_V2_LIMITS } = require('./protocol.cjs');

// Each result page is encrypted and atomically published before it can be sent.
function createBatchJournal({ directory, safeStorage, maxBytes = 128 * 1024 * 1024 }) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('batch_encryption_unavailable');
  mkdirSync(directory, { recursive: true });
  const uuid = /^[0-9a-f-]{36}$/u;
  const batchDir = id => {
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('invalid_batch_id');
    return join(directory, id);
  };
  const read = file => {
    try { return JSON.parse(safeStorage.decryptString(readFileSync(file))); }
    catch { throw new Error('batch_journal_corrupt'); }
  };
  const usedBytes = root => readdirSync(root, { withFileTypes: true }).reduce((size, entry) => size
    + (entry.isDirectory() ? usedBytes(join(root, entry.name)) : statSync(join(root, entry.name)).size), 0);
  let diskBytes = usedBytes(directory);
  const metadata = new Map();
  const cachedPages = new Map();
  const itemIndexes = new Map();
  const write = (file, value) => {
    const encrypted = safeStorage.encryptString(JSON.stringify(value));
    // Reserve room for the replacement and its predecessor until rename succeeds.
    if (diskBytes + encrypted.length > maxBytes) throw new Error('batch_journal_full');
    const previousBytes = existsSync(file) ? statSync(file).size : 0;
    const temporary = `${file}.${randomUUID()}.tmp`;
    let fd;
    try {
      fd = openSync(temporary, 'wx', 0o600); writeFileSync(fd, encrypted); fsyncSync(fd); closeSync(fd); fd = undefined;
      renameSync(temporary, file);
      diskBytes += encrypted.length - previousBytes;
    } catch (error) {
      if (['ENOSPC', 'EDQUOT'].includes(error.code)) throw new Error('batch_journal_full');
      throw error;
    } finally { if (fd !== undefined) closeSync(fd); rmSync(temporary, { force: true }); }
  };
  const metaFor = id => {
    if (metadata.has(id)) return metadata.get(id);
    const meta = read(join(batchDir(id), 'batch.bin'));
    if (!validateBatchStart(meta.batch) || meta.batch.batchId !== id) throw new Error('batch_journal_corrupt');
    metadata.set(id, meta); return meta;
  };
  const pagesFor = id => {
    if (cachedPages.has(id)) return cachedPages.get(id);
    const indexById = new Map();
    const pages = readdirSync(batchDir(id)).filter(name => /^page-[0-9]{4}\.bin$/u.test(name)).sort().map((name, index) => {
    const file = join(batchDir(id), name); const page = read(file);
    if (name !== `page-${String(index).padStart(4, '0')}.bin` || !validateBatchPage(page.body)
      || typeof page.sealed !== 'boolean') throw new Error('batch_journal_corrupt');
      for (const item of page.body.items) {
        if (indexById.has(item.itemId)) throw new Error('batch_journal_corrupt');
        indexById.set(item.itemId, item);
      }
      return { ...page, page: index, file };
    });
    if (pages.slice(0, -1).some(page => !page.sealed) || indexById.size > SYNC_V2_LIMITS.batchMaxItems) throw new Error('batch_journal_corrupt');
    cachedPages.set(id, pages); itemIndexes.set(id, indexById); return pages;
  };
  const ids = () => readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory() && uuid.test(entry.name)).flatMap(entry => {
    if (existsSync(join(directory, entry.name, 'batch.bin'))) return [entry.name];
    if (readdirSync(join(directory, entry.name)).some(name => /^page-/u.test(name))) throw new Error('batch_journal_corrupt');
    return [];
  });
  return Object.freeze({
    begin(batch) {
      if (!validateBatchStart(batch)) throw new Error('invalid_batch_start');
      const root = batchDir(batch.batchId);
      if (existsSync(join(root, 'batch.bin'))) {
        if (canonicalJson(metaFor(batch.batchId).batch) !== canonicalJson(batch)) throw new Error('batch_id_reused');
        return;
      }
      mkdirSync(root, { recursive: true });
      try {
        const meta = { batch, finishedAt: null, reported: false };
        write(join(root, 'batch.bin'), meta); metadata.set(batch.batchId, meta);
      }
      catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
    },
    discardEmpty(batchId) {
      const meta = metaFor(batchId);
      if (meta.finishedAt || pagesFor(batchId).length) throw new Error('batch_not_empty');
      const root = batchDir(batchId); const bytes = usedBytes(root);
      unlinkSync(join(root, 'batch.bin')); rmdirSync(root); diskBytes -= bytes;
      metadata.delete(batchId); cachedPages.delete(batchId); itemIndexes.delete(batchId);
    },
    append(batchId, item) {
      if (!validateBatchItem(item)) throw new Error('invalid_batch_item');
      const meta = metaFor(batchId);
      if (meta.finishedAt) throw new Error('batch_finished');
      const pages = pagesFor(batchId);
      const index = itemIndexes.get(batchId);
      const previous = index.get(item.itemId);
      if (previous) {
        if (canonicalJson(previous) !== canonicalJson(item)) throw new Error('batch_item_reused');
        return;
      }
      if (index.size >= SYNC_V2_LIMITS.batchMaxItems) throw new Error('batch_item_limit');
      const last = pages.at(-1);
      const page = last && !last.sealed ? last.page : pages.length;
      const items = last && !last.sealed ? [...last.body.items, item] : [item];
      const file = join(batchDir(batchId), `page-${String(page).padStart(4, '0')}.bin`);
      const saved = { sealed: items.length === SYNC_V2_LIMITS.batchPageItems, body: { items, pageDigest: batchPageDigest(items) } };
      write(file, saved); pages[page] = { ...saved, page, file }; index.set(item.itemId, item);
    },
    seal(batchId, { finishedAt }) {
      const meta = metaFor(batchId); const pages = pagesFor(batchId);
      if (!validateBatchFinish({ finishedAt, pageCount: pages.length }) || finishedAt < meta.batch.startedAt) throw new Error('invalid_batch_finish');
      if (meta.finishedAt) {
        if (meta.finishedAt !== finishedAt) throw new Error('batch_finish_reused');
        return;
      }
      const last = pages.at(-1);
      if (last && !last.sealed) { write(last.file, { sealed: true, body: last.body }); last.sealed = true; }
      const next = { ...meta, finishedAt };
      write(join(batchDir(batchId), 'batch.bin'), next); metadata.set(batchId, next);
    },
    pendingPages() {
      return ids().flatMap(batchId => {
        metaFor(batchId);
        return pagesFor(batchId).filter(page => {
          if (!page.sealed) return false;
          const ack = join(batchDir(batchId), `ack-${page.page}.bin`);
          if (!existsSync(ack)) return true;
          if (read(ack).pageDigest !== page.body.pageDigest) throw new Error('batch_journal_corrupt');
          return false;
        }).map(page => ({ batchId, page: page.page, pageDigest: page.body.pageDigest, file: page.file,
          items: page.body.items }));
      });
    },
    acknowledgePage(batchId, page, pageDigest) {
      metaFor(batchId); const saved = pagesFor(batchId)[page];
      if (!saved?.sealed || saved.body.pageDigest !== pageDigest) throw new Error('batch_page_digest_mismatch');
      const file = join(batchDir(batchId), `ack-${page}.bin`);
      if (!existsSync(file)) write(file, { pageDigest });
    },
    acknowledgeBatch(batchId) {
      const meta = metaFor(batchId);
      if (!meta.finishedAt || pagesFor(batchId).some(page => !existsSync(join(batchDir(batchId), `ack-${page.page}.bin`)))) throw new Error('batch_incomplete');
      const next = { ...meta, reported: true };
      write(join(batchDir(batchId), 'batch.bin'), next); metadata.set(batchId, next);
    },
    listItems(batchId, { cursor = 0, limit = 200 } = {}) {
      metaFor(batchId);
      if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error('invalid_batch_query');
      const all = pagesFor(batchId).flatMap(page => page.body.items);
      return { items: all.slice(cursor, cursor + limit), cursor: cursor + limit < all.length ? cursor + limit : null };
    },
    unfinished() {
      return ids().flatMap(batchId => {
        const meta = metaFor(batchId);
        if (meta.reported) return [];
        const pages = pagesFor(batchId);
        return [{ ...meta.batch, finishedAt: meta.finishedAt, pageCount: pages.length,
          itemCount: pages.reduce((count, page) => count + page.body.items.length, 0) }];
      });
    },
  });
}

async function reportBatchJournal({ journal, client }) {
  const capabilities = await client.capabilities();
  if (capabilities.batches !== 2) return { supported: false, errorCode: 'sync_batches_unsupported' };
  const pending = journal.pendingPages();
  const waiting = new Map(journal.unfinished().map(batch => [batch.batchId, batch]));
  const ordered = [];
  while (waiting.size) {
    const before = waiting.size;
    for (const [id, batch] of waiting) if (!waiting.has(batch.parentBatchId)) {
      ordered.push(batch); waiting.delete(id);
    }
    if (waiting.size === before) throw new Error('batch_journal_corrupt');
  }
  for (const saved of ordered) {
    const { finishedAt, pageCount, itemCount, ...batch } = saved;
    await client.beginBatch(batch);
    for (const page of pending.filter(page => page.batchId === batch.batchId)) {
      const { file, ...request } = page;
      const receipt = await client.putBatchPage(request);
      if (receipt.accepted !== true || receipt.pageDigest !== page.pageDigest) throw new Error('batch_ack_invalid');
      journal.acknowledgePage(batch.batchId, page.page, page.pageDigest);
    }
    if (finishedAt) {
      const receipt = await client.finishBatch({ batchId: batch.batchId, pageCount, finishedAt });
      if (receipt.batch?.batchId !== batch.batchId || receipt.batch?.itemCount !== itemCount
        || receipt.batch?.finishedAt !== finishedAt) throw new Error('batch_ack_invalid');
      journal.acknowledgeBatch(batch.batchId);
    }
  }
  return { supported: true };
}

module.exports = { createBatchJournal, reportBatchJournal };
