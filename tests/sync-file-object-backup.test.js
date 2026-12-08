import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
import { createSyncClient } from '../app/sync/client.cjs';
import { createBackupStore } from '../sync-server/backup-store.mjs';

const scopeId = 'a'.repeat(64), digest = bytes => createHash('sha256').update(bytes).digest('hex');
it('backs up complete object chunks and WAL metadata while discarding reserved incomplete uploads', async () => {
  const f = await createSyncFixture();
  try {
    const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
    const archive = Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: 'fixture-files', version: '1.0.0', main: 'index.js' })), 'index.js': Buffer.from('module.exports={}') }));
    const published = await client.publishExtension({ name: 'fixture-files', version: '1.0.0', archive, idempotencyKey: 'backup-objects-package' });
    await client.reportExtensionInstallations([{ name: 'fixture-files', version: '1.0.0', sha256: published.package.sha256 }]);
    await client.reportExtensionScopes([{ name: 'fixture-files', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) }]);
    const complete = Buffer.from('complete object'), partial = Buffer.from('partial object');
    for (const bytes of [complete, partial]) {
      const started = await client.beginFileUpload({ scopeId, sha256: digest(bytes), bytes: bytes.length });
      await client.putFileChunk({ uploadId: started.uploadId, index: 0, bytes });
      if (bytes === complete) await client.completeFileUpload({ uploadId: started.uploadId });
    }
    const backupRoot = join(f.root, 'backups'), dataDir = join(f.root, 'server');
    const backups = createBackupStore({ dataDir, backupRoot, keyId: 'fixture-key', encryptionKey: Buffer.alloc(32, 73) });
    const saved = backups.create();
    const paths = saved.manifest.files.map(entry => entry.path);
    expect(paths.filter(path => path.startsWith('file-objects/'))).toHaveLength(1);
    expect(paths).not.toContain('sync.sqlite-wal'); expect(paths).not.toContain('sync.sqlite-shm');
    const snapshot = join(f.root, 'snapshot.sqlite'); writeFileSync(snapshot, backups.readFile(saved.backupId, 'sync.sqlite'));
    const restored = new DatabaseSync(snapshot, { readOnly: true });
    try {
      expect(restored.prepare('SELECT COUNT(*) AS count FROM file_uploads WHERE completed_at IS NULL').get().count).toBe(0);
      expect(restored.prepare('SELECT bytes FROM file_object_accounts').get().bytes).toBe(complete.length);
      expect(Object.values(restored.prepare('PRAGMA integrity_check').get())).toEqual(['ok']);
    } finally { restored.close(); }
    expect(backups.verify(saved.backupId)).toMatchObject({ valid: true });
  } finally { await f.close(); }
});
