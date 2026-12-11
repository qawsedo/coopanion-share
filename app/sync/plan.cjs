'use strict';
/** Version-bound manual plans retain frozen content in encrypted local storage. */
const { createHash, randomUUID } = require('node:crypto');
const { existsSync, readFileSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, rmSync, unlinkSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { canonicalJson } = require('./protocol.cjs');
const { captureFile } = require('./file-snapshot.cjs');
const { normalizeTransferItem } = require('./batch-result.cjs');
const PLAN_TTL_MS = 10 * 60 * 1000;
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const failure = code => Object.assign(new Error(code), { code, status: 409 });

function createSyncPlanManager({ stateFile, safeStorage, source, coordinator, desktopManager, runOperation, client, clock = Date.now, executeIncremental = null, diagnosticLog = null }) {
  let active = null;
  function save(value) {
    if (!safeStorage.isEncryptionAvailable()) throw failure('sync_encryption_unavailable');
    mkdirSync(dirname(stateFile), { recursive: true, mode: 0o700 });
    const temporary = `${stateFile}.${randomUUID()}.tmp`;
    const fd = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(fd, safeStorage.encryptString(JSON.stringify(value))); fsyncSync(fd); }
    finally { closeSync(fd); }
    try { renameSync(temporary, stateFile); } catch (error) { rmSync(temporary, { force: true }); throw error; }
  }
  function read() {
    if (!existsSync(stateFile)) return null;
    if (!safeStorage.isEncryptionAvailable()) throw failure('sync_encryption_unavailable');
    return JSON.parse(safeStorage.decryptString(readFileSync(stateFile)));
  }
  function clear() { active = null; if (existsSync(stateFile)) unlinkSync(stateFile); }
  function current() {
    const value = active ?? read();
    if (value && clock() >= Date.parse(value.expiresAt)) { clear(); return null; }
    active = value;
    return value;
  }
  const connection = () => {
    const status = desktopManager.status();
    if (!status.connected) throw failure('sync_device_not_connected');
    return { deviceId: status.deviceId, serverUrl: status.serverUrl, baseRevision: status.baseRevision };
  };
  const api = () => typeof client === 'function' ? client() : client;
  const report = (operationId, kind, stage, outcome, details = {}) => {
    try { diagnosticLog?.write({ operationId, kind, stage, outcome, ...details }); } catch { /* diagnostics do not interrupt sync */ }
  };
  async function measured(reportStage, stage, run, summary = () => ({})) {
    const started = clock(); reportStage(stage, 'started');
    try {
      const value = await run();
      reportStage(stage, 'completed', { durationMs: Math.max(0, clock() - started), ...summary(value) });
      return value;
    } catch (error) {
      reportStage(stage, 'failed', { durationMs: Math.max(0, clock() - started), error });
      throw error;
    }
  }
  async function remoteState(reportStage = () => {}) {
    const service = api();
    const latest = await measured(reportStage, 'remote-latest', () => service.latest());
    let after = 0; const changes = []; const conflicts = []; const resolutions = [];
    while (true) {
      const page = await measured(reportStage, 'remote-changes-page', () => service.listChanges({ after, limit: 500 }), value => ({ entryCount: value.changes.length }));
      changes.push(...page.changes); conflicts.push(...(page.conflicts ?? [])); resolutions.push(...(page.resolutions ?? []));
      if (!page.hasMore) return { revision: latest?.snapshot.revision ?? null, cursor: page.cursor, changes, conflicts, resolutions };
      if (page.cursor <= after) throw failure('sync_invalid_remote_cursor');
      after = page.cursor;
    }
  }
  async function localState(reportStage = () => {}) {
    const preview = await measured(reportStage, 'local-scan', () => coordinator.preview(), value => ({ entryCount: (value.records ?? []).length + (value.files ?? []).length }));
    const records = [...(preview.records ?? source.scan())];
    for (const file of preview.files ?? []) {
      mkdirSync(dirname(stateFile), { recursive: true, mode: 0o700 });
      const destination = join(dirname(stateFile), `.capture-${randomUUID()}`);
      try {
        const captured = await captureFile({ file: file.file, destination });
        records.push({ objectId: file.objectId, objectType: file.objectType, scopeId: file.scopeId, path: file.path,
          payload: { kind: 'file', scopeId: file.scopeId, path: file.path, contentBase64: readFileSync(destination).toString('base64') } });
      } finally { rmSync(destination, { force: true }); }
    }
    const { files, ...metadata } = preview;
    return { ...metadata, records };

  }
  const payloadDigest = record => {
    const payload = record.payload;
    if (payload?.kind === 'file' && payload.scopeId && payload.contentBase64) {
      const bytes = Buffer.from(payload.contentBase64, 'base64');
      return digest({ kind: 'file-reference', scopeId: payload.scopeId, path: payload.path,
        object: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, mediaType: 'application/octet-stream' }, formatVersion: 2 });
    }
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  };
  const publicPlan = value => ({ planId: value.planId, kind: value.kind, createdAt: value.createdAt, expiresAt: value.expiresAt,
    localDigest: value.localDigest, remoteBases: value.remoteBases, items: value.items,
    totalBytes: value.items.reduce((total, item) => total + (item.bytes ?? 0), 0), excluded: value.excluded ?? [], backupDir: value.prepared?.backupDir ?? null });
  async function prepareInternal({ kind, revision = null }, operationId, reportStage) {
    if (!['incremental', 'snapshot-publish', 'snapshot-restore'].includes(kind)) throw new TypeError('invalid_sync_plan_kind');
    const identity = connection();
    const remote = await measured(reportStage, 'remote-state', () => remoteState(reportStage), value => ({ entryCount: value.changes.length + value.conflicts.length + value.resolutions.length }));
    const local = await measured(reportStage, 'local-state', () => localState(reportStage), value => ({ entryCount: value.records.length }));
    let prepared = null; let items = [];
    if (kind === 'incremental') {
      const byObject = new Map((local.pending ?? []).map(item => [item.objectId, item]));
      for (const record of local.records) {
        const head = local.heads?.[record.objectId];
        if (head?.digest !== payloadDigest(record) && !byObject.has(record.objectId)) byObject.set(record.objectId, { ...record, baseVersion: head?.version ?? null });
      }
      for (const record of byObject.values()) {
        const raw = record.payload?.contentBase64;
        items.push(normalizeTransferItem({ ...record, path: record.objectType === 'memory' ? undefined : record.payload?.path,
          direction: 'upload', status: 'pending', action: record.payload?.kind === 'deleted' ? 'delete' : record.baseVersion == null ? 'create' : 'update',
          bytes: raw ? Buffer.from(raw, 'base64').length : Buffer.byteLength(JSON.stringify(record.payload ?? {})) }));
      }
      for (const change of remote.changes) if (change.deviceId !== identity.deviceId && change.sequence > (local.cursor ?? 0)) {
        items.push(normalizeTransferItem({ ...change, path: change.objectType === 'memory' ? undefined : change.payload?.path, direction: 'download', status: 'pending' }));
      }
    } else {
      const previous = read();
      if (previous?.status === 'failed' && previous.kind === kind && digest(previous.identity) === digest(identity) && previous.localDigest === digest(local) && previous.remoteBases.digest === digest(remote)) prepared = previous.prepared;
      else prepared = await measured(reportStage, kind === 'snapshot-publish' ? 'snapshot-publish' : 'snapshot-restore', () => kind === 'snapshot-publish'
        ? desktopManager.prepareSnapshot({ onDiagnostic: reportStage })
        : desktopManager.prepareRestore({ revision: revision ?? remote.revision, onDiagnostic: reportStage }), value => ({ entryCount: value.items.length, archiveBytes: Buffer.byteLength(value.archive ?? '', 'base64') }));
      items = prepared.items;
    }
    const value = { planId: randomUUID(), operationId, kind, identity, createdAt: new Date(clock()).toISOString(), expiresAt: new Date(clock() + PLAN_TTL_MS).toISOString(),
      localDigest: digest(local), remoteBases: { revision: remote.revision, cursor: remote.cursor, digest: digest(remote) }, local, remote, prepared, items,
      excluded: prepared?.excluded ?? local.excluded ?? [] };
    save(value); active = value;
    return publicPlan(value);
  }
  return Object.freeze({
    hasReservation() { const value = current(); return !!value && value.status !== 'failed'; },
    prepare(input) { return runOperation(async () => {
      const operationId = randomUUID(); const kind = input?.kind;
      const reportStage = (stage, outcome, details = {}) => report(operationId, kind, stage, outcome, details);
      reportStage('prepare', 'started');
      try {
        const result = await prepareInternal(input, operationId, reportStage);
        reportStage('prepare', 'completed', { entryCount: result.items.length });
        return result;
      } catch (error) {
        reportStage('prepare', 'failed', { error });
        throw error;
      }
    }); },
    cancel({ planId }) { return runOperation(() => { if (current()?.planId === planId) clear(); return { cancelled: true }; }); },
    execute({ planId }) { return runOperation(async () => {
      const value = current();
      if (!value || value.planId !== planId) throw failure('sync_plan_expired');
      const operationId = value.operationId ?? randomUUID();
      const reportStage = (stage, outcome, details = {}) => report(operationId, value.kind, stage, outcome, details);
      reportStage('execute', 'started');
      try {
        if (digest(connection()) !== digest(value.identity)) { clear(); throw failure('sync_plan_changed'); }
        const local = await measured(reportStage, 'local-state', () => localState(reportStage), result => ({ entryCount: result.records.length }));
        const remote = await measured(reportStage, 'remote-state', () => remoteState(reportStage), result => ({ entryCount: result.changes.length + result.conflicts.length + result.resolutions.length }));
        const validPrepared = !value.prepared || await measured(reportStage, 'validate-prepared-content', () => desktopManager.validatePrepared(value.prepared, { onDiagnostic: reportStage }));
        if (digest(local) !== value.localDigest || digest(remote) !== value.remoteBases.digest || !validPrepared) {
          clear(); throw failure('sync_plan_changed');
        }
        const result = value.kind === 'incremental'
          ? await (executeIncremental ?? (input => coordinator.executePrepared(input)))({ records: value.local.records, remote: value.remote })
          : value.kind === 'snapshot-publish' ? await desktopManager.publishPrepared(value.prepared, { onDiagnostic: reportStage }) : await desktopManager.restorePrepared(value.prepared, { onDiagnostic: reportStage });
        clear(); reportStage('execute', 'completed'); return result;
      } catch (error) {
        if (current()?.planId === value.planId) { value.status = 'failed'; save(value); active = null; }
        reportStage('execute', 'failed', { error }); throw error;
      }
    }); },
  });
}
module.exports = { createSyncPlanManager, PLAN_TTL_MS };
