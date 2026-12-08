import { it, expect } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zipSync } from 'fflate';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
import { createSyncClient } from '../app/sync/client.cjs';
import { SYNC_V2_LIMITS } from '../app/sync/protocol.cjs';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const scopeId = 'a'.repeat(64);
const request = (f, path, method = 'GET', body, headers = {}) => fetch(`${f.baseUrl}/api/v1/file-objects${path}`, {
  method, headers: { authorization: `Bearer ${f.token}`, ...headers }, ...(body === undefined ? {} : { body }) });
const client = f => createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token });
async function approve(f) {
  const c = client(f);
  const archive = Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: 'fixture-files', version: '1.0.0', main: 'index.js' })), 'index.js': Buffer.from('module.exports = {}') }));
  const published = await c.publishExtension({ name: 'fixture-files', version: '1.0.0', archive, idempotencyKey: 'fixture-package-upload' });
  await c.reportExtensionInstallations([{ name: 'fixture-files', version: '1.0.0', sha256: published.package.sha256 }]);
  await c.reportExtensionScopes([{ name: 'fixture-files', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) }]);
}
async function start(f, bytes, sha256 = digest(bytes)) { return client(f).beginFileUpload({ sha256, bytes: bytes.length, scopeId }); }
async function upload(f, bytes) {
  const started = await start(f, bytes);
  for (let index = 0; index < Math.ceil(bytes.length / SYNC_V2_LIMITS.chunkBytes); index++) {
    await client(f).putFileChunk({ uploadId: started.uploadId, index, bytes: bytes.subarray(index * SYNC_V2_LIMITS.chunkBytes, (index + 1) * SYNC_V2_LIMITS.chunkBytes) });
  }
  await client(f).completeFileUpload({ uploadId: started.uploadId }); return started;
}

it('accepts completed file references, rejects forged sizes, and scopes application receipts to accepted versions', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f); const bytes = Buffer.from('fixture resource content'); await upload(f, bytes);
    const objectId = `extension/fixture-files/scope-${scopeId}/items.bin`;
    const payload = { kind: 'file-reference', scopeId, path: `scope-${scopeId}/items.bin`, formatVersion: 2,
      object: { sha256: digest(bytes), bytes: bytes.length, mediaType: 'application/octet-stream' } };
    const append = async (value, operationId) => client(f).appendChange({ operationId, objectId, objectType: 'extension-data',
      baseVersion: null, payload: value, payloadDigest: digest(JSON.stringify(value)) });
    await expect(append({ ...payload, object: { ...payload.object, bytes: bytes.length + 1 } }, 'fixture-forged-size')).rejects.toMatchObject({ status: 400 });
    const accepted = await append(payload, 'fixture-file-reference');
    expect(accepted.version).toBe(1);
    expect(await client(f).reportExtensionApply({ objectId, version: 1, status: 'applied', reason: null })).toMatchObject({ status: 'applied', targetId: f.device.id });
    await expect(client(f).reportExtensionApply({ objectId, version: 2, status: 'applied' })).rejects.toMatchObject({ status: 409 });
    const directory = await fetch(`${f.baseUrl}/api/v1/auth/extensions/data`, { headers: { cookie: f.cookie } });
    expect(await directory.json()).toMatchObject({ objects: [{ objectId, downloadUrl: `/api/v1/auth/data/file-objects/${digest(bytes)}` }] });
    const outsider = await createSyncFixture();
    try { await expect(client(outsider).reportExtensionApply({ objectId, version: 1, status: 'applied' })).rejects.toMatchObject({ status: 409 }); }
    finally { await outsider.close(); }
  } finally { await f.close(); }
});

it('resumes three encrypted chunks after restart and returns verified ranges to devices and accounts', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f);
    const bytes = Buffer.alloc(2 * SYNC_V2_LIMITS.chunkBytes + 17, 91); const sha256 = digest(bytes);
    const { uploadId } = await start(f, bytes);
    expect((await request(f, `/${sha256}`)).status).toBe(404);
    const first = bytes.subarray(0, SYNC_V2_LIMITS.chunkBytes);
    expect(await client(f).putFileChunk({ uploadId, index: 0, bytes: first })).toMatchObject({ duplicate: false });
    expect(await client(f).putFileChunk({ uploadId, index: 0, bytes: first })).toMatchObject({ duplicate: true });
    const stored = readdirSync(join(f.root, 'server', 'file-objects')).filter(name => name.startsWith('file-chunk-'));
    expect(stored).toHaveLength(1);
    expect(readFileSync(join(f.root, 'server', 'file-objects', stored[0])).includes(first.subarray(0, 128))).toBe(false);
    await f.restart();
    const c = client(f); expect(await c.fileUploadStatus({ uploadId })).toMatchObject({ uploadId, receivedChunks: [0], complete: false });
    expect(await start(f, bytes)).toMatchObject({ uploadId, duplicate: true });
    for (const index of [1, 2]) await c.putFileChunk({ uploadId, index, bytes: bytes.subarray(index * SYNC_V2_LIMITS.chunkBytes, (index + 1) * SYNC_V2_LIMITS.chunkBytes) });
    expect(await c.completeFileUpload({ uploadId })).toMatchObject({ sha256, bytes: bytes.length, complete: true });
    expect(await c.completeFileUpload({ uploadId })).toMatchObject({ complete: true });
    expect((await c.downloadFileObject({ sha256, start: SYNC_V2_LIMITS.chunkBytes - 9, end: SYNC_V2_LIMITS.chunkBytes + 9 }))).toEqual(bytes.subarray(SYNC_V2_LIMITS.chunkBytes - 9, SYNC_V2_LIMITS.chunkBytes + 10));
    expect((await c.downloadFileObject({ sha256 })).equals(bytes)).toBe(true);
    const accountRead = await fetch(`${f.baseUrl}/api/v1/auth/data/file-objects/${sha256}`, { headers: { cookie: f.cookie, range: 'bytes=-17' } });
    expect(accountRead.status).toBe(206); expect(Buffer.from(await accountRead.arrayBuffer())).toEqual(bytes.subarray(-17));
    expect((await request(f, `/${sha256}`, 'GET', undefined, { range: `bytes=${bytes.length}-` })).status).toBe(416);
    expect(await start(f, bytes)).toMatchObject({ sha256, complete: true, duplicate: true });
  } finally { await f.close(); }
});

