import { afterEach, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { hashPassword } from '../sync-server/auth.mjs';
import { createSyncFixture } from './helpers/sync-fixture.mjs';

const require = createRequire(import.meta.url);
const { createSyncClient } = require('../app/sync/client.cjs');
const { normalizeTransferItem } = require('../app/sync/batch-result.cjs');
const fixtures = [];
afterEach(async () => { for (const f of fixtures.splice(0)) await f.close(); });
async function fixture() { const f = await createSyncFixture(); fixtures.push(f); return f; }
const deviceRequest = (f, path, body, token = f.token) => fetch(`${f.baseUrl}${path}`, {
  method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
    ...(body?.operationId ? { 'idempotency-key': body.operationId } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const accountRequest = (f, path, body, identity = f) => fetch(`${f.baseUrl}${path}`, {
  method: body === undefined ? 'GET' : 'POST', headers: { cookie: identity.cookie, 'content-type': 'application/json', 'x-csrf-token': identity.csrfToken },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
function database(f) { return new DatabaseSync(join(f.root, 'server', 'sync.sqlite')); }
async function batch(f, items, token = f.token) {
  const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: token });
  const batchId = randomUUID();
  await client.beginBatch({ protocolVersion: 2, batchId, parentBatchId: null, kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() });
  for (let page = 0; page * 200 < items.length; page++) await client.putBatchPage({ batchId, page, items: items.slice(page * 200, (page + 1) * 200) });
  await client.finishBatch({ batchId, pageCount: Math.ceil(items.length / 200), finishedAt: new Date().toISOString() });
  return batchId;
}
const memoryItem = (overrides = {}) => normalizeTransferItem({ itemId: 'memory-item', objectId: 'memory/p666978747572652e6a736f6e',
  objectType: 'memory', direction: 'upload', status: 'uploaded', version: 1, ...overrides });
async function memoryChange(f, token = f.token, { content = { apiKey: 'fixture-private-credential', note: 'visible fixture note' }, baseVersion = null } = {}) {
  const bytes = Buffer.from(JSON.stringify(content));
  const payload = { kind: 'file', path: 'p666978747572652e6a736f6e', contentBase64: bytes.toString('base64') };
  const operationId = randomUUID();
  const response = await deviceRequest(f, '/api/v1/changes', { operationId, objectId: memoryItem().objectId,
    objectType: 'memory', baseVersion, payload, payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }, token);
  expect(response.status).toBe(201);
  return { content, bytes, version: (await response.json()).version };
}
async function otherAccount(f) {
  const password = 'second fixture password';
  const db = database(f);
  db.prepare('INSERT INTO accounts(id,email,password_hash,created_at) VALUES (?,?,?,?)')
    .run(randomUUID(), 'second@example.test', await hashPassword(password), new Date().toISOString());
  db.close();
  const response = await fetch(`${f.baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'second@example.test', password }) });
  expect(response.status).toBe(200);
  const cookie = response.headers.get('set-cookie').split(';', 1)[0];
  const { csrfToken } = await response.json();
  const codeResponse = await accountRequest(f, '/api/v1/auth/pairing-codes', {}, { cookie, csrfToken });
  const { code } = await codeResponse.json();
  const enrollment = await fetch(`${f.baseUrl}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, label: 'second account desktop' }) });
  expect(enrollment.status).toBe(201);
  return { cookie, csrfToken, ...(await enrollment.json()) };
}

it('negotiates paginated batch history while preserving default legacy history', async () => {
  const f = await fixture();
  const first = await batch(f, [memoryItem()]);
  const second = await batch(f, [memoryItem({ itemId: 'second-item', status: 'failed', errorCode: 'fixture_failed' })]);
  for (const account of [false, true]) {
    const route = account ? '/api/v1/auth/data/history' : '/api/v1/history';
    const request = account ? accountRequest : deviceRequest;
    const response = await request(f, `${route}?protocolVersion=2&limit=1`);
    expect(response.status).toBe(200);
    const page = await response.json();
    expect(page).toMatchObject({ protocolVersion: 2, hasMore: true, batches: [expect.objectContaining({ itemCount: 1 })] });
    const next = await (await request(f, `${route}?protocolVersion=2&limit=1&cursor=${encodeURIComponent(page.cursor)}`)).json();
    expect(next.hasMore).toBe(false);
    expect(new Set([...page.batches, ...next.batches].map(item => item.batchId))).toEqual(new Set([first, second]));
    expect(await (await request(f, route)).json()).toMatchObject({ events: expect.any(Array) });
    const failed = await (await request(f, `${route}?protocolVersion=2&status=failed`)).json();
    expect(failed.batches.map(item => item.batchId)).toEqual([second]);
    expect((await request(f, `${route}?protocolVersion=2&limit=201`)).status).toBe(400);
    expect((await request(f, `${route}?protocolVersion=2&cursor=invalid`)).status).toBe(400);
  }
});

it('redacts a stored Memory version and audits explicit reveals and downloads from both APIs', async () => {
  const f = await fixture();
  const memory = await memoryChange(f);
  const receiver = await f.enroll('receiving desktop');
  const batchId = await batch(f, [memoryItem({ direction: 'download', status: 'applied', applyStatus: 'applied', version: memory.version })], receiver.token);
  await memoryChange(f, f.token, { baseVersion: memory.version, content: { apiKey: 'later-private-credential', note: 'later version' } });
  const reference = { kind: 'batch-item', batchId, itemId: 'memory-item' };
  const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: receiver.token });
  expect(await client.previewHistory(reference)).toMatchObject({ content: { apiKey: '[REDACTED]', note: memory.content.note }, redacted: true });
  expect(await client.previewHistory(reference, { reveal: true })).toMatchObject({ content: memory.content, redacted: false });
  expect(await client.downloadHistory(reference)).toEqual(memory.bytes);
  const preview = await accountRequest(f, '/api/v1/auth/data/preview', reference);
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({ content: { apiKey: '[REDACTED]' }, redacted: true });
  expect(await (await accountRequest(f, '/api/v1/auth/data/preview', { ...reference, reveal: true })).json())
    .toMatchObject({ content: memory.content, redacted: false });
  const download = await accountRequest(f, '/api/v1/auth/data/download', reference);
  expect(Buffer.from(await download.arrayBuffer())).toEqual(memory.bytes);
  const db = database(f);
  const access = db.prepare('SELECT device_id AS deviceId,object_kind AS objectKind,object_id AS objectId,action FROM sync_access_audit ORDER BY id').all();
  db.close();
  expect(access).toEqual([
    { deviceId: receiver.device.id, objectKind: 'batch-item', objectId: `${batchId}:memory-item`, action: 'preview-reveal' },
    { deviceId: receiver.device.id, objectKind: 'batch-item', objectId: `${batchId}:memory-item`, action: 'download' },
    { deviceId: null, objectKind: 'batch-item', objectId: `${batchId}:memory-item`, action: 'preview-reveal' },
    { deviceId: null, objectKind: 'batch-item', objectId: `${batchId}:memory-item`, action: 'download' },
  ]);
  expect(JSON.stringify(access)).not.toContain(memory.content.apiKey);
});

