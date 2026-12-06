import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncHistoryStore } = require('../app/sync/history-store.cjs');
const roots = [];

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'coo-sync-history-store-'));
  roots.push(root);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(`encrypted:${Buffer.from(value).toString('base64')}`),
    decryptString: value => Buffer.from(value.toString().slice('encrypted:'.length), 'base64').toString(),
  };
  const options = { filePath: join(root, 'sync-local', 'history.bin'), safeStorage };
  return { root, options, store: createSyncHistoryStore(options) };
}

const event = () => ({ eventId: '00000000-0000-4000-8000-000000000101', kind: 'incremental',
  startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:00:01.000Z', status: 'success',
  counts: { uploaded: 1, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
  requestId: '00000000-0000-4000-8000-000000000102', errorCode: null,
  items: [{ objectId: 'memory/fixture', objectType: 'memory', direction: 'upload', version: 1, status: 'uploaded', errorCode: null }] });

describe('encrypted sync history queue', () => {
  it('keeps a stable event through restart until the server accepts it', () => {
    const { options, store } = fixture();
    store.enqueue(event());
    const encoded = readFileSync(options.filePath);
    expect(encoded.toString()).not.toContain('memory/fixture');
    const restarted = createSyncHistoryStore(options);
    expect(restarted.pending()).toEqual([event()]);
    expect(restarted.acknowledge(event().eventId)).toBe(true);
    expect(restarted.pending()).toEqual([]);
  });

  it('rejects content-bearing items and event identity reuse', () => {
    const { store } = fixture();
    const value = event();
    expect(() => store.enqueue({ ...value, items: [{ ...value.items[0], payload: 'private content' }] }))
      .toThrow('invalid_sync_history_event');
    store.enqueue(value);
    expect(() => store.enqueue({ ...value, status: 'failed' })).toThrow('sync_history_event_id_reused');
  });
});
