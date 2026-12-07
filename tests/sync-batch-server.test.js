import { it, expect } from 'vitest';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { hashPassword } from '../sync-server/auth.mjs';

const start = () => ({ protocolVersion: 2, batchId: randomUUID(), parentBatchId: null,
  kind: 'incremental', trigger: 'manual', startedAt: new Date().toISOString() });
const item = i => ({ itemId: `item-${i}`, objectId: `memory/file-${i}`, objectType: 'memory',
  direction: 'upload', action: 'update', extensionName: null, scopeId: null, path: `fixture/${i}.json`,
  bytes: i, sha256: null, version: null, status: 'uploaded', applyStatus: null, errorCode: null });
const canonical = v => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v);
const pageBody = items => ({ items, pageDigest: createHash('sha256').update(canonical(items)).digest('hex') });
const request = (f, path, method = 'GET', body, token = f.token) => fetch(`${f.baseUrl}${path}`, {
  method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

it('advertises batch capabilities only to an authenticated client', async () => {
  const f = await createSyncFixture();
  try {
    expect((await fetch(`${f.baseUrl}/api/v1/capabilities`)).status).toBe(401);
    const response = await fetch(`${f.baseUrl}/api/v1/capabilities`, {
      headers: { authorization: `Bearer ${f.token}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ batches: 2 });
  } finally { await f.close(); }
});

it('persists 501 items across pages, retries, server restarts and account reads', async () => {
  const f = await createSyncFixture();
  try {
    const batch = start();
    const base = `/api/v1/batches/${batch.batchId}`;
    expect((await request(f, '/api/v1/batches', 'POST', batch)).status).toBe(201);
    expect((await request(f, '/api/v1/batches', 'POST', batch)).status).toBe(200);
    const items = Array.from({ length: 501 }, (_, i) => item(i));
    for (let page = 0; page < 3; page++) {
      const body = pageBody(items.slice(page * 200, (page + 1) * 200));
      expect((await request(f, `${base}/pages/${page}`, 'PUT', body)).status).toBe(200);
      const duplicate = await request(f, `${base}/pages/${page}`, 'PUT', body);
      expect(await duplicate.json()).toMatchObject({ accepted: true, duplicate: true, pageDigest: body.pageDigest });
    }
    const changed = await request(f, `${base}/pages/0`, 'PUT', pageBody([{ ...item(0), status: 'failed' }]));
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: 'batch_page_reused' });
    const finish = { pageCount: 3, finishedAt: new Date().toISOString() };
    const response = await request(f, `${base}/finish`, 'POST', finish);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ batch: { itemCount: 501, status: 'success', counts: { uploaded: 501 } } });
    expect((await request(f, `${base}/finish`, 'POST', finish)).status).toBe(200);
    await f.restart();
    const read = async (account = false) => {
      const received = []; let cursor = null;
      do {
        const route = account ? `/api/v1/auth/data/batches/${batch.batchId}/items` : `${base}/items`;
        const url = `${route}?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const response = account ? await fetch(`${f.baseUrl}${url}`, { headers: { cookie: f.cookie } }) : await request(f, url);
        expect(response.status).toBe(200);
        const page = await response.json(); received.push(...page.items); cursor = page.cursor;
      } while (cursor);
      expect(received).toEqual(items);
    };
    await read(); await read(true);
    const list = await request(f, '/api/v1/batches?limit=1');
    expect(await list.json()).toMatchObject({ batches: [{ batchId: batch.batchId, itemCount: 501 }] });
    expect((await request(f, `${base}/pages/3`, 'PUT', pageBody([item(502)]))).status).toBe(409);
  } finally { await f.close(); }
});

it('rejects missing pages, item reuse, invalid digests and another device writer', async () => {
  const f = await createSyncFixture();
  try {
    const batch = start(); const base = `/api/v1/batches/${batch.batchId}`;
    await request(f, '/api/v1/batches', 'POST', batch);
    expect((await request(f, `${base}/pages/1`, 'PUT', pageBody([item(1)]))).status).toBe(200);
    const missing = await request(f, `${base}/finish`, 'POST', { pageCount: 2, finishedAt: new Date().toISOString() });
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ error: 'batch_incomplete' });
    expect((await request(f, `${base}/pages/0`, 'PUT', { ...pageBody([item(0)]), pageDigest: '0'.repeat(64) })).status).toBe(400);
    expect((await request(f, `${base}/pages/0`, 'PUT', pageBody([item(1)]))).status).toBe(409);
    const other = await f.enroll('fixture laptop');
    expect((await request(f, `${base}/pages/0`, 'PUT', pageBody([item(0)]), other.token)).status).toBe(404);
    expect((await fetch(`${f.baseUrl}${base}/finish`, { method: 'POST', headers: { cookie: f.cookie,
      'content-type': 'application/json', 'x-csrf-token': f.csrfToken }, body: '{}' })).status).toBe(401);
  } finally { await f.close(); }
});

it('keeps batches private to their account and rejects revoked credentials', async () => {
  const f = await createSyncFixture();
  try {
    const batch = start(); await request(f, '/api/v1/batches', 'POST', batch);
    const db = new DatabaseSync(join(f.root, 'server', 'sync.sqlite'));
    db.prepare('INSERT INTO accounts(id,email,password_hash,created_at) VALUES (?,?,?,?)')
      .run(randomUUID(), 'second@example.test', await hashPassword('second fixture password'), new Date().toISOString());
    db.close();
    const login = await fetch(`${f.baseUrl}/api/v1/auth/session`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'second@example.test', password: 'second fixture password' }) });
    expect(login.status).toBe(200);
    const secondCookie = login.headers.get('set-cookie').split(';', 1)[0];
    expect((await fetch(`${f.baseUrl}/api/v1/auth/data/batches/${batch.batchId}/items`, { headers: { cookie: secondCookie } })).status).toBe(404);
    expect(await (await fetch(`${f.baseUrl}/api/v1/auth/data/batches`, { headers: { cookie: secondCookie } })).json()).toMatchObject({ batches: [] });
    const revoked = await fetch(`${f.baseUrl}/api/v1/auth/devices/${f.device.id}`, {
      method: 'DELETE', headers: { cookie: f.cookie, 'x-csrf-token': f.csrfToken } });
    expect(revoked.status).toBe(204);
    expect((await request(f, `/api/v1/batches/${batch.batchId}/pages/0`, 'PUT', pageBody([item(0)]))).status).toBe(401);
  } finally { await f.close(); }
});
