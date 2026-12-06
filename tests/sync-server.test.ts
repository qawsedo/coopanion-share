import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: { dataDir: string; bootstrapToken: string; encryptionKey: Buffer; downloadsDir?: string; maxArchiveBytes?: number; mailer?: (message: unknown) => Promise<void> }): Server;
};
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const snapshots = require('../app/sync/offline-snapshot.cjs') as {
  SNAPSHOT_VERSION: number;
  writeOfflineSnapshot(options: { sourceDir: string; archiveFile: string; stopped: boolean }): unknown;
};

const servers: Server[] = [];
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function start(maxArchiveBytes?: number, mailer?: (message: unknown) => Promise<void>, downloadsDir?: string,
  ownerPasswordHash?: string) {
  const scratch = join(process.cwd(), 'scratch');
  mkdirSync(scratch, { recursive: true });
  const dataDir = mkdtempSync(join(scratch, 'coo-sync-server-'));
  roots.push(dataDir);
  const server = createSyncServer({
    dataDir,
    bootstrapToken: 'fixture-bootstrap-token-32-characters',
    encryptionKey: Buffer.alloc(32, 23),
    ...(ownerPasswordHash ? { ownerEmail: 'owner@example.test', ownerPasswordHash } : {}),
    ...(downloadsDir ? { downloadsDir } : {}),
    ...(maxArchiveBytes === undefined ? {} : { maxArchiveBytes }),
    ...(mailer ? { mailer } : {}),
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  return { baseUrl: `http://127.0.0.1:${address.port}`, dataDir };
}

function snapshot(marker: string) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-snapshot-'));
  roots.push(root);
  const sourceDir = join(root, 'source');
  const archiveFile = join(root, 'snapshot.coo.gz');
  const put = (relative: string, value: string) => {
    const target = join(sourceDir, ...relative.split('/'));
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, value);
  };
  put('home/companion/deployment.json', '{}');
  put('home/companion/config.json', '{}');
  put('home/companion/workspace/PARTNER.md', marker);
  snapshots.writeOfflineSnapshot({ sourceDir, archiveFile, stopped: true });
  return readFileSync(archiveFile);
}

