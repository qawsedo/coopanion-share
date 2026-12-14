import { afterEach, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: { dataDir: string; encryptionKey: Buffer; ownerEmail: string; ownerPasswordHash: string }): Server;
};
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const { createSyncClient, enrollSyncDevice } = require('../app/sync/client.cjs') as {
  enrollSyncDevice(options: { baseUrl: string; pairingCode: string; label: string }): Promise<{
    device: { id: string; label: string }; token: string;
  }>;
  createSyncClient(options: { baseUrl: string; deviceToken: string }): {
    latest(): Promise<{ snapshot: { revision: string } } | null>;
    download(revision: string): Promise<{ snapshot: { sha256: string }; archive: Buffer }>;
    publish(options: { archive: Buffer; baseRevision: string; idempotencyKey: string }): Promise<{
      snapshot: { revision: string; sha256: string }; duplicate: boolean;
    }>;
    createSnapshotUpload(options: { baseRevision: string; idempotencyKey: string; manifest: Record<string, unknown> }): Promise<{ upload: { uploadId: string } }>;
    putSnapshotUploadChunk(options: { uploadId: string; index: number; bytes: Buffer; sha256: string }): Promise<unknown>;
    finishSnapshotUpload(options: { uploadId: string; archiveSha256: string }): Promise<{ snapshot: { revision: string }; duplicate: boolean }>;
    appendChange(change: { objectId: string; objectType: string; baseVersion: number | null; operationId: string; payload: unknown }): Promise<Record<string, unknown>>;
    listChanges(options?: { after?: number; limit?: number }): Promise<{ changes: Array<Record<string, unknown>>; cursor: number; hasMore: boolean }>;
    acknowledgeChanges(cursor: number): Promise<{ cursor: number }>;
    reportHistoryEvent(event: Record<string, unknown>): Promise<{ accepted: boolean; duplicate: boolean }>;
    listHistory(filters?: Record<string, unknown>): Promise<{ events: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
    listSnapshots(filters?: Record<string, unknown>): Promise<{ snapshots: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
    listSnapshotEntries(revision: string, filters?: Record<string, unknown>): Promise<{ entries: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
    previewHistory(reference: Record<string, unknown>, options?: { reveal?: boolean }): Promise<Record<string, unknown>>;
    downloadHistory(reference: Record<string, unknown>): Promise<Buffer>;
  };
};
const { writeOfflineSnapshot } = require('../app/sync/offline-snapshot.cjs') as {
  writeOfflineSnapshot(options: { sourceDir: string; archiveFile: string; stopped: boolean }): unknown;
};

const roots: string[] = [];
const servers: Server[] = [];
const ownerEmail = 'owner@example.test';
const ownerPassword = 'correct horse battery staple';
const ownerPasswordHash = await hashPassword(ownerPassword);

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-client-'));
  roots.push(root);
  const server = createSyncServer({ dataDir: join(root, 'server-data'),
    ownerEmail, ownerPasswordHash, encryptionKey: Buffer.alloc(32, 31) });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const enrolled = await fetch(`${baseUrl}/api/v1/devices/pair`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: await makePairingCode(baseUrl), label: 'fixture desktop' }),
  });
  expect(enrolled.status).toBe(201);
  const { token } = await enrolled.json() as { token: string };
  const client = createSyncClient({ baseUrl, deviceToken: token });
  const sourceDir = join(root, 'source');
  const archiveFile = join(root, 'fixture.coo.gz');
  const memoryFile = join(sourceDir, 'deployments', 'fixture', 'workspace', 'PARTNER.md');
  mkdirSync(join(memoryFile, '..'), { recursive: true });
  const marker = `client fixture ${randomUUID()}`;
  writeFileSync(join(sourceDir, 'deployments', 'fixture', 'deployment.json'), '{}\n');
  writeFileSync(join(sourceDir, 'deployments', 'fixture', 'config.json'), '{}\n');
  writeFileSync(memoryFile, marker);
  writeOfflineSnapshot({ sourceDir, archiveFile, stopped: true });
  return { client, baseUrl, root, archive: readFileSync(archiveFile), marker };
}

async function makePairingCode(baseUrl: string) {
  const login = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ownerEmail, password: ownerPassword }) });
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const { csrfToken } = await login.json() as { csrfToken: string };
  const response = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
  return (await response.json() as { code: string }).code;
}

