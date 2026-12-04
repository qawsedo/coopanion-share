const { createHash } = require('node:crypto');

const CONTENT_TYPE = 'application/vnd.coopanion.snapshot+gzip';
const DEVICE_ID = /^[0-9a-f-]{36}$/iu;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/u;
const CHANGE_TYPES = new Set(['memory', 'conversation', 'shared-config', 'extension-data', 'device-config']);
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
    super(code);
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

function createSyncClient({ baseUrl, deviceToken, fetcher = fetch, requestId = null, errorStage = null }) {
  const origin = serverOrigin(baseUrl);
  if (typeof deviceToken !== 'string' || !/^[A-Za-z0-9._~-]{16,256}$/u.test(deviceToken)) {
    throw new TypeError('invalid device token');
  }
  const auth = { authorization: `Bearer ${deviceToken}` };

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
    return response.json();
  }

  return Object.freeze({
    async latest() {
      try { return await json('/api/v1/snapshots/latest'); }
      catch (error) {
        if (error instanceof SyncApiError && error.status === 404 && error.code === 'snapshot_not_found') return null;
        throw error;
      }
    },

    async download(revision) {
      if (typeof revision !== 'string' || !DEVICE_ID.test(revision)) throw new TypeError('invalid revision');
      const response = await fetcher(`${origin}/api/v1/snapshots/${revision}`, { headers: auth });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body);
      }
      const archive = Buffer.from(await response.arrayBuffer());
      const sha256 = createHash('sha256').update(archive).digest('hex');
      if (response.headers.get('etag') !== revision || response.headers.get('x-snapshot-sha256') !== sha256) {
        throw new SyncApiError(502, 'snapshot_integrity_failed');
      }
      return { snapshot: { revision, sha256 }, archive };
    },

    async publish({ archive, baseRevision, idempotencyKey }) {
      if (!Buffer.isBuffer(archive)) throw new TypeError('snapshot archive must be a Buffer');
      if (!(baseRevision === 'none' || DEVICE_ID.test(baseRevision))) throw new TypeError('invalid base revision');
      if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new TypeError('invalid idempotency key');
      const response = await fetcher(`${origin}/api/v1/snapshots`, {
        method: 'POST',
        headers: { ...auth, 'content-type': CONTENT_TYPE, 'if-match': baseRevision, 'idempotency-key': idempotencyKey },
        body: archive,
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body);
      }
      return response.json();
    },

    async appendChange({ objectId, objectType, baseVersion, operationId, payload }) {
      if (typeof objectId !== 'string' || !/^[A-Za-z0-9._/-]{1,240}$/u.test(objectId)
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

    async publishExtension({ name, version, source = 'import', archive, idempotencyKey }) {
      if (typeof name !== 'string' || typeof version !== 'string' || !Buffer.isBuffer(archive)
        || typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new TypeError('invalid extension publication');
      const response = await fetcher(`${origin}/api/v1/extensions/packages`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/zip', 'x-extension-name': name, 'x-extension-version': version,
          'x-extension-source': source, 'idempotency-key': idempotencyKey },
        body: archive,
      });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body);
      }
      return response.json();
    },

    async listExtensions() { return json('/api/v1/extensions'); },

    async downloadExtension(name, version) {
      if (typeof name !== 'string' || typeof version !== 'string') throw new TypeError('invalid extension version');
      const response = await fetcher(`${origin}/api/v1/extensions/${extensionPath(name, version)}`, { headers: auth });
      if (!response.ok) {
        let body = {};
        try { body = await response.json(); } catch { /* non-JSON error response */ }
        throw new SyncApiError(response.status, body.error ?? 'sync_request_failed', body);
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