it('rejects undeclared scopes, bad chunks, incomplete and mismatched objects and browser writes', async () => {
  const f = await createSyncFixture();
  try {
    const bytes = Buffer.from('fixture file');
    await expect(start(f, bytes)).rejects.toMatchObject({ status: 403 });
    await approve(f); const { uploadId } = await start(f, bytes);
    await expect(client(f).completeFileUpload({ uploadId })).rejects.toMatchObject({ status: 409, code: 'file_upload_incomplete' });
    const bad = await request(f, `/uploads/${uploadId}/chunks/0`, 'PUT', bytes, { 'content-type': 'application/octet-stream', 'x-chunk-sha256': '0'.repeat(64) });
    expect(bad.status).toBe(400);
    await client(f).putFileChunk({ uploadId, index: 0, bytes });
    await expect(client(f).putFileChunk({ uploadId, index: 0, bytes: Buffer.alloc(bytes.length, 42) })).rejects.toMatchObject({ status: 409 });
    await expect(client(f).putFileChunk({ uploadId, index: 1, bytes })).rejects.toMatchObject({ status: 400 });
    const mismatch = await start(f, bytes, 'b'.repeat(64));
    await client(f).putFileChunk({ uploadId: mismatch.uploadId, index: 0, bytes });
    await expect(client(f).completeFileUpload({ uploadId: mismatch.uploadId })).rejects.toMatchObject({ status: 400, code: 'file_digest_mismatch' });
    expect((await request(f, `/${'b'.repeat(64)}`)).status).toBe(404);
    const browserWrite = await fetch(`${f.baseUrl}/api/v1/file-objects/uploads`, { method: 'POST', headers: { cookie: f.cookie, 'x-csrf-token': f.csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ sha256: digest(bytes), bytes: bytes.length, scopeId }) });
    expect(browserWrite.status).toBe(401);
  } finally { await f.close(); }
});

it('keeps incomplete uploads and completed content private to accounts and rejects revoked devices', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f); const bytes = Buffer.from('account private file'); const started = await upload(f, bytes);
    const other = await f.enroll('other account device');
    const db = new DatabaseSync(join(f.root, 'server', 'sync.sqlite')); const accountId = randomUUID();
    db.prepare('INSERT INTO accounts(id,email,password_hash,created_at) VALUES (?,?,?,?)').run(accountId, 'other@example.test', 'unused', new Date().toISOString());
    db.prepare('UPDATE devices SET account_id=? WHERE id=?').run(accountId, other.device.id); db.close();
    for (const path of [`/${digest(bytes)}`, `/uploads/${started.uploadId}`]) expect((await request(f, path, 'GET', undefined, { authorization: `Bearer ${other.token}` })).status).toBe(404);
    await fetch(`${f.baseUrl}/api/v1/auth/devices/${f.device.id}`, { method: 'DELETE', headers: { cookie: f.cookie, 'x-csrf-token': f.csrfToken } });
    expect((await request(f, `/${digest(bytes)}`)).status).toBe(401);
    await expect(client(f).fileUploadStatus({ uploadId: started.uploadId })).rejects.toMatchObject({ status: 401 });
  } finally { await f.close(); }
});

