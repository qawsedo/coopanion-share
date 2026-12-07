import { canonicalJson, SYNC_V2_LIMITS } from '../app/sync/protocol.cjs';
import { summarizeBatchItems } from '../app/sync/batch-result.cjs';

const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
const encodeCursor = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function decodeCursor(cursor) {
  if (!cursor) return null;
  try { return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); }
  catch { return fail(400, 'invalid_batch_cursor'); }
}

export function createBatchRepository({ db }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_batches (
      batch_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
      device_id TEXT NOT NULL REFERENCES devices(id), start_json TEXT NOT NULL,
      started_at TEXT NOT NULL, finished_at TEXT, page_count INTEGER,
      item_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'running', counts_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sync_batches_account_time ON sync_batches(account_id, started_at DESC, batch_id DESC);
    CREATE TABLE IF NOT EXISTS sync_batch_pages (
      batch_id TEXT NOT NULL REFERENCES sync_batches(batch_id), page INTEGER NOT NULL,
      digest TEXT NOT NULL, PRIMARY KEY(batch_id, page)
    );
    CREATE TABLE IF NOT EXISTS sync_batch_items (
      batch_id TEXT NOT NULL REFERENCES sync_batches(batch_id), item_id TEXT NOT NULL,
      page INTEGER NOT NULL, position INTEGER NOT NULL, item_json TEXT NOT NULL,
      PRIMARY KEY(batch_id, item_id), UNIQUE(batch_id, page, position)
    );
  `);
  const get = (accountId, batchId, deviceId) => {
    const row = db.prepare('SELECT * FROM sync_batches WHERE batch_id = ? AND account_id = ?').get(batchId, accountId);
    if (!row || deviceId && row.device_id !== deviceId) fail(404, 'batch_not_found');
    return row;
  };
  const summary = row => ({ ...JSON.parse(row.start_json), deviceId: row.device_id, finishedAt: row.finished_at,
    itemCount: row.item_count, status: row.status, counts: JSON.parse(row.counts_json) });
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  return Object.freeze({
    begin({ accountId, deviceId, batch }) {
      const saved = db.prepare('SELECT * FROM sync_batches WHERE batch_id = ?').get(batch.batchId);
      if (saved) {
        if (saved.account_id !== accountId || saved.device_id !== deviceId) fail(404, 'batch_not_found');
        if (saved.start_json !== canonicalJson(batch)) fail(409, 'batch_id_reused');
        return { batch: summary(saved), duplicate: true };
      }
      if (batch.parentBatchId) get(accountId, batch.parentBatchId, deviceId);
      db.prepare(`INSERT INTO sync_batches(batch_id, account_id, device_id, start_json, started_at, counts_json)
        VALUES (?, ?, ?, ?, ?, ?)`).run(batch.batchId, accountId, deviceId, canonicalJson(batch), batch.startedAt, JSON.stringify(summarizeBatchItems([]).counts));
      return { batch: summary(get(accountId, batch.batchId)), duplicate: false };
    },
    putPage({ accountId, deviceId, batchId, page, items, pageDigest }) {
      return transaction(() => {
        const batch = get(accountId, batchId, deviceId);
        const saved = db.prepare('SELECT digest FROM sync_batch_pages WHERE batch_id = ? AND page = ?').get(batchId, page);
        if (saved) {
          if (saved.digest !== pageDigest) fail(409, 'batch_page_reused');
          return { accepted: true, duplicate: true, pageDigest };
        }
        if (batch.finished_at) fail(409, 'batch_finished');
        if (batch.item_count + items.length > SYNC_V2_LIMITS.batchMaxItems) fail(409, 'batch_item_limit');
        const exists = db.prepare('SELECT 1 FROM sync_batch_items WHERE batch_id = ? AND item_id = ?');
        if (items.some(item => exists.get(batchId, item.itemId))) fail(409, 'batch_item_reused');
        const insert = db.prepare('INSERT INTO sync_batch_items(batch_id,item_id,page,position,item_json) VALUES (?,?,?,?,?)');
        items.forEach((item, position) => insert.run(batchId, item.itemId, page, position, canonicalJson(item)));
        db.prepare('INSERT INTO sync_batch_pages(batch_id,page,digest) VALUES (?,?,?)').run(batchId, page, pageDigest);
        db.prepare('UPDATE sync_batches SET item_count = item_count + ? WHERE batch_id = ?').run(items.length, batchId);
        return { accepted: true, duplicate: false, pageDigest };
      });
    },
    finish({ accountId, deviceId, batchId, pageCount, finishedAt }) {
      return transaction(() => {
        const batch = get(accountId, batchId, deviceId);
        if (batch.finished_at) {
          if (batch.page_count !== pageCount || batch.finished_at !== finishedAt) fail(409, 'batch_finish_reused');
          return { batch: summary(batch), duplicate: true };
        }
        if (finishedAt < batch.started_at) fail(400, 'invalid_batch_time');
        const pages = db.prepare('SELECT page FROM sync_batch_pages WHERE batch_id = ? ORDER BY page').all(batchId);
        if (pages.length !== pageCount || pages.some((row, i) => row.page !== i)) fail(409, 'batch_incomplete');
        const items = db.prepare('SELECT item_json FROM sync_batch_items WHERE batch_id = ?').all(batchId).map(row => JSON.parse(row.item_json));
        const { status, counts } = summarizeBatchItems(items);
        db.prepare('UPDATE sync_batches SET finished_at=?,page_count=?,status=?,counts_json=? WHERE batch_id=?')
          .run(finishedAt, pageCount, status, JSON.stringify(counts), batchId);
        return { batch: summary(get(accountId, batchId)), duplicate: false };
      });
    },
    listItems({ accountId, batchId, cursor, limit = 200 }) {
      const batch = get(accountId, batchId);
      const after = decodeCursor(cursor);
      if (after && (after.batchId !== batchId || !Number.isSafeInteger(after.offset) || after.offset < 0)) fail(400, 'invalid_batch_cursor');
      const offset = after?.offset ?? 0;
      const rows = db.prepare('SELECT item_json FROM sync_batch_items WHERE batch_id=? ORDER BY page,position LIMIT ? OFFSET ?')
        .all(batchId, limit + 1, offset);
      const hasMore = rows.length > limit;
      return { batch: summary(batch), items: rows.slice(0, limit).map(row => JSON.parse(row.item_json)), hasMore,
        cursor: hasMore ? encodeCursor({ batchId, offset: offset + limit }) : null };
    },
    readItem({ accountId, batchId, itemId }) {
      const row = db.prepare(`SELECT i.item_json FROM sync_batch_items i
        JOIN sync_batches b ON b.batch_id = i.batch_id
        WHERE b.account_id = ? AND b.batch_id = ? AND i.item_id = ?`).get(accountId, batchId, itemId);
      return row ? JSON.parse(row.item_json) : null;
    },
    listBatches({ accountId, filters = {} }) {
      const after = decodeCursor(filters.cursor);
      if (after && (typeof after.startedAt !== 'string' || typeof after.batchId !== 'string')) fail(400, 'invalid_batch_cursor');
      const clauses = ['account_id = ?']; const args = [accountId];
      if (filters.deviceId) { clauses.push('device_id = ?'); args.push(filters.deviceId); }
      if (filters.kind) { clauses.push("json_extract(start_json, '$.kind') = ?"); args.push(filters.kind); }
      if (filters.status) { clauses.push('status = ?'); args.push(filters.status); }
      if (filters.from) { clauses.push('started_at >= ?'); args.push(new Date(filters.from).toISOString()); }
      if (filters.to) { clauses.push('started_at <= ?'); args.push(new Date(filters.to).toISOString()); }
      const itemClauses = [];
      for (const field of ['objectType', 'direction', 'itemStatus']) {
        if (filters[field]) {
          itemClauses.push(`json_extract(i.item_json, '$.${field === 'itemStatus' ? 'status' : field}') = ?`);
          args.push(filters[field]);
        }
      }
      if (filters.keyword) {
        itemClauses.push("(instr(lower(json_extract(i.item_json, '$.objectId')), lower(?)) > 0 OR instr(lower(json_extract(i.item_json, '$.path')), lower(?)) > 0)");
        args.push(filters.keyword, filters.keyword);
      }
      if (itemClauses.length) clauses.push(`EXISTS (SELECT 1 FROM sync_batch_items i WHERE i.batch_id = sync_batches.batch_id AND ${itemClauses.join(' AND ')})`);
      if (after) { clauses.push('(started_at < ? OR (started_at = ? AND batch_id < ?))'); args.push(after.startedAt, after.startedAt, after.batchId); }
      const limit = filters.limit ?? 100;
      const rows = db.prepare(`SELECT * FROM sync_batches WHERE ${clauses.join(' AND ')} ORDER BY started_at DESC,batch_id DESC LIMIT ?`).all(...args, limit + 1);
      const hasMore = rows.length > limit; const selected = rows.slice(0, limit); const last = selected.at(-1);
      return { batches: selected.map(summary), hasMore, cursor: hasMore ? encodeCursor({ startedAt: last.started_at, batchId: last.batch_id }) : null };
    },
  });
}