describe('desktop sync client', () => {
  it('enrolls a separately named device with a one-time pairing code', async () => {
    const { baseUrl } = await setup();
    const enrolled = await enrollSyncDevice({ baseUrl, pairingCode: await makePairingCode(baseUrl), label: 'fixture laptop' });
    expect(enrolled.device).toMatchObject({ label: 'fixture laptop' });
    expect(enrolled.device.id).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(enrolled.token.length).toBeGreaterThan(20);
  });

  it('publishes a snapshot, retries it idempotently, and verifies downloaded bytes', async () => {
    const { client, archive } = await setup();
    expect(await client.latest()).toBeNull();
    const idempotencyKey = `fixture-${randomUUID()}`;
    const first = await client.publish({ archive, baseRevision: 'none', idempotencyKey });
    expect(first.duplicate).toBe(false);
    expect(first.snapshot.sha256).toBe(createHash('sha256').update(archive).digest('hex'));
    expect((await client.latest())?.snapshot.revision).toBe(first.snapshot.revision);
    const retry = await client.publish({ archive, baseRevision: 'none', idempotencyKey });
    expect(retry).toMatchObject({ duplicate: true, snapshot: { revision: first.snapshot.revision } });
    const downloaded = await client.download(first.snapshot.revision);
    expect(downloaded.snapshot.sha256).toBe(first.snapshot.sha256);
    expect(downloaded.archive).toEqual(archive);
  });

  it('publishes a snapshot from resumable chunks without changing the existing revision API', async () => {
    const { client, archive } = await setup();
    const archiveSha256 = createHash('sha256').update(archive).digest('hex');
    const session = await client.createSnapshotUpload({ baseRevision: 'none', idempotencyKey: `fixture-${randomUUID()}`,
      manifest: { version: 1, archiveSha256, archiveBytes: archive.length, chunkSize: 8 * 1024 * 1024,
        chunkCount: 1, manifestSha256: 'a'.repeat(64) } });
    await client.putSnapshotUploadChunk({ uploadId: session.upload.uploadId, index: 0, bytes: archive, sha256: archiveSha256 });
    const result = await client.finishSnapshotUpload({ uploadId: session.upload.uploadId, archiveSha256 });
    expect(result).toMatchObject({ duplicate: false, snapshot: { revision: expect.stringMatching(/^[0-9a-f-]{36}$/iu) } });
    expect((await client.latest())?.snapshot.revision).toBe(result.snapshot.revision);
  });

  it('returns the server request id when a sync request fails internally', async () => {
    const { client, root, archive } = await setup();
    const published = await client.publish({ archive, baseRevision: 'none', idempotencyKey: `fixture-${randomUUID()}` });
    const digest = createHash('sha256').update(archive).digest('hex');
    writeFileSync(join(root, 'server-data', 'objects', `${digest}.bin`), 'corrupt');

    await expect(client.download(published.snapshot.revision)).rejects.toMatchObject({
      status: 500,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/iu),
      message: expect.stringContaining('internal'),
    });
  });

  it('returns the server conflict when a snapshot is based on an expired revision', async () => {
    const { client, archive } = await setup();
    await client.publish({ archive, baseRevision: 'none', idempotencyKey: `first-${randomUUID()}` });
    await expect(client.publish({ archive, baseRevision: 'none', idempotencyKey: `stale-${randomUUID()}` }))
      .rejects.toMatchObject({ status: 409, code: 'revision_conflict', details: { conflictId: expect.stringMatching(/^[0-9a-f-]{36}$/iu), branchId: expect.stringMatching(/^[0-9a-f-]{36}$/iu) } });
  });

  it('exchanges append-only changes and acknowledges only after reading the page', async () => {
    const { client } = await setup();
    const first = await client.appendChange({ objectId: 'memory/partner', objectType: 'memory', baseVersion: null,
      operationId: `fixture-${randomUUID()}`, payload: { text: 'first' } });
    expect(first).toMatchObject({ version: 1, conflict: false });
    const page = await client.listChanges({ after: 0, limit: 20 });
    expect(page.changes).toHaveLength(1);
    expect(page.changes[0]).toMatchObject({ objectId: 'memory/partner', payload: { text: 'first' } });
    expect(await client.acknowledgeChanges(page.cursor)).toEqual({ cursor: page.cursor });
  });

  it('reports metadata history and requests one redacted preview or binary entry', async () => {
    const { client, archive } = await setup();
    const published = await client.publish({ archive, baseRevision: 'none', idempotencyKey: `history-${randomUUID()}` });
    const event = { eventId: randomUUID(), kind: 'incremental', startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(), status: 'success', counts: { uploaded: 1, applied: 0, conflicts: 0, skipped: 0, failed: 0 },
      requestId: randomUUID(), errorCode: null, items: [{ objectId: 'memory/fixture', objectType: 'memory',
        direction: 'upload', version: 1, status: 'uploaded', errorCode: null }] };
    expect(await client.reportHistoryEvent(event)).toEqual({ accepted: true, duplicate: false });
    const history = await client.listHistory({ keyword: 'memory/fixture', direction: 'upload', objectType: 'memory' });
    expect(history.events).toContainEqual(expect.objectContaining({ eventId: event.eventId }));
    const snapshots = await client.listSnapshots();
    const entries = await client.listSnapshotEntries(published.snapshot.revision);
    expect(snapshots.snapshots).toContainEqual(expect.objectContaining({ revision: published.snapshot.revision }));
    expect(entries.entries).toContainEqual(expect.objectContaining({ path: 'deployments/fixture/workspace/PARTNER.md' }));
    const preview = await client.previewHistory({ kind: 'snapshot-entry', revision: published.snapshot.revision,
      path: 'deployments/fixture/workspace/PARTNER.md' });
    expect(preview).toMatchObject({ content: expect.stringContaining('client fixture'), redacted: false });
    const downloaded = await client.downloadHistory({ kind: 'snapshot-entry', revision: published.snapshot.revision,
      path: 'deployments/fixture/workspace/PARTNER.md' });
    expect(downloaded.toString()).toContain('client fixture');
    await expect(client.previewHistory({ kind: 'change', eventId: event.eventId, itemIndex: 0 }, { reveal: true }))
      .rejects.toMatchObject({ code: 'history_item_not_found' });
  });
});
