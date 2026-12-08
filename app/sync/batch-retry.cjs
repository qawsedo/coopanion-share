'use strict';
/** Retries reference immutable failures and preserve their logical item identities. */
const { createHash } = require('node:crypto');
const failure = code => Object.assign(new Error(code), { code, status: 409 });
function createSyncRetryManager({ journal, coordinator, client, runOperation, runBatch }) {
  return Object.freeze({
    retry({ batchId, itemIds }) {
      if (typeof batchId !== 'string' || !Array.isArray(itemIds) || !itemIds.length || itemIds.length > 200
        || new Set(itemIds).size !== itemIds.length || itemIds.some(id => typeof id !== 'string')) throw new TypeError('invalid_sync_retry');
      return runOperation(async () => {
        const saved = []; let cursor = 0;
        do { const page = journal.listItems(batchId, { cursor, limit: 200 }); saved.push(...page.items); cursor = page.cursor; } while (cursor !== null && cursor !== undefined);
        const selected = itemIds.map(id => saved.find(item => item.itemId === id));
        if (selected.some(item => !item || item.status !== 'failed' && item.applyStatus !== 'failed')) throw failure('sync_retry_not_failed');
        const service = typeof client === 'function' ? client() : client;
        let after = 0; const changes = []; let remoteCursor = 0;
        do { const page = await service.listChanges({ after, limit: 500 }); changes.push(...page.changes); remoteCursor = page.cursor;
          if (!page.hasMore) break; if (page.cursor <= after) throw failure('sync_invalid_remote_cursor'); after = page.cursor;
        } while (true);
        const heads = new Map(); for (const change of changes) heads.set(change.objectId, change);
        const preview = await coordinator.preview();
        const records = []; const downloads = [];
        for (const item of selected) {
          if (!['memory', 'conversation', 'shared-config', 'extension-data'].includes(item.objectType)) throw failure('sync_retry_unsupported');
          const head = heads.get(item.objectId);
          if (item.direction === 'download') {
            if (!head || head.version !== item.version) throw failure('sync_retry_stale');
            downloads.push(head); continue;
          }
          const pending = preview.pending.find(record => record.objectId === item.objectId);
          if (!pending || (head?.version ?? null) !== pending.baseVersion) throw failure('sync_retry_stale');
          const payload = pending.payload;
          const sha256 = payload?.sha256 ?? (payload?.contentBase64 ? createHash('sha256').update(Buffer.from(payload.contentBase64, 'base64')).digest('hex') : null);
          if (item.sha256 && sha256 !== item.sha256) throw failure('sync_retry_stale');
          records.push(pending);
        }
        const byObject = new Map(selected.map(item => [`${item.direction}:${item.objectId}`, item.itemId]));
        return runBatch({ parentBatchId: batchId, syncOnce: async ({ onItem }) => {
          const result = await coordinator.executePrepared({ records, onlyObjectIds: selected.map(item => item.objectId),
            remote: { changes: downloads, resolutions: [], conflicts: [], cursor: remoteCursor },
            onItem: value => onItem({ ...value, itemId: byObject.get(`${value.direction}:${value.objectId}`) ?? value.itemId }) });
          return { ...result, items: (result.items ?? []).map(value => ({ ...value, itemId: byObject.get(`${value.direction}:${value.objectId}`) ?? value.itemId })) };
        } });
      });
    },
  });
}
module.exports = { createSyncRetryManager };