describe('sync server device credentials', () => {
  it('serves the published Windows installer only to an authenticated account session', async () => {
    const downloadsDir = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-downloads-'));
    roots.push(downloadsDir);
    const installer = Buffer.from('fixture windows installer bytes');
    const version = '0.2.27-share.1';
    const fileName = `Coopanion-Setup-${version}.exe`;
    const sha256 = createHash('sha256').update(installer).digest('hex');
    writeFileSync(join(downloadsDir, fileName), installer);
    writeFileSync(join(downloadsDir, 'manifest.json'), JSON.stringify({ version, arch: 'x64', fileName, bytes: installer.length, sha256,
      buildCommit: 'abc1234', createdAt: '2026-12-02T00:00:00.000Z' }));
    const { baseUrl } = await start(undefined, undefined, downloadsDir);
    const anonymous = await fetch(`${baseUrl}/downloads/windows-x64`);
    expect(anonymous.status).toBe(401);

    const login = await fetch(`${baseUrl}/api/v1/admin/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'fixture-bootstrap-token-32-characters' }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    if (!cookie) throw new Error('account session cookie was not set');

    const metadata = await fetch(`${baseUrl}/api/v1/downloads/windows-x64`, { headers: { cookie } });
    expect(await metadata.json()).toEqual({ available: true, version, arch: 'x64', fileName, bytes: installer.length, sha256,
      buildCommit: 'abc1234', createdAt: '2026-12-02T00:00:00.000Z', url: '/downloads/windows-x64' });
    const download = await fetch(`${baseUrl}/downloads/windows-x64`, { headers: { cookie } });
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toBe(`attachment; filename="${fileName}"`);
    expect(download.headers.get('x-coopanion-sha256')).toBe(sha256);
    expect(Buffer.from(await download.arrayBuffer())).toEqual(installer);
  });

  it('enrolls independent device credentials, requires them for device routes, and revokes them', async () => {
    const { baseUrl } = await start();
    expect((await fetch(`${baseUrl}/healthz`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`)).status).toBe(401);

    const firstResponse = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST',
      headers: { authorization: 'Bearer fixture-bootstrap-token-32-characters', 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture desktop' }),
    });
    expect(firstResponse.status).toBe(201);
    const first = await firstResponse.json() as { device: { id: string; label: string }; token: string };
    expect(first.device).toMatchObject({ label: 'fixture desktop' });
    expect(first.token.length).toBeGreaterThan(20);

    const secondResponse = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST',
      headers: { authorization: 'Bearer fixture-bootstrap-token-32-characters', 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture laptop' }),
    });
    const second = await secondResponse.json() as { device: { id: string }; token: string };
    expect(secondResponse.status).toBe(201);
    expect(second.device.id).not.toBe(first.device.id);
    expect(second.token).not.toBe(first.token);

    const latest = await fetch(`${baseUrl}/api/v1/snapshots/latest`, {
      headers: { authorization: `Bearer ${first.token}` },
    });
    expect(latest.status).toBe(404);

    const listedResponse = await fetch(`${baseUrl}/api/v1/devices`, {
      headers: { authorization: 'Bearer fixture-bootstrap-token-32-characters' },
    });
    const listed = await listedResponse.json() as { devices: Array<{ id: string; token?: string }> };
    expect(listed.devices).toHaveLength(2);
    expect(listed.devices.some(device => 'token' in device)).toBe(false);

    const revoked = await fetch(`${baseUrl}/api/v1/devices/${first.device.id}`, {
      method: 'DELETE',
      headers: { authorization: 'Bearer fixture-bootstrap-token-32-characters' },
    });
    expect(revoked.status).toBe(204);
    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, {
      headers: { authorization: `Bearer ${first.token}` },
    })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, {
      headers: { authorization: `Bearer ${second.token}` },
    })).status).toBe(404);
  });

  it('rejects device enrollment unless the bootstrap credential matches', async () => {
    const { baseUrl } = await start();
    const response = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST',
      headers: { authorization: 'Bearer incorrect-token', 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture desktop' }),
    });
    expect(response.status).toBe(401);
  });

  it('replaces a corrupt unreferenced change object with verified content', async () => {
    const password = 'fixture-account-password';
    const { baseUrl, dataDir } = await start(undefined, undefined, undefined, await hashPassword(password));
    const login = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.test', password }),
    });
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    if (!cookie) throw new Error('account session cookie was not set');
    const { csrfToken } = await login.json() as { csrfToken: string };
    const pairingCode = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, {
      method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken },
    });
    const { code } = await pairingCode.json() as { code: string };
    const enrolled = await fetch(`${baseUrl}/api/v1/devices/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label: 'fixture desktop' }),
    });
    const { token } = await enrolled.json() as { token: string };
    const payload = { text: 'fixture shared change' };
    const payloadDigest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const send = (operationId: string, baseVersion: number | null = null) => fetch(`${baseUrl}/api/v1/changes`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': operationId },
      body: JSON.stringify({ objectId: 'memory/fixture', objectType: 'memory', baseVersion,
        operationId, payload, payloadDigest }),
    });

    expect((await send('fixture-change-0001')).status).toBe(201);
    writeFileSync(join(dataDir, 'objects', `${payloadDigest}.bin`), 'corrupt orphan');

    const retried = await send('fixture-change-0002', 1);
    expect(retried.status).toBe(201);
    const listed = await fetch(`${baseUrl}/api/v1/changes?after=0&limit=20`, { headers: { authorization: `Bearer ${token}` } });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ changes: [
      { objectId: 'memory/fixture', payload },
      { objectId: 'memory/fixture', payload },
    ] });
  });

  it('publishes encrypted snapshot revisions and makes retries idempotent', async () => {
    const { baseUrl } = await start();
    const bootstrap = 'fixture-bootstrap-token-32-characters';
    const enrolled = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST', headers: { authorization: `Bearer ${bootstrap}`, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture desktop' }),
    });
    const { token } = await enrolled.json() as { token: string };
    const archive = snapshot('fixture memory version one');
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.coopanion.snapshot+gzip',
      'if-match': 'none', 'idempotency-key': 'fixture-upload-0001' };

    const published = await fetch(`${baseUrl}/api/v1/snapshots`, { method: 'POST', headers, body: archive });
    expect(published.status).toBe(201);
    const first = await published.json() as { snapshot: { revision: string; sha256: string; bytes: number; formatVersion: number }; duplicate: boolean };
    expect(first.duplicate).toBe(false);
    expect(first.snapshot.bytes).toBe(archive.length);
    expect(first.snapshot.formatVersion).toBe(snapshots.SNAPSHOT_VERSION);

    const listed = await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: { authorization: `Bearer ${token}` } });
    expect((await listed.json() as { snapshot: { revision: string } }).snapshot.revision).toBe(first.snapshot.revision);
    const downloaded = await fetch(`${baseUrl}/api/v1/snapshots/${first.snapshot.revision}`, { headers: { authorization: `Bearer ${token}` } });
    expect(downloaded.headers.get('x-snapshot-sha256')).toBe(first.snapshot.sha256);
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(archive);

    const duplicate = await fetch(`${baseUrl}/api/v1/snapshots`, { method: 'POST', headers, body: archive });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ snapshot: { revision: first.snapshot.revision }, duplicate: true });

    const reusedKey = await fetch(`${baseUrl}/api/v1/snapshots`, { method: 'POST', headers,
      body: snapshot('different content under the same request key') });
    expect(reusedKey.status).toBe(409);
    expect(await reusedKey.json()).toEqual({ error: 'idempotency_key_reused' });

    const staleArchive = snapshot('fixture memory version two');
    const stale = await fetch(`${baseUrl}/api/v1/snapshots`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'fixture-upload-0002' }, body: staleArchive,
    });
    expect(stale.status).toBe(409);
    const staleResult = await stale.json() as { error: string; latestRevision: string; conflictId: string; branchId: string };
    expect(staleResult).toMatchObject({ error: 'revision_conflict', latestRevision: first.snapshot.revision });
    expect(staleResult.conflictId).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(staleResult.branchId).toMatch(/^[0-9a-f-]{36}$/iu);

    const login = await fetch(`${baseUrl}/api/v1/admin/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: bootstrap }),
    });
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    if (!cookie) throw new Error('admin session cookie was not set');
    const conflicts = await fetch(`${baseUrl}/api/v1/admin/conflicts`, { headers: { cookie } });
    const conflictList = await conflicts.json() as { conflicts: Array<{ id: string; branches: Array<{ id: string }> }> };
    expect(conflictList.conflicts).toMatchObject([{ id: staleResult.conflictId, branches: [{ id: staleResult.branchId }] }]);
    const branch = await fetch(`${baseUrl}/api/v1/admin/conflicts/${staleResult.conflictId}/branches/${staleResult.branchId}`, { headers: { cookie } });
    expect(Buffer.from(await branch.arrayBuffer())).toEqual(staleArchive);
    const csrfToken = (await login.json() as { csrfToken: string }).csrfToken;
    const resolutionHeaders = { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/vnd.coopanion.snapshot+gzip',
      'if-match': first.snapshot.revision, 'idempotency-key': 'admin-resolve-0001' };
    const resolution = await fetch(`${baseUrl}/api/v1/admin/conflicts/${staleResult.conflictId}/resolve`, {
      method: 'POST', headers: resolutionHeaders, body: staleArchive,
    });
    expect(resolution.status).toBe(201);
    const resolved = await resolution.json() as { snapshot: { revision: string }; conflict: { resolvedRevision: string } };
    expect(resolved.conflict.resolvedRevision).toBe(resolved.snapshot.revision);
    const retryResolution = await fetch(`${baseUrl}/api/v1/admin/conflicts/${staleResult.conflictId}/resolve`, {
      method: 'POST', headers: resolutionHeaders, body: staleArchive,
    });
    expect(retryResolution.status).toBe(200);
    expect(await retryResolution.json()).toMatchObject({ snapshot: { revision: resolved.snapshot.revision }, duplicate: true });
    expect((await (await fetch(`${baseUrl}/api/v1/admin/conflicts`, { headers: { cookie } })).json() as { conflicts: unknown[] }).conflicts).toEqual([]);
    expect((await (await fetch(`${baseUrl}/api/v1/admin/notifications`, { headers: { cookie } })).json() as { notifications: Array<{ status: string }> }).notifications)
      .toMatchObject([{ status: 'resolved' }]);

    const objectFile = join(roots[0], 'objects', `${first.snapshot.sha256}.bin`);
    const encrypted = readFileSync(objectFile);
    expect(encrypted).not.toEqual(archive);
    expect(readdirSync(join(roots[0], 'objects')).sort()).toEqual([
      `${first.snapshot.sha256}.bin`, `${createHash('sha256').update(staleArchive).digest('hex')}.bin`,
    ].sort());
  });

  it('persists conflict mail failures and lets an administrator retry them', async () => {
    let sends = 0;
    const { baseUrl } = await start(undefined, async () => {
      sends += 1;
      if (sends === 1) throw Object.assign(new Error('fixture unavailable'), { code: 'fixture_failure' });
    });
    const bootstrap = 'fixture-bootstrap-token-32-characters';
    const enrolledResponse = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST', headers: { authorization: `Bearer ${bootstrap}`, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture device' }),
    });
    const { token } = await enrolledResponse.json() as { token: string };
    const common = { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.coopanion.snapshot+gzip', 'idempotency-key': 'fixture-mail-upload-1' };
    const first = await fetch(`${baseUrl}/api/v1/snapshots`, { method: 'POST', headers: { ...common, 'if-match': 'none' }, body: snapshot('mail base') });
    const latest = (await first.json() as { snapshot: { revision: string } }).snapshot.revision;
    const conflictResponse = await fetch(`${baseUrl}/api/v1/snapshots`, { method: 'POST',
      headers: { ...common, 'idempotency-key': 'fixture-mail-upload-2', 'if-match': 'none' }, body: snapshot('mail branch') });
    const { conflictId } = await conflictResponse.json() as { conflictId: string };
    const login = await fetch(`${baseUrl}/api/v1/admin/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: bootstrap }),
    });
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    if (!cookie) throw new Error('session cookie was not set');
    const csrfToken = (await login.json() as { csrfToken: string }).csrfToken;
    const retry = () => fetch(`${baseUrl}/api/v1/admin/notifications/retry`, { method: 'POST',
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ conflictId }) });
    expect((await retry()).status).toBe(202);
    await new Promise(resolve => setTimeout(resolve, 30));
    const failed = await (await fetch(`${baseUrl}/api/v1/admin/notifications`, { headers: { cookie } })).json() as {
      enabled: boolean; notifications: Array<{ conflictId: string; attempts: number; lastError: string }>;
    };
    expect(failed.enabled).toBe(true);
    expect(failed.notifications).toMatchObject([{ conflictId, attempts: 1, lastError: 'fixture_failure' }]);
    expect((await retry()).status).toBe(202);
    await new Promise(resolve => setTimeout(resolve, 30));
    const sent = await (await fetch(`${baseUrl}/api/v1/admin/notifications`, { headers: { cookie } })).json() as {
      notifications: Array<{ conflictId: string; attempts: number; status: string }>;
    };
    expect(sent.notifications).toMatchObject([{ conflictId, attempts: 1, status: 'sent' }]);
    expect(sends).toBe(2);
    expect(latest).toMatch(/^[0-9a-f-]{36}$/iu);
  });

  it('rejects invalid and oversized archives without publishing a revision', async () => {
    const { baseUrl } = await start(7);
    const created = await fetch(`${baseUrl}/api/v1/devices`, {
      method: 'POST', headers: { authorization: 'Bearer fixture-bootstrap-token-32-characters', 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'fixture desktop' }),
    });
    const { token } = await created.json() as { token: string };
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.coopanion.snapshot+gzip',
      'if-match': 'none', 'idempotency-key': 'fixture-invalid-0001' };
    const invalid = await fetch(`${baseUrl}/api/v1/snapshots`, { method: 'POST', headers, body: Buffer.from('invalid') });
    expect(invalid.status).toBe(400);
    expect((await invalid.json() as { error: string }).error).toBe('snapshot_invalid_archive');
    const oversized = await fetch(`${baseUrl}/api/v1/snapshots`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'fixture-invalid-0002' }, body: Buffer.alloc(8),
    });
    expect(oversized.status).toBe(413);
    expect((await fetch(`${baseUrl}/api/v1/snapshots/latest`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(404);
  });
});
