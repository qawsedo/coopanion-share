import { it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncDiagnosticLog } = require('../app/sync/diagnostic-log.cjs');

it('persists sync stages without recording error messages or sensitive request data', () => {
  const root = mkdtempSync(join(tmpdir(), 'sync-diagnostic-'));
  try {
    const filePath = join(root, 'logs', 'sync.log');
    const log = createSyncDiagnosticLog({ filePath, clock: () => Date.parse('2026-12-11T00:00:00.000Z') });
    log.write({ operationId: 'operation-id', kind: 'snapshot-restore', stage: 'snapshot-download', outcome: 'failed',
      archiveBytes: 42, error: Object.assign(new Error('https://secret.example/?token=private'), {
        code: 'snapshot_download_failed', status: 503, requestId: 'request-id',
      }) });

    const entry = JSON.parse(readFileSync(filePath, 'utf8'));
    expect(entry).toMatchObject({ timestamp: '2026-12-11T00:00:00.000Z', operationId: 'operation-id',
      kind: 'snapshot-restore', stage: 'snapshot-download', outcome: 'failed', archiveBytes: 42,
      error: { code: 'snapshot_download_failed', status: 503, requestId: 'request-id' } });
    expect(JSON.stringify(entry)).not.toContain('secret.example');
    expect(JSON.stringify(entry)).not.toContain('private');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('rotates the previous sync log when the configured size is reached', () => {
  const root = mkdtempSync(join(tmpdir(), 'sync-diagnostic-'));
  try {
    const filePath = join(root, 'sync.log');
    const log = createSyncDiagnosticLog({ filePath, maxBytes: 256, clock: () => Date.parse('2026-12-11T00:00:00.000Z') });
    log.write({ operationId: 'one'.repeat(40), kind: 'incremental', stage: 'prepare', outcome: 'started' });
    log.write({ operationId: 'two'.repeat(40), kind: 'incremental', stage: 'prepare', outcome: 'started' });
    expect(statSync(`${filePath}.1`).size).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(filePath, 'utf8')).operationId).toBe('two'.repeat(40));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
