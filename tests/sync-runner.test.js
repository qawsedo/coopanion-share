import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncRunner } = require('../app/sync/runner.cjs');

describe('desktop sync runner', () => {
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
});