it('reads every detail of a 501-item batch selected through v2 history', async () => {
  const f = await fixture();
  const items = Array.from({ length: 501 }, (_, i) => memoryItem({ itemId: `detail-${i}` }));
  const batchId = await batch(f, items);
  const history = await (await deviceRequest(f, '/api/v1/history?protocolVersion=2')).json();
  expect(history.batches).toMatchObject([{ batchId, itemCount: items.length }]);
  const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
  const received = []; let cursor = null;
  do {
    const page = await client.listBatchItems({ batchId: history.batches[0].batchId, cursor, limit: 200 });
    received.push(...page.items); cursor = page.cursor;
  } while (cursor);
  expect(received).toEqual(items);
});

it('isolates batch references by account, rejects missing items and requires account CSRF', async () => {
  const f = await fixture();
  await memoryChange(f);
  const batchId = await batch(f, [memoryItem()]);
  const other = await otherAccount(f);
  const reference = { kind: 'batch-item', batchId, itemId: 'memory-item' };
  for (const operation of ['preview', 'download']) {
    expect((await accountRequest(f, `/api/v1/auth/data/${operation}`, reference, other)).status).toBe(404);
    expect((await deviceRequest(f, `/api/v1/history/${operation}`, reference, other.token)).status).toBe(404);
    expect((await deviceRequest(f, `/api/v1/history/${operation}`, { ...reference, itemId: 'missing-item' })).status).toBe(404);
    expect((await fetch(`${f.baseUrl}/api/v1/auth/data/${operation}`, { method: 'POST',
      headers: { cookie: f.cookie, 'content-type': 'application/json' }, body: JSON.stringify(reference) })).status).toBe(403);
  }
  expect(await (await accountRequest(f, '/api/v1/auth/data/history?protocolVersion=2', undefined, other)).json()).toMatchObject({ batches: [] });
  const foreignPayloadBatch = await batch(f, [memoryItem()], other.token);
  expect((await deviceRequest(f, '/api/v1/history/preview', { ...reference, batchId: foreignPayloadBatch }, other.token)).status).toBe(404);
  expect((await deviceRequest(f, '/api/v1/history/preview', { ...reference, reveal: 'true' })).status).toBe(400);
});

