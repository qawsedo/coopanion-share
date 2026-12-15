const { createHash, randomUUID } = require('node:crypto');
const { closeSync, fsyncSync, openSync, rmSync, writeSync } = require('node:fs');
const { validateBatchStart, validateBatchPage, validateBatchFinish, batchPageDigest, SYNC_V2_LIMITS } = require('./protocol.cjs');
const { validInventoryEntries } = require('./extension-inventory.cjs');
const { CHUNK_BYTES, hashBytes, validateUploadManifest } = require('./snapshot-upload-format.cjs');

const CONTENT_TYPE = 'application/vnd.coopanion.snapshot+gzip';
const DEVICE_ID = /^[0-9a-f-]{36}$/iu;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/u;
const CHANGE_TYPES = new Set(['memory', 'conversation', 'shared-config', 'extension-data', 'device-config']);
const HISTORY_ITEM_TYPES = new Set([...CHANGE_TYPES, 'snapshot']);
const HISTORY_STATUSES = new Set(['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending', 'unknown']);
const extensionSegment = value => encodeURIComponent(value).replace(/^%40/u, '@');
const extensionPath = (name, version) => `${name.split('/').map(extensionSegment).join('/')}/${encodeURIComponent(version)}`;

function serverOrigin(baseUrl) {
  try {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    return url.toString().replace(/\/$/u, '');
  } catch { throw new TypeError('invalid sync server URL'); }
}

class SyncApiError extends Error {
  constructor(status, code, details = {}, { stage = null, requestId = null } = {}) {
    super(status >= 500 && requestId ? `${code} (${requestId})` : code);
    this.name = 'SyncApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.stage = stage;
    this.requestId = requestId;
  }
}

function attachRequestContext(error, stage, requestId) {
  const contextual = error instanceof Error ? error : new Error(String(error));
  if (stage) contextual.stage = stage;
  if (requestId) contextual.requestId = requestId;
  return contextual;
}

function validHistoryEvent(event) {
  const keys = ['eventId', 'kind', 'startedAt', 'finishedAt', 'status', 'counts', 'requestId', 'errorCode', 'items'];
  const itemKeys = ['objectId', 'objectType', 'direction', 'version', 'status', 'errorCode'];
  return !!event && typeof event === 'object' && !Array.isArray(event)
    && Object.keys(event).every(key => keys.includes(key))
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(event.eventId ?? '')
    && ['incremental', 'snapshot-publish', 'snapshot-restore'].includes(event.kind)
    && ['success', 'partial', 'conflict', 'failed'].includes(event.status)
    && Number.isFinite(Date.parse(event.startedAt)) && Number.isFinite(Date.parse(event.finishedAt))
    && Date.parse(event.finishedAt) >= Date.parse(event.startedAt)
    && !!event.counts && typeof event.counts === 'object' && !Array.isArray(event.counts)
    && Object.keys(event.counts).every(key => ['uploaded', 'applied', 'conflicts', 'skipped', 'failed'].includes(key))
    && ['uploaded', 'applied', 'conflicts', 'skipped', 'failed'].every(key => Number.isSafeInteger(event.counts[key]) && event.counts[key] >= 0 && event.counts[key] <= 50000)
    && (event.requestId == null || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(event.requestId))
    && (event.errorCode == null || /^[a-z0-9_-]{1,80}$/u.test(event.errorCode))
    && Array.isArray(event.items) && event.items.length <= 500 && event.items.every(item => item && typeof item === 'object'
      && !Array.isArray(item) && Object.keys(item).every(key => itemKeys.includes(key))
      && typeof item.objectId === 'string' && item.objectId.length > 0 && Buffer.byteLength(item.objectId) <= 4096
      && HISTORY_ITEM_TYPES.has(item.objectType) && ['upload', 'download'].includes(item.direction)
      && (item.version == null || Number.isSafeInteger(item.version) && item.version >= 1)
      && HISTORY_STATUSES.has(item.status) && (item.errorCode == null || /^[a-z0-9_-]{1,80}$/u.test(item.errorCode)));
}

