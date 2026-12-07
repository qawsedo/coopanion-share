const { randomUUID } = require('node:crypto');

function createSyncRunner({ syncOnce, intervalMs = 30_000, onResult = () => {}, historyStore = null, reportHistory = null }) {
  let stopped = false;
  let active = null;

  function run() {
    if (stopped) return Promise.resolve(null);
    if (active) return active;
    const startedAt = new Date().toISOString();
    active = Promise.resolve().then(syncOnce).then(async (result) => {
      const event = result?.needsRestore || result?.disconnected || result?.busy ? null
        : createHistoryEvent({ result, startedAt, error: null });
      await persistAndReport(event);
      await onResult({ result, error: null, event });
      return result;
    }, async (error) => {
      const event = createHistoryEvent({ result: null, startedAt, error });
      await persistAndReport(event);
      await onResult({ result: null, error, event });
      throw error;
    })
      .finally(() => { active = null; });
    return active;
  }

  function createHistoryEvent({ result, startedAt, error }) {
    const items = Array.isArray(result?.items) ? result.items.slice(0, 500).map(item => ({
      objectId: item.objectId,
      objectType: item.objectType,
      direction: item.direction,
      ...(Number.isSafeInteger(item.version) && item.version > 0 ? { version: item.version } : {}),
      status: item.status,
      errorCode: safeCode(item.errorCode),
    })).filter(item => typeof item.objectId === 'string' && typeof item.objectType === 'string'
      && ['upload', 'download'].includes(item.direction)
      && ['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending', 'unknown'].includes(item.status)) : [];
    const counts = {
      uploaded: result?.uploaded ?? 0,
      applied: result?.applied ?? 0,
      conflicts: result?.conflicts?.length ?? items.filter(item => item.status === 'conflict').length,
      skipped: items.filter(item => item.status === 'skipped').length,
      failed: error ? 1 : items.filter(item => item.status === 'failed').length,
    };
    const status = error ? 'failed' : counts.failed ? 'partial'
      : counts.conflicts ? 'conflict' : result?.pending || result?.offline || result?.disconnected || result?.needsRestore ? 'partial' : 'success';
    return {
      eventId: randomUUID(),
      kind: 'incremental',
      startedAt,
      finishedAt: new Date().toISOString(),
      status,
      counts,
      requestId: randomUUID(),
      errorCode: error ? safeCode(error.code) ?? 'sync_failed'
        : result?.offline ? 'sync_offline' : result?.pending ? 'sync_pending' : null,
      items,
    };
  }

  async function persistAndReport(event) {
    if (!historyStore) return;
    if (event) { try { historyStore.enqueue(event); } catch { return; } }
    if (!reportHistory) return;
    for (const pending of historyStore.pending(50)) {
      try {
        const response = await reportHistory(pending);
        if (response?.accepted !== true) break;
        historyStore.acknowledge(pending.eventId);
      } catch { break; }
    }
  }

  function safeCode(value) {
    return typeof value === 'string' && /^[a-z0-9_-]{1,80}$/u.test(value) ? value : null;
  }

  function runInBackground() { return run().catch(() => null); }

  const timer = setInterval(() => { void runInBackground(); }, intervalMs);
  timer.unref?.();
  return Object.freeze({
    coreReady: runInBackground,
    connected: runInBackground,
    syncNow: run,
    stop() { stopped = true; clearInterval(timer); },
  });
}

module.exports = { createSyncRunner };
