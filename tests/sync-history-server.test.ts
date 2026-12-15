import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: { dataDir: string; encryptionKey: Buffer; ownerEmail: string; ownerPasswordHash: string }): Server;
};
const { hashPassword } = require('../sync-server/auth.mjs') as {
  hashPassword(password: string): Promise<string>;
};
const { writeOfflineSnapshot } = require('../app/sync/offline-snapshot.cjs') as {
  writeOfflineSnapshot(options: { sourceDir: string; archiveFile: string; stopped: boolean }): unknown;
};
const { writeStreamSnapshot } = require('../app/sync/offline-snapshot.cjs') as {
  writeStreamSnapshot(options: { sourceDir: string; archiveFile: string; stopped: boolean }): Promise<unknown>;
};
const { CHUNK_BYTES, hashBytes } = require('../app/sync/snapshot-upload-format.cjs') as {
  CHUNK_BYTES: number;
  hashBytes(bytes: Buffer): string;
};
const { SyncStore } = require('../sync-server/store.mjs') as {
  SyncStore: new (options: { dataDir: string; encryptionKey: Buffer; ownerEmail: string; ownerPasswordHash: string }) => any;
};

const roots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-history-server-'));
  roots.push(root);
  const server = createSyncServer({ dataDir: join(root, 'server'), encryptionKey: Buffer.alloc(32, 47),
    ownerEmail: 'owner@example.test', ownerPasswordHash: await hashPassword('fixture account password') });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const login = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.test', password: 'fixture account password' }) });
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
  if (!cookie) throw new Error('account session cookie was not set');
  const csrfToken = (await login.json() as { csrfToken: string }).csrfToken;
  return { root, baseUrl, cookie, csrfToken };
}

async function enroll(baseUrl: string, cookie: string, csrfToken: string, label: string) {
  const pairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, {
    method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken },
  });
  const { code } = await pairing.json() as { code: string };
  const response = await fetch(`${baseUrl}/api/v1/devices/pair`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label }),
  });
  return await response.json() as { device: { id: string }; token: string };
}

function snapshot(root: string, marker: string) {
  const sourceDir = join(root, `source-${marker}`);
  const archiveFile = join(root, `snapshot-${marker}.coo.gz`);
  const put = (relative: string, value: string) => {
    const target = join(sourceDir, ...relative.split('/'));
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, value);
  };
  put('home/companion/deployment.json', '{}');
  put('home/companion/config.json', '{}');
  put(`home/companion/workspace/${marker}.md`, marker);
  put('home/companion/workspace/credentials.json', '{"apiKey":"fixture-secret-value","theme":"blue"}');
  writeOfflineSnapshot({ sourceDir, archiveFile, stopped: true });
  return readFileSync(archiveFile);
}

async function publish(baseUrl: string, token: string, archive: Buffer, baseRevision: string, key: string) {
  const body = new Uint8Array(archive.length);
  body.set(archive);
  const response = await fetch(`${baseUrl}/api/v1/snapshots`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.coopanion.snapshot+gzip',
      'if-match': baseRevision, 'idempotency-key': key }, body,
  });
  return await response.json() as { snapshot: { revision: string } };
}

