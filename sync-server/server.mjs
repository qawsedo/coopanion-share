import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { connect as tcpConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { createReadStream, readFileSync, rmSync, statSync, statfsSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { decodeSnapshot, SNAPSHOT_LIMITS } from '../app/sync/snapshot-format.cjs';
import { isStreamSnapshotFile, readSnapshotFileMetadata, readSnapshotEntryBytes, snapshotEntryRange,
  validateSnapshotFile } from '../app/sync/snapshot-stream.cjs';
import { createSyncSourceAdapter } from '../app/sync/source-adapter.cjs';
import { sameToken, SyncStore } from './store.mjs';
import { verifyPassword } from './auth.mjs';
import { createExtensionRepository } from './extensions.mjs';
import { createRemoteAgent } from './remote-agent.mjs';
import { parseRemoteRequest } from '../app/sync/remote-agent-protocol.cjs';
import { classifyExtensionPath, parseSharedExtensionObjectId } from '../app/sync/extension-policy.cjs';
import { createBackupStore } from './backup-store.mjs';
import { createBackupScheduler, nextBackupTime } from './backup-scheduler.mjs';
import { createS3BackupRemote } from './backup-remote.mjs';
import { createMonitoring } from './monitoring.mjs';
import { formatPreview } from './content-preview.mjs';
import { createBatchRepository } from './batches.mjs';
import { createFileObjectRepository } from './file-objects.mjs';
import { createExtensionReceipts } from './extension-receipts.mjs';
import { createExtensionBridge, isExtensionDataMachinePath } from './extension-bridge.mjs';
import { validResourceGroup } from './file-references.mjs';
import { createCoreExtensionAdapters } from '../app/sync/extension-core.cjs';
import { createSnapshotUploadStore } from './snapshot-upload-store.mjs';
import { validateUploadManifest } from '../app/sync/snapshot-upload-format.cjs';
import { SYNC_V2_LIMITS, validateBatchStart, validateBatchPage, validateBatchFinish } from '../app/sync/protocol.cjs';

const JSON_LIMIT = 16 * 1024;
const CHANGE_LIMIT = 1024 * 1024;
const CONTENT_TYPE = 'application/vnd.coopanion.snapshot+gzip';
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const DEVICE_ID = /^[0-9a-f-]{36}$/i;
const SESSION_MS = 8 * 60 * 60 * 1000;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HISTORY_EVENT_ID = /^[A-Za-z0-9:._-]{1,128}$/u;
const validBatchReference = value => REQUEST_ID.test(value.batchId ?? '') && typeof value.itemId === 'string'
  && value.itemId.length > 0 && Buffer.byteLength(value.itemId) <= 128 && !/[\u0000-\u001f\u007f]/u.test(value.itemId);
const isSyncApiRoute = path => path === '/api/v1/changes' || path === '/api/v1/changes/ack'
  || path === '/api/v1/capabilities' || path === '/api/v1/batches' || path.startsWith('/api/v1/batches/')
  || path === '/api/v1/extension-applies' || path.startsWith('/api/v1/file-objects') || path.startsWith('/api/v1/snapshots') || path.startsWith('/api/v1/extensions/');
const encodePageCursor = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const decodePageCursor = value => {
  if (!value) return null;
  try {
    const decoded = Buffer.from(value, 'base64url').toString('utf8');
    const cursor = JSON.parse(decoded);
    return Buffer.from(decoded).toString('base64url') === value && cursor && typeof cursor === 'object' && !Array.isArray(cursor)
      ? cursor : undefined;
  } catch { return undefined; }
};
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const PUBLIC_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const CONSOLE_TYPES = { ...PUBLIC_TYPES, '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' };

function respond(res, status, body, headers = {}) {
  res.writeHead(status, { 'cache-control': 'no-store', ...headers,
    ...(body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' }) });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { tooLarge = true; chunks.length = 0; }
      else if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => tooLarge ? reject(Object.assign(new Error(), { status: 413 })) : resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function bearer(req) {
  const match = /^Bearer ([A-Za-z0-9._~-]{16,256})$/u.exec(String(req.headers.authorization ?? ''));
  return match?.[1] ?? null;
}

function jsonContent(req) {
  return String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

function validConflictPayload(objectId, objectType, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (objectType === 'memory') {
    const path = objectId.slice('memory/'.length);
    if (!/^memory\/p(?:[0-9a-f]{2})+(?:\/p(?:[0-9a-f]{2})+)*$/u.test(objectId)) return false;
    if (payload.kind === 'deleted') return Object.keys(payload).length === 1;
    return payload.kind === 'file' && payload.path === path && typeof payload.contentBase64 === 'string'
      && payload.contentBase64.length <= 1024 * 1024
      && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(payload.contentBase64)
      && Buffer.from(payload.contentBase64, 'base64').toString('base64') === payload.contentBase64;
  }
  if (objectType === 'conversation') {
    const match = /^conversation\/(r-[A-Za-z0-9-]{1,100})\/([a-f0-9]{64})$/u.exec(objectId);
    if (!match || payload.kind !== 'transcript-record' || !payload.record || typeof payload.record !== 'object') return false;
    const record = payload.record;
    return record.run === match[1] && ['item', 'boundary'].includes(record.kind)
      && createHash('sha256').update(JSON.stringify(record)).digest('hex') === match[2];
  }
  if (objectType === 'shared-config' && objectId === 'shared-config') {
    return Object.keys(payload).every(key => ['displayName', 'companion'].includes(key))
      && (!Object.hasOwn(payload, 'displayName') || typeof payload.displayName === 'string' && payload.displayName.length <= 120)
      && (!Object.hasOwn(payload, 'companion') || payload.companion && typeof payload.companion === 'object'
        && !Array.isArray(payload.companion) && Object.keys(payload.companion).every(key => ['language', 'contextRing'].includes(key))
        && (!Object.hasOwn(payload.companion, 'language') || typeof payload.companion.language === 'string')
        && (!Object.hasOwn(payload.companion, 'contextRing') || typeof payload.companion.contextRing === 'boolean'));
  }
  if (objectType === 'extension-data') {
    let name, path;
    try { ({ name, path } = parseSharedExtensionObjectId(objectId)); if (classifyExtensionPath(`${name}/${path}`) !== 'shared') return false; }
    catch { return false; }
    if (payload.kind === 'resource-group') return validResourceGroup(objectId, payload);
    if (payload?.kind === 'deleted') return payload.path === path && Object.keys(payload).every(key => ['kind', 'path', 'scopeId'].includes(key));
    if (payload.kind === 'file-reference') return payload.path === path && payload.formatVersion === 2
      && /^[a-f0-9]{64}$/u.test(payload.scopeId ?? '') && path.startsWith(`scope-${payload.scopeId}/`)
      && /^[a-f0-9]{64}$/u.test(payload.object?.sha256 ?? '') && Number.isSafeInteger(payload.object.bytes)
      && payload.object.bytes >= 0 && payload.object.bytes <= SYNC_V2_LIMITS.maxFileBytes;
    return payload?.kind === 'file' && payload.path === path && typeof payload.contentBase64 === 'string'
      && payload.contentBase64.length <= 1024 * 1024
      && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(payload.contentBase64)
      && Buffer.from(payload.contentBase64, 'base64').toString('base64') === payload.contentBase64;
  }
  return false;
}

async function jsonBody(req, limit = JSON_LIMIT) {
  if (!jsonContent(req)) throw Object.assign(new Error(), { status: 415 });
  let value;
  try { value = JSON.parse((await readBody(req, limit)).toString('utf8')); }
  catch (error) { if (error.status) throw error; throw Object.assign(new Error(), { status: 400 }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error(), { status: 400 });
  return value;
}

export function createSyncServer({ dataDir, bootstrapToken, encryptionKey, ownerEmail, ownerPasswordHash, coreServiceToken = null, maxArchiveBytes = SNAPSHOT_LIMITS.maxArchiveBytes, mailer = null, consoleDir = null, downloadsDir = null, extensionDir = null, backupDir = null, backupRemote = null, coreOrigin = null, coreDataDir = null, coreSyncIntervalMs = 30_000 }) {
  if ((ownerEmail && !ownerPasswordHash) || (!ownerEmail && ownerPasswordHash)) throw new Error('owner email and password hash must be configured together');
  if (!ownerEmail && !bootstrapToken) throw new Error('owner account is not configured');
  if (bootstrapToken && (typeof bootstrapToken !== 'string' || bootstrapToken.length < 24)) throw new Error('invalid bootstrap token');
  if (coreServiceToken !== null && (typeof coreServiceToken !== 'string' || coreServiceToken.length < 32 || coreServiceToken.length > 256)) throw new Error('invalid Core service token');
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) throw new Error('invalid encryption key');
  if (!Number.isSafeInteger(maxArchiveBytes) || maxArchiveBytes < 1 || maxArchiveBytes > SNAPSHOT_LIMITS.maxArchiveBytes) {
    throw new Error('invalid archive limit');
  }
  const expectedBootstrap = bootstrapToken ? createHash('sha256').update(bootstrapToken).digest() : null;
  const expectedCoreServiceToken = coreServiceToken ? createHash('sha256').update(coreServiceToken).digest() : null;
  const consoleRoot = consoleDir ? resolve(consoleDir) : null;
  const downloadsRoot = downloadsDir ? resolve(downloadsDir) : null;
  const core = coreOrigin ? new URL(coreOrigin) : null;
  if (core && !['http:', 'https:'].includes(core.protocol)) throw new Error('invalid Core origin');
  const store = new SyncStore({ dataDir, encryptionKey, ownerEmail, ownerPasswordHash });
  const snapshotUploads = createSnapshotUploadStore({ dataDir, db: store.db });
  snapshotUploads.cleanup();
  const batches = createBatchRepository({ db: store.db });
  const backupKeyId = createHash('sha256').update(encryptionKey).digest('hex').slice(0, 16);
  const backupRoots = {
    ...(coreDataDir ? { 'core-data': resolve(coreDataDir) } : {}),
    ...(extensionDir ? { 'shared-extensions': resolve(extensionDir) } : {}),
    ...(downloadsDir ? { downloads: resolve(downloadsDir) } : {}),
  };
  const backupStore = createBackupStore({ dataDir, backupRoot: backupDir ?? join(dataDir, 'backups'), keyId: backupKeyId, encryptionKey,
    extraSources: backupRoots, restoreTargets: backupRoots });
  const backupRemoteAdapter = backupRemote ? createS3BackupRemote({ ...backupRemote, backups: backupStore }) : null;
  const backupScheduler = createBackupScheduler({
    store: {
      settings: () => store.backupSettings(),
      checkpoint: () => store.checkpoint(),
      createJob: job => store.createBackupJob(job),
      finishJob: (id, result) => store.finishBackupJob(id, result),
      dueRetries: now => store.dueBackupRetries(now),
      updateNextRun: value => store.updateBackupNextRun(value),
      recordBackup: record => store.recordBackup(record),
      setRemoteError: (id, error) => store.setBackupRemoteError(id, error),
      removeBackup: id => store.removeBackup(id),
    },
    backups: backupStore,
    remote: backupRemoteAdapter,
  });
  const initialBackupSettings = store.backupSettings();
  if (initialBackupSettings.enabled && !initialBackupSettings.nextRunAt) {
    store.updateBackupNextRun(nextBackupTime(Date.now(), initialBackupSettings.timezone, initialBackupSettings.hour, initialBackupSettings.minute));
  }
  backupScheduler.start();
  const monitoring = createMonitoring({ read: () => {
    let disk = {};
    try { const fs = statfsSync(dataDir); disk = { freeBytes: Number(fs.bavail) * Number(fs.bsize), totalBytes: Number(fs.blocks) * Number(fs.bsize) }; } catch { /* status remains available without filesystem metrics */ }
    const jobs = store.listBackupJobs();
    return { disk, backups: { latestAgeMs: store.listBackups().at(-1)?.createdAt ? Date.now() - Date.parse(store.listBackups().at(-1).createdAt) : null }, jobs: { failed: jobs.filter(job => job.status === 'failed').length }, remote: { authorizationErrors: 0 } };
  } });
  const extensions = createExtensionRepository({ store, extensionDir: extensionDir ? resolve(extensionDir) : undefined });
  const fileObjects = createFileObjectRepository({ store });
  const extensionReceipts = createExtensionReceipts({ store, fileObjects });
  fileObjects.expireUploads();
  const fileUploadExpiryTimer = setInterval(() => {
    try { fileObjects.expireUploads(); } catch (error) { console.error('file upload cleanup failed', { code: error.code ?? 'internal' }); }
  }, 60_000);
  fileUploadExpiryTimer.unref();
  const remoteAgent = createRemoteAgent({ store });
  const coreSources = coreDataDir ? createSyncSourceAdapter({ homeDir: resolve(coreDataDir, 'home'), extensionsDir: resolve(coreDataDir, 'extensions') }) : null;
  const coreAccount = ownerEmail ? store.ownerAccount(ownerEmail) : null;
  const coreDevice = coreAccount && coreSources ? store.createCoreDevice(coreAccount.id) : null;
  store.db.exec('CREATE TABLE IF NOT EXISTS extension_core_state (account_id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  const groupState = {
    read: () => coreAccount ? JSON.parse(store.db.prepare('SELECT state FROM extension_core_state WHERE account_id=?').get(coreAccount.id)?.state ?? '{"version":1,"groups":{}}') : null,
    write: value => store.db.prepare('INSERT INTO extension_core_state(account_id,state) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET state=excluded.state').run(coreAccount.id, JSON.stringify(value)),
  };
  const coreBridge = core && coreServiceToken && coreAccount && coreDevice ? createExtensionBridge({ coreOrigin: core.origin, serviceToken: coreServiceToken,
    repository: { ...extensionReceipts, pending: () => extensionReceipts.pending().filter(item => item.targetId === coreDevice.id),
      record: value => {
        const receipt = extensionReceipts.record(value);
        if (value.status === 'applied' && value.change?.payload.kind === 'resource-group') {
          const state = groupState.read(); state.groups[value.objectId] = { scopeId: value.change.payload.scopeId, group: value.change.payload }; groupState.write(state);
        }
        return receipt;
      } } }) : null;
  const coreGroupAdapter = coreBridge ? createCoreExtensionAdapters({ coreOrigin: core.origin, serviceToken: coreServiceToken, stateStore: groupState,
    scopeStore: { read: () => ({ scopes: store.db.prepare(`SELECT DISTINCT scope_id AS scopeId, name AS extensionName
      FROM extension_data_scope_grants WHERE account_id=? AND name='cortico-world-meme-manager'`).all(coreAccount.id)
      .map(item => ({ ...item, rootKind: 'deployment-data', relativeRoot: 'meme-manager', state: 'approved', scanComplete: true })) }) } }) : null;
  async function syncCoreExtensionData() {
    if (!coreBridge) return;
    // Capture local edits before applying newer accepted data so version checks retain conflicts.
    for (const record of await coreGroupAdapter.capture()) {
      const payload = record.payload; const entries = [];
      for (const entry of payload.entries) {
        const bytes = Buffer.from(entry.contentBase64, 'base64');
        const imported = fileObjects.importObject({ accountId: coreAccount.id, deviceId: coreDevice.id, scopeId: payload.scopeId, bytes });
        if (imported.sha256 !== entry.sha256 || imported.bytes !== entry.bytes) throw new Error('object_integrity_failed');
        entries.push({ path: entry.path, ...imported });
      }
      const next = { ...payload, entries }; const payloadDigest = createHash('sha256').update(JSON.stringify(next)).digest('hex');
      const head = store.accountObjectHead(coreAccount.id, record.objectId);
      const previous = head ? extensionReceipts.changeFor({ accountId: coreAccount.id, objectId: record.objectId, version: head.version }) : null;
      if (previous?.payload.version === next.version && previous.payload.deleted === next.deleted) continue;
      const baseVersion = previous && previous.payload.version === next.baseVersion ? head.version : null;
      store.appendChange({ device: { ...coreDevice, accountId: coreAccount.id }, operationId: `core-group-${payloadDigest}`, objectId: record.objectId,
        objectType: 'extension-data', baseVersion, payload: next, payloadDigest });
    }
    let after = 0;
    while (true) {
      const page = store.listAccountChanges({ device: { ...coreDevice, accountId: coreAccount.id }, after, limit: 500 });
      for (const change of page.changes) if (!change.conflict && change.deviceId !== coreDevice.id && change.objectType === 'extension-data'
        && store.accountObjectHead(coreAccount.id, change.objectId)?.version === change.version) {
        await coreBridge.receive({ accountId: coreAccount.id, targetId: coreDevice.id, change });
      }
      if (!page.hasMore) break;
      after = page.cursor;
    }
    await coreBridge.retryPending();
  }
  let coreSyncActive = false;
  const syncCoreChanges = async () => {
    if (!coreSources || !coreAccount || !coreDevice || coreSyncActive) return;
    coreSyncActive = true;
    try {
      for (const source of coreSources.scan()) {
        const payloadDigest = createHash('sha256').update(JSON.stringify(source.payload)).digest('hex');
        const head = store.accountObjectHead(coreAccount.id, source.objectId);
        if (head) {
          const latest = store.listAccountChanges({ device: { accountId: coreAccount.id, id: coreDevice.id }, after: head.sequence - 1, limit: 1 }).changes[0];
          if (latest?.payloadDigest === payloadDigest) continue;
        }
        const operationId = createHash('sha256').update(`${source.objectId}:${head?.version ?? 0}:${payloadDigest}`).digest('hex');
        store.appendChange({ device: { ...coreDevice, accountId: coreAccount.id }, operationId, objectId: source.objectId,
          objectType: source.objectType, baseVersion: head?.version ?? null, payload: source.payload, payloadDigest });
      }
      await syncCoreExtensionData();
    } catch (error) {
      console.error('sync Core changes failed', {
        code: error?.code ?? 'core_sync_failed',
        stack: error?.stack,
      });
    }
    finally { coreSyncActive = false; }
  };
  if (coreSyncIntervalMs !== 0 && (!Number.isSafeInteger(coreSyncIntervalMs) || coreSyncIntervalMs < 10)) throw new Error('invalid Core sync interval');
  const sendingNotifications = new Set();
  const sendDueNotifications = async () => {
    if (!mailer) return;
    for (const item of store.dueNotifications()) {
      if (sendingNotifications.has(item.conflictId)) continue;
      const conflict = store.notificationConflict(item.conflictId);
      if (!conflict || conflict.resolvedAt) continue;
      sendingNotifications.add(item.conflictId);
      try {
        await mailer({ notificationId: item.conflictId, conflict });
        store.markNotificationSent(item.conflictId);
      } catch (error) {
        store.markNotificationFailed(item.conflictId, item.attempts + 1, error);
        console.error('sync notification failed', error?.code ?? 'smtp_failure');
      } finally { sendingNotifications.delete(item.conflictId); }
    }
  };
  const sendDueChangeConflictNotifications = async () => {
    if (!mailer) return;
    for (const item of store.dueChangeConflictNotifications()) {
      if (sendingNotifications.has(`change:${item.conflictId}`)) continue;
      const conflict = store.changeConflictNotification(item.conflictId);
      if (!conflict) continue;
      sendingNotifications.add(`change:${item.conflictId}`);
      try {
        await mailer({ notificationId: item.conflictId, conflict });
        store.markChangeConflictNotificationSent(item.conflictId);
      } catch (error) {
        store.markChangeConflictNotificationFailed(item.conflictId, item.attempts + 1, error);
        console.error('sync change notification failed', error?.code ?? 'smtp_failure');
      } finally { sendingNotifications.delete(`change:${item.conflictId}`); }
    }
  };
  const notificationTimer = setInterval(() => { void sendDueNotifications(); void sendDueChangeConflictNotifications(); }, 15_000);
  notificationTimer.unref();
  const snapshotUploadCleanupTimer = setInterval(() => snapshotUploads.cleanup(), 15 * 60_000);
  snapshotUploadCleanupTimer.unref();
  const sessions = new Map();
  const loginAttempts = new Map();
  const pairingAttempts = new Map();
  const parseCookies = req => Object.fromEntries(String(req.headers.cookie ?? '').split(';').map(part => {
    const split = part.trim().indexOf('=');
    return split < 0 ? ['', ''] : [part.trim().slice(0, split), part.trim().slice(split + 1)];
  }).filter(([name]) => name));
  const sessionFor = req => {
    const id = parseCookies(req).coopanion_sync_session;
    const saved = id && store.session(id);
    if (saved) return { id, ...saved, csrfToken: parseCookies(req).coopanion_sync_csrf };
    const session = id && sessions.get(id);
    if (session && session.expiresAt > Date.now()) return { id, ...session };
    if (id) sessions.delete(id);
    return null;
  };
  const validCsrf = (req, session) => {
    const provided = Buffer.from(String(req.headers['x-csrf-token'] ?? ''));
    if (provided.length < 32) return false;
    if (session.csrfHash) {
      const actual = createHash('sha256').update(provided).digest();
      const expectedHash = Buffer.from(session.csrfHash, 'hex');
      return actual.length === expectedHash.length && timingSafeEqual(actual, expectedHash);
    }
    const expected = Buffer.from(session.csrfToken);
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  };
  const admin = (req, res, mutate = false) => {
    const session = sessionFor(req);
    if (!session) { respond(res, 401, { error: 'unauthorized' }); return null; }
    if (mutate && !validCsrf(req, session)) { respond(res, 403, { error: 'csrf_required' }); return null; }
    return session;
  };
  const indexSnapshotEntries = revisionId => {
    if (store.revisionEntriesIndexed(revisionId)) return;
    const archiveFile = join(snapshotUploads.root, `${randomUUID()}.index`);
    const releaseTemporary = snapshotUploads.trackTemporary(archiveFile);
    try {
      const saved = store.readRevisionToFile(revisionId, archiveFile);
      if (!saved) return;
      const manifest = isStreamSnapshotFile(archiveFile)
        ? readSnapshotFileMetadata(archiveFile)
        : decodeSnapshot(readFileSync(archiveFile));
      store.indexRevisionEntries(revisionId, manifest);
    } finally {
      rmSync(archiveFile, { force: true });
      releaseTemporary();
    }
  };
  const streamTemporaryFile = (res, file, releaseTemporary, { digest, contentType }) => {
    const size = statSync(file).size;
    res.writeHead(200, { 'cache-control': 'no-store', 'content-type': contentType,
      'content-length': String(size), ...(digest ? { 'x-snapshot-sha256': digest } : {}) });
    const stream = createReadStream(file);
    const removeTemporary = () => {
      rmSync(file, { force: true });
      releaseTemporary?.();
    };
    stream.once('close', removeTemporary);
    stream.once('error', () => {
      if (!res.headersSent) respond(res, 500, { error: 'snapshot_read_failed' });
      else res.destroy();
    });
    res.once('close', () => stream.destroy());
    return stream.pipe(res);
  };
  const streamRevision = (res, revisionId) => {
    const archiveFile = join(snapshotUploads.root, `${randomUUID()}.download`);
    const releaseTemporary = snapshotUploads.trackTemporary(archiveFile);
    let saved;
    try { saved = store.readRevisionToFile(revisionId, archiveFile); }
    catch (error) { releaseTemporary(); throw error; }
    if (!saved) { releaseTemporary(); return false; }
    streamTemporaryFile(res, archiveFile, releaseTemporary,
      { digest: saved.revision.sha256, contentType: CONTENT_TYPE });
    return true;
  };
  const snapshotEntryForAccount = (accountId, revisionId, path) => {
    const revision = store.accountRevision(accountId, revisionId);
    if (!revision) return null;
    if (revision.formatVersion === 3) {
      const archiveFile = join(snapshotUploads.root, `${randomUUID()}.entry`);
      const releaseTemporary = snapshotUploads.trackTemporary(archiveFile);
      let saved;
      try { saved = store.readRevisionToFile(revisionId, archiveFile); }
      catch (error) { releaseTemporary(); throw error; }
      if (!saved) { releaseTemporary(); return null; }
      try {
        const manifest = readSnapshotFileMetadata(archiveFile);
        const entry = manifest.entries.find(candidate => candidate.path === path && candidate.kind === 'file');
        if (!entry) { rmSync(archiveFile, { force: true }); releaseTemporary(); return null; }
        const range = snapshotEntryRange(archiveFile, entry);
        const bytes = readSnapshotEntryBytes(archiveFile, entry);
        if (!bytes) return { revision, entry, bytes: null, text: null, archiveFile, range, releaseTemporary };
        rmSync(archiveFile, { force: true });
        releaseTemporary();
        const text = bytes.includes(0) ? null : (() => {
          try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
          catch { return null; }
        })();
        return { revision, entry, bytes, text };
      } catch (error) {
        rmSync(archiveFile, { force: true });
        releaseTemporary();
        throw error;
      }
    }
    const saved = store.readRevision(revisionId);
    if (!saved) return null;
    const manifest = decodeSnapshot(saved.archive);
    const entry = manifest.entries.find(candidate => candidate.path === path && candidate.kind === 'file');
    if (!entry) return null;
    const bytes = Buffer.from(entry.content, 'base64');
    const text = bytes.includes(0) ? null : (() => {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { return null; }
    })();
    return { revision, entry, bytes, text };
  };
  const batchItemForAccount = (accountId, reference, download = false) => {
    const item = batches.readItem({ accountId, batchId: reference.batchId, itemId: reference.itemId });
    if (!item) return { status: 404, error: 'batch_item_not_found' };
    if (!['memory', 'conversation', 'shared-config', 'extension-data'].includes(item.objectType)
      || !['uploaded', 'applied'].includes(item.status) || !Number.isSafeInteger(item.version) || item.version < 1) {
      return { status: 415, error: 'batch_item_content_unsupported' };
    }
    const payload = store.readBatchChangePayload(accountId, item);
    if (payload === null) return { status: 404, error: 'batch_item_not_found' };
    let content = payload;
    let bytes = Buffer.from(JSON.stringify(payload));
    if (['memory', 'extension-data'].includes(item.objectType)) {
      if (payload.kind === 'file-reference') {
        const info = fileObjects.objectInfo({ accountId, sha256: payload.object.sha256 });
        if (info.bytes !== payload.object.bytes) return { status: 404, error: 'file_reference_unavailable' };
        bytes = info.bytes ? fileObjects.readRange({ accountId, sha256: payload.object.sha256, start: 0, end: info.bytes - 1 }).bytes : Buffer.alloc(0);
      } else if (payload.kind !== 'file' || typeof payload.contentBase64 !== 'string') {
        return { status: 415, error: 'batch_item_content_unsupported' };
      } else bytes = Buffer.from(payload.contentBase64, 'base64');
      if (!download) {
        try {
          if (bytes.includes(0)) return { status: 415, error: 'binary_entry_requires_download' };
          const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          try { content = JSON.parse(text); } catch { content = text; }
        } catch { return { status: 415, error: 'binary_entry_requires_download' }; }
      }
    }
    return { content, bytes };
  };
  const batchHistoryPage = (accountId, url) => {
    const filters = Object.fromEntries(['cursor', 'deviceId', 'kind', 'status', 'objectType', 'direction', 'itemStatus', 'from', 'to', 'keyword']
      .map(key => [key, url.searchParams.get(key) || null]));
    const rawLimit = url.searchParams.get('limit') ?? '100';
    filters.limit = Number(rawLimit);
    if (!/^[1-9][0-9]*$/u.test(rawLimit) || filters.limit > 100
      || filters.deviceId && !DEVICE_ID.test(filters.deviceId)
      || filters.kind && !['incremental', 'snapshot-publish', 'snapshot-restore'].includes(filters.kind)
      || filters.status && !['running', 'success', 'partial', 'conflict', 'failed'].includes(filters.status)
      || filters.objectType && !['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot',
        'extension-package', 'extension-inventory', 'extension-scope'].includes(filters.objectType)
      || filters.direction && !['upload', 'download'].includes(filters.direction)
      || filters.itemStatus && !['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending'].includes(filters.itemStatus)
      || filters.from && !Number.isFinite(Date.parse(filters.from)) || filters.to && !Number.isFinite(Date.parse(filters.to))
      || filters.from && filters.to && Date.parse(filters.from) > Date.parse(filters.to)
      || filters.keyword && Buffer.byteLength(filters.keyword) > 200) {
      throw Object.assign(new Error('invalid_history_query'), { status: 400, code: 'invalid_history_query' });
    }
    return { protocolVersion: 2, ...batches.listBatches({ accountId, filters }) };
  };
  const coreServiceAuthorized = req => {
    if (!expectedCoreServiceToken) return false;
    const token = /^Bearer ([A-Za-z0-9._~-]{32,256})$/u.exec(String(req.headers.authorization ?? ''))?.[1];
    if (!token) return false;
    const actual = createHash('sha256').update(token).digest();
    return actual.length === expectedCoreServiceToken.length && timingSafeEqual(actual, expectedCoreServiceToken);
  };
  const server = createServer(async (req, res) => {
    const requestedId = String(req.headers['x-request-id'] ?? '');
    const requestId = REQUEST_ID.test(requestedId) ? requestedId : randomUUID();
    res.setHeader('x-request-id', requestId);
    const logFailure = (route, status, stage) => console.warn('sync request rejected', { requestId, route, status, stage });
    try {
      const url = new URL(req.url ?? '/', 'http://sync.local');
      const path = url.pathname;
      if (req.method === 'GET' && path === '/healthz') return respond(res, 200, { ok: true });
      if (path === '/api/v1/extension-applies' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const body = await jsonBody(req);
        if (Object.keys(body).some(key => !['objectId', 'version', 'status', 'reason'].includes(key))
          || typeof body.objectId !== 'string' || Buffer.byteLength(body.objectId) > SYNC_V2_LIMITS.objectIdBytes
          || !Number.isSafeInteger(body.version) || body.version < 1) return respond(res, 400, { error: 'invalid_apply_receipt' });
        try { return respond(res, 200, extensionReceipts.record({ ...body, accountId: device.accountId, targetId: device.id })); }
        catch (error) { if (error.status) return respond(res, error.status, { error: error.code }); throw error; }
      }
      if (req.method === 'GET' && ['/api/v1/history', '/api/v1/auth/data/history'].includes(path)
        && url.searchParams.get('protocolVersion') === '2') {
        const accountRead = path.startsWith('/api/v1/auth/');
        const identity = accountRead ? admin(req, res) : store.authenticateDevice(bearer(req) ?? '');
        if (!identity) { if (!accountRead) respond(res, 401, { error: 'unauthorized' }); return; }
        try { return respond(res, 200, batchHistoryPage(identity.accountId, url)); }
        catch (error) { if (error.status === 400) return respond(res, 400, { error: error.code }); throw error; }
      }
      const fileRoute = /^\/api\/v1\/(auth\/data\/)?file-objects(?:\/(uploads)(?:\/([0-9a-f-]{36})(?:\/(complete|chunks\/([0-9]+)))?)?|\/([a-f0-9]{64}))$/u.exec(path);
      if (fileRoute) {
        const accountRead = Boolean(fileRoute[1]);
        const identity = accountRead ? admin(req, res) : store.authenticateDevice(bearer(req) ?? '');
        if (!identity?.accountId) { if (!accountRead) respond(res, 401, { error: 'unauthorized' }); return; }
        if (accountRead && (req.method !== 'GET' || !fileRoute[6])) return respond(res, 405, { error: 'method_not_allowed' });
        try {
          if (fileRoute[2] && !fileRoute[3] && req.method === 'POST') {
            const body = await jsonBody(req);
            if (Object.keys(body).some(key => !['scopeId', 'sha256', 'bytes'].includes(key))) return respond(res, 400, { error: 'invalid_file_upload' });
            const result = fileObjects.beginUpload({ device: identity, ...body });
            return respond(res, result.duplicate ? 200 : 201, result);
          }
          if (fileRoute[3]) {
            const input = { device: identity, uploadId: fileRoute[3] };
            if (!fileRoute[4] && req.method === 'GET') return respond(res, 200, fileObjects.uploadStatus(input));
            if (fileRoute[4] === 'complete' && req.method === 'POST') return respond(res, 200, fileObjects.completeUpload(input));
            if (fileRoute[5] !== undefined && req.method === 'PUT') {
              if (String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== 'application/octet-stream') return respond(res, 415, { error: 'unsupported_media_type' });
              const bytes = await readBody(req, SYNC_V2_LIMITS.chunkBytes);
              return respond(res, 200, fileObjects.writeChunk({ ...input, index: Number(fileRoute[5]), sha256: req.headers['x-chunk-sha256'], bytes }));
            }
          }
          if (fileRoute[6] && req.method === 'GET') {
            const sha256 = fileRoute[6]; const accountId = identity.accountId;
            const total = fileObjects.objectInfo({ accountId, sha256 }).bytes; const requestedRange = req.headers.range;
            let start = 0; let end = total - 1;
            if (requestedRange !== undefined) {
              const range = /^bytes=([0-9]*)-([0-9]*)$/u.exec(requestedRange);
              if (!range || !total || !range[1] && !range[2]) return respond(res, 416, { error: 'file_range_invalid' }, { 'content-range': `bytes */${total}` });
              if (range[1]) { start = Number(range[1]); end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1; }
              else { const count = Number(range[2]); if (!Number.isSafeInteger(count) || count < 1) return respond(res, 416, { error: 'file_range_invalid' }, { 'content-range': `bytes */${total}` }); start = Math.max(0, total - count); }
              if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= total || end < start) return respond(res, 416, { error: 'file_range_invalid' }, { 'content-range': `bytes */${total}` });
            }
            const first = total ? fileObjects.readRange({ accountId, sha256, start, end: Math.min(end, start + SYNC_V2_LIMITS.chunkBytes - 1) }).bytes : Buffer.alloc(0);
            res.writeHead(requestedRange === undefined ? 200 : 206, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream',
              'content-length': String(Math.max(0, end - start + 1)), 'accept-ranges': 'bytes', 'x-file-sha256': sha256, etag: `"${sha256}"`,
              ...(requestedRange === undefined ? {} : { 'content-range': `bytes ${start}-${end}/${total}` }) });
            async function* chunks() {
              yield first;
              for (let offset = start + first.length; offset <= end; offset += SYNC_V2_LIMITS.chunkBytes) {
                yield fileObjects.readRange({ accountId, sha256, start: offset, end: Math.min(end, offset + SYNC_V2_LIMITS.chunkBytes - 1) }).bytes;
              }
            }
            await pipeline(Readable.from(chunks()), res);
            return;
          }
          return respond(res, 405, { error: 'method_not_allowed' });
        } catch (error) {
          if (error.status && !res.headersSent) return respond(res, error.status, { error: error.code ?? 'invalid_request' });
          throw error;
        }
      }
      const batchRoute = /^\/api\/v1\/(auth\/data\/)?batches(?:\/([0-9a-f-]{36})\/(items|finish|pages\/([0-9]+)))?$/u.exec(path);
      if (path === '/api/v1/capabilities' || batchRoute) {
        const accountRead = Boolean(batchRoute?.[1]);
        const identity = accountRead ? admin(req, res) : store.authenticateDevice(bearer(req) ?? '');
        if (!identity) { if (!accountRead) respond(res, 401, { error: 'unauthorized' }); return; }
        if (accountRead && req.method !== 'GET') return respond(res, 405, { error: 'method_not_allowed' });
        if (path === '/api/v1/capabilities') return req.method === 'GET'
          ? respond(res, 200, { batches: 2, inventory: 2, scopes: 2, fileObjects: 1, limits: { ...SYNC_V2_LIMITS, batchPageItems: SYNC_V2_LIMITS.batchPageItems,
            batchMaxItems: SYNC_V2_LIMITS.batchMaxItems, batchPageBytes: SYNC_V2_LIMITS.batchPageBytes } })
          : respond(res, 405, { error: 'method_not_allowed' });
        const input = { accountId: identity.accountId, deviceId: identity.id, batchId: batchRoute[2] };
        try {
          if (req.method === 'GET') {
            const rawLimit = url.searchParams.get('limit') ?? '100';
            const limit = Number(rawLimit);
            if (!/^[1-9][0-9]*$/u.test(rawLimit) || limit > SYNC_V2_LIMITS.batchPageItems) return respond(res, 400, { error: 'invalid_batch_query' });
            const cursor = url.searchParams.get('cursor');
            if (batchRoute[3] === 'items') return respond(res, 200, batches.listItems({ ...input, cursor, limit }));
            if (!batchRoute[2]) return respond(res, 200, batches.listBatches({ ...input,
              filters: { cursor, limit, deviceId: url.searchParams.get('deviceId') } }));
            return respond(res, 405, { error: 'method_not_allowed' });
          }
          if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
          let body;
          try { body = JSON.parse((await readBody(req, batchRoute[4] ? SYNC_V2_LIMITS.batchPageBytes : JSON_LIMIT)).toString('utf8')); }
          catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_batch_request' }); }
          if (!batchRoute[2] && req.method === 'POST') {
            if (!validateBatchStart(body)) return respond(res, 400, { error: 'invalid_batch_start' });
            const result = batches.begin({ ...input, batch: body });
            return respond(res, result.duplicate ? 200 : 201, result);
          }
          if (batchRoute[4] && req.method === 'PUT') {
            const page = Number(batchRoute[4]);
            if (!Number.isSafeInteger(page) || page < 0 || page >= Math.ceil(SYNC_V2_LIMITS.batchMaxItems / SYNC_V2_LIMITS.batchPageItems)
              || !validateBatchPage(body)) return respond(res, 400, { error: 'invalid_batch_page' });
            return respond(res, 200, batches.putPage({ ...input, page, ...body }));
          }
          if (batchRoute[3] === 'finish' && req.method === 'POST') {
            if (!validateBatchFinish(body)) return respond(res, 400, { error: 'invalid_batch_finish' });
            return respond(res, 200, batches.finish({ ...input, ...body }));
          }
          return respond(res, 405, { error: 'method_not_allowed' });
        } catch (error) {
          if (error.code && [400, 404, 409].includes(error.status)) return respond(res, error.status, { error: error.code });
          throw error;
        }
      }
      if (req.method === 'GET' && path === '/favicon.ico') return respond(res, 204);
      if (req.method === 'GET' && path === '/api/v1/downloads/windows-x64') {
        if (!admin(req, res)) return;
        if (!downloadsRoot) return respond(res, 200, { available: false });
        try {
          const manifest = JSON.parse(readFileSync(join(downloadsRoot, 'manifest.json'), 'utf8'));
          const version = typeof manifest.version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(manifest.version) ? manifest.version : null;
          const expectedName = version ? `Coopanion-Setup-${version}.exe` : null;
          if (!expectedName || manifest.arch !== 'x64' || manifest.fileName !== expectedName || !/^[a-f0-9]{64}$/u.test(manifest.sha256)
            || !/^[0-9a-f]{7,64}$/iu.test(manifest.buildCommit ?? '') || !Number.isFinite(Date.parse(manifest.createdAt))
            || !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 1) return respond(res, 200, { available: false });
          const file = join(downloadsRoot, expectedName);
          if (statSync(file).size !== manifest.bytes) return respond(res, 200, { available: false });
          return respond(res, 200, { available: true, version, bytes: manifest.bytes, sha256: manifest.sha256,
            arch: 'x64', fileName: expectedName, buildCommit: manifest.buildCommit, createdAt: manifest.createdAt,
            url: '/downloads/windows-x64' });
        } catch { return respond(res, 200, { available: false }); }
      }
      if (['GET', 'HEAD'].includes(req.method ?? '') && path === '/downloads/windows-x64') {
        if (!admin(req, res)) return;
        if (!downloadsRoot) return respond(res, 404, { error: 'download_not_found' });
        try {
          const manifest = JSON.parse(readFileSync(join(downloadsRoot, 'manifest.json'), 'utf8'));
          const version = typeof manifest.version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(manifest.version) ? manifest.version : null;
          const expectedName = version ? `Coopanion-Setup-${version}.exe` : null;
          if (!expectedName || manifest.arch !== 'x64' || manifest.fileName !== expectedName || !/^[a-f0-9]{64}$/u.test(manifest.sha256)
            || !/^[0-9a-f]{7,64}$/iu.test(manifest.buildCommit ?? '') || !Number.isFinite(Date.parse(manifest.createdAt))
            || !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 1) return respond(res, 404, { error: 'download_not_found' });
          const file = join(downloadsRoot, expectedName);
          const stat = statSync(file);
          if (!stat.isFile() || stat.size !== manifest.bytes) return respond(res, 404, { error: 'download_not_found' });
          res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/vnd.microsoft.portable-executable',
            'content-length': String(stat.size), 'content-disposition': `attachment; filename="${expectedName}"`,
            'x-content-type-options': 'nosniff', 'x-coopanion-sha256': manifest.sha256 });
          if (req.method === 'HEAD') return res.end();
          const stream = createReadStream(file);
          stream.on('error', () => res.destroy());
          return stream.pipe(res);
        } catch { return respond(res, 404, { error: 'download_not_found' }); }
      }
      if (path === '/api/v1/extensions' && req.method === 'GET') {
        const session = sessionFor(req);
        if (session) return respond(res, 200, { extensions: extensions.list(session.accountId) });
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device) return respond(res, 401, { error: 'unauthorized' });
        return respond(res, 200, { extensions: extensions.list(device.accountId, device.id) });
      }
      if (path === '/api/v1/extensions/inventory' && req.method === 'GET') {
        const session = sessionFor(req);
        if (!session) return respond(res, 401, { error: 'unauthorized' });
        return respond(res, 200, { extensions: extensions.listInventory(session.accountId) });
      }
      if (path === '/api/v1/extensions/installations' && req.method === 'PUT') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const body = await jsonBody(req);
        if (!Array.isArray(body.installations) || body.installations.length > 1000) return respond(res, 400, { error: 'invalid_extension_installations' });
        const validName = /^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u;
        const validVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;
        if (body.installations.some(item => !item || typeof item !== 'object' || Array.isArray(item)
          || typeof item.name !== 'string' || !validName.test(item.name)
          || typeof item.version !== 'string' || !validVersion.test(item.version)
          || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(item.sha256)
          || Object.keys(item).some(key => !['name', 'version', 'sha256'].includes(key)))) return respond(res, 400, { error: 'invalid_extension_installations' });
        const result = extensions.reportInstallations({ accountId: device.accountId, deviceId: device.id, installations: body.installations });
        if (result.kind === 'package-not-found') return respond(res, 409, { error: 'extension_package_unavailable' });
        if (result.kind === 'duplicate-name') return respond(res, 400, { error: 'duplicate_extension_installation' });
        if (result.kind === 'device-not-found') return respond(res, 401, { error: 'unauthorized' });
        return respond(res, 200, { reportedAt: result.reportedAt });
      }
      if (path === '/api/v1/extensions/scopes' && req.method === 'GET') {
        const session = sessionFor(req);
        const device = session ? null : store.authenticateDevice(bearer(req) ?? '');
        if (!session && !device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        return respond(res, 200, { scopes: extensions.listDataScopes(session?.accountId ?? device.accountId, device?.id ?? null) });
      }
      if (path === '/api/v1/extensions/scopes' && req.method === 'PUT') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const body = await jsonBody(req, 1024 * 1024);
        if (Object.keys(body).some(key => key !== 'scopes')) return respond(res, 400, { error: 'invalid_extension_scopes' });
        const result = extensions.reportDataScopes({ accountId: device.accountId, deviceId: device.id, scopes: body.scopes });
        if (result.kind === 'invalid-scopes') return respond(res, 400, { error: 'invalid_extension_scopes' });
        if (result.kind === 'device-not-found') return respond(res, 401, { error: 'unauthorized' });
        if (result.kind === 'package-not-installed') return respond(res, 409, { error: 'extension_package_not_installed' });
        return respond(res, 200, result);
      }
      if (path === '/api/v1/extensions/inventory' && req.method === 'PUT') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const body = await jsonBody(req, 1024 * 1024);
        const validName = /^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u;
        if (Object.keys(body).some(key => !['protocolVersion', 'generation', 'extensions'].includes(key))
          || body.protocolVersion !== 2 || !Number.isSafeInteger(body.generation) || body.generation < 1
          || !Array.isArray(body.extensions) || body.extensions.length > 1000) return respond(res, 400, { error: 'invalid_extension_inventory' });
        const seen = new Set();
        const valid = body.extensions.every(item => {
          const keys = ['name', 'version', 'kind', 'source', 'worldIds', 'platforms', 'installedState', 'runningVersion', 'reason'];
          if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== keys.length || Object.keys(item).some(key => !keys.includes(key))
            || typeof item.name !== 'string' || !validName.test(item.name) || seen.has(item.name)
            || ![null, undefined].includes(item.version) && (typeof item.version !== 'string' || item.version.length > 128)
            || ![null, undefined, 'world', 'provider', 'bot'].includes(item.kind)
            || !['bundled', 'installed'].includes(item.source)
            || !Array.isArray(item.worldIds) || item.worldIds.length > 100 || !item.worldIds.every(id => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/u.test(id))
            || !Array.isArray(item.platforms) || item.platforms.length > 32 || !item.platforms.every(platform => typeof platform === 'string' && /^!?[a-z0-9_-]{1,32}$/u.test(platform))
            || !['installed', 'failed', 'pending-install', 'pending-uninstall'].includes(item.installedState)
            || ![null, undefined].includes(item.runningVersion) && (typeof item.runningVersion !== 'string' || item.runningVersion.length > 128)
            || ![null, undefined].includes(item.reason) && !/^[a-z0-9_-]{1,80}$/u.test(item.reason)) return false;
          if (item.version === null && item.installedState !== 'pending-uninstall' && item.installedState !== 'failed') return false;
          if (item.installedState === 'pending-uninstall' && (item.version !== null || typeof item.runningVersion !== 'string')) return false;
          seen.add(item.name); return true;
        });
        if (!valid) return respond(res, 400, { error: 'invalid_extension_inventory' });
        const result = extensions.reportInventory({ accountId: device.accountId, deviceId: device.id,
          report: { generation: body.generation, extensions: body.extensions } });
        if (result.kind === 'stale') return respond(res, 409, { error: 'inventory_generation_stale' });
        if (result.kind === 'reused') return respond(res, 409, { error: 'inventory_generation_reused' });
        if (result.kind === 'device-not-found') return respond(res, 401, { error: 'unauthorized' });
        return respond(res, 200, { generation: result.generation, reportedAt: result.reportedAt, duplicate: !!result.duplicate });
      }
      if (path === '/api/v1/internal/extensions' && req.method === 'GET') {
        if (!coreServiceAuthorized(req)) return respond(res, 401, { error: 'unauthorized' });
        if (!coreAccount) return respond(res, 503, { error: 'owner_account_unavailable' });
        return respond(res, 200, { extensions: extensions.list(coreAccount.id), host: 'server' });
      }
      if (path === '/api/v1/remote/requests' && req.method === 'POST') {
        const session = admin(req, res, true);
        if (!session) return;
        const body = await jsonBody(req);
        if (typeof body.targetDeviceId !== 'string') return respond(res, 400, { error: 'invalid_remote_target' });
        let request;
        try { request = parseRemoteRequest(body.request); } catch (error) { return respond(res, 400, { error: error.message }); }
        const result = remoteAgent.createRequest({ accountId: session.accountId, targetDeviceId: body.targetDeviceId, request });
        if (result.kind === 'device-not-found') return respond(res, 404, { error: 'device_not_found' });
        return respond(res, result.kind === 'duplicate' ? 200 : 201, result);
      }
      if (path === '/api/v1/remote/device/requests' && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        return respond(res, 200, { requests: remoteAgent.deviceRequests({ accountId: device.accountId, deviceId: device.id }) });
      }
      if (path === '/api/v1/remote/devices' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        return respond(res, 200, { devices: remoteAgent.devices({ accountId: session.accountId }) });
      }
      if (path === '/api/v1/remote/audit' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        return respond(res, 200, { events: remoteAgent.listAudit({ accountId: session.accountId }) });
      }
      const remoteRequestPath = /^\/api\/v1\/remote\/requests\/([A-Za-z0-9._:-]{8,128})$/u.exec(path);
      if (remoteRequestPath && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        const request = remoteAgent.readRequest(session.accountId, remoteRequestPath[1]);
        return request ? respond(res, 200, { request }) : respond(res, 404, { error: 'remote_request_not_found' });
      }
      if (remoteRequestPath && req.method === 'POST') {
        const session = sessionFor(req);
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!session && !device) return respond(res, 401, { error: 'unauthorized' });
        if (session && !validCsrf(req, session)) return respond(res, 403, { error: 'csrf_required' });
        const body = await jsonBody(req);
        if (session) {
          const request = remoteAgent.readRequest(session.accountId, remoteRequestPath[1]);
          if (!request || request.status !== 'pending') return respond(res, 409, { error: 'remote_request_closed' });
          if (body.action !== 'cancel') return respond(res, 400, { error: 'invalid_remote_action' });
          return respond(res, remoteAgent.cancel({ accountId: session.accountId, requestId: remoteRequestPath[1] }) ? 200 : 409, { cancelled: true });
        }
        if (!body.decision) return respond(res, 400, { error: 'invalid_remote_decision' });
        const result = remoteAgent.respond({ accountId: device.accountId, deviceId: device.id, requestId: remoteRequestPath[1], decision: body.decision });
        if (result.kind === 'forbidden') return respond(res, 403, { error: 'remote_request_forbidden' });
        return respond(res, result.kind === 'granted' ? 200 : 409, result);
      }
      if (path === '/api/v1/remote/grants' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        return respond(res, 200, { grants: remoteAgent.activeGrants({ accountId: session.accountId }) });
      }
      const remoteGrantPath = /^\/api\/v1\/remote\/grants\/([0-9a-f-]{36})$/iu.exec(path);
      if (remoteGrantPath && req.method === 'DELETE') {
        const session = admin(req, res, true);
        if (!session) return;
        const revoked = remoteAgent.revoke({ accountId: session.accountId, grantId: remoteGrantPath[1] });
        return respond(res, revoked ? 200 : 404, revoked ? { revoked: true } : { error: 'remote_grant_not_found' });
      }
      if (path === '/api/v1/extensions/packages' && req.method === 'POST') {
        const session = sessionFor(req);
        if (session) return respond(res, 403, { error: 'extension_mutation_unavailable' });
        const device = session ? null : store.authenticateDevice(bearer(req) ?? '');
        if (!session && !device) return respond(res, 401, { error: 'unauthorized' });
        if (session && !validCsrf(req, session)) return respond(res, 403, { error: 'csrf_required' });
        const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
        if (contentType !== 'application/zip' && contentType !== 'application/octet-stream') return respond(res, 415, { error: 'unsupported_media_type' });
        const name = String(req.headers['x-extension-name'] ?? '');
        const version = String(req.headers['x-extension-version'] ?? '');
        const source = String(req.headers['x-extension-source'] ?? 'upload');
        const idempotencyKey = String(req.headers['idempotency-key'] ?? '');
        if (!/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)
          || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version)
          || !['upload', 'market', 'import'].includes(source) || !/^[A-Za-z0-9._:-]{8,128}$/u.test(idempotencyKey)) return respond(res, 400, { error: 'invalid_extension_metadata' });
        const archive = await readBody(req, 256 * 1024 * 1024);
        try {
          const result = extensions.publish({ accountId: session?.accountId ?? device.accountId, name, version, source, archive, idempotencyKey });
          return respond(res, result.duplicate ? 200 : 201, result);
        } catch (error) {
          if (error?.code === 'invalid_extension_package' || error?.code === 'extension_identity_mismatch') return respond(res, 400, { error: error.code });
          if (error?.code === 'extension_version_conflict') return respond(res, 409, { error: error.code });
          throw error;
        }
      }
      const extensionVersion = /^\/api\/v1\/extensions\/((?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127})\/([^/]+)$/u.exec(path);
      if (extensionVersion && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const packageFile = extensions.readPackage(device.accountId, extensionVersion[1], extensionVersion[2]);
        if (!packageFile) return respond(res, 404, { error: 'extension_not_found' });
        res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/zip', 'content-length': String(packageFile.bytes),
          'content-disposition': `attachment; filename="${extensionVersion[1].replace(/[^A-Za-z0-9._-]/gu, '_')}-${extensionVersion[2]}.zip"`,
          'x-extension-sha256': packageFile.sha256, 'x-content-type-options': 'nosniff' });
        return res.end(packageFile.archive);
      }
      const extensionPolicy = /^\/api\/v1\/extensions\/((?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127})\/devices\/([0-9a-f-]{36})$/iu.exec(path);
      if (extensionPolicy && req.method === 'PUT') {
        const session = admin(req, res, true);
        if (!session) return;
        return respond(res, 403, { error: 'extension_mutation_unavailable' });
      }
      const extensionWithdraw = /^\/api\/v1\/extensions\/((?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127})\/([^/]+)\/withdraw$/u.exec(path);
      if (extensionWithdraw && req.method === 'POST') {
        const session = admin(req, res, true);
        if (!session) return;
        return respond(res, 403, { error: 'extension_mutation_unavailable' });
      }
      if (req.method === 'GET' && path === '/') {
        const session = sessionFor(req);
        if (consoleRoot && session) {
          try {
            const content = readFileSync(join(consoleRoot, 'index.html'));
            res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8',
              'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://api.github.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
              'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
            return res.end(content);
          } catch { return respond(res, 503, { error: 'console_unavailable' }); }
        }
        try {
          const content = readFileSync(join(PUBLIC_DIR, 'index.html'));
          res.writeHead(200, { 'cache-control': 'no-cache', 'content-type': PUBLIC_TYPES['.html'],
            'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
          return res.end(content);
        } catch { return respond(res, 404, { error: 'not_found' }); }
      }
      if (req.method === 'GET' && path.startsWith('/assets/')) {
        const asset = path === '/' ? 'index.html' : path.slice('/assets/'.length);
        if (!/^[a-z0-9.-]+$/iu.test(asset)) return respond(res, 404, { error: 'not_found' });
        try {
          const content = readFileSync(join(PUBLIC_DIR, asset));
          res.writeHead(200, { 'cache-control': 'no-cache', 'content-type': PUBLIC_TYPES[extname(asset)] ?? 'application/octet-stream',
            'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
          return res.end(content);
        } catch { return respond(res, 404, { error: 'not_found' }); }
      }

      if (path === '/api/v1/auth/session' && req.method === 'POST') {
        const address = req.socket.remoteAddress ?? 'unknown';
        const now = Date.now();
        if (loginAttempts.size > 4096) {
          for (const [ip, times] of loginAttempts) if (times.every(time => time <= now - 15 * 60_000)) loginAttempts.delete(ip);
        }
        const attempts = loginAttempts.get(address) ?? [];
        const recent = attempts.filter(time => time > now - 15 * 60_000);
        if (recent.length >= 8) return respond(res, 429, { error: 'login_rate_limited' }, { 'retry-after': '900' });
        recent.push(now);
        loginAttempts.set(address, recent);
        const body = await jsonBody(req);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) return respond(res, 401, { error: 'invalid_credentials' });
        const account = store.ownerAccount(email);
        const valid = account && await verifyPassword(password, account.passwordHash);
        if (!valid) return respond(res, 401, { error: 'invalid_credentials' });
        loginAttempts.delete(address);
        const token = randomBytes(32).toString('base64url');
        const csrfToken = randomBytes(32).toString('base64url');
        const expiresAt = Date.now() + SESSION_MS;
        store.createSession(account.id, token, csrfToken, new Date(expiresAt).toISOString());
        const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        res.setHeader('set-cookie', [
          `coopanion_sync_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`,
          `coopanion_sync_csrf=${csrfToken}; Path=/; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`,
        ]);
        return respond(res, 200, { csrfToken, expiresAt: new Date(expiresAt).toISOString() });
      }
      if (path === '/api/v1/auth/session' && req.method === 'GET') {
        const session = sessionFor(req);
        return session ? respond(res, 200, { authenticated: true, email: session.email, csrfToken: session.csrfToken, expiresAt: session.expiresAt })
          : respond(res, 200, { authenticated: false });
      }
      if (path === '/api/v1/auth/session' && req.method === 'DELETE') {
        const session = admin(req, res, true);
        if (!session) return;
        store.deleteSession(session.id);
        sessions.delete(session.id);
        res.setHeader('set-cookie', [
          'coopanion_sync_session=; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=0',
          'coopanion_sync_csrf=; Path=/api/v1; SameSite=Strict; Max-Age=0',
        ]);
        return respond(res, 204);
      }
      if (path === '/api/v1/auth/pairing-codes' && req.method === 'POST') {
        const session = admin(req, res, true);
        if (!session) return;
        const code = randomBytes(6).toString('hex').toUpperCase();
        const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
        store.createPairingCode(session.accountId, code, expiresAt);
        return respond(res, 201, { code, expiresAt });
      }
      if (path === '/api/v1/devices/pair' && req.method === 'POST') {
        const ip = req.socket.remoteAddress ?? 'unknown';
        if (pairingAttempts.size > 4096) {
          const cutoff = Date.now() - 60_000;
          for (const [address, times] of pairingAttempts) if (times.every(time => time <= cutoff)) pairingAttempts.delete(address);
        }
        const attempts = pairingAttempts.get(ip) ?? [];
        const recent = attempts.filter(time => time > Date.now() - 60_000);
        if (recent.length >= 30) {
          logFailure('/api/v1/devices/pair', 429, 'pairing');
          return respond(res, 429, { error: 'pairing_rate_limited' }, { 'retry-after': '60' });
        }
        recent.push(Date.now());
        pairingAttempts.set(ip, recent);
        const body = await jsonBody(req);
        const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
        const label = typeof body.label === 'string' ? body.label.trim() : '';
        if (!/^[A-F0-9]{12}$/u.test(code) || !label || Buffer.byteLength(label) > 160 || /[\x00-\x1f\x7f]/u.test(label)) {
          logFailure('/api/v1/devices/pair', 400, 'pairing');
          return respond(res, 400, { error: 'invalid_pairing_request' });
        }
        const enrolled = store.consumePairingCode(code, label);
        if (!enrolled) logFailure('/api/v1/devices/pair', 401, 'pairing');
        return enrolled ? respond(res, 201, enrolled) : respond(res, 401, { error: 'invalid_pairing_code' });
      }
      if (path === '/api/v1/auth/devices' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        return respond(res, 200, { devices: store.listAccountDevices(session.accountId) });
      }
      const accountHistoryPath = path === '/api/v1/auth/data/history' || path === '/api/v1/auth/data/changes';
      if (path === '/api/v1/auth/extensions/data' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        const cursor = url.searchParams.get('cursor');
        const limit = Number(url.searchParams.get('limit') ?? 10);
        if (cursor && (Buffer.byteLength(cursor) > SYNC_V2_LIMITS.objectIdBytes || !/^(?:extension|extension-v2)\//u.test(cursor)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 20) return respond(res, 400, { error: 'invalid_extension_data_query' });
        const page = store.listExtensionDataHeads(session.accountId, { cursor, limit });
        const objects = page.objects.map(item => {
          if (item.payload.kind === 'deleted') return { ...item, path: item.payload.path, preview: null };
          if (item.payload.kind === 'file-reference') return { ...item, path: item.payload.path, preview: formatPreview(item.payload.object, { reveal: false }),
            downloadUrl: `/api/v1/auth/data/file-objects/${item.payload.object.sha256}` };
          if (item.payload.kind !== 'file') return { ...item, path: item.payload.path, preview: formatPreview(item.payload, { reveal: false }) };
          const bytes = Buffer.from(item.payload.contentBase64, 'base64');
          let content;
          try { content = JSON.parse(bytes.toString('utf8')); } catch { content = bytes.toString('utf8'); }
          return { ...item, path: item.payload.path, preview: formatPreview(content, { reveal: false }) };
        });
        return respond(res, 200, { ...page, objects });
      }
      if (accountHistoryPath && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        const cursorValue = url.searchParams.get('cursor');
        const cursor = decodePageCursor(cursorValue);
        const limit = Number(url.searchParams.get('limit') ?? 100);
        const filters = {
          deviceId: url.searchParams.get('deviceId') || null,
          kind: path.endsWith('/changes') ? 'incremental' : (url.searchParams.get('kind') || null),
          status: url.searchParams.get('status') || null,
          objectType: url.searchParams.get('objectType') || null,
          direction: url.searchParams.get('direction') || null,
          itemStatus: url.searchParams.get('itemStatus') || null,
          from: url.searchParams.get('from') || null,
          to: url.searchParams.get('to') || null,
          keyword: url.searchParams.get('keyword') || null,
        };
        const validValues = (!filters.deviceId || DEVICE_ID.test(filters.deviceId))
          && (!filters.kind || ['incremental', 'snapshot-publish', 'snapshot-restore'].includes(filters.kind))
          && (!filters.status || ['success', 'partial', 'conflict', 'failed'].includes(filters.status))
          && (!filters.objectType || ['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot'].includes(filters.objectType))
          && (!filters.direction || ['upload', 'download'].includes(filters.direction))
          && (!filters.itemStatus || ['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending', 'unknown'].includes(filters.itemStatus))
          && (!filters.from || Number.isFinite(Date.parse(filters.from))) && (!filters.to || Number.isFinite(Date.parse(filters.to)))
          && (!filters.keyword || Buffer.byteLength(filters.keyword) <= 200)
          && (!filters.from || !filters.to || Date.parse(filters.from) <= Date.parse(filters.to));
        if (!validValues || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || cursor === undefined
          || cursor && (typeof cursor.eventId !== 'string' || cursor.eventId.length > 128
            || typeof cursor.createdAt !== 'string' || !Number.isFinite(Date.parse(cursor.createdAt)))) {
          return respond(res, 400, { error: 'invalid_history_query' });
        }
        const page = store.listAccountHistory({ accountId: session.accountId, filters, cursor, limit });
        const last = page.events.at(-1);
        return respond(res, 200, { ...page,
          cursor: page.hasMore && last ? encodePageCursor({ createdAt: last.createdAt, eventId: last.eventId }) : null });
      }
      if (path === '/api/v1/history' && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const cursor = decodePageCursor(url.searchParams.get('cursor'));
        const limit = Number(url.searchParams.get('limit') ?? 100);
        const filters = {
          deviceId: url.searchParams.get('deviceId') || null,
          kind: url.searchParams.get('kind') || null,
          status: url.searchParams.get('status') || null,
          objectType: url.searchParams.get('objectType') || null,
          direction: url.searchParams.get('direction') || null,
          itemStatus: url.searchParams.get('itemStatus') || null,
          from: url.searchParams.get('from') || null,
          to: url.searchParams.get('to') || null,
          keyword: url.searchParams.get('keyword') || null,
        };
        const validFilters = (!filters.deviceId || DEVICE_ID.test(filters.deviceId))
          && (!filters.kind || ['incremental', 'snapshot-publish', 'snapshot-restore'].includes(filters.kind))
          && (!filters.status || ['success', 'partial', 'conflict', 'failed'].includes(filters.status))
          && (!filters.objectType || ['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot'].includes(filters.objectType))
          && (!filters.direction || ['upload', 'download'].includes(filters.direction))
          && (!filters.itemStatus || ['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending', 'unknown'].includes(filters.itemStatus))
          && (!filters.from || Number.isFinite(Date.parse(filters.from))) && (!filters.to || Number.isFinite(Date.parse(filters.to)))
          && (!filters.keyword || Buffer.byteLength(filters.keyword) <= 200)
          && (!filters.from || !filters.to || Date.parse(filters.from) <= Date.parse(filters.to));
        if (!validFilters || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || cursor === undefined
          || cursor && (typeof cursor.eventId !== 'string' || typeof cursor.createdAt !== 'string'
            || !Number.isFinite(Date.parse(cursor.createdAt)))) return respond(res, 400, { error: 'invalid_history_query' });
        const page = store.listAccountHistory({ accountId: device.accountId, filters, cursor, limit });
        const last = page.events.at(-1);
        return respond(res, 200, { ...page,
          cursor: page.hasMore && last ? encodePageCursor({ createdAt: last.createdAt, eventId: last.eventId }) : null });
      }
      if (path === '/api/v1/history/snapshots' && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const deviceId = url.searchParams.get('deviceId') || null;
        const limit = Number(url.searchParams.get('limit') ?? 100);
        const cursor = decodePageCursor(url.searchParams.get('cursor'));
        if (deviceId && !DEVICE_ID.test(deviceId) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || cursor === undefined
          || cursor && (typeof cursor.revision !== 'string' || !DEVICE_ID.test(cursor.revision)
            || typeof cursor.createdAt !== 'string' || !Number.isFinite(Date.parse(cursor.createdAt)))) {
          return respond(res, 400, { error: 'invalid_snapshot_cursor' });
        }
        const page = store.listAccountRevisions({ accountId: device.accountId, deviceId, cursor, limit });
        const last = page.snapshots.at(-1);
        return respond(res, 200, { ...page,
          cursor: page.hasMore && last ? encodePageCursor({ createdAt: last.createdAt, revision: last.revision }) : null });
      }
      const deviceRevisionEntries = /^\/api\/v1\/history\/snapshots\/([0-9a-f-]{36})\/entries$/iu.exec(path);
      if (deviceRevisionEntries && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const revisionId = deviceRevisionEntries[1];
        const revision = store.accountRevision(device.accountId, revisionId);
        if (!revision) return respond(res, 404, { error: 'snapshot_not_found' });
        const limit = Number(url.searchParams.get('limit') ?? 100);
        const cursor = decodePageCursor(url.searchParams.get('cursor'));
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || cursor === undefined
          || cursor && typeof cursor.path !== 'string') return respond(res, 400, { error: 'invalid_snapshot_cursor' });
        if (!store.revisionEntriesIndexed(revisionId)) indexSnapshotEntries(revisionId);
        if (!store.revisionEntriesIndexed(revisionId)) return respond(res, 404, { error: 'snapshot_not_found' });
        const page = store.listRevisionEntries({ revisionId, afterPath: cursor?.path ?? null, limit });
        const last = page.entries.at(-1);
        return respond(res, 200, { revision, entries: page.entries,
          cursor: page.hasMore && last ? encodePageCursor({ path: last.path }) : null,
          hasMore: page.hasMore });
      }
      if (path === '/api/v1/history/events' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let event;
        try { event = JSON.parse((await readBody(req, JSON_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_history_event' }); }
        if (!REQUEST_ID.test(event?.eventId ?? '') || event?.items?.length > 500) return respond(res, 400, { error: 'invalid_history_event' });
        if (event.items?.some(item => {
          const owner = /^device\/([0-9a-f-]{36})\//iu.exec(item?.objectId ?? '')?.[1];
          return item?.objectType === 'device-config' ? owner !== device.id : Boolean(owner);
        })) return respond(res, 400, { error: 'invalid_history_event' });
        try {
          const result = store.recordHistoryEvent({ accountId: device.accountId, deviceId: device.id, event });
          return respond(res, result.duplicate ? 200 : 201, result);
        } catch (error) {
          return respond(res, 400, { error: error?.message === 'history_event_id_reused' ? 'history_event_id_reused' : 'invalid_history_event' });
        }
      }
      if (path === '/api/v1/auth/data/snapshots' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        const deviceId = url.searchParams.get('deviceId');
        const limit = Number(url.searchParams.get('limit') ?? 100);
        const cursorValue = url.searchParams.get('cursor');
        const cursor = decodePageCursor(cursorValue);
        if (deviceId && !DEVICE_ID.test(deviceId) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
          || cursor === undefined || cursor && (typeof cursor.revision !== 'string' || !DEVICE_ID.test(cursor.revision)
            || typeof cursor.createdAt !== 'string' || !Number.isFinite(Date.parse(cursor.createdAt)))) {
          return respond(res, 400, { error: 'invalid_snapshot_cursor' });
        }
        const page = store.listAccountRevisions({ accountId: session.accountId, deviceId, cursor, limit });
        const last = page.snapshots.at(-1);
        return respond(res, 200, { snapshots: page.snapshots,
          cursor: page.hasMore && last ? encodePageCursor({ createdAt: last.createdAt, revision: last.revision }) : null,
          hasMore: page.hasMore });
      }
      const accountRevisionEntries = /^\/api\/v1\/auth\/data\/snapshots\/([0-9a-f-]{36})\/entries$/iu.exec(path);
      if (accountRevisionEntries && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        const revisionId = accountRevisionEntries[1];
        const revision = store.accountRevision(session.accountId, revisionId);
        if (!revision) return respond(res, 404, { error: 'snapshot_not_found' });
        const limit = Number(url.searchParams.get('limit') ?? 100);
        const cursorValue = url.searchParams.get('cursor');
        const cursor = decodePageCursor(cursorValue);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || cursor === undefined
          || cursor && typeof cursor.path !== 'string') return respond(res, 400, { error: 'invalid_snapshot_cursor' });
        if (!store.revisionEntriesIndexed(revisionId)) indexSnapshotEntries(revisionId);
        if (!store.revisionEntriesIndexed(revisionId)) return respond(res, 404, { error: 'snapshot_not_found' });
        const page = store.listRevisionEntries({ revisionId, afterPath: cursor?.path ?? null, limit });
        const last = page.entries.at(-1);
        return respond(res, 200, { revision, entries: page.entries,
          cursor: page.hasMore && last ? encodePageCursor({ path: last.path }) : null,
          hasMore: page.hasMore });
      }
      if (path === '/api/v1/history/preview' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let body;
        try { body = JSON.parse((await readBody(req, JSON_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_preview_request' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || (body.reveal !== undefined && typeof body.reveal !== 'boolean')) return respond(res, 400, { error: 'invalid_preview_request' });
        let content;
        let objectKind;
        let objectId;
        if (body.kind === 'batch-item' && validBatchReference(body)) {
          const selected = batchItemForAccount(device.accountId, body);
          if (selected.error) return respond(res, selected.status, { error: selected.error });
          content = selected.content;
          objectKind = 'batch-item'; objectId = `${body.batchId}:${body.itemId}`;
        } else if (body.kind === 'snapshot-entry' && DEVICE_ID.test(body.revision ?? '')
          && typeof body.path === 'string' && body.path.length <= 1024) {
          const selected = snapshotEntryForAccount(device.accountId, body.revision, body.path);
          if (!selected) return respond(res, 404, { error: 'snapshot_entry_not_found' });
          if (!selected.bytes) {
            if (selected.archiveFile) { rmSync(selected.archiveFile, { force: true }); selected.releaseTemporary(); }
            return respond(res, 413, { error: 'snapshot_entry_too_large' });
          }
          if (selected.text === null) return respond(res, 415, { error: 'binary_entry_requires_download' });
          try { content = JSON.parse(selected.text); } catch { content = selected.text; }
          objectKind = 'snapshot-entry'; objectId = `${body.revision}:${body.path}`;
        } else if (body.kind === 'change' && HISTORY_EVENT_ID.test(body.eventId ?? '')
          && Number.isSafeInteger(body.itemIndex) && body.itemIndex >= 0 && body.itemIndex < 500) {
          const item = store.historyItem(device.accountId, body.eventId, body.itemIndex);
          if (!item) return respond(res, 404, { error: 'history_item_not_found' });
          content = store.readHistoryChangePayload(device.accountId, item);
          if (content === null) return respond(res, 404, { error: 'history_item_not_found' });
          objectKind = 'change'; objectId = `${body.eventId}:${body.itemIndex}`;
        } else return respond(res, 400, { error: 'invalid_preview_request' });
        const preview = formatPreview(content, { reveal: body.reveal === true });
        if (body.reveal) store.recordAccess({ accountId: device.accountId, deviceId: device.id,
          objectKind, objectId, action: 'preview-reveal' });
        return respond(res, 200, { ...preview, contentType: 'text/plain; charset=utf-8' });
      }
      if (path === '/api/v1/history/download' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let body;
        try { body = JSON.parse((await readBody(req, JSON_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_download_request' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return respond(res, 400, { error: 'invalid_download_request' });
        let bytes;
        let digest;
        let streamFile = null;
        let streamRange = null;
        let streamFileRelease = null;
        let objectKind;
        let objectId;
        if (body.kind === 'batch-item' && validBatchReference(body)) {
          const selected = batchItemForAccount(device.accountId, body, true);
          if (selected.error) return respond(res, selected.status, { error: selected.error });
          bytes = selected.bytes; digest = createHash('sha256').update(bytes).digest('hex');
          objectKind = 'batch-item'; objectId = `${body.batchId}:${body.itemId}`;
        } else if (body.kind === 'snapshot-entry' && DEVICE_ID.test(body.revision ?? '')
          && typeof body.path === 'string' && body.path.length <= 1024) {
          const selected = snapshotEntryForAccount(device.accountId, body.revision, body.path);
          if (!selected) return respond(res, 404, { error: 'snapshot_entry_not_found' });
          if (selected.archiveFile) {
            streamFile = selected.archiveFile;
            streamRange = selected.range;
            streamFileRelease = selected.releaseTemporary;
          }
          else bytes = selected.bytes;
          digest = selected.entry.sha256;
          objectKind = 'snapshot-entry'; objectId = `${body.revision}:${body.path}`;
        } else if (body.kind === 'change' && HISTORY_EVENT_ID.test(body.eventId ?? '')
          && Number.isSafeInteger(body.itemIndex) && body.itemIndex >= 0 && body.itemIndex < 500) {
          const item = store.historyItem(device.accountId, body.eventId, body.itemIndex);
          if (!item) return respond(res, 404, { error: 'history_item_not_found' });
          const content = store.readHistoryChangePayload(device.accountId, item);
          if (content === null) return respond(res, 404, { error: 'history_item_not_found' });
          bytes = Buffer.from(JSON.stringify(content)); digest = createHash('sha256').update(bytes).digest('hex');
          objectKind = 'change'; objectId = `${body.eventId}:${body.itemIndex}`;
        } else return respond(res, 400, { error: 'invalid_download_request' });
        store.recordAccess({ accountId: device.accountId, deviceId: device.id, objectKind, objectId, action: 'download' });
        if (streamFile) {
          res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream',
            'content-length': String(streamRange.end - streamRange.start + 1), 'x-content-sha256': digest });
          const stream = createReadStream(streamFile, streamRange);
          const removeTemporary = () => { rmSync(streamFile, { force: true }); streamFileRelease?.(); };
          stream.once('close', removeTemporary);
          stream.once('error', () => { removeTemporary(); if (!res.headersSent) respond(res, 500, { error: 'snapshot_read_failed' }); else res.destroy(); });
          res.once('close', removeTemporary);
          return stream.pipe(res);
        }
        res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream',
          'content-length': String(bytes.length), 'x-content-sha256': digest });
        return res.end(bytes);
      }
      if (path === '/api/v1/auth/data/preview' && req.method === 'POST') {
        const session = admin(req, res, true);
        if (!session) return;
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let body;
        try { body = JSON.parse((await readBody(req, JSON_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_preview_request' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || (body.reveal !== undefined && typeof body.reveal !== 'boolean')) return respond(res, 400, { error: 'invalid_preview_request' });
        let content;
        let objectKind;
        let objectId;
        if (body.kind === 'batch-item' && validBatchReference(body)) {
          const selected = batchItemForAccount(session.accountId, body);
          if (selected.error) return respond(res, selected.status, { error: selected.error });
          content = selected.content;
          objectKind = 'batch-item'; objectId = `${body.batchId}:${body.itemId}`;
        } else if (body.kind === 'snapshot-entry' && DEVICE_ID.test(body.revision ?? '')
          && typeof body.path === 'string' && body.path.length <= 1024) {
          const selected = snapshotEntryForAccount(session.accountId, body.revision, body.path);
          if (!selected) return respond(res, 404, { error: 'snapshot_entry_not_found' });
          if (!selected.bytes) {
            if (selected.archiveFile) { rmSync(selected.archiveFile, { force: true }); selected.releaseTemporary(); }
            return respond(res, 413, { error: 'snapshot_entry_too_large' });
          }
          if (selected.text === null) return respond(res, 415, { error: 'binary_entry_requires_download' });
          try { content = JSON.parse(selected.text); } catch { content = selected.text; }
          objectKind = 'snapshot-entry'; objectId = `${body.revision}:${body.path}`;
        } else if (body.kind === 'change' && HISTORY_EVENT_ID.test(body.eventId ?? '')
          && Number.isSafeInteger(body.itemIndex) && body.itemIndex >= 0 && body.itemIndex < 500) {
          const item = store.historyItem(session.accountId, body.eventId, body.itemIndex);
          if (!item) return respond(res, 404, { error: 'history_item_not_found' });
          content = store.readHistoryChangePayload(session.accountId, item);
          if (content === null) return respond(res, 404, { error: 'history_item_not_found' });
          objectKind = 'change'; objectId = `${body.eventId}:${body.itemIndex}`;
        } else return respond(res, 400, { error: 'invalid_preview_request' });
        const preview = formatPreview(content, { reveal: body.reveal === true });
        if (body.reveal) store.recordAccess({ accountId: session.accountId, objectKind,
          objectId, action: 'preview-reveal' });
        return respond(res, 200, { ...preview, contentType: 'text/plain; charset=utf-8' });
      }
      if (path === '/api/v1/auth/data/download' && req.method === 'POST') {
        const session = admin(req, res, true);
        if (!session) return;
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let body;
        try { body = JSON.parse((await readBody(req, JSON_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_download_request' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return respond(res, 400, { error: 'invalid_download_request' });
        let bytes;
        let digest;
        let streamFile = null;
        let streamRange = null;
        let streamFileRelease = null;
        let objectKind;
        let objectId;
        if (body.kind === 'batch-item' && validBatchReference(body)) {
          const selected = batchItemForAccount(session.accountId, body, true);
          if (selected.error) return respond(res, selected.status, { error: selected.error });
          bytes = selected.bytes; digest = createHash('sha256').update(bytes).digest('hex');
          objectKind = 'batch-item'; objectId = `${body.batchId}:${body.itemId}`;
        } else if (body.kind === 'snapshot-entry' && DEVICE_ID.test(body.revision ?? '')
          && typeof body.path === 'string' && body.path.length <= 1024) {
          const selected = snapshotEntryForAccount(session.accountId, body.revision, body.path);
          if (!selected) return respond(res, 404, { error: 'snapshot_entry_not_found' });
          if (selected.archiveFile) {
            streamFile = selected.archiveFile;
            streamRange = selected.range;
            streamFileRelease = selected.releaseTemporary;
          }
          else bytes = selected.bytes;
          digest = selected.entry.sha256;
          objectKind = 'snapshot-entry'; objectId = `${body.revision}:${body.path}`;
        } else if (body.kind === 'change' && HISTORY_EVENT_ID.test(body.eventId ?? '')
          && Number.isSafeInteger(body.itemIndex) && body.itemIndex >= 0 && body.itemIndex < 500) {
          const item = store.historyItem(session.accountId, body.eventId, body.itemIndex);
          if (!item) return respond(res, 404, { error: 'history_item_not_found' });
          const content = store.readHistoryChangePayload(session.accountId, item);
          if (content === null) return respond(res, 404, { error: 'history_item_not_found' });
          bytes = Buffer.from(JSON.stringify(content)); digest = createHash('sha256').update(bytes).digest('hex');
          objectKind = 'change'; objectId = `${body.eventId}:${body.itemIndex}`;
        } else return respond(res, 400, { error: 'invalid_download_request' });
        store.recordAccess({ accountId: session.accountId, objectKind, objectId, action: 'download' });
        if (streamFile) {
          res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream',
            'content-length': String(streamRange.end - streamRange.start + 1), 'x-content-sha256': digest });
          const stream = createReadStream(streamFile, streamRange);
          const removeTemporary = () => { rmSync(streamFile, { force: true }); streamFileRelease?.(); };
          stream.once('close', removeTemporary);
          stream.once('error', () => { removeTemporary(); if (!res.headersSent) respond(res, 500, { error: 'snapshot_read_failed' }); else res.destroy(); });
          res.once('close', removeTemporary);
          return stream.pipe(res);
        }
        res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream',
          'content-length': String(bytes.length), 'x-content-sha256': digest });
        return res.end(bytes);
      }
      if (path === '/api/v1/auth/change-conflicts' && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        return respond(res, 200, { conflicts: store.listChangeConflicts(session.accountId) });
      }
      const accountChangeConflict = /^\/api\/v1\/auth\/change-conflicts\/([0-9a-f-]{36})$/iu.exec(path);
      if (accountChangeConflict && req.method === 'GET') {
        const session = admin(req, res);
        if (!session) return;
        const conflict = store.readAccountChangeConflict(session.accountId, accountChangeConflict[1]);
        return conflict ? respond(res, 200, { conflict }) : respond(res, 404, { error: 'change_conflict_not_found' });
      }
      if (accountChangeConflict && req.method === 'POST') {
        const session = admin(req, res, true);
        if (!session) return;
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let body;
        try { body = JSON.parse((await readBody(req, CHANGE_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_request' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(body, 'expectedVersion')
          || !(body.expectedVersion === null || Number.isSafeInteger(body.expectedVersion) && body.expectedVersion >= 1)
          || typeof body.operationId !== 'string' || !IDEMPOTENCY_KEY.test(body.operationId)) return respond(res, 400, { error: 'invalid_change_resolution' });
        const conflict = store.readAccountChangeConflict(session.accountId, accountChangeConflict[1]);
        if (conflict && !validConflictPayload(conflict.objectId, conflict.objectType, body.payload)) return respond(res, 400, { error: 'invalid_change_resolution' });
        const payloadDigest = createHash('sha256').update(JSON.stringify(body.payload)).digest('hex');
        const result = store.resolveAccountChangeConflict({ accountId: session.accountId, conflictId: accountChangeConflict[1],
          expectedVersion: body.expectedVersion, operationId: body.operationId, payload: body.payload, payloadDigest });
        if (result.kind === 'version-conflict') return respond(res, 409, { error: 'change_conflict_stale', currentVersion: result.currentVersion });
        if (result.kind === 'conflict-not-found') return respond(res, 404, { error: 'change_conflict_not_found' });
        if (result.kind === 'conflict-closed') return respond(res, 409, { error: 'change_conflict_resolved' });
        return respond(res, result.duplicate ? 200 : 201, { version: result.version, sequence: result.sequence, duplicate: result.duplicate });
      }
      const accountDevice = /^\/api\/v1\/auth\/devices\/([0-9a-f-]{36})$/iu.exec(path);
      if (accountDevice && req.method === 'DELETE') {
        const session = admin(req, res, true);
        if (!session) return;
        return respond(res, store.revokeDevice(accountDevice[1], session.accountId) ? 204 : 404);
      }

      if (req.method === 'GET' && path === '/manage') {
        const session = admin(req, res);
        if (!session) return;
        const content = readFileSync(join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' });
        return res.end(content);
      }
      if (consoleRoot && (!path.startsWith('/api/') && !path.startsWith('/ws/') && !path.startsWith('/assets/'))) {
        const session = admin(req, res);
        if (!session) return;
        const relative = path === '/' ? 'index.html' : decodeURIComponent(path.slice(1));
        const file = resolve(consoleRoot, relative);
        if (!file.startsWith(consoleRoot + sep)) return respond(res, 404, { error: 'not_found' });
        try {
          if (!statSync(file).isFile()) return respond(res, 404, { error: 'not_found' });
          const content = readFileSync(file);
          res.writeHead(200, { 'cache-control': 'no-store', 'content-type': CONSOLE_TYPES[extname(file)] ?? 'application/octet-stream',
            'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://api.github.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
            'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
          return res.end(req.method === 'HEAD' ? undefined : content);
        } catch { return respond(res, 404, { error: 'not_found' }); }
      }

      if (core && ((path.startsWith('/api/') && !path.startsWith('/api/v1/admin/') && !isSyncApiRoute(path)) || path.startsWith('/ws/'))) {
        let decodedPath;
        try { decodedPath = decodeURIComponent(path); } catch { return respond(res, 400, { error: 'invalid_request' }); }
        if (isExtensionDataMachinePath(path)) return respond(res, 403, { error: 'extension_data_service_required' });
        const session = sessionFor(req);
        if (!session) return respond(res, 401, { error: 'unauthorized' }, { 'x-cortico-auth': 'required' });
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? 'GET') && !validCsrf(req, session)) {
          return respond(res, 403, { error: 'csrf_required' });
        }
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method ?? '')
          && ['/api/extensions/install', '/api/extensions/uninstall'].includes(path)) {
          return respond(res, 403, { error: 'extension_install_unavailable' });
        }
        const target = new URL(req.url ?? '/', core);
        if (target.origin !== core.origin) return respond(res, 400, { error: 'invalid_request' });
        const headers = new Headers();
        for (const name of ['accept', 'accept-language', 'content-type', 'if-match', 'if-none-match', 'range', 'x-cortico-language']) {
          const value = req.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        headers.set('origin', core.origin);
        try {
          const upstream = await fetch(target, {
            method: req.method,
            headers,
            ...(['GET', 'HEAD'].includes(req.method ?? 'GET') ? {} : { body: req, duplex: 'half' }),
          });
          const responseHeaders = Object.fromEntries(upstream.headers);
          for (const name of ['connection', 'keep-alive', 'transfer-encoding', 'upgrade']) delete responseHeaders[name];
          if (path === '/api/capabilities' && req.method === 'GET' && upstream.ok) {
            const payload = await upstream.json();
            const body = Buffer.from(JSON.stringify({ ...payload, capabilities: { ...payload.capabilities, 'sync-account': true } }));
            return res.writeHead(upstream.status, { ...responseHeaders, 'content-length': String(body.length), 'cache-control': 'no-store' }).end(body);
          }
          res.writeHead(upstream.status, responseHeaders);
          if (upstream.body) return Readable.fromWeb(upstream.body).pipe(res);
          return res.end();
        } catch { return respond(res, 502, { error: 'core_unavailable' }); }
      }

      if (path === '/api/v1/admin/session' && req.method === 'POST') {
        for (const [id, session] of sessions) if (session.expiresAt <= Date.now()) sessions.delete(id);
        const body = await jsonBody(req);
        if (!expectedBootstrap || typeof body.token !== 'string' || !sameToken(body.token, expectedBootstrap)) return respond(res, 401, { error: 'unauthorized' });
        const id = randomBytes(32).toString('base64url');
        const csrfToken = randomBytes(32).toString('base64url');
        sessions.set(id, { csrfToken, expiresAt: Date.now() + SESSION_MS });
        const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        res.setHeader('set-cookie', `coopanion_sync_session=${id}; Path=/api/v1/admin; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`);
        return respond(res, 200, { csrfToken, expiresAt: new Date(Date.now() + SESSION_MS).toISOString() });
      }
      if (path === '/api/v1/admin/session' && req.method === 'GET' && !sessionFor(req)) return respond(res, 200, { authenticated: false });
      if (path === '/api/v1/admin/session' && req.method === 'DELETE') {
        const session = admin(req, res, true);
        if (!session) return;
        sessions.delete(session.id);
        res.setHeader('set-cookie', 'coopanion_sync_session=; Path=/api/v1/admin; HttpOnly; SameSite=Strict; Max-Age=0');
        return respond(res, 204);
      }
      if (path.startsWith('/api/v1/admin/')) {
        const session = admin(req, res, req.method !== 'GET' && req.method !== 'HEAD');
        if (!session) return;
        if (path === '/api/v1/admin/session' && req.method === 'GET') return respond(res, 200, { authenticated: true, csrfToken: session.csrfToken, expiresAt: new Date(session.expiresAt).toISOString() });
        if (path === '/api/v1/admin/devices' && req.method === 'GET') return respond(res, 200, { devices: store.listDevices() });
        if (path === '/api/v1/admin/conflicts' && req.method === 'GET') return respond(res, 200, { conflicts: store.listConflicts() });
        if (path === '/api/v1/admin/notifications' && req.method === 'GET') return respond(res, 200, {
          enabled: !!mailer, notifications: [...store.listNotifications(), ...store.listChangeConflictNotifications()],
        });
        if (path === '/api/v1/admin/notifications/retry' && req.method === 'POST') {
          if (!mailer) return respond(res, 503, { error: 'smtp_not_configured' });
          const body = await jsonBody(req);
          if (typeof body.conflictId !== 'string' || !DEVICE_ID.test(body.conflictId)
            || !(store.retryNotification(body.conflictId) || store.retryChangeConflictNotification(body.conflictId))) {
            return respond(res, 404, { error: 'notification_not_retryable' });
          }
          void sendDueNotifications();
          void sendDueChangeConflictNotifications();
          return respond(res, 202, { queued: true });
        }
        if (path === '/api/v1/admin/backups/settings' && req.method === 'GET') return respond(res, 200, { settings: store.backupSettings() });
        if (path === '/api/v1/admin/backups/settings' && req.method === 'PUT') {
          const body = await jsonBody(req);
          try { new Intl.DateTimeFormat('en', { timeZone: body.timezone }).format(); }
          catch { return respond(res, 400, { error: 'invalid_backup_timezone' }); }
          if (typeof body.enabled !== 'boolean' || !Number.isInteger(body.hour) || body.hour < 0 || body.hour > 23
            || !Number.isInteger(body.minute) || body.minute < 0 || body.minute > 59
            || !Number.isInteger(body.retentionDays) || body.retentionDays < 1 || body.retentionDays > 3650) {
            return respond(res, 400, { error: 'invalid_backup_settings' });
          }
          const nextRunAt = body.enabled ? nextBackupTime(Date.now(), body.timezone, body.hour, body.minute) : null;
          return respond(res, 200, { settings: store.updateBackupSettings({ ...body, nextRunAt }) });
        }
        if (path === '/api/v1/admin/backups' && req.method === 'GET') return respond(res, 200, {
          settings: store.backupSettings(), backups: store.listBackups(), jobs: store.listBackupJobs(),
        });
        if (path === '/api/v1/admin/monitoring' && req.method === 'GET') return respond(res, 200, monitoring.summary());
        if (path === '/api/v1/admin/backups/run' && req.method === 'POST') {
          try { return respond(res, 201, { backup: await backupScheduler.runNow() }); }
          catch (error) { return respond(res, 503, { error: 'backup_failed', detail: String(error?.message ?? 'backup_failed').slice(0, 200) }); }
        }
        const backupVerifyPath = /^\/api\/v1\/admin\/backups\/([A-Za-z0-9_-]{8,128})\/verify$/u.exec(path);
        if (backupVerifyPath && req.method === 'POST') {
          const backupId = backupVerifyPath[1];
          const result = backupStore.verify(backupId);
          const manifest = backupStore.readManifest(backupId);
          if (result.valid && manifest?.keyId !== backupKeyId) return respond(res, 409, { valid: false, error: 'backup_key_mismatch' });
          if (result.valid) store.markBackupVerified(backupId);
          return respond(res, result.valid ? 200 : 422, result);
        }
        const backupDeletePath = /^\/api\/v1\/admin\/backups\/([A-Za-z0-9_-]{8,128})$/u.exec(path);
        if (backupDeletePath && req.method === 'DELETE') {
          const backupId = backupDeletePath[1];
          if (!backupStore.delete(backupId)) return respond(res, 404, { error: 'backup_not_found' });
          store.removeBackup(backupId);
          return respond(res, 204);
        }
        const backupRetryPath = /^\/api\/v1\/admin\/backups\/jobs\/([A-Za-z0-9._:-]{8,128})\/retry$/u.exec(path);
        if (backupRetryPath && req.method === 'POST') {
          if (!store.retryBackupJob(backupRetryPath[1])) return respond(res, 409, { error: 'backup_job_not_retryable' });
          void backupScheduler.tick().catch(() => {});
          return respond(res, 202, { queued: true });
        }
        const adminDevice = /^\/api\/v1\/admin\/devices\/([0-9a-f-]{36})$/iu.exec(path);
        if (adminDevice && req.method === 'DELETE') return respond(res, store.revokeDevice(adminDevice[1]) ? 204 : 404);
        if (path === '/api/v1/admin/snapshots' && req.method === 'GET') return respond(res, 200, { latestRevision: store.latestRevision(), snapshots: store.listRevisions() });
        const branchPath = /^\/api\/v1\/admin\/conflicts\/([0-9a-f-]{36})\/branches\/([0-9a-f-]{36})$/iu.exec(path);
        if (branchPath && req.method === 'GET') {
          const archiveFile = join(snapshotUploads.root, `${randomUUID()}.download`);
          const releaseTemporary = snapshotUploads.trackTemporary(archiveFile);
          let saved;
          try { saved = store.readConflictBranchToFile(branchPath[1], branchPath[2], archiveFile); }
          catch (error) { releaseTemporary(); throw error; }
          if (!saved) { releaseTemporary(); return respond(res, 404, { error: 'conflict_branch_not_found' }); }
          streamTemporaryFile(res, archiveFile, releaseTemporary,
            { digest: saved.sha256, contentType: CONTENT_TYPE });
          return;
        }
        const basePath = /^\/api\/v1\/admin\/conflicts\/([0-9a-f-]{36})\/base$/iu.exec(path);
        if (basePath && req.method === 'GET') {
          const conflict = store.conflict(basePath[1]);
          if (!conflict) return respond(res, 404, { error: 'conflict_not_found' });
          if (!conflict.baseRevision) return respond(res, 404, { error: 'conflict_has_no_base' });
          if (!streamRevision(res, conflict.baseRevision)) return respond(res, 404, { error: 'snapshot_not_found' });
          return;
        }
        const adminSnapshotPath = /^\/api\/v1\/admin\/snapshots\/([0-9a-f-]{36})\/archive$/iu.exec(path);
        if (adminSnapshotPath && req.method === 'GET') {
          if (!streamRevision(res, adminSnapshotPath[1])) return respond(res, 404, { error: 'snapshot_not_found' });
          return;
        }
        const resolvePath = /^\/api\/v1\/admin\/conflicts\/([0-9a-f-]{36})\/resolve$/iu.exec(path);
        if (resolvePath && req.method === 'POST') {
          if (String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== CONTENT_TYPE) return respond(res, 415, { error: 'unsupported_media_type' });
          const baseRevision = String(req.headers['if-match'] ?? '');
          const idempotencyKey = String(req.headers['idempotency-key'] ?? '');
          if (!(baseRevision === 'none' || DEVICE_ID.test(baseRevision)) || !IDEMPOTENCY_KEY.test(idempotencyKey)) return respond(res, 400, { error: 'invalid_revision_headers' });
          const archive = await readBody(req, maxArchiveBytes);
          let manifest;
          try { manifest = decodeSnapshot(archive); }
          catch (error) { return respond(res, 400, { error: error.code ?? 'invalid_snapshot' }); }
          const result = store.resolveConflict({ conflictId: resolvePath[1], archive, baseRevision, idempotencyKey,
            formatVersion: manifest.version, manifest });
          if (result.kind === 'conflict-not-found') return respond(res, 404, { error: 'conflict_not_found' });
          if (result.kind === 'revision-conflict') return respond(res, 409, { error: 'revision_conflict', latestRevision: result.latestRevision,
            ...(result.conflict?.id ? { conflictId: result.conflict.id, branchId: result.branchId, duplicate: result.duplicate } : {}) });
          if (result.kind === 'idempotency-conflict') return respond(res, 409, { error: 'idempotency_key_reused' });
          return respond(res, result.duplicate ? 200 : 201, { snapshot: result.revision, conflict: result.conflict, duplicate: result.duplicate });
        }
        return respond(res, 404, { error: 'not_found' });
      }

      if (path === '/api/v1/devices') {
        const token = bearer(req);
        if (!expectedBootstrap || !token || !sameToken(token, expectedBootstrap)) return respond(res, 401, { error: 'unauthorized' });
        if (req.method === 'GET') return respond(res, 200, { devices: store.listDevices() });
        if (req.method === 'POST') {
          const body = await jsonBody(req);
          const label = typeof body.label === 'string' ? body.label.trim() : '';
          if (!label || Buffer.byteLength(label) > 160 || /[\x00-\x1f\x7f]/u.test(label)) return respond(res, 400, { error: 'invalid_device_label' });
          return respond(res, 201, store.createDevice(label));
        }
        return respond(res, 405, { error: 'method_not_allowed' }, { allow: 'GET, POST' });
      }

      const devicePath = /^\/api\/v1\/devices\/([0-9a-f-]{36})$/iu.exec(path);
      if (devicePath && req.method === 'DELETE') {
        const token = bearer(req);
        if (!expectedBootstrap || !token || !sameToken(token, expectedBootstrap)) return respond(res, 401, { error: 'unauthorized' });
        return respond(res, store.revokeDevice(devicePath[1]) ? 204 : 404);
      }

      if (path === '/api/v1/changes' && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const after = Number(url.searchParams.get('after') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 100);
        if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
          return respond(res, 400, { error: 'invalid_change_cursor' });
        }
        return respond(res, 200, store.listAccountChanges({ device, after, limit }));
      }

      if (path === '/api/v1/changes' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        let body;
        try { body = JSON.parse((await readBody(req, CHANGE_LIMIT)).toString('utf8')); }
        catch (error) { if (error.status) throw error; return respond(res, 400, { error: 'invalid_request' }); }
        const operationId = String(req.headers['idempotency-key'] ?? '');
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || !IDEMPOTENCY_KEY.test(operationId) || body.operationId !== operationId
          || typeof body.objectId !== 'string' || Buffer.byteLength(body.objectId) > SYNC_V2_LIMITS.objectIdBytes
          || !/^[A-Za-z0-9@~._/-]+$/u.test(body.objectId) || body.objectId.split('/').some(part => !part || part === '.' || part === '..')
          || !['memory', 'conversation', 'shared-config', 'extension-data', 'device-config'].includes(body.objectType)
          || !(body.baseVersion === null || Number.isSafeInteger(body.baseVersion) && body.baseVersion >= 1)
          || typeof body.payloadDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(body.payloadDigest)
          || !Object.hasOwn(body, 'payload')) return respond(res, 400, { error: 'invalid_change' });
        if (body.objectType === 'extension-data') {
          if (!validConflictPayload(body.objectId, body.objectType, body.payload)) return respond(res, 400, { error: 'invalid_change_payload' });
          const { name, path } = parseSharedExtensionObjectId(body.objectId);
          if (!extensions.allowsData(device.accountId, device.id, name, path)) return respond(res, 400, { error: 'extension_data_not_declared' });
        }
        const owner = /^device\/([0-9a-f-]{36})\//iu.exec(body.objectId)?.[1];
        if (body.objectType === 'device-config' && !owner) return respond(res, 400, { error: 'invalid_device_object' });
        if (owner && body.objectType !== 'device-config') return respond(res, 400, { error: 'device_object_type_required' });
        if (owner && owner !== device.id) return respond(res, 403, { error: 'device_object_forbidden' });
        const result = store.appendChange({ device, operationId, objectId: body.objectId, objectType: body.objectType,
          baseVersion: body.baseVersion, payload: body.payload, payloadDigest: body.payloadDigest });
        if (result.kind === 'invalid-digest') return respond(res, 400, { error: 'change_digest_mismatch' });
        if (result.kind === 'idempotency-conflict') return respond(res, 409, { error: 'idempotency_key_reused' });
        if (result.change.conflict) return respond(res, 409, { error: 'change_conflict', change: result.change, duplicate: result.duplicate });
        if (coreSources && ['memory', 'conversation', 'shared-config'].includes(result.change.objectType)) {
          try { coreSources.apply(result.change); }
          catch { return respond(res, 503, { error: 'core_data_apply_failed' }); }
        }
        return respond(res, result.duplicate ? 200 : 201, { ...result.change, duplicate: result.duplicate });
      }

      if (path === '/api/v1/changes/ack' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const body = await jsonBody(req);
        if (!Number.isSafeInteger(body.cursor) || body.cursor < 0) return respond(res, 400, { error: 'invalid_change_cursor' });
        return store.acknowledgeChanges(device, body.cursor)
          ? respond(res, 200, { cursor: body.cursor })
          : respond(res, 409, { error: 'invalid_change_acknowledgement' });
      }

      if (path === '/api/v1/snapshots/latest' && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device) {
          logFailure('/api/v1/snapshots/latest', 401, 'device-verification');
          return respond(res, 401, { error: 'unauthorized' });
        }
        const revision = store.latestRevision();
        return revision ? respond(res, 200, { snapshot: store.revision(revision) }) : respond(res, 404, { error: 'snapshot_not_found' });
      }

      if (path === '/api/v1/snapshot-uploads' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
        const body = await jsonBody(req);
        const baseRevision = String(req.headers['if-match'] ?? '');
        const idempotencyKey = String(req.headers['idempotency-key'] ?? '');
        if (!(baseRevision === 'none' || DEVICE_ID.test(baseRevision)) || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
          return respond(res, 400, { error: 'invalid_revision_headers' });
        }
        let manifest;
        try { manifest = validateUploadManifest(body.manifest); }
        catch (error) { return respond(res, 400, { error: error.code ?? 'upload_invalid_manifest' }); }
        const session = snapshotUploads.create({ deviceId: device.id, accountId: device.accountId, baseRevision, idempotencyKey, manifest });
        return respond(res, 201, { upload: snapshotUploads.status(session.uploadId, device.id) });
      }

      const snapshotUploadPath = /^\/api\/v1\/snapshot-uploads\/([0-9a-f-]{36})(?:\/chunks\/([0-9]+)|\/finish)?$/iu.exec(path);
      if (snapshotUploadPath) {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device?.accountId) return respond(res, 401, { error: 'unauthorized' });
        const uploadId = snapshotUploadPath[1];
        const chunkIndex = snapshotUploadPath[2] === undefined ? null : Number(snapshotUploadPath[2]);
        if (req.method === 'GET' && chunkIndex === null) return respond(res, 200, { upload: snapshotUploads.status(uploadId, device.id), ...snapshotUploads.missing(uploadId, device.id) });
        if (req.method === 'PUT' && chunkIndex !== null) {
          const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
          const chunkHash = String(req.headers['x-chunk-sha256'] ?? '');
          if (contentType !== 'application/octet-stream' || !/^[a-f0-9]{64}$/u.test(chunkHash)) return respond(res, 400, { error: 'invalid_upload_chunk_headers' });
          const bytes = await readBody(req, 8 * 1024 * 1024);
          const upload = await snapshotUploads.writeChunk({ uploadId, deviceId: device.id, index: chunkIndex, bytes, sha256: chunkHash });
          return respond(res, 200, { upload });
        }
        if (req.method === 'POST' && chunkIndex === null && path.endsWith('/finish')) {
          if (!jsonContent(req)) return respond(res, 415, { error: 'unsupported_media_type' });
          const body = await jsonBody(req);
          if (typeof body.archiveSha256 !== 'string') return respond(res, 400, { error: 'upload_invalid_finish' });
          const existingUpload = snapshotUploads.status(uploadId, device.id);
          if (body.archiveSha256 !== existingUpload.archiveSha256) return respond(res, 400, { error: 'upload_archive_hash_mismatch' });
          if (existingUpload.status === 'completed' && existingUpload.publishedRevision) {
            const revision = store.revision(existingUpload.publishedRevision);
            if (revision) return respond(res, 200, { snapshot: revision, duplicate: true, upload: existingUpload });
          }
          const assembled = snapshotUploads.assembleToFile(uploadId, device.id);
          let manifest;
          try {
            manifest = isStreamSnapshotFile(assembled.file)
              ? await validateSnapshotFile(assembled.file)
              : decodeSnapshot(readFileSync(assembled.file));
          }
          catch (error) { snapshotUploads.failUpload(uploadId, device.id, error.code ?? 'invalid_snapshot'); return respond(res, 400, { error: error.code ?? 'invalid_snapshot' }); }
          const result = isStreamSnapshotFile(assembled.file)
            ? store.publishFile({ deviceId: device.id, idempotencyKey: assembled.value.idempotencyKey,
              baseRevision: assembled.value.baseRevision, archivePath: assembled.file, archiveBytes: assembled.value.archiveBytes,
              archiveSha256: assembled.value.archiveSha256, formatVersion: manifest.version, manifest })
            : store.publish({ deviceId: device.id, idempotencyKey: assembled.value.idempotencyKey,
              baseRevision: assembled.value.baseRevision, archive: readFileSync(assembled.file), formatVersion: manifest.version, manifest });
          if (result.kind === 'revision-conflict') {
            snapshotUploads.failUpload(uploadId, device.id, 'revision_conflict');
            return respond(res, 409, { error: 'revision_conflict', latestRevision: result.latestRevision,
              ...(result.conflict?.id ? { conflictId: result.conflict.id, branchId: result.branchId, duplicate: result.duplicate } : {}) });
          }
          if (result.kind === 'idempotency-conflict') return respond(res, 409, { error: 'idempotency_key_reused' });
          const upload = snapshotUploads.markCompleted(uploadId, device.id, result.revision.revision);
          return respond(res, result.duplicate ? 200 : 201, { snapshot: result.revision, duplicate: result.duplicate, upload });
        }
        if (req.method === 'DELETE' && chunkIndex === null) { snapshotUploads.cancel(uploadId, device.id); return respond(res, 204); }
      }

      if (path === '/api/v1/snapshots' && req.method === 'POST') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device) return respond(res, 401, { error: 'unauthorized' });
        if (String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== CONTENT_TYPE) {
          return respond(res, 415, { error: 'unsupported_media_type' });
        }
        const baseRevision = String(req.headers['if-match'] ?? '');
        const idempotencyKey = String(req.headers['idempotency-key'] ?? '');
        if (!(baseRevision === 'none' || DEVICE_ID.test(baseRevision)) || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
          return respond(res, 400, { error: 'invalid_revision_headers' });
        }
        const archive = await readBody(req, maxArchiveBytes);
        let manifest;
        try { manifest = decodeSnapshot(archive); }
        catch (error) { return respond(res, 400, { error: error.code ?? 'invalid_snapshot' }); }
        const result = store.publish({ deviceId: device.id, idempotencyKey, baseRevision,
          archive, formatVersion: manifest.version, manifest });
        if (result.kind === 'revision-conflict') return respond(res, 409, { error: 'revision_conflict', latestRevision: result.latestRevision,
          ...(result.conflict?.id ? { conflictId: result.conflict.id, branchId: result.branchId, duplicate: result.duplicate } : {}) });
        if (result.kind === 'idempotency-conflict') return respond(res, 409, { error: 'idempotency_key_reused' });
        return respond(res, result.duplicate ? 200 : 201, { snapshot: result.revision, duplicate: result.duplicate });
      }

      const snapshotPath = /^\/api\/v1\/snapshots\/([0-9a-f-]{36})$/iu.exec(path);
      if (snapshotPath && req.method === 'GET') {
        const device = store.authenticateDevice(bearer(req) ?? '');
        if (!device) return respond(res, 401, { error: 'unauthorized' });
        const temporaryFile = join(snapshotUploads.root, `${randomUUID()}.download`);
        const releaseTemporary = snapshotUploads.trackTemporary(temporaryFile);
        let saved;
        try { saved = store.readRevisionToFile(snapshotPath[1], temporaryFile); }
        catch (error) { releaseTemporary(); throw error; }
        if (!saved) { releaseTemporary(); return respond(res, 404, { error: 'snapshot_not_found' }); }
        const size = statSync(saved.file).size;
        res.writeHead(200, {
          'cache-control': 'no-store',
          'content-type': saved.revision.formatVersion === 3 ? 'application/vnd.coopanion.snapshot' : CONTENT_TYPE,
          'content-length': String(size),
          etag: saved.revision.revision,
          'x-snapshot-sha256': saved.revision.sha256,
        });
        const stream = createReadStream(saved.file);
        const removeTemporary = () => { rmSync(saved.file, { force: true }); releaseTemporary(); };
        stream.once('close', removeTemporary);
        stream.once('error', () => { removeTemporary(); if (!res.headersSent) respond(res, 500, { error: 'snapshot_read_failed' }); else res.destroy(); });
        res.once('close', removeTemporary);
        return stream.pipe(res);
      }
      return respond(res, 404, { error: 'not_found' });
    } catch (error) {
      const requestPath = new URL(req.url ?? '/', 'http://sync.local').pathname;
      if (requestPath === '/api/v1/devices/pair') {
        const status = error?.status === 413 ? 413 : error?.status === 415 ? 415 : error?.status === 400 ? 400 : 500;
        logFailure(requestPath, status, 'pairing');
      }
      if (error?.status === 413) return respond(res, 413, { error: 'request_too_large' });
      if (error?.status === 415) return respond(res, 415, { error: 'unsupported_media_type' });
      if (error?.status === 400) return respond(res, 400, { error: 'invalid_request' });
      console.error('sync server request failed', {
        requestId,
        route: requestPath,
        code: error?.code ?? 'internal',
        stack: error?.stack,
      });
      if (!res.headersSent) respond(res, 500, { error: 'internal' });
      else res.destroy();
    }
  });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://sync.local');
    if (!core || !url.pathname.startsWith('/ws/') || !sessionFor(req)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    try {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
    } catch {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const connect = core.protocol === 'https:' ? tlsConnect : tcpConnect;
    const options = core.protocol === 'https:'
      ? { host: core.hostname, port: Number(core.port || 443), servername: core.hostname }
      : { host: core.hostname, port: Number(core.port || 80) };
    const upstream = connect(options);
    const ready = core.protocol === 'https:' ? 'secureConnect' : 'connect';
    upstream.once(ready, () => {
      const forwarded = Object.entries(req.headers).filter(([name, value]) => name !== 'host' && name !== 'cookie' && name !== 'origin' && value !== undefined)
        .map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`);
      forwarded.push(`host: ${core.host}`, `origin: ${core.origin}`);
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${forwarded.join('\r\n')}\r\n\r\n`);
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  server.on('close', () => { clearInterval(notificationTimer); clearInterval(fileUploadExpiryTimer);
    clearInterval(snapshotUploadCleanupTimer); backupScheduler.stop(); store.close(); });
  if (coreSources && coreSyncIntervalMs) {
    const coreSyncTimer = setInterval(syncCoreChanges, coreSyncIntervalMs);
    coreSyncTimer.unref();
    server.once('close', () => clearInterval(coreSyncTimer));
    queueMicrotask(syncCoreChanges);
  }
  return server;
}
