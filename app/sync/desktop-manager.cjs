const { createHash, randomUUID } = require('node:crypto');
const { closeSync, copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, readSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } = require('node:fs');
const { dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');
const { tmpdir } = require('node:os');
const { enrollSyncDevice, createSyncClient, SyncApiError } = require('./client.cjs');
const { readSnapshot, restoreOfflineSnapshot, writeStreamSnapshot } = require('./offline-snapshot.cjs');
const { replaceRestoredEntries } = require('./restore-directory.cjs');
const { createFileTransfer } = require('./file-transfer.cjs');
const { CHUNK_BYTES } = require('./snapshot-upload-format.cjs');

function failure(code, status = 409) {
  return new SyncApiError(status, code);
}

function hashFile(file) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file);
    stream.on('data', chunk => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolveHash(hash.digest('hex')));
  });
}

function chunkWasReceived(ranges, index) {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (index < ranges[middle][0]) high = middle - 1;
    else if (index > ranges[middle][1]) low = middle + 1;
    else return true;
  }
  return false;
}

function assertExpectedSnapshot(archiveFile, expectedSnapshot) {
  if (!expectedSnapshot) return;
  const actual = readSnapshot(archiveFile);
  const entries = manifest => manifest.entries.map(({ path, kind, bytes, sha256 }) => ({ path, kind, bytes: bytes ?? 0, sha256: sha256 ?? null }));
  const actualEntries = entries(actual);
  const expectedEntries = entries(expectedSnapshot);
  if (JSON.stringify(actualEntries) !== JSON.stringify(expectedEntries)) throw failure('sync_plan_changed');
}