it('reserves account quota transactionally, expires partial chunks and preserves complete objects', async () => {
  const { createFileObjectRepository } = await import('../sync-server/file-objects.mjs');
  const f = await createSyncFixture();
  try {
    await approve(f); const db = new DatabaseSync(join(f.root, 'server', 'sync.sqlite'));
    try {
      let now = Date.now(); const repo = createFileObjectRepository({ store: { db, key: Buffer.alloc(32, 73), objectDir: join(f.root, 'server', 'objects') }, limits: { ...SYNC_V2_LIMITS, accountFileBytes: 12, maxFileBytes: 10, unfinishedUploadTtlMs: 1000 }, now: () => now });
      const device = { id: f.device.id, accountId: db.prepare('SELECT account_id FROM devices WHERE id=?').get(f.device.id).account_id };
      const saved = Buffer.from('saved'); const complete = repo.beginUpload({ device, sha256: digest(saved), bytes: saved.length, scopeId });
      repo.writeChunk({ device, uploadId: complete.uploadId, index: 0, sha256: digest(saved), bytes: saved }); repo.completeUpload({ device, uploadId: complete.uploadId });
      const partial = Buffer.from('pending'); const pending = repo.beginUpload({ device, sha256: digest(partial), bytes: partial.length, scopeId });
      repo.writeChunk({ device, uploadId: pending.uploadId, index: 0, sha256: digest(partial), bytes: partial });
      expect(() => repo.beginUpload({ device, sha256: digest(Buffer.from('x')), bytes: 1, scopeId })).toThrow('file_account_quota_exceeded');
      expect(() => repo.beginUpload({ device, sha256: 'd'.repeat(64), bytes: 11, scopeId })).toThrow('file_too_large');
      const chunk = db.prepare('SELECT object_key FROM file_upload_chunks WHERE upload_id=?').get(pending.uploadId).object_key;
      now += 1001; expect(repo.expireUploads()).toBe(1); expect(existsSync(join(f.root, 'server', 'file-objects', chunk))).toBe(false);
      expect(repo.readRange({ accountId: device.accountId, sha256: digest(saved) }).bytes).toEqual(saved);
      expect(repo.beginUpload({ device, sha256: digest(partial), bytes: partial.length, scopeId })).toMatchObject({ complete: false, duplicate: false });
    } finally { db.close(); }
  } finally { await f.close(); }
});

it('detects ciphertext corruption before completing or serving a file', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f); const bytes = Buffer.from('authenticated encrypted bytes'); const { uploadId } = await start(f, bytes);
    await client(f).putFileChunk({ uploadId, index: 0, bytes });
    const directory = join(f.root, 'server', 'file-objects'); const file = join(directory, readdirSync(directory).find(name => name.startsWith('file-chunk-')));
    const encrypted = readFileSync(file); encrypted[encrypted.length - 1] ^= 1; writeFileSync(file, encrypted);
    await expect(client(f).completeFileUpload({ uploadId })).rejects.toMatchObject({ status: 422, code: 'file_chunk_corrupt' });
    expect((await request(f, `/${digest(bytes)}`)).status).toBe(404);
  } finally { await f.close(); }
});

it('stores empty files and rejects malformed or unsatisfiable byte ranges', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f); const bytes = Buffer.alloc(0); await upload(f, bytes);
    expect((await client(f).downloadFileObject({ sha256: digest(bytes) })).length).toBe(0);
    expect((await request(f, `/${digest(bytes)}`, 'GET', undefined, { range: 'bytes=0-' })).status).toBe(416);
    const data = Buffer.from('range fixture'); await upload(f, data);
    for (const range of ['bytes=-0', 'bytes=4-2', 'bytes=0-1,3-4', 'items=0-1', 'bytes=-']) {
      expect((await request(f, `/${digest(data)}`, 'GET', undefined, { range })).status).toBe(416);
    }
    const response = await request(f, `/${digest(data)}`, 'GET', undefined, { range: 'bytes=4-' });
    expect(response.status).toBe(206); expect(Buffer.from(await response.arrayBuffer())).toEqual(data.subarray(4));
  } finally { await f.close(); }
});

it('deduplicates concurrent same-account completions without keeping uncharged ciphertext', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f); const bytes = Buffer.from('duplicate concurrent object');
    const c = client(f); const first = await start(f, bytes);
    const otherScope = 'e'.repeat(64); await c.reportExtensionScopes([
      { name: 'fixture-files', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) },
      { name: 'fixture-files', scopeId: otherScope, version: '1.0.0', scopeProof: 'c'.repeat(64) },
    ]);
    const second = await c.beginFileUpload({ sha256: digest(bytes), bytes: bytes.length, scopeId: otherScope });
    for (const uploadId of [first.uploadId, second.uploadId]) await c.putFileChunk({ uploadId, index: 0, bytes });
    for (const uploadId of [first.uploadId, second.uploadId]) await c.completeFileUpload({ uploadId });
    expect(readdirSync(join(f.root, 'server', 'file-objects')).filter(name => name.startsWith('file-chunk-'))).toHaveLength(1);
    expect(await c.fileUploadStatus({ uploadId: second.uploadId })).toMatchObject({ complete: true, receivedChunks: [0] });
  } finally { await f.close(); }
});

it('uses complete inventory to reject a scope after uninstall despite a previous installation report', async () => {
  const f = await createSyncFixture();
  try {
    await approve(f); const c = client(f); const bytes = Buffer.from('scope data');
    const pending = await start(f, bytes);
    await c.reportExtensionInventory({ protocolVersion: 2, generation: 1, extensions: [] });
    await expect(start(f, Buffer.from('other'))).rejects.toMatchObject({ status: 403 });
    await expect(c.putFileChunk({ uploadId: pending.uploadId, index: 0, bytes })).rejects.toMatchObject({ status: 403 });
  } finally { await f.close(); }
});
