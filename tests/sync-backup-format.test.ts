import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createBackupManifest, verifyBackupManifest, selectExpiredBackups } = require('../sync-server/backup-format.mjs') as any;

describe('backup manifest', () => {
  it('records key identity and verifies every listed byte count and digest', () => {
    const bytes = Buffer.from('encrypted fixture');
    const manifest = createBackupManifest({ backupId: 'backup-12345678', createdAt: '2026-12-01T00:00:00.000Z', keyId: 'key-1', files: [{ path: 'sync.sqlite', bytes, sha256: createHash('sha256').update(bytes).digest('hex') }] });
    expect(manifest).toMatchObject({ formatVersion: 1, backupId: 'backup-12345678', keyId: 'key-1', files: [{ path: 'sync.sqlite', bytes: bytes.length }] });
    expect(verifyBackupManifest(manifest, { 'sync.sqlite': bytes })).toMatchObject({ valid: true });
    expect(verifyBackupManifest(manifest, { 'sync.sqlite': Buffer.from('changed') })).toMatchObject({ valid: false, error: 'digest_mismatch' });
  });

  it('rejects traversal, missing key identity and partial manifests', () => {
    expect(() => createBackupManifest({ backupId: 'backup-12345678', createdAt: '2026-12-01T00:00:00.000Z', keyId: '', files: [] })).toThrow(/key/iu);
    expect(() => createBackupManifest({ backupId: 'backup-12345678', createdAt: '2026-12-01T00:00:00.000Z', keyId: 'key-1', files: [{ path: '../sync.sqlite', bytes: Buffer.from('x') }] })).toThrow(/path/iu);
    expect(verifyBackupManifest({ formatVersion: 1, backupId: 'backup-12345678', keyId: 'key-1', files: [] }, {})).toMatchObject({ valid: false, error: 'incomplete_manifest' });
  });

  it('selects backups older than the configured retention window', () => {
    const now = Date.parse('2026-12-31T00:00:00.000Z');
    const backups = [{ backupId: 'old', createdAt: '2026-11-01T00:00:00.000Z' }, { backupId: 'new', createdAt: '2026-12-20T00:00:00.000Z' }];
    expect(selectExpiredBackups(backups, 30, now).map((item: any) => item.backupId)).toEqual(['old']);
    expect(() => selectExpiredBackups(backups, 0, now)).toThrow(/retention/iu);
    expect(() => selectExpiredBackups(backups, 3651, now)).toThrow(/retention/iu);
  });
});
