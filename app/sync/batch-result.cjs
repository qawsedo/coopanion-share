'use strict';
const { createHash } = require('node:crypto');
const { canonicalJson, validateBatchItem } = require('./protocol.cjs');
const { parseSharedExtensionObjectId } = require('./extension-policy.cjs');

function summarizeBatchItems(items) {
  const counts = { uploaded: 0, applied: 0, conflicts: 0, skipped: 0, failed: 0, pending: 0 };
  for (const item of items) counts[item.status === 'conflict' ? 'conflicts' : item.status]++;
  const status = counts.failed && !counts.uploaded && !counts.applied ? 'failed'
    : counts.failed || counts.pending || items.some(item => ['failed', 'pending', 'unsupported'].includes(item.applyStatus))
      ? 'partial' : counts.conflicts ? 'conflict' : 'success';
  return { status, counts };
}

function normalizeTransferItem(input) {
  let path = input.path ?? null;
  if (path === null && input.objectType === 'memory' && /^memory\/(?:p[0-9a-f]+\/)*p[0-9a-f]+$/u.test(input.objectId)) {
    path = input.objectId.slice(7).split('/').map(segment => Buffer.from(segment.slice(1), 'hex').toString('utf8')).join('/');
  }
  let extensionName = input.extensionName ?? null;
  if (input.objectType === 'extension-data' && (path === null || extensionName === null)) {
    try { const parsed = parseSharedExtensionObjectId(input.objectId); path ??= parsed.path; extensionName ??= parsed.name; } catch {}
  }
  const item = { objectId: input.objectId, objectType: input.objectType, direction: input.direction,
    action: input.action ?? 'update', extensionName, scopeId: input.scopeId ?? null, path,
    bytes: input.bytes ?? null, sha256: input.sha256 ?? null, version: input.version ?? null,
    status: input.status === 'unknown' ? 'pending' : input.status, applyStatus: input.applyStatus ?? null,
    errorCode: input.status === 'unknown' ? 'outcome_unknown' : input.errorCode ?? null };
  item.itemId = input.itemId ?? createHash('sha256').update(canonicalJson({ objectId: item.objectId,
    objectType: item.objectType, direction: item.direction, action: item.action, scopeId: item.scopeId,
    source: input.operationId ?? input.sourceVersion ?? item.version ?? item.sha256 })).digest('hex');
  if (!validateBatchItem(item)) throw new TypeError('invalid_batch_item');
  return item;
}

module.exports = { summarizeBatchItems, normalizeTransferItem };
