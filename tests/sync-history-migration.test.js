import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
const safeStorage = { isEncryptionAvailable: () => true,
  encryptString: s => Buffer.from(Buffer.from(s).toString('base64')), decryptString: b => Buffer.from(b.toString(), 'base64').toString() };

it('retains old encrypted bytes and preserves legacy results without inventing missing details', () => {
  const { migrateLegacyHistory } = require('../app/sync/history-migration.cjs');
  const { createSyncHistoryStore } = require('../app/sync/history-store.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'history-migration-'));
  try {
    const filePath = join(root, 'history.bin'); const directory = join(root, 'batches');
    const store = createSyncHistoryStore({ filePath, safeStorage });
    const event = { eventId: randomUUID(), kind: 'incremental', startedAt: '2026-12-07T01:00:00.000Z',
      finishedAt: '2026-12-07T01:00:01.000Z', status: 'success', counts: { uploaded: 501, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
      requestId: null, errorCode: null, items: [] };
    store.enqueue(event); const before = readFileSync(filePath);
    const result = migrateLegacyHistory({ filePath, directory, safeStorage });
    expect(readFileSync(result.backupFile)).toEqual(before);
    expect(readFileSync(filePath)).toEqual(before);
    expect(JSON.parse(safeStorage.decryptString(readFileSync(result.file)))).toEqual({ protocolVersion: 2,
      records: [{ format: 'legacy', event }] });
    expect(migrateLegacyHistory({ filePath, directory, safeStorage })).toEqual(result);
    expect(store.pending()).toEqual([event]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