function createDesktopSyncManager({ dataDir, store, changeQueue = null, safeStorage = null, withCoreStopped, fetcher = fetch, tempDir = tmpdir() }) {
  let desktopManager;
  function state() { return store.read(); }
  function status() {
    const current = state();
    if (!current) return { connected: false, serverUrl: null, deviceId: null, deviceName: null,
      baseRevision: null, needsRestore: false, lastSyncedAt: null, pending: false };
    const phase = current.phase ?? 'authorized';
    return {
      connected: phase === 'authorized',
      pending: phase === 'pending',
      serverUrl: current.serverUrl,
      deviceId: current.deviceId,
      deviceName: current.deviceName,
      baseRevision: current.baseRevision,
      remoteRevision: current.remoteRevision ?? null,
      conflictId: current.conflictId ?? null,
      conflictBranchId: current.conflictBranchId ?? null,
      changeConflicts: current.changeConflicts ?? {},
      changeCursor: current.changeCursor ?? 0,
      needsRestore: current.needsRestore,
      pendingUpload: !!current.pendingUpload,
      uploadProgress: current.pendingUpload ? {
        completedBytes: current.pendingUpload.completedBytes ?? 0,
        totalBytes: current.pendingUpload.archiveBytes ?? null,
        completedChunks: current.pendingUpload.completedChunks ?? 0,
        totalChunks: current.pendingUpload.chunkCount ?? null,
      } : null,
      lastSyncedAt: current.lastSyncedAt,
    };
  }

  function fileTransfer() {
    const current = state();
    if (!current) throw failure('sync_device_not_connected', 401);
    if (!safeStorage) throw failure('sync_encryption_unavailable', 503);
    const client = createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher });
    const namespace = createHash('sha256').update(`${current.serverUrl}:${current.deviceId}`).digest('hex');
    return createFileTransfer({ client, spoolDir: join(dataDir, 'sync-local', 'file-spool', namespace), safeStorage });
  }

  desktopManager = Object.freeze({
    ...require('./snapshot-plan-support.cjs').createSnapshotPlanSupport({ dataDir, store, withCoreStopped, fetcher,
      desktopManager: { publish: options => desktopManager.publish(options) } }),
    status,
    captureFile(input) { return fileTransfer().capture(input); },
    pendingFiles() { return fileTransfer().pending(); },
    uploadFile(input) { return fileTransfer().upload(input); },
    downloadFile(input) { return fileTransfer().download(input); },

    enqueueChange(change) {
      if (!state()) throw failure('sync_device_not_connected', 401);
      if (!changeQueue) throw failure('sync_change_queue_unavailable', 503);
      return changeQueue.enqueue(change);
    },

    pendingChanges() { return changeQueue?.pending(500) ?? []; },

    async syncChanges({ applyChange, onUploaded = () => {}, applyResolution = null, onItem = async () => {}, remoteSnapshot = null, onlyObjectIds = null }) {
      let current = state();
      if (!current) throw failure('sync_device_not_connected', 401);
      if (!changeQueue) throw failure('sync_change_queue_unavailable', 503);
      if (typeof applyChange !== 'function') throw new TypeError('applyChange must be a function');
      const client = createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher });
      let uploaded = 0;
      let applied = 0;
      const items = [];
      const record = async item => { await onItem(item); items.push(item); };
      const actionFor = change => change.payload?.kind === 'deleted' ? 'delete' : change.baseVersion === null ? 'create' : 'update';
      const metadataFor = change => {
        const payload = change.payload;
        const bytes = payload?.kind === 'deleted' || payload === undefined ? null
          : payload.kind === 'file' && typeof payload.contentBase64 === 'string'
            ? Buffer.from(payload.contentBase64, 'base64') : Buffer.from(JSON.stringify(payload));
        return { operationId: change.operationId, action: actionFor(change), bytes: payload?.kind === 'file-reference' ? payload.object.bytes : bytes?.length ?? null,
          sha256: payload?.kind === 'file-reference' ? payload.object.sha256 : bytes ? createHash('sha256').update(bytes).digest('hex') : null,
          ...(change.objectType === 'extension-data' && typeof payload?.path === 'string' ? { path: payload.path } : {}) };
      };
      const blocked = new Set(Object.keys(current.changeConflicts ?? {}));
      const conflicts = new Map();
      try {
        for (const change of changeQueue.pending(500)) {
          if (onlyObjectIds && !onlyObjectIds.includes(change.objectId)) continue;
          if (blocked.has(change.objectId)) {
            await record({ ...metadataFor(change), objectId: change.objectId, objectType: change.objectType, direction: 'upload', status: 'skipped', errorCode: 'change_conflict' });
            continue;
          }
          let receipt;
          try { receipt = await client.appendChange(change); }
          catch (error) {
            if (error.code === 'change_conflict') {
              const conflict = error.details.change ?? {};
              blocked.add(change.objectId);
              conflicts.set(change.objectId, { objectId: change.objectId, conflictId: conflict.conflictId ?? null,
                branchOperationIds: [change.operationId] });
              await record({ ...metadataFor(change), objectId: change.objectId, objectType: change.objectType, direction: 'upload',
                ...(Number.isSafeInteger(conflict.version) ? { version: conflict.version } : {}), status: 'conflict', errorCode: 'change_conflict' });
              current = { ...current, changeConflicts: { ...(current.changeConflicts ?? {}), [change.objectId]: conflicts.get(change.objectId) } };
              store.write(current);
              continue;
            }
            await record({ ...metadataFor(change), objectId: change.objectId,
              objectType: change.objectType, direction: 'upload', status: 'failed',
              errorCode: /^[a-z0-9_-]{1,80}$/u.test(error.code ?? '') ? error.code : 'sync_upload_failed' });
            throw error;
          }
          await record({ ...metadataFor(change), objectId: change.objectId, objectType: change.objectType, direction: 'upload',
            ...(Number.isSafeInteger(receipt.version) ? { version: receipt.version } : {}), status: 'uploaded', errorCode: null });
          uploaded++;
          await onUploaded(change, receipt);
          changeQueue.acknowledge([change.operationId]);
        }

        let cursor = current.changeCursor ?? 0;
        while (true) {
          const page = remoteSnapshot
            ? { ...remoteSnapshot, changes: remoteSnapshot.changes ?? [], conflicts: remoteSnapshot.conflicts ?? [], resolutions: remoteSnapshot.resolutions ?? [], hasMore: false }
            : await client.listChanges({ after: cursor, limit: 100 });
          for (const conflict of page.conflicts ?? []) {
            if (onlyObjectIds && !onlyObjectIds.includes(conflict.objectId)) continue;
            blocked.add(conflict.objectId);
            conflicts.set(conflict.objectId, conflict);
            await record({ ...metadataFor(conflict), objectId: conflict.objectId, objectType: conflict.objectType, direction: 'download',
              status: 'conflict', errorCode: 'change_conflict' });
            current = { ...current, changeConflicts: { ...(current.changeConflicts ?? {}), [conflict.objectId]: conflict } };
          }
          if (conflicts.size) store.write(current);
          for (const resolution of page.resolutions ?? []) {
            if (onlyObjectIds && !onlyObjectIds.includes(resolution.objectId)) continue;
            const localBranches = changeQueue.pending(500).filter(change => resolution.branchOperationIds?.includes(change.operationId));
            const result = applyResolution
              ? await applyResolution(resolution, localBranches)
              : localBranches.length && !localBranches.some(change => createHash('sha256').update(JSON.stringify(change.payload)).digest('hex') === resolution.payloadDigest)
                ? 'changed' : await applyChange(resolution);
            if (result === 'changed') {
              await record({ ...metadataFor(resolution), objectId: resolution.objectId, objectType: resolution.objectType, direction: 'download',
                ...(Number.isSafeInteger(resolution.version) ? { version: resolution.version } : {}), status: 'pending', errorCode: null });
              return { uploaded, applied, cursor, pending: resolution, items };
            }
            if (result === true) applied++;
            else if (result !== 'branched') {
              await record({ ...metadataFor(resolution), objectId: resolution.objectId, objectType: resolution.objectType, direction: 'download',
                ...(Number.isSafeInteger(resolution.version) ? { version: resolution.version } : {}), status: 'pending', errorCode: null });
              return { uploaded, applied, cursor, pending: resolution, items };
            }
            if (result === true) await record({ ...metadataFor(resolution), objectId: resolution.objectId, objectType: resolution.objectType, direction: 'download',
              ...(Number.isSafeInteger(resolution.version) ? { version: resolution.version } : {}), status: 'applied', errorCode: null });
            if (localBranches.length) changeQueue.acknowledge(localBranches.map(change => change.operationId));
            const nextConflicts = { ...(current.changeConflicts ?? {}) };
            if (result !== 'branched') delete nextConflicts[resolution.objectId];
            current = { ...current, changeConflicts: nextConflicts };
            store.write(current);
          }
          for (const change of page.changes) {
            if (change.sequence <= cursor) continue;
            if (onlyObjectIds && !onlyObjectIds.includes(change.objectId)) continue;
            if (blocked.has(change.objectId)) {
              await record({ ...metadataFor(change), objectId: change.objectId, objectType: change.objectType, direction: 'download',
                ...(Number.isSafeInteger(change.version) ? { version: change.version } : {}), status: 'skipped', errorCode: 'change_conflict' });
              continue;
            }
            if (change.deviceId !== current.deviceId) {
              const didApply = await applyChange(change);
              if (didApply !== true) {
                await record({ ...metadataFor(change), objectId: change.objectId, objectType: change.objectType, direction: 'download',
                  ...(Number.isSafeInteger(change.version) ? { version: change.version } : {}), status: 'pending', errorCode: null });
                return { uploaded, applied, cursor, pending: change, items };
              }
              applied++;
              await record({ ...metadataFor(change), objectId: change.objectId, objectType: change.objectType, direction: 'download',
                ...(Number.isSafeInteger(change.version) ? { version: change.version } : {}), status: 'applied', errorCode: null });
            }
            if (!onlyObjectIds) {
              await client.acknowledgeChanges(change.sequence);
              cursor = change.sequence;
              current = { ...current, changeCursor: cursor };
              store.write(current);
            }
          }
          if (!onlyObjectIds && page.cursor > cursor) {
            await client.acknowledgeChanges(page.cursor);
            cursor = page.cursor;
            current = { ...current, changeCursor: cursor };
            store.write(current);
          }
          if (!page.hasMore) break;
        }
        return { uploaded, applied, cursor, conflicts: [...conflicts.values()], items };
      } catch (error) {
        error.partialResult = { uploaded, applied, items, conflicts: [...conflicts.values()] };
        throw error;
      }
    },

    async connect({ serverUrl, pairingCode, deviceName }) {
      const requestId = randomUUID();
      const enrolled = await enrollSyncDevice({ baseUrl: serverUrl, pairingCode, label: deviceName, fetcher, requestId });
      const pending = {
        serverUrl: new URL(serverUrl).toString().replace(/\/$/u, ''),
        deviceId: enrolled.device.id,
        deviceName: enrolled.device.label,
        token: enrolled.token,
        phase: 'pending',
        requestId,
        baseRevision: null,
        remoteRevision: null,
        needsRestore: false,
        pendingUpload: null,
        changeCursor: 0,
        lastSnapshotSha256: null,
        lastSyncedAt: null,
      };
      try { store.write(pending); }
      catch (error) {
        if (error && typeof error === 'object') {
          error.stage = 'local-credential-storage';
          error.requestId = requestId;
        }
        throw error;
      }
      const client = createSyncClient({ baseUrl: pending.serverUrl, deviceToken: pending.token, fetcher,
        requestId, errorStage: 'device-verification' });
      const latest = await client.latest();
      delete pending.requestId;
      store.write({ ...pending, phase: 'authorized', remoteRevision: latest?.snapshot.revision ?? null, needsRestore: !!latest });
      return status();
    },

    async retryConnection() {
      const current = state();
      if (!current || current.phase !== 'pending') throw failure('sync_device_not_pending', 409);
      const client = createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher,
        requestId: current.requestId, errorStage: 'device-verification' });
      const latest = await client.latest();
      const authorized = { ...current, phase: 'authorized', remoteRevision: latest?.snapshot.revision ?? null, needsRestore: !!latest };
      delete authorized.requestId;
      store.write(authorized);
      return status();
    },

    cancelPendingConnection() {
      const current = state();
      if (!current || current.phase !== 'pending') throw failure('sync_device_not_pending', 409);
      store.clear();
    },

    async checkRemote() {
      const current = state();
      if (!current) throw failure('sync_device_not_connected', 401);
      if (current.pendingUpload) return status();
      const client = createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher });
      const latest = await client.latest();
      const remoteRevision = latest?.snapshot.revision ?? null;
      const needsRestore = !!remoteRevision && remoteRevision !== current.baseRevision;
      store.write({ ...current, remoteRevision: needsRestore ? remoteRevision : null, needsRestore });
      return status();
    },

    async publish({ expectedSnapshot } = {}) {
      let current = state();
      if (!current) throw failure('sync_device_not_connected', 401);
      if (current.needsRestore) throw failure('remote_snapshot_requires_restore');
      const localDir = join(dataDir, 'sync-local');
      const pendingFile = join(localDir, 'pending.coo.gz');
      let inventory = null;
      let pending = current.pendingUpload;
      if (!pending) {
        if (existsSync(pendingFile)) unlinkSync(pendingFile);
        mkdirSync(localDir, { recursive: true, mode: 0o700 });
        const pendingTemp = join(localDir, `.pending-${randomUUID()}`);
        const exported = await withCoreStopped(async () => {
          mkdirSync(tempDir, { recursive: true });
          const sourceRoot = resolve(dataDir);
          const tempRoot = resolve(tempDir);
          const tempRelativeToSource = relative(sourceRoot, tempRoot);
          const tempIsInsideSource = tempRelativeToSource === ''
            || tempRelativeToSource !== '..' && !tempRelativeToSource.startsWith(`..${sep}`)
              && !isAbsolute(tempRelativeToSource);
          const stagingRoot = tempIsInsideSource ? dirname(sourceRoot) : tempRoot;
          mkdirSync(stagingRoot, { recursive: true });
          const stagingDir = mkdtempSync(join(stagingRoot, 'coo-sync-snapshot-'));
          const archiveFile = join(stagingDir, 'snapshot.coo.gz');
          try {
            const report = await writeStreamSnapshot({ sourceDir: dataDir, archiveFile, stopped: true });
            assertExpectedSnapshot(archiveFile, expectedSnapshot);
            const archiveBytes = statSync(archiveFile).size;
            const sha256 = await hashFile(archiveFile);
            const descriptor = openSync(pendingTemp, 'wx', 0o600);
            closeSync(descriptor);
            copyFileSync(archiveFile, pendingTemp);
            return { archiveBytes, sha256, report };
          } finally {
            if (existsSync(archiveFile)) unlinkSync(archiveFile);
            rmdirSync(stagingDir);
          }
        });
        inventory = exported.report;
        const sha256 = exported.sha256;
        if (current.lastSnapshotSha256 === sha256 && current.baseRevision) {
          unlinkSync(pendingTemp);
          return { published: false, unchanged: true, snapshot: { revision: current.baseRevision, sha256 }, inventory };
        }
        const baseRevision = current.baseRevision ?? 'none';
        pending = {
          baseRevision,
          sha256,
          idempotencyKey: createHash('sha256').update(`${current.deviceId}:${baseRevision}:${sha256}`).digest('hex'),
        };
        renameSync(pendingTemp, pendingFile);
        store.write({ ...current, pendingUpload: pending });
        current = state();
      } else {
        if (!existsSync(pendingFile)) throw failure('sync_pending_snapshot_missing', 500);
        readSnapshot(pendingFile);
        assertExpectedSnapshot(pendingFile, expectedSnapshot);
      }

      const archiveDescriptor = openSync(pendingFile, 'r');
      const archiveLength = require('node:fs').fstatSync(archiveDescriptor).size;
      const archiveDigest = createHash('sha256');
      const hashBuffer = Buffer.alloc(CHUNK_BYTES);
      let hashOffset = 0;
      try {
        while (hashOffset < archiveLength) {
          const bytesRead = readSync(archiveDescriptor, hashBuffer, 0, Math.min(hashBuffer.length, archiveLength - hashOffset), hashOffset);
          if (!bytesRead) throw failure('sync_pending_snapshot_corrupt', 500);
          archiveDigest.update(hashBuffer.subarray(0, bytesRead));
          hashOffset += bytesRead;
        }
      } finally { closeSync(archiveDescriptor); }
      if (archiveDigest.digest('hex') !== pending.sha256) throw failure('sync_pending_snapshot_corrupt', 500);
      const client = createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher });
      let result;
      try {
        const manifest = { version: 1, archiveSha256: pending.sha256, archiveBytes: archiveLength,
          chunkSize: CHUNK_BYTES, chunkCount: Math.ceil(archiveLength / CHUNK_BYTES), manifestSha256: pending.sha256 };
        const createUpload = async () => {
          const created = await client.createSnapshotUpload({ baseRevision: pending.baseRevision,
            idempotencyKey: pending.idempotencyKey, manifest });
          pending = { ...pending, uploadId: created.upload.uploadId, archiveBytes: archiveLength, chunkBytes: CHUNK_BYTES,
            chunkCount: manifest.chunkCount, completedBytes: 0, completedChunks: 0 };
          store.write({ ...current, pendingUpload: pending });
          current = state();
        };
        if (!pending.uploadId) await createUpload();
        let status;
        try { status = await client.snapshotUploadStatus(pending.uploadId); }
        catch (error) {
          if (!['upload_not_found', 'upload_expired'].includes(error.code)) throw error;
          await createUpload();
          status = await client.snapshotUploadStatus(pending.uploadId);
        }
        const receivedRanges = status.upload.receivedRanges;
        pending = { ...pending, completedBytes: status.upload.receivedBytes,
          completedChunks: status.upload.receivedChunkCount };
        store.write({ ...current, pendingUpload: pending });
        current = state();
        const descriptor = openSync(pendingFile, 'r');
        try {
          for (let index = 0; index < manifest.chunkCount; index++) {
            if (chunkWasReceived(receivedRanges, index)) continue;
            const size = Math.min(CHUNK_BYTES, archiveLength - index * CHUNK_BYTES);
            const bytes = Buffer.alloc(size);
            const read = readSync(descriptor, bytes, 0, size, index * CHUNK_BYTES);
            if (read !== size) throw failure('sync_pending_snapshot_corrupt', 500);
            const chunkHash = createHash('sha256').update(bytes).digest('hex');
            await client.putSnapshotUploadChunk({ uploadId: pending.uploadId, index, bytes, sha256: chunkHash });
            pending = { ...pending,
              completedBytes: pending.completedBytes + bytes.length,
              completedChunks: pending.completedChunks + 1 };
            store.write({ ...current, pendingUpload: pending });
            current = state();
          }
        } finally { closeSync(descriptor); }
        result = await client.finishSnapshotUpload({ uploadId: pending.uploadId, archiveSha256: pending.sha256 });
      }
      catch (error) {
        if (error.code === 'revision_conflict' && error.details?.conflictId && error.details?.branchId) {
          store.write({ ...current, remoteRevision: error.details.latestRevision ?? null,
            conflictId: error.details.conflictId, conflictBranchId: error.details.branchId });
        }
        throw error;
      }
      store.write({ ...current, baseRevision: result.snapshot.revision, lastSnapshotSha256: pending.sha256,
        pendingUpload: null, needsRestore: false, remoteRevision: null, conflictId: null, conflictBranchId: null,
        lastSyncedAt: new Date().toISOString() });
      if (existsSync(pendingFile)) unlinkSync(pendingFile);
      return { published: !result.duplicate, unchanged: false, snapshot: result.snapshot, inventory };
    },

    async restore() {
      const current = state();
      if (!current) throw failure('sync_device_not_connected', 401);
      if (!current.needsRestore || !current.remoteRevision) throw failure('sync_restore_not_required');
      if (current.pendingUpload) throw failure('sync_pending_upload_blocks_restore');
      const client = createSyncClient({ baseUrl: current.serverUrl, deviceToken: current.token, fetcher });
      const latest = await client.latest();
      if (!latest || latest.snapshot.revision !== current.remoteRevision) throw failure('sync_remote_revision_changed');
      const parent = dirname(resolve(dataDir));
      mkdirSync(parent, { recursive: true });
      const stagingRoot = mkdtempSync(join(parent, '.coo-sync-restore-'));
      const archiveFile = join(stagingRoot, 'snapshot.coo');
      const restoredDir = join(stagingRoot, 'restored');
      const backupDir = join(parent, `${require('node:path').basename(resolve(dataDir))}.sync-backup-${randomUUID()}`);
      try {
        const downloaded = await client.downloadToFile(current.remoteRevision, archiveFile);
        const inventory = restoreOfflineSnapshot({ archiveFile, targetDir: restoredDir });
        await withCoreStopped(async () => {
          replaceRestoredEntries({ dataDir, restoredDir, backupDir });
        });
        store.write({ ...current, baseRevision: current.remoteRevision, remoteRevision: null,
          needsRestore: false, lastSnapshotSha256: downloaded.snapshot.sha256, lastSyncedAt: new Date().toISOString() });
        return { snapshot: { revision: current.remoteRevision, sha256: downloaded.snapshot.sha256 }, inventory, backupDir };
      } finally {
        if (existsSync(stagingRoot)) rmSync(stagingRoot, { recursive: true, force: true });
      }
    },

    disconnect() { store.clear(); },
  });
  return desktopManager;
}

module.exports = { createDesktopSyncManager };