function validHistoryReference(reference) {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false;
  if (reference.kind === 'batch-item') return DEVICE_ID.test(reference.batchId ?? '')
    && typeof reference.itemId === 'string' && reference.itemId.length > 0 && Buffer.byteLength(reference.itemId) <= 128
    && !/[\u0000-\u001f\u007f]/u.test(reference.itemId);
  if (reference.kind === 'snapshot-entry') return DEVICE_ID.test(reference.revision ?? '')
    && typeof reference.path === 'string' && reference.path.length > 0 && reference.path.length <= 1024;
  return reference.kind === 'change' && /^[A-Za-z0-9:._-]{1,128}$/u.test(reference.eventId ?? '')
    && Number.isSafeInteger(reference.itemIndex) && reference.itemIndex >= 0 && reference.itemIndex < 500;
}

function createSyncClient({ baseUrl, deviceToken, fetcher = fetch, requestId = randomUUID(), errorStage = null }) {
  const origin = serverOrigin(baseUrl);
  if (typeof deviceToken !== 'string' || !/^[A-Za-z0-9._~-]{16,256}$/u.test(deviceToken)) {
    throw new TypeError('invalid device token');
  }
  const auth = { authorization: `Bearer ${deviceToken}` };
  let capabilitiesPromise = null;

  async function json(path, init = {}) {
    let response;
    try {
      response = await fetcher(`${origin}${path}`, {
        ...init,
        headers: { ...auth, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers,
          ...(requestId ? { 'x-request-id': requestId } : {}) },
      });
    } catch (error) { throw attachRequestContext(error, errorStage, requestId); }
    if (!response.ok) {
      let body = {};
      try { body = await response.json(); } catch { /* non-JSON error response */ }
      throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
        stage: errorStage, requestId: response.headers.get('x-request-id') ?? requestId,
      });
    }
    if (response.status === 204) return {};
    return response.json();
  }

  return Object.freeze({
    capabilities() {
      if (!capabilitiesPromise) capabilitiesPromise = json('/api/v1/capabilities').catch(error => {
        capabilitiesPromise = null;
        if (error.status === 404) return { batches: 0 };
        throw error;
      });
      return capabilitiesPromise;
    },
    beginFileUpload({ scopeId, sha256, bytes }) {
      if (!/^[a-f0-9]{64}$/u.test(scopeId ?? '') || !/^[a-f0-9]{64}$/u.test(sha256 ?? '')
        || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > SYNC_V2_LIMITS.maxFileBytes) throw new TypeError('invalid_file_upload');
      return json('/api/v1/file-objects/uploads', { method: 'POST', body: JSON.stringify({ scopeId, sha256, bytes }) });
    },
    putFileChunk({ uploadId, index, bytes, sha256 = createHash('sha256').update(bytes).digest('hex') }) {
      if (!DEVICE_ID.test(uploadId ?? '') || !Number.isSafeInteger(index) || index < 0 || !Buffer.isBuffer(bytes)
        || bytes.length > SYNC_V2_LIMITS.chunkBytes || !/^[a-f0-9]{64}$/u.test(sha256 ?? '')) throw new TypeError('invalid_file_chunk');
      return json(`/api/v1/file-objects/uploads/${uploadId}/chunks/${index}`, { method: 'PUT', body: bytes,
        headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': sha256 } });
    },
    fileUploadStatus({ uploadId }) {
      if (!DEVICE_ID.test(uploadId ?? '')) throw new TypeError('invalid_file_upload');
      return json(`/api/v1/file-objects/uploads/${uploadId}`);
    },
    completeFileUpload({ uploadId }) {
      if (!DEVICE_ID.test(uploadId ?? '')) throw new TypeError('invalid_file_upload');
      return json(`/api/v1/file-objects/uploads/${uploadId}/complete`, { method: 'POST' });
    },
    async downloadFileObject({ sha256, start, end }) {
      if (!/^[a-f0-9]{64}$/u.test(sha256 ?? '') || start !== undefined && (!Number.isSafeInteger(start) || start < 0)
        || end !== undefined && (!Number.isSafeInteger(end) || end < (start ?? 0))) throw new TypeError('invalid_file_range');
      let response;
      try {
        response = await fetcher(`${origin}/api/v1/file-objects/${sha256}`, { headers: { ...auth,
          'x-request-id': requestId, ...(start !== undefined || end !== undefined ? { range: `bytes=${start ?? 0}-${end ?? ''}` } : {}) } });
      } catch (error) { throw attachRequestContext(error, errorStage, requestId); }
      if (!response.ok) {
        let body = {}; try { body = await response.json(); } catch {}
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          stage: errorStage, requestId: response.headers.get('x-request-id') ?? requestId });
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const range = start !== undefined || end !== undefined;
      const contentRange = /^bytes ([0-9]+)-([0-9]+)\/([0-9]+)$/u.exec(response.headers.get('content-range') ?? '');
      if (response.headers.get('x-file-sha256') !== sha256
        || !range && (response.status !== 200 || createHash('sha256').update(bytes).digest('hex') !== sha256)
        || range && (response.status !== 206 || !contentRange
          || Number(contentRange[1]) !== (start ?? 0) || Number(contentRange[2]) !== (end ?? Number(contentRange[2]))
          || Number(contentRange[3]) <= Number(contentRange[2]) || bytes.length !== Number(contentRange[2]) - Number(contentRange[1]) + 1)) {
        throw new SyncApiError(502, 'file_integrity_failed');
      }
      return bytes;
    },
    beginBatch(batch) {
      if (!validateBatchStart(batch)) throw new TypeError('invalid_batch_start');
      return json('/api/v1/batches', { method: 'POST', body: JSON.stringify(batch) });
    },
    putBatchPage({ batchId, page, items, pageDigest = batchPageDigest(items) }) {
      if (!DEVICE_ID.test(batchId) || !Number.isSafeInteger(page) || page < 0
        || page >= Math.ceil(SYNC_V2_LIMITS.batchMaxItems / SYNC_V2_LIMITS.batchPageItems)
        || !validateBatchPage({ items, pageDigest })) throw new TypeError('invalid_batch_page');
      return json(`/api/v1/batches/${batchId}/pages/${page}`, { method: 'PUT', body: JSON.stringify({ items, pageDigest }) });
    },
    finishBatch({ batchId, pageCount, finishedAt }) {
      if (!DEVICE_ID.test(batchId) || !validateBatchFinish({ pageCount, finishedAt })) throw new TypeError('invalid_batch_finish');
      return json(`/api/v1/batches/${batchId}/finish`, { method: 'POST', body: JSON.stringify({ pageCount, finishedAt }) });
    },
    listBatchItems({ batchId, cursor = null, limit = 200 }) {
      if (!DEVICE_ID.test(batchId) || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new TypeError('invalid_batch_query');
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set('cursor', cursor);
      return json(`/api/v1/batches/${batchId}/items?${query}`);
    },
    listBatches({ cursor = null, limit = 100, deviceId = null } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || deviceId !== null && !DEVICE_ID.test(deviceId)) throw new TypeError('invalid_batch_query');
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set('cursor', cursor);
      if (deviceId) query.set('deviceId', deviceId);
      return json(`/api/v1/batches?${query}`);
    },
    async latest() {
      try { return await json('/api/v1/snapshots/latest'); }
      catch (error) {
        if (error instanceof SyncApiError && error.status === 404 && error.code === 'snapshot_not_found') return null;
        throw error;
      }
    },

    async createSnapshotUpload({ baseRevision, idempotencyKey, manifest }) {
      if (!(baseRevision === 'none' || DEVICE_ID.test(baseRevision)) || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new TypeError('invalid upload headers');
      validateUploadManifest(manifest);
      return json('/api/v1/snapshot-uploads', { method: 'POST', headers: { 'if-match': baseRevision, 'idempotency-key': idempotencyKey }, body: JSON.stringify({ manifest }) });
    },

    async snapshotUploadStatus(uploadId) {
      if (!DEVICE_ID.test(uploadId)) throw new TypeError('invalid upload id');
      return json(`/api/v1/snapshot-uploads/${uploadId}`);
    },

    async putSnapshotUploadChunk({ uploadId, index, bytes, sha256 = hashBytes(bytes) }) {
      if (!DEVICE_ID.test(uploadId) || !Number.isSafeInteger(index) || index < 0 || !Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > CHUNK_BYTES) throw new TypeError('invalid upload chunk');
      if (!/^[a-f0-9]{64}$/u.test(sha256) || hashBytes(bytes) !== sha256) throw new TypeError('invalid upload chunk hash');
      let response;
      try {
        response = await fetcher(`${origin}/api/v1/snapshot-uploads/${uploadId}/chunks/${index}`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/octet-stream', 'content-length': String(bytes.length), 'x-chunk-sha256': sha256, 'x-request-id': requestId }, body: bytes });
      } catch (error) { throw attachRequestContext(error, errorStage, requestId); }
      if (!response.ok) {
        let body = {}; try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, { requestId: response.headers.get('x-request-id') ?? requestId });
      }
      return response.json();
    },

    async finishSnapshotUpload({ uploadId, archiveSha256 }) {
      if (!DEVICE_ID.test(uploadId) || !/^[a-f0-9]{64}$/u.test(archiveSha256)) throw new TypeError('invalid upload finish');
      return json(`/api/v1/snapshot-uploads/${uploadId}/finish`, { method: 'POST', body: JSON.stringify({ archiveSha256 }) });
    },

    async cancelSnapshotUpload(uploadId) {
      if (!DEVICE_ID.test(uploadId)) throw new TypeError('invalid upload id');
      return json(`/api/v1/snapshot-uploads/${uploadId}`, { method: 'DELETE' });
    },

    async download(revision) {
      if (typeof revision !== 'string' || !DEVICE_ID.test(revision)) throw new TypeError('invalid revision');
      const response = await fetcher(`${origin}/api/v1/snapshots/${revision}`, {
        headers: { ...auth, 'x-request-id': requestId },
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          requestId: response.headers.get('x-request-id') ?? requestId,
        });
      }
      const archive = Buffer.from(await response.arrayBuffer());
      const sha256 = createHash('sha256').update(archive).digest('hex');
      if (response.headers.get('etag') !== revision || response.headers.get('x-snapshot-sha256') !== sha256) {
        throw new SyncApiError(502, 'snapshot_integrity_failed');
      }
      return { snapshot: { revision, sha256 }, archive };
    },

    async downloadToFile(revision, file) {
      if (typeof revision !== 'string' || !DEVICE_ID.test(revision)) throw new TypeError('invalid revision');
      if (typeof file !== 'string' || !file) throw new TypeError('invalid snapshot path');
      const response = await fetcher(`${origin}/api/v1/snapshots/${revision}`, {
        headers: { ...auth, 'x-request-id': requestId },
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          requestId: response.headers.get('x-request-id') ?? requestId,
        });
      }
      if (!response.body) throw new SyncApiError(502, 'snapshot_invalid_archive');
      const descriptor = openSync(file, 'wx', 0o600);
      const hash = createHash('sha256');
      let bytes = 0;
      let complete = false;
      try {
        for await (const chunk of response.body) {
          const value = Buffer.from(chunk);
          hash.update(value);
          bytes += value.length;
          let offset = 0;
          while (offset < value.length) offset += writeSync(descriptor, value, offset, value.length - offset);
        }
        const sha256 = hash.digest('hex');
        if (response.headers.get('etag') !== revision || response.headers.get('x-snapshot-sha256') !== sha256) {
          throw new SyncApiError(502, 'snapshot_integrity_failed');
        }
        fsyncSync(descriptor);
        complete = true;
        return { snapshot: { revision, sha256, bytes } };
      } finally {
        closeSync(descriptor);
        if (!complete) rmSync(file, { force: true });
      }
    },

    async publish({ archive, baseRevision, idempotencyKey }) {
      if (!Buffer.isBuffer(archive)) throw new TypeError('snapshot archive must be a Buffer');
      if (!(baseRevision === 'none' || DEVICE_ID.test(baseRevision))) throw new TypeError('invalid base revision');
      if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new TypeError('invalid idempotency key');
      const response = await fetcher(`${origin}/api/v1/snapshots`, {
        method: 'POST',
        headers: { ...auth, 'content-type': CONTENT_TYPE, 'if-match': baseRevision, 'idempotency-key': idempotencyKey,
          'x-request-id': requestId },
        body: archive,
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          requestId: response.headers.get('x-request-id') ?? requestId,
        });
      }
      return response.json();
    },

    async appendChange({ objectId, objectType, baseVersion, operationId, payload }) {
      if (typeof objectId !== 'string' || Buffer.byteLength(objectId) > 4096 || !/^[A-Za-z0-9@~._/-]{1,4096}$/u.test(objectId)
        || objectId.split('/').some(part => !part || part === '.' || part === '..')
        || !CHANGE_TYPES.has(objectType)
        || !(baseVersion === null || Number.isSafeInteger(baseVersion) && baseVersion >= 1)
        || typeof operationId !== 'string' || !IDEMPOTENCY_KEY.test(operationId)) throw new TypeError('invalid change');
      const encoded = JSON.stringify(payload);
      const payloadDigest = createHash('sha256').update(encoded).digest('hex');
      return json('/api/v1/changes', { method: 'POST', headers: { 'idempotency-key': operationId },
        body: JSON.stringify({ objectId, objectType, baseVersion, operationId, payload, payloadDigest }) });
    },

    async listChanges({ after = 0, limit = 100 } = {}) {
      if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
        throw new TypeError('invalid change cursor');
      }
      return json(`/api/v1/changes?after=${after}&limit=${limit}`);
    },

    async resolveConflict({ conflictId, expectedVersion, operationId, payload }) {
      if (typeof conflictId !== 'string' || !DEVICE_ID.test(conflictId)
        || !(expectedVersion === null || Number.isSafeInteger(expectedVersion) && expectedVersion >= 1)
        || typeof operationId !== 'string' || !IDEMPOTENCY_KEY.test(operationId)) throw new TypeError('invalid conflict resolution');
      return json(`/api/v1/auth/change-conflicts/${conflictId}`, { method: 'POST', headers: { 'idempotency-key': operationId },
        body: JSON.stringify({ expectedVersion, operationId, payload }) });
    },

    async acknowledgeChanges(cursor) {
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new TypeError('invalid change cursor');
      return json('/api/v1/changes/ack', { method: 'POST', body: JSON.stringify({ cursor }) });
    },

    async reportHistoryEvent(event) {
      if (!validHistoryEvent(event)) throw new TypeError('invalid sync history event');
      return json('/api/v1/history/events', { method: 'POST', body: JSON.stringify(event) });
    },

    async listHistory(filters = {}) {
      const allowed = ['cursor', 'limit', 'deviceId', 'kind', 'status', 'objectType', 'direction', 'itemStatus', 'from', 'to', 'keyword'];
      if (!filters || typeof filters !== 'object' || Array.isArray(filters) || Object.keys(filters).some(key => !allowed.includes(key))) {
        throw new TypeError('invalid history filters');
      }
      const limit = filters.limit ?? 100;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100
        || filters.cursor != null && (typeof filters.cursor !== 'string' || filters.cursor.length > 2048)
        || filters.deviceId != null && !DEVICE_ID.test(filters.deviceId)
        || filters.kind != null && !['incremental', 'snapshot-publish', 'snapshot-restore'].includes(filters.kind)
        || filters.status != null && !['success', 'partial', 'conflict', 'failed'].includes(filters.status)
        || filters.objectType != null && !HISTORY_ITEM_TYPES.has(filters.objectType)
        || filters.direction != null && !['upload', 'download'].includes(filters.direction)
        || filters.itemStatus != null && !HISTORY_STATUSES.has(filters.itemStatus)
        || filters.from != null && !Number.isFinite(Date.parse(filters.from))
        || filters.to != null && !Number.isFinite(Date.parse(filters.to))
        || filters.keyword != null && (typeof filters.keyword !== 'string' || Buffer.byteLength(filters.keyword) > 200)) {
        throw new TypeError('invalid history filters');
      }
      const query = new URLSearchParams({ limit: String(limit) });
      for (const key of allowed) if (filters[key] != null) query.set(key, String(filters[key]));
      return json(`/api/v1/history?${query}`);
    },

    async listSnapshots({ deviceId = null, cursor = null, limit = 100 } = {}) {
      if (!(deviceId === null || DEVICE_ID.test(deviceId)) || !(cursor === null || typeof cursor === 'string' && cursor.length <= 2048)
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('invalid snapshot query');
      const query = new URLSearchParams({ limit: String(limit) });
      if (deviceId) query.set('deviceId', deviceId);
      if (cursor) query.set('cursor', cursor);
      return json(`/api/v1/history/snapshots?${query}`);
    },

    async listSnapshotEntries(revision, { cursor = null, limit = 100 } = {}) {
      if (!DEVICE_ID.test(revision ?? '') || !(cursor === null || typeof cursor === 'string' && cursor.length <= 2048)
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('invalid snapshot entry query');
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set('cursor', cursor);
      return json(`/api/v1/history/snapshots/${revision}/entries?${query}`);
    },

    async previewHistory(reference, { reveal = false } = {}) {
      if (!validHistoryReference(reference) || typeof reveal !== 'boolean') throw new TypeError('invalid history preview reference');
      return json('/api/v1/history/preview', { method: 'POST', body: JSON.stringify({ ...reference, reveal }) });
    },

    async downloadHistory(reference) {
      if (!validHistoryReference(reference)) throw new TypeError('invalid history download reference');
      let response;
      try {
        response = await fetcher(`${origin}/api/v1/history/download`, {
          method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'x-request-id': requestId },
          body: JSON.stringify(reference),
        });
      } catch (error) { throw attachRequestContext(error, errorStage, requestId); }
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch {}
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          requestId: response.headers.get('x-request-id') ?? requestId,
        });
      }
      return Buffer.from(await response.arrayBuffer());
    },

    async publishExtension({ name, version, source = 'import', archive, idempotencyKey }) {
      if (typeof name !== 'string' || typeof version !== 'string' || !Buffer.isBuffer(archive)
        || typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new TypeError('invalid extension publication');
      const response = await fetcher(`${origin}/api/v1/extensions/packages`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/zip', 'x-extension-name': name, 'x-extension-version': version,
          'x-extension-source': source, 'idempotency-key': idempotencyKey, 'x-request-id': requestId },
        body: archive,
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          requestId: response.headers.get('x-request-id') ?? requestId,
        });
      }
      return response.json();
    },

    async listExtensions() { return json('/api/v1/extensions'); },

    async reportExtensionScopes(scopes) {
      if (!Array.isArray(scopes) || scopes.length > 1000 || scopes.some(scope => !scope || typeof scope.name !== 'string'
        || !/^[a-f0-9]{64}$/u.test(scope.scopeId ?? '') || typeof scope.version !== 'string'
        || !/^[a-f0-9]{64}$/u.test(scope.scopeProof ?? '')
        || Object.keys(scope).some(key => !['name', 'scopeId', 'version', 'scopeProof'].includes(key)))) {
        throw new TypeError('invalid_extension_scopes');
      }
      const body = JSON.stringify({ scopes });
      if (Buffer.byteLength(body) > 1024 * 1024) throw new TypeError('extension_scopes_too_large');
      return json('/api/v1/extensions/scopes', { method: 'PUT', body });
    },

    async listExtensionScopes() { return json('/api/v1/extensions/scopes'); },

    async reportExtensionInstallations(installations) {
      if (!Array.isArray(installations)) throw new TypeError('invalid extension installations');
      return json('/api/v1/extensions/installations', { method: 'PUT', body: JSON.stringify({ installations }) });
    },

    async reportExtensionInventory(report) {
      if (!report || report.protocolVersion !== 2 || !Number.isSafeInteger(report.generation) || report.generation < 1
        || !validInventoryEntries(report.extensions)) throw new TypeError('invalid_extension_inventory');
      const body = JSON.stringify(report);
      if (Buffer.byteLength(body) > 1024 * 1024) throw new TypeError('extension_inventory_too_large');
      return json('/api/v1/extensions/inventory', { method: 'PUT', body });
    },

    reportExtensionApply(receipt) {
      return json('/api/v1/extension-applies', { method: 'POST', body: JSON.stringify(receipt) });
    },

    async downloadExtension(name, version) {
      if (typeof name !== 'string' || typeof version !== 'string') throw new TypeError('invalid extension version');
      const response = await fetcher(`${origin}/api/v1/extensions/${extensionPath(name, version)}`, {
        headers: { ...auth, 'x-request-id': requestId },
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body, {
          requestId: response.headers.get('x-request-id') ?? requestId,
        });
      }
      return { archive: Buffer.from(await response.arrayBuffer()), sha256: response.headers.get('x-extension-sha256') };
    },
  });
}

async function enrollSyncDevice({ baseUrl, pairingCode, label, fetcher = fetch, requestId = null }) {
  const origin = serverOrigin(baseUrl);
  if (typeof pairingCode !== 'string' || !/^[A-Fa-f0-9]{12}$/u.test(pairingCode.trim())) {
    throw new TypeError('invalid pairing code');
  }
  if (typeof label !== 'string' || !label.trim() || Buffer.byteLength(label.trim()) > 160) throw new TypeError('invalid device label');
  let response;
  try {
    response = await fetcher(`${origin}/api/v1/devices/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(requestId ? { 'x-request-id': requestId } : {}) },
      body: JSON.stringify({ code: pairingCode.trim(), label: label.trim() }),
    });
  } catch (error) { throw attachRequestContext(error, 'pairing', requestId); }
  if (!response.ok) {
    let code = 'sync_request_failed';
    try { code = (await response.json()).error ?? code; } catch { /* non-JSON error response */ }
    throw new SyncApiError(response.status, code, {}, { stage: 'pairing', requestId: response.headers.get('x-request-id') ?? requestId });
  }
  return response.json();
}

module.exports = { createSyncClient, enrollSyncDevice, SyncApiError };
