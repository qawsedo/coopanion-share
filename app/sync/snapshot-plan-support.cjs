'use strict';
/** Frozen snapshot plans reuse the archive that was reviewed. */
const { createHash, randomUUID } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join, dirname, resolve, basename } = require('node:path');
const { gzipSync } = require('node:zlib');
const { createOfflineSnapshot, createOfflineSnapshotIndex, restoreOfflineSnapshot } = require('./offline-snapshot.cjs');
const { decodeSnapshot, snapshotReport } = require('./snapshot-format.cjs');
const { replaceRestoredEntries } = require('./restore-directory.cjs');
const { createSyncClient } = require('./client.cjs');
const sha = value => createHash('sha256').update(value).digest('hex');
const failure = code => Object.assign(new Error(code), { code, status: 409 });
function createSnapshotPlanSupport({ dataDir, store, withCoreStopped, fetcher }) {
  const api = current => createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher });
  const trace = async (onDiagnostic, stage, run, summary = () => ({})) => {
    const started = Date.now(); onDiagnostic?.(stage, 'started');
    try {
      const value = await run();
      onDiagnostic?.(stage, 'completed', { durationMs: Math.max(0, Date.now() - started), ...summary(value) });
      return value;
    } catch (error) {
      onDiagnostic?.(stage, 'failed', { durationMs: Math.max(0, Date.now() - started), error });
      throw error;
    }
  };
  const local = onDiagnostic => trace(onDiagnostic, 'local-snapshot', () => withCoreStopped(async () => createOfflineSnapshot({ sourceDir: dataDir, stopped: true })), manifest => ({ entryCount: manifest.entries.length }));
  const localRestoreIndex = onDiagnostic => trace(onDiagnostic, 'local-snapshot', () => withCoreStopped(async () => createOfflineSnapshotIndex({ sourceDir: dataDir, stopped: true })), manifest => ({ entryCount: manifest.entries.length }));
  const fingerprint = manifest => sha(JSON.stringify({ version: manifest.version, entries: manifest.entries }));
  const items = (manifest, direction) => manifest.entries.map(entry => ({ path: entry.path, kind: entry.kind,
    action: direction === 'upload' ? 'create' : 'replace', objectType: 'snapshot', direction, bytes: entry.bytes ?? 0, status: 'pending' }));
  return {
    async prepareSnapshot({ onDiagnostic } = {}) {
      const current = store.read();
      if (!current || current.needsRestore) throw failure('remote_snapshot_requires_restore');
      const manifest = await local(onDiagnostic);
      const pendingFile = join(dataDir, 'sync-local', 'pending.coo.gz');
      const archive = current.pendingUpload ? readFileSync(pendingFile) : gzipSync(Buffer.from(JSON.stringify(manifest)));
      const frozenManifest = decodeSnapshot(archive);
      const baseRevision = current.pendingUpload?.baseRevision ?? current.baseRevision ?? 'none';
      return { archive: archive.toString('base64'), sha256: sha(archive), localDigest: fingerprint(manifest), baseRevision,
        idempotencyKey: current.pendingUpload?.idempotencyKey ?? sha(`${current.deviceId}:${baseRevision}:${sha(archive)}`),
        items: items(frozenManifest, 'upload'), excluded: frozenManifest.excluded, inventory: snapshotReport(frozenManifest) };
    },
    async prepareRestore({ revision, onDiagnostic } = {}) {
      const current = store.read();
      if (!current || !revision) throw failure('sync_restore_not_required');
      if (current.pendingUpload) throw failure('sync_pending_upload_blocks_restore');
      const downloaded = await trace(onDiagnostic, 'snapshot-download', () => api(current).download(revision), value => ({ archiveBytes: value.archive.length }));
      const manifest = await trace(onDiagnostic, 'snapshot-decode', () => decodeSnapshot(downloaded.archive), value => ({ archiveBytes: downloaded.archive.length, entryCount: value.entries.length }));
      const before = await localRestoreIndex(onDiagnostic);
      const backupDir = join(dirname(resolve(dataDir)), `${basename(resolve(dataDir))}.sync-backup-${randomUUID()}`);
      const incoming = new Set(manifest.entries.map(entry => entry.path));
      return { archive: downloaded.archive.toString('base64'), sha256: downloaded.snapshot.sha256, revision, localIndexVersion: 1,
        localDigest: fingerprint(before), backupDir, inventory: snapshotReport(manifest),
        items: [...items(manifest, 'download'), ...before.entries.filter(entry => !incoming.has(entry.path)).map(entry => ({ path: entry.path,
          objectType: 'snapshot', direction: 'download', action: 'backup', bytes: entry.bytes ?? 0, status: 'pending' }))], excluded: manifest.excluded };
    },
    async validatePrepared(prepared, { onDiagnostic } = {}) {
      const snapshot = prepared.localIndexVersion === 1 ? await localRestoreIndex(onDiagnostic) : await local(onDiagnostic);
      return fingerprint(snapshot) === prepared.localDigest;
    },
    async publishPrepared(prepared, { onDiagnostic } = {}) {
      const current = store.read();
      const archive = Buffer.from(prepared.archive, 'base64');
      if (sha(archive) !== prepared.sha256) throw failure('sync_plan_corrupt');
      const result = await trace(onDiagnostic, 'snapshot-publish-upload', () => api(current).publish({ archive, baseRevision: prepared.baseRevision, idempotencyKey: prepared.idempotencyKey }), () => ({ archiveBytes: archive.length }));
      store.write({ ...current, baseRevision: result.snapshot.revision, lastSnapshotSha256: prepared.sha256, pendingUpload: null,
        needsRestore: false, remoteRevision: null, conflictId: null, conflictBranchId: null, lastSyncedAt: new Date().toISOString() });
      rmSync(join(dataDir, 'sync-local', 'pending.coo.gz'), { force: true });
      return { published: !result.duplicate, unchanged: false, snapshot: result.snapshot, inventory: prepared.inventory };
    },
    async restorePrepared(prepared, { onDiagnostic } = {}) {
      const current = store.read();
      const archive = Buffer.from(prepared.archive, 'base64');
      if (sha(archive) !== prepared.sha256) throw failure('sync_plan_corrupt');
      const parent = dirname(resolve(dataDir)); mkdirSync(parent, { recursive: true });
      const staging = mkdtempSync(join(parent, '.coo-sync-restore-'));
      const archiveFile = join(staging, 'snapshot.coo.gz'); const restoredDir = join(staging, 'restored');
      try {
        writeFileSync(archiveFile, archive, { flag: 'wx', mode: 0o600 });
        const inventory = await trace(onDiagnostic, 'snapshot-stage', () => restoreOfflineSnapshot({ archiveFile, targetDir: restoredDir }), value => ({ entryCount: value.fileCount }));
        await trace(onDiagnostic, 'snapshot-replace', () => withCoreStopped(async () => {
          const currentManifest = await trace(onDiagnostic, 'local-snapshot-verify', () => createOfflineSnapshotIndex({ sourceDir: dataDir, stopped: true }), value => ({ entryCount: value.entries.length }));
          if (fingerprint(currentManifest) !== prepared.localDigest) throw failure('sync_plan_changed');
          replaceRestoredEntries({ dataDir, restoredDir, backupDir: prepared.backupDir });
        }));
        store.write({ ...current, baseRevision: prepared.revision, remoteRevision: null, needsRestore: false,
          lastSnapshotSha256: prepared.sha256, lastSyncedAt: new Date().toISOString() });
        return { snapshot: { revision: prepared.revision, sha256: prepared.sha256 }, backupDir: prepared.backupDir, inventory };
      } finally { if (existsSync(staging)) rmSync(staging, { recursive: true, force: true }); }
    },
  };
}
module.exports = { createSnapshotPlanSupport };
