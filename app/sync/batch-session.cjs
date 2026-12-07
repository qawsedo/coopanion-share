'use strict';
const { randomUUID } = require('node:crypto');
const { normalizeTransferItem, summarizeBatchItems } = require('./batch-result.cjs');
const { reportBatchJournal } = require('./batch-journal.cjs');
const { SYNC_V2_LIMITS } = require('./protocol.cjs');

async function runBatchSession({ journal, client, trigger, syncOnce, parentBatchId = null }) {
  const interrupted = journal.unfinished().filter(batch => !batch.finishedAt).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const overflow = [];
  for (const previous of interrupted) {
    const item = normalizeTransferItem({ itemId: `interrupted-${previous.batchId}`,
      objectId: 'sync-operation', objectType: 'device-config', direction: 'upload', status: 'pending', errorCode: 'sync_interrupted' });
    // Full immutable pages retain their outcomes; recovery records the unknown remainder.
    if (previous.itemCount === SYNC_V2_LIMITS.batchMaxItems) overflow.push(item);
    else journal.append(previous.batchId, item);
    journal.seal(previous.batchId, { finishedAt: new Date().toISOString() });
  }
  const batch = { protocolVersion: 2, batchId: randomUUID(), parentBatchId: parentBatchId ?? interrupted.at(-1)?.batchId ?? null,
    kind: 'incremental', trigger, startedAt: new Date().toISOString() };
  journal.begin(batch);
  const activityItem = item => ['failed', 'conflict', 'pending'].includes(item.status)
    || item.action !== 'report' && item.status !== 'skipped';
  const recorded = new Map();
  const onItem = async value => {
    const item = normalizeTransferItem(value);
    if (trigger === 'background' && !activityItem(item)) return;
    if (recorded.has(item.itemId)) return;
    journal.append(batch.batchId, item); recorded.set(item.itemId, item);
  };
  for (const item of overflow) await onItem(item);
  let result; let failure;
  try { result = await syncOnce({ onItem }); }
  catch (error) {
    failure = error; result = error.partialResult ?? {};
    result = { ...result, items: [...(result.items ?? []), {
      itemId: `failure-${batch.batchId}`, objectId: 'sync-operation', objectType: 'device-config',
      direction: 'upload', status: 'failed', errorCode: /^[a-z0-9_-]{1,80}$/u.test(error.code ?? '') ? error.code : 'sync_failed' }] };
  }
  const outcomes = (result?.items ?? []).map(normalizeTransferItem);
  if ((result?.offline || result?.pending) && !outcomes.some(item => ['pending', 'failed'].includes(item.status))) {
    outcomes.push(normalizeTransferItem({ objectId: 'sync-operation', objectType: 'device-config', direction: 'upload',
      status: 'pending', errorCode: result.offline ? 'sync_offline' : 'sync_pending' }));
  }
  const items = [...new Map([...outcomes, ...recorded.values()].map(item => [item.itemId, item])).values()]
    .filter(item => trigger !== 'background' || activityItem(item));
  const activity = items.some(activityItem);
  if (trigger === 'background' && !activity && !result?.offline && !result?.pending) {
    journal.discardEmpty(batch.batchId);
    result = { ...result, batchSuppressed: true };
  } else {
    for (const item of items) await onItem(item);
    const finishedAt = new Date().toISOString(); journal.seal(batch.batchId, { finishedAt });
    result = { ...result, batch: { ...batch, finishedAt, itemCount: items.length, ...summarizeBatchItems(items) } };
  }
  try {
    const report = await reportBatchJournal({ journal, client });
    if (!report.supported) result = { ...result, batchReportError: report.errorCode };
  } catch (error) {
    result = { ...result, batchReportError: /^[a-z0-9_-]{1,80}$/u.test(error.code ?? '') ? error.code : 'sync_batch_report_failed' };
  }
  if (failure) { failure.partialResult = result; throw failure; }
  return result;
}

module.exports = { runBatchSession };