it('returns unsupported content for extension metadata and outcomes without an actual stored version', async () => {
  const f = await fixture();
  const unsupported = [
    memoryItem({ itemId: 'package', objectType: 'extension-package', objectId: 'extension/fixture-tools/1.0.0', extensionName: 'fixture-tools', version: null }),
    memoryItem({ itemId: 'scope', objectType: 'extension-scope', objectId: 'extension-scope/fixture-tools' }),
    memoryItem({ itemId: 'inventory', objectType: 'extension-inventory', objectId: 'extension-inventory' }),
    memoryItem({ itemId: 'pending', status: 'pending' }),
    memoryItem({ itemId: 'no-version', version: null }),
  ];
  const batchId = await batch(f, unsupported);
  for (const item of unsupported) {
    for (const operation of ['preview', 'download']) {
      const response = await deviceRequest(f, `/api/v1/history/${operation}`, { kind: 'batch-item', batchId, itemId: item.itemId });
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({ error: 'batch_item_content_unsupported' });
    }
  }
});

it('keeps unsupported file-object formats out of previews and allows binary legacy files only as downloads', async () => {
  const f = await fixture();
  const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
  const binary = Buffer.from([0, 1, 255, 254, 10]);
  const binaryObjectId = 'memory/p62696e617279';
  const modernObjectId = 'memory/p6d6f6465726e';
  const modern = await client.appendChange({ objectId: modernObjectId, objectType: 'memory', baseVersion: null,
    operationId: randomUUID(), payload: { kind: 'file-object', objectKey: 'fixture-file-object', chunks: [] } });
  const legacy = await client.appendChange({ objectId: binaryObjectId, objectType: 'memory', baseVersion: null,
    operationId: randomUUID(), payload: { kind: 'file', path: 'p62696e617279', contentBase64: binary.toString('base64') } });
  const batchId = await batch(f, [memoryItem({ itemId: 'modern', objectId: modernObjectId, version: modern.version }),
    memoryItem({ itemId: 'binary', objectId: binaryObjectId, version: legacy.version })]);
  const reference = { kind: 'batch-item', batchId, itemId: 'modern' };
  for (const operation of ['preview', 'download']) {
    expect((await deviceRequest(f, `/api/v1/history/${operation}`, reference)).status).toBe(415);
  }
  const binaryReference = { ...reference, itemId: 'binary' };
  const preview = await deviceRequest(f, '/api/v1/history/preview', binaryReference);
  expect(preview.status).toBe(415);
  expect(await preview.json()).toEqual({ error: 'binary_entry_requires_download' });
  expect(await client.downloadHistory(binaryReference)).toEqual(binary);
});