describe('sync history server snapshot entries', () => {
  it('indexes and downloads file-backed snapshots without buffering the encrypted object', async () => {
    const { root, baseUrl, cookie, csrfToken } = await setup();
    const device = await enroll(baseUrl, cookie, csrfToken, 'stream snapshot device');
    const sourceDir = join(root, 'stream-source');
    const archiveFile = join(root, 'stream-snapshot.coo');
    mkdirSync(join(sourceDir, 'home', 'companion', 'workspace'), { recursive: true });
    writeFileSync(join(sourceDir, 'home', 'companion', 'deployment.json'), '{}');
    writeFileSync(join(sourceDir, 'home', 'companion', 'config.json'), '{}');
    writeFileSync(join(sourceDir, 'home', 'companion', 'workspace', 'saved.md'), 'streamed snapshot content');
    await writeStreamSnapshot({ sourceDir, archiveFile, stopped: true });
    const archive = readFileSync(archiveFile);
    const archiveSha256 = hashBytes(archive);
    const idempotencyKey = 'streamed-history-snapshot-0001';
    const upload = await fetch(`${baseUrl}/api/v1/snapshot-uploads`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json',
        'if-match': 'none', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ manifest: { version: 1, archiveSha256, archiveBytes: archive.length,
        chunkSize: CHUNK_BYTES, chunkCount: Math.ceil(archive.length / CHUNK_BYTES), manifestSha256: archiveSha256 } }) });
    expect(upload.status).toBe(201);
    const { upload: session } = await upload.json() as { upload: { uploadId: string } };
    const chunk = await fetch(`${baseUrl}/api/v1/snapshot-uploads/${session.uploadId}/chunks/0`, { method: 'PUT',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/octet-stream', 'x-chunk-sha256': archiveSha256 },
      body: archive });
    expect(chunk.status).toBe(200);
    const finished = await fetch(`${baseUrl}/api/v1/snapshot-uploads/${session.uploadId}/finish`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ archiveSha256 }) });
    expect(finished.status).toBe(201);
    const { snapshot: revision } = await finished.json() as { snapshot: { revision: string; sha256: string } };

    const entries = await fetch(`${baseUrl}/api/v1/auth/data/snapshots/${revision.revision}/entries?limit=100`, { headers: { cookie } });
    expect(entries.status).toBe(200);
    const indexed = await entries.json() as { entries: Array<{ path: string; kind: string }> };
    expect(indexed.entries).toContainEqual(expect.objectContaining({ path: 'home/companion/workspace/saved.md', kind: 'file' }));
    const download = await fetch(`${baseUrl}/api/v1/admin/snapshots/${revision.revision}/archive`, { headers: { cookie } });
    expect(download.status).toBe(200);
    expect(download.headers.get('x-snapshot-sha256')).toBe(revision.sha256);
    expect(Buffer.from(await download.arrayBuffer())).toEqual(archive);
  });

  it('indexes snapshot entries by publisher and keeps other device metadata separate', async () => {
    const { root, baseUrl, cookie, csrfToken } = await setup();
    const firstDevice = await enroll(baseUrl, cookie, csrfToken, 'fixture desktop');
    const secondDevice = await enroll(baseUrl, cookie, csrfToken, 'fixture laptop');
    const first = await publish(baseUrl, firstDevice.token, snapshot(root, 'desktop'), 'none', 'history-snapshot-desktop');
    const second = await publish(baseUrl, secondDevice.token, snapshot(root, 'laptop'), first.snapshot.revision, 'history-snapshot-laptop');

    const firstSnapshotList = await fetch(`${baseUrl}/api/v1/auth/data/snapshots?deviceId=${firstDevice.device.id}&limit=100`, { headers: { cookie } });
    expect(firstSnapshotList.status).toBe(200);
    expect(await firstSnapshotList.json()).toMatchObject({ snapshots: [{ revision: first.snapshot.revision, deviceId: firstDevice.device.id }] });
    const secondSnapshotList = await fetch(`${baseUrl}/api/v1/auth/data/snapshots?deviceId=${secondDevice.device.id}&limit=100`, { headers: { cookie } });
    expect(await secondSnapshotList.json()).toMatchObject({ snapshots: [{ revision: second.snapshot.revision, deviceId: secondDevice.device.id }] });

    const firstPage = await (await fetch(`${baseUrl}/api/v1/auth/data/snapshots?limit=1`, { headers: { cookie } })).json() as {
      snapshots: Array<{ revision: string }>;
      cursor: string | null;
      hasMore: boolean;
    };
    expect(firstPage.snapshots).toHaveLength(1);
    expect(firstPage.hasMore).toBe(true);
    const secondPage = await (await fetch(`${baseUrl}/api/v1/auth/data/snapshots?limit=1&cursor=${firstPage.cursor}`, { headers: { cookie } })).json() as {
      snapshots: Array<{ revision: string }>;
      hasMore: boolean;
    };
    expect(secondPage.snapshots).toHaveLength(1);
    expect(secondPage.snapshots[0].revision).not.toBe(firstPage.snapshots[0].revision);
    expect(secondPage.hasMore).toBe(false);

    const firstEntriesResponse = await fetch(`${baseUrl}/api/v1/auth/data/snapshots/${first.snapshot.revision}/entries?cursor=&limit=2`, { headers: { cookie } });
    expect(firstEntriesResponse.status).toBe(200);
    const firstEntries = await firstEntriesResponse.json() as {
      entries: Array<{ path: string; kind: string; category: string; bytes: number | null; sha256: string | null }>;
      cursor: string | null;
      hasMore: boolean;
    };
    const entries = [...firstEntries.entries];
    let entryCursor = firstEntries.cursor;
    while (entryCursor) {
      const query = new URLSearchParams({ cursor: entryCursor, limit: '2' });
      const page = await (await fetch(`${baseUrl}/api/v1/auth/data/snapshots/${first.snapshot.revision}/entries?${query}`, { headers: { cookie } })).json() as {
        entries: typeof firstEntries.entries;
        cursor: string | null;
        hasMore: boolean;
      };
      entries.push(...page.entries);
      entryCursor = page.cursor;
    }
    expect(firstEntries.hasMore).toBe(true);
    expect(entries).toContainEqual(expect.objectContaining({ path: 'home/companion/workspace/desktop.md', kind: 'file',
      category: expect.any(String), bytes: 'desktop'.length,
      sha256: createHash('sha256').update('desktop').digest('hex') }));
    expect(entries).toContainEqual(expect.objectContaining({ path: 'home/companion/workspace', kind: 'directory', bytes: null, sha256: null }));
    expect(new Set(entries.map(entry => entry.path)).size).toBe(entries.length);

    const secondEntriesResponse = await fetch(`${baseUrl}/api/v1/auth/data/snapshots/${second.snapshot.revision}/entries?cursor=&limit=100`, { headers: { cookie } });
    expect(secondEntriesResponse.status).toBe(200);
    const secondEntries = await secondEntriesResponse.json() as { entries: Array<{ path: string }> };
    expect(secondEntries.entries.some(entry => entry.path.endsWith('/laptop.md'))).toBe(true);
    expect(secondEntries.entries.some(entry => entry.path.endsWith('/desktop.md'))).toBe(false);

    const missingSession = await fetch(`${baseUrl}/api/v1/auth/data/snapshots/${first.snapshot.revision}/entries?limit=100`);
    expect(missingSession.status).toBe(401);
    const otherRevision = await fetch(`${baseUrl}/api/v1/auth/data/snapshots/00000000-0000-4000-8000-000000000000/entries?limit=100`, { headers: { cookie } });
    expect(otherRevision.status).toBe(404);
  });

  it('accepts device operation metadata and lists it to the account session', async () => {
    const { baseUrl, cookie, csrfToken } = await setup();
    const device = await enroll(baseUrl, cookie, csrfToken, 'history reporter');
    const event = {
      eventId: '00000000-0000-4000-8000-000000000091', kind: 'incremental',
      startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:00:02.000Z', status: 'success',
      counts: { uploaded: 1, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
      requestId: '00000000-0000-4000-8000-000000000092', errorCode: null,
      items: [{ objectId: 'memory/example', objectType: 'memory', direction: 'upload', version: 1, status: 'uploaded', errorCode: null }],
    };
    const report = await fetch(`${baseUrl}/api/v1/history/events`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' }, body: JSON.stringify(event) });
    expect(report.status).toBe(201);
    expect(await report.json()).toEqual({ accepted: true, duplicate: false });
    const history = await fetch(`${baseUrl}/api/v1/auth/data/history?limit=10`, { headers: { cookie } });
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({ events: [{ eventId: event.eventId, deviceId: device.device.id,
      kind: 'incremental', items: [{ objectId: 'memory/example', status: 'uploaded' }] }] });
    const retry = await fetch(`${baseUrl}/api/v1/history/events`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' }, body: JSON.stringify(event) });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ accepted: true, duplicate: true });
    const invalid = await fetch(`${baseUrl}/api/v1/history/events`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...event, eventId: '00000000-0000-4000-8000-000000000093', payload: 'content' }) });
    expect(invalid.status).toBe(400);
    const secondEvent = { ...event, eventId: '00000000-0000-4000-8000-000000000093', status: 'partial',
      items: [{ objectId: 'conversation/fixture', objectType: 'conversation', direction: 'download', version: 2, status: 'applied', errorCode: null }] };
    expect((await fetch(`${baseUrl}/api/v1/history/events`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' }, body: JSON.stringify(secondEvent) })).status).toBe(201);
    const filtered = await fetch(`${baseUrl}/api/v1/auth/data/history?status=success&objectType=memory&direction=upload&keyword=example`, { headers: { cookie } });
    expect(await filtered.json()).toMatchObject({ events: [{ eventId: event.eventId }] });
    const firstPage = await fetch(`${baseUrl}/api/v1/history?limit=1`, { headers: { authorization: `Bearer ${device.token}` } });
    const page = await firstPage.json() as { events: Array<{ eventId: string }>; cursor: string; hasMore: boolean };
    expect(page.events).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    const nextPage = await fetch(`${baseUrl}/api/v1/history?limit=1&cursor=${encodeURIComponent(page.cursor)}`, { headers: { authorization: `Bearer ${device.token}` } });
    expect((await nextPage.json()).events).toHaveLength(1);
  });

  it('previews one snapshot file with redaction and requires CSRF for reveal', async () => {
    const { root, baseUrl, cookie, csrfToken } = await setup();
    const device = await enroll(baseUrl, cookie, csrfToken, 'preview device');
    const archive = snapshot(root, 'preview marker');
    const uploaded = await publish(baseUrl, device.token, archive, 'none', 'history-preview-snapshot');
    const body = { kind: 'snapshot-entry', revision: uploaded.snapshot.revision,
      path: 'home/companion/workspace/preview marker.md' };
    const preview = await fetch(`${baseUrl}/api/v1/auth/data/preview`, { method: 'POST',
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({ content: 'preview marker', redacted: false, contentType: 'text/plain; charset=utf-8' });
    const devicePreview = await fetch(`${baseUrl}/api/v1/history/preview`, { method: 'POST',
      headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(devicePreview.status).toBe(200);
    const secretBody = { ...body, path: 'home/companion/workspace/credentials.json' };
    const redacted = await fetch(`${baseUrl}/api/v1/auth/data/preview`, { method: 'POST',
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify(secretBody) });
    expect(await redacted.json()).toEqual({ content: { apiKey: '[REDACTED]', theme: 'blue' }, redacted: true,
      contentType: 'text/plain; charset=utf-8' });
    const revealed = await fetch(`${baseUrl}/api/v1/auth/data/preview`, { method: 'POST',
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ ...secretBody, reveal: true }) });
    expect(await revealed.json()).toMatchObject({ content: { apiKey: 'fixture-secret-value' }, redacted: false });
    const revealWithoutCsrf = await fetch(`${baseUrl}/api/v1/auth/data/preview`, { method: 'POST',
      headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ ...body, reveal: true }) });
    expect(revealWithoutCsrf.status).toBe(403);
    const crossAccount = await fetch(`${baseUrl}/api/v1/auth/data/preview`, { method: 'POST',
      headers: { cookie: 'coopanion_sync_session=invalid', 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(crossAccount.status).toBe(401);
  });
});

describe('sync history store', () => {
  it('stores idempotent account-scoped operation metadata without payloads or credentials', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-history-store-'));
    roots.push(root);
    const store = new SyncStore({ dataDir: join(root, 'store'), encryptionKey: Buffer.alloc(32, 51),
      ownerEmail: 'store-owner@example.test', ownerPasswordHash: 'fixture-password-hash' });
    try {
      const accountId = store.ownerAccount('store-owner@example.test').id as string;
      const { device } = store.createDevice('fixture desktop', accountId);
      const event = {
        eventId: 'fixture-history-event-0001', kind: 'incremental',
        startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:00:02.000Z',
        status: 'partial', counts: { uploaded: 1, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
        requestId: 'fixture-history-request-0001', errorCode: null,
        items: [{ objectId: 'memory/example', objectType: 'memory', direction: 'upload', version: 3, status: 'uploaded', errorCode: null }],
      };
      const first = store.recordHistoryEvent({ accountId, deviceId: device.id, event });
      const retry = store.recordHistoryEvent({ accountId, deviceId: device.id, event });
      expect(first).toEqual({ accepted: true, duplicate: false });
      expect(retry).toEqual({ accepted: true, duplicate: true });

      const changed = { ...event, status: 'success' };
      expect(() => store.recordHistoryEvent({ accountId, deviceId: device.id, event: changed })).toThrow('history_event_id_reused');
      const eventRows = store.db.prepare('SELECT * FROM sync_history_events').all();
      const itemRows = store.db.prepare('SELECT * FROM sync_history_items').all();
      expect(eventRows).toHaveLength(1);
      expect(itemRows).toHaveLength(1);
      expect(JSON.stringify({ eventRows, itemRows })).not.toContain('fixture account password');
      expect(JSON.stringify({ eventRows, itemRows })).not.toContain('payload');
      expect(JSON.stringify({ eventRows, itemRows })).not.toContain('fixture-device-token');
      expect(() => store.recordHistoryEvent({ accountId, deviceId: device.id,
        event: { ...event, eventId: 'fixture-history-event-content-0001', items: [{ ...event.items[0], payload: 'private text' }] } }))
        .toThrow('invalid_history_item');
      store.db.prepare('INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
        .run('fixture-other-account', 'other@example.test', 'fixture-hash', new Date().toISOString());
      expect(() => store.recordHistoryEvent({ accountId: 'fixture-other-account', deviceId: device.id, event }))
        .toThrow('history_device_scope_mismatch');
    } finally {
      store.close();
    }
  });

  it('records the accepted snapshot and change outcomes observed by the server', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-history-observed-'));
    roots.push(root);
    const store = new SyncStore({ dataDir: join(root, 'store'), encryptionKey: Buffer.alloc(32, 52),
      ownerEmail: 'observed-owner@example.test', ownerPasswordHash: 'fixture-password-hash' });
    try {
      const accountId = store.ownerAccount('observed-owner@example.test').id as string;
      const { device } = store.createDevice('fixture desktop', accountId);
      const payload = { value: 'fixture content' };
      const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      const change = store.appendChange({ device: { id: device.id, accountId }, operationId: 'fixture-change-operation-0001',
        objectId: 'memory/example', objectType: 'memory', baseVersion: null, payload, payloadDigest: digest });
      expect(change.kind).toBe('appended');
      const archive = Buffer.from('encrypted snapshot fixture');
      const published = store.publish({ deviceId: device.id, idempotencyKey: 'fixture-history-snapshot-0001',
        baseRevision: 'none', archive, formatVersion: 1 });
      expect(published.kind).toBe('published');
      const events = store.db.prepare('SELECT event_id AS eventId, kind, status FROM sync_history_events ORDER BY kind, status').all();
      expect(events.map(({ kind, status }: { kind: string; status: string }) => [kind, status])).toEqual([
        ['incremental', 'success'], ['snapshot-publish', 'success'],
      ]);
      const items = store.db.prepare('SELECT object_id AS objectId, object_type AS objectType, direction, status FROM sync_history_items ORDER BY event_id').all();
      expect(items).toContainEqual({ objectId: 'memory/example', objectType: 'memory', direction: 'upload', status: 'uploaded' });
      expect(items.some((item: { objectType: string; objectId: string }) => item.objectType === 'snapshot' && item.objectId === published.revision.revision)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('backfills change metadata with unknown application status without reading payload objects', async () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-history-legacy-'));
    roots.push(root);
    const options = { dataDir: join(root, 'store'), encryptionKey: Buffer.alloc(32, 53),
      ownerEmail: 'legacy-owner@example.test', ownerPasswordHash: 'fixture-password-hash' };
    let store = new SyncStore(options);
    const accountId = store.ownerAccount('legacy-owner@example.test').id as string;
    const { device } = store.createDevice('legacy desktop', accountId);
    const createdAt = '2026-12-05T01:00:00.000Z';
    store.db.prepare(`INSERT INTO account_changes
      (account_id, device_id, operation_id, object_id, object_type, base_version, version, object_key,
       payload_sha256, payload_bytes, conflict, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(accountId, device.id, 'legacy-operation-0001', 'memory/old', 'memory', null, 1, 'missing-object', 'a'.repeat(64), 12, 0, createdAt);
    store.close();
    store = new SyncStore(options);
    try {
      const items = store.db.prepare(`SELECT i.object_id AS objectId, i.status FROM sync_history_items i
        JOIN sync_history_events h ON h.event_id = i.event_id WHERE h.account_id = ?`).all(accountId);
      expect(items).toEqual([{ objectId: 'memory/old', status: 'unknown' }]);
    } finally {
      store.close();
    }
  });
});
