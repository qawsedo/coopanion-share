import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncRunner } = require('../app/sync/runner.cjs');

describe('desktop sync runner', () => {
  it('keeps unsupported extension rows out of v1 events while preserving partial batch status', async () => {
    const { createSyncHistoryStore } = require('../app/sync/history-store.cjs');
    const { mkdtempSync, rmSync } = require('node:fs'); const { join } = require('node:path');
    const directory = mkdtempSync(join(process.cwd(), 'scratch', 'runner-history-'));
    const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() };
    const history = createSyncHistoryStore({ filePath: join(directory, 'history.bin'), safeStorage });
    const runner = createSyncRunner({ historyStore: history, syncOnce: async () => ({
      uploaded: 1, batch: { status: 'partial', counts: { uploaded: 1, applied: 0, conflicts: 0, failed: 1, pending: 0, skipped: 0 } },
      items: [{ objectId: 'extension-inventory', objectType: 'extension-inventory', direction: 'upload', status: 'failed' },
        { objectId: 'memory/file', objectType: 'memory', direction: 'upload', status: 'uploaded' }] }) });
    try { await runner.syncNow(); expect(history.pending()).toMatchObject([{ status: 'partial', counts: { failed: 1 },
      items: [{ objectType: 'memory' }] }]); }
    finally { runner.stop(); rmSync(directory, { recursive: true, force: true }); }
  });
  it('identifies manual and background triggers to the recorded operation', async () => {
    const triggers = [];
    const runner = createSyncRunner({ syncOnce: async ({ trigger }) => { triggers.push(trigger); return {}; } });
    try { await runner.coreReady(); await runner.syncNow(); expect(triggers).toEqual(['background', 'manual']); }
    finally { runner.stop(); }
  });
  it('keeps restore, disconnected and busy preconditions out of transfer history', async () => {
    const history = [];
    const results = [{ needsRestore: true }, { disconnected: true }, { busy: true }, { uploaded: 1, applied: 0 }];
    const runner = createSyncRunner({ syncOnce: async () => results.shift(), historyStore: {
      enqueue: event => history.push(event), pending: () => [], acknowledge() {},
    } });
    try {
      await runner.syncNow(); await runner.syncNow(); await runner.syncNow();
      expect(history).toEqual([]);
      await runner.syncNow();
      expect(history).toMatchObject([{ status: 'success', counts: { uploaded: 1 } }]);
    } finally { runner.stop(); }
  });

  it('records a reason for offline transfer attempts', async () => {
    const history = [];
    const runner = createSyncRunner({ syncOnce: async () => ({ offline: true, pending: 1 }),
      historyStore: { enqueue: event => history.push(event), pending: () => [], acknowledge() {} } });
    try {
      await runner.syncNow();
      expect(history).toMatchObject([{ status: 'partial', errorCode: 'sync_offline' }]);
    } finally { runner.stop(); }
  });
  it('syncs after Core readiness and connection, and retries on its interval', async () => {
    vi.useFakeTimers();
    const syncOnce = vi.fn(async () => ({ uploaded: 0, applied: 0 }));
    const runner = createSyncRunner({ syncOnce, intervalMs: 30_000 });
    try {
      await runner.coreReady();
      await runner.connected();
      expect(syncOnce).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncOnce).toHaveBeenCalledTimes(4);
      runner.stop();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncOnce).toHaveBeenCalledTimes(4);
    } finally {
      runner.stop();
      vi.useRealTimers();
    }
  });

  it('coalesces overlapping triggers and keeps retrying after a transient failure', async () => {
    vi.useFakeTimers();
    let finish;
    const syncOnce = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ uploaded: 1, applied: 0 });
    const runner = createSyncRunner({ syncOnce, intervalMs: 10_000 });
    try {
      const first = runner.coreReady();
      void runner.connected();
      await Promise.resolve();
      expect(syncOnce).toHaveBeenCalledTimes(1);
      finish({ uploaded: 0, applied: 0 });
      await first;
      await vi.advanceTimersByTimeAsync(10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(syncOnce).toHaveBeenCalledTimes(3);
    } finally {
      runner.stop();
      vi.useRealTimers();
    }
  });

  it('returns a sync failure to the manual trigger', async () => {
    const failure = new Error('server rejected the sync request');
    let rejectSync;
    const runner = createSyncRunner({ syncOnce: () => new Promise((_, reject) => { rejectSync = reject; }) });
    try {
      const background = runner.coreReady();
      await Promise.resolve();
      const manual = runner.syncNow();
      rejectSync(failure);
      await expect(manual).rejects.toBe(failure);
      await expect(background).resolves.toBeNull();
    } finally {
      runner.stop();
    }
  });

  it('persists metadata outcomes and keeps an event queued until the server accepts it', async () => {
    const events = [];
    const enqueued = [];
    const accepted = [];
    const historyStore = {
      enqueue(event) { enqueued.push(event); events.push(event); },
      pending() { return events.slice(); },
      acknowledge(eventId) { accepted.push(eventId); events.splice(0, events.length); },
    };
    const runner = createSyncRunner({
      syncOnce: async () => ({ uploaded: 1, applied: 1,
        items: [{ objectId: 'memory/example', objectType: 'memory', direction: 'upload', version: 2, status: 'uploaded' }] }),
      historyStore,
      reportHistory: async () => ({ accepted: true }),
    });
    try {
      await runner.syncNow();
      expect(enqueued).toMatchObject([{ kind: 'incremental', status: 'success',
        items: [{ objectId: 'memory/example', status: 'uploaded' }] }]);
      expect(events).toHaveLength(0);
      expect(accepted).toHaveLength(1);
    } finally { runner.stop(); }
  });
});
