import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: { dataDir: string; encryptionKey: Buffer; ownerEmail: string; ownerPasswordHash: string }): Server;
};
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };

const roots: string[] = [];
const servers: Server[] = [];
const email = 'owner@example.test';
const password = 'synthetic account password';
const passwordHash = await hashPassword(password);

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-changes-'));
  roots.push(root);
  const server = createSyncServer({ dataDir: join(root, 'server'), encryptionKey: randomBytes(32), ownerEmail: email, ownerPasswordHash: passwordHash });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  async function login() {
    const session = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }) });
    const cookie = session.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const { csrfToken } = await session.json() as { csrfToken: string };
    return { cookie, csrfToken };
  }
  async function pair(label: string) {
    const session = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }) });
    const cookie = session.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const { csrfToken } = await session.json() as { csrfToken: string };
    const pairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
    const { code } = await pairing.json() as { code: string };
    const response = await fetch(`${baseUrl}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label }) });
    return await response.json() as { token: string; device: { id: string } };
  }
  return { baseUrl, pair, login };
}

async function append(baseUrl: string, token: string, input: Record<string, unknown>) {
  const payloadDigest = createHash('sha256').update(JSON.stringify(input.payload)).digest('hex');
  return fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: {
    authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': String(input.operationId),
  }, body: JSON.stringify({ ...input, payloadDigest }) });
}

describe('account change log', () => {
  it('groups divergent branches and keeps them out of the canonical change stream', async () => {
    const { baseUrl, pair } = await setup();
    const first = await pair('fixture desktop');
    const second = await pair('fixture laptop');
    const initial = await append(baseUrl, first.token, { objectId: 'memory/partner', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-op-initial', payload: { text: 'initial' } });
    expect(initial.status).toBe(201);
    const { version } = await initial.json() as { version: number };

    const desktop = await append(baseUrl, first.token, { objectId: 'memory/partner', objectType: 'memory', baseVersion: version,
      operationId: 'fixture-op-desktop', payload: { text: 'desktop branch' } });
    expect(desktop.status).toBe(201);
    const desktopChange = await desktop.json() as { sequence: number };
    const laptop = await append(baseUrl, second.token, { objectId: 'memory/partner', objectType: 'memory', baseVersion: version,
      operationId: 'fixture-op-laptop', payload: { text: 'laptop branch' } });
    expect(laptop.status).toBe(409);
    const otherBranch = await append(baseUrl, second.token, { objectId: 'memory/partner', objectType: 'memory', baseVersion: version,
      operationId: 'fixture-op-laptop-followup', payload: { text: 'laptop followup' } });
    expect(otherBranch.status).toBe(409);
    const latestBaseBranch = await append(baseUrl, first.token, { objectId: 'memory/partner', objectType: 'memory', baseVersion: version + 1,
      operationId: 'fixture-op-head-during-conflict', payload: { text: 'latest head during open conflict' } });
    expect(latestBaseBranch.status).toBe(409);
    const unrelated = await append(baseUrl, second.token, { objectId: 'config/shared', objectType: 'shared-config', baseVersion: null,
      operationId: 'fixture-op-unrelated', payload: { theme: 'dark' } });
    expect(unrelated.status).toBe(201);

    const response = await fetch(`${baseUrl}/api/v1/changes?after=0&limit=50`, { headers: { authorization: `Bearer ${second.token}` } });
    const body = await response.json() as {
      changes: Array<{ sequence: number; objectId: string; payload: { text?: string; theme?: string } }>;
      conflicts: Array<{ id: string; objectId: string; baseVersion: number; branchOperationIds: string[] }>;
      cursor: number;
    };
    expect(body.changes.map(change => change.payload.text ?? change.payload.theme)).toEqual(['initial', 'desktop branch', 'dark']);
    expect(body.conflicts).toHaveLength(1);
    expect(body.conflicts[0]).toMatchObject({ objectId: 'memory/partner', baseVersion: version,
      branchOperationIds: ['fixture-op-laptop', 'fixture-op-laptop-followup', 'fixture-op-head-during-conflict'] });
    expect(body.cursor).toBeGreaterThan(desktopChange.sequence);
  });

  it('replays an operation idempotently and rejects its reuse with different content', async () => {
    const { baseUrl, pair } = await setup();
    const { token } = await pair('fixture desktop');
    const input = { objectId: 'config/shared', objectType: 'shared-config', baseVersion: null,
      operationId: 'fixture-operation-stable', payload: { theme: 'dark' } };
    const first = await append(baseUrl, token, input);
    const duplicate = await append(baseUrl, token, input);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ duplicate: true, version: 1 });
    expect((await append(baseUrl, token, { ...input, payload: { theme: 'light' } })).status).toBe(409);
    expect((await append(baseUrl, token, { ...input, objectType: 'memory' })).status).toBe(409);
  });

  it('resolves a branch with an account session and publishes one canonical version', async () => {
    const { baseUrl, pair, login } = await setup();
    const first = await pair('fixture desktop');
    const second = await pair('fixture laptop');
    const basePayload = { kind: 'file', path: 'p66', contentBase64: Buffer.from('base').toString('base64') };
    const initial = await append(baseUrl, first.token, { objectId: 'memory/p66', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-resolution-base', payload: basePayload });
    const { version } = await initial.json() as { version: number };
    await append(baseUrl, first.token, { objectId: 'memory/p66', objectType: 'memory', baseVersion: version,
      operationId: 'fixture-resolution-desktop', payload: { ...basePayload, contentBase64: Buffer.from('desktop').toString('base64') } });
    const branch = await append(baseUrl, second.token, { objectId: 'memory/p66', objectType: 'memory', baseVersion: version,
      operationId: 'fixture-resolution-laptop', payload: { ...basePayload, contentBase64: Buffer.from('laptop').toString('base64') } });
    const { change: { conflictId } } = await branch.json() as { change: { conflictId: string } };
    const denied = await fetch(`${baseUrl}/api/v1/auth/change-conflicts`);
    expect(denied.status).toBe(401);

    const session = await login();
    const conflictResponse = await fetch(`${baseUrl}/api/v1/auth/change-conflicts/${conflictId}`, { headers: { cookie: session.cookie } });
    const { conflict } = await conflictResponse.json() as { conflict: { currentVersion: number; branches: Array<{ operationId: string; payload: typeof basePayload }> } };
    expect(conflict.branches.map(item => item.operationId)).toEqual(['fixture-resolution-laptop']);
    expect(conflict.branches[0]?.payload.contentBase64).toBe(Buffer.from('laptop').toString('base64'));

    const resolution = { expectedVersion: conflict.currentVersion, operationId: 'fixture-resolution-choice',
      payload: conflict.branches[0]?.payload };
    const headers = { cookie: session.cookie, 'x-csrf-token': session.csrfToken, 'content-type': 'application/json' };
    const stale = await fetch(`${baseUrl}/api/v1/auth/change-conflicts/${conflictId}`, { method: 'POST', headers,
      body: JSON.stringify({ ...resolution, expectedVersion: conflict.currentVersion - 1 }) });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'change_conflict_stale' });
    const resolved = await fetch(`${baseUrl}/api/v1/auth/change-conflicts/${conflictId}`, { method: 'POST', headers,
      body: JSON.stringify(resolution) });
    expect(resolved.status).toBe(201);
    const result = await resolved.json() as { version: number; sequence: number };
    const duplicate = await fetch(`${baseUrl}/api/v1/auth/change-conflicts/${conflictId}`, { method: 'POST', headers,
      body: JSON.stringify(resolution) });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ version: result.version, sequence: result.sequence, duplicate: true });
    const remaining = await fetch(`${baseUrl}/api/v1/auth/change-conflicts`, { headers: { cookie: session.cookie } });
    expect(await remaining.json()).toMatchObject({ conflicts: [] });
    const changes = await fetch(`${baseUrl}/api/v1/changes?after=0&limit=50`, { headers: { authorization: `Bearer ${first.token}` } });
    const page = await changes.json() as { changes: Array<{ objectId: string; payload: typeof basePayload; version: number }> };
    expect(page.changes.filter(item => item.objectId === 'memory/p66').at(-1))
      .toMatchObject({ payload: resolution.payload, version: result.version });
  });

  it('rejects writes into another device configuration and confirms a cursor transactionally', async () => {
    const { baseUrl, pair } = await setup();
    const first = await pair('fixture desktop');
    const second = await pair('fixture laptop');
    const listed = await fetch(`${baseUrl}/api/v1/auth/devices`, { headers: { cookie: '' } });
    expect(listed.status).toBe(401);
    const forbidden = await append(baseUrl, first.token, { objectId: `device/${second.device.id}/model`,
      objectType: 'device-config', baseVersion: null, operationId: 'fixture-op-forbidden', payload: { model: 'private' } });
    expect(forbidden.status).toBe(403);
    const misclassified = await append(baseUrl, first.token, { objectId: `device/${second.device.id}/model`,
      objectType: 'memory', baseVersion: null, operationId: 'fixture-op-misclassified', payload: { model: 'private' } });
    expect(misclassified.status).toBe(400);

    const accepted = await append(baseUrl, second.token, { objectId: `device/${second.device.id}/model`, objectType: 'device-config', baseVersion: null,
      operationId: 'fixture-op-own-config', payload: { model: 'local-only' } });
    expect(accepted.status).toBe(201);
    const changes = await fetch(`${baseUrl}/api/v1/changes?after=0&limit=50`, { headers: { authorization: `Bearer ${first.token}` } });
    const { changes: visible, cursor } = await changes.json() as { changes: unknown[]; cursor: number };
    expect(visible).toEqual([]);
    const acknowledged = await fetch(`${baseUrl}/api/v1/changes/ack`, { method: 'POST', headers: {
      authorization: `Bearer ${first.token}`, 'content-type': 'application/json',
    }, body: JSON.stringify({ cursor }) });
    expect(acknowledged.status).toBe(200);
    expect(await acknowledged.json()).toMatchObject({ cursor });
    const invalidAcknowledgement = await fetch(`${baseUrl}/api/v1/changes/ack`, { method: 'POST', headers: {
      authorization: `Bearer ${first.token}`, 'content-type': 'application/json',
    }, body: JSON.stringify({ cursor: cursor + 1 }) });
    expect(invalidAcknowledgement.status).toBe(409);
  });

  it('rejects a change whose payload digest does not match its bytes', async () => {
    const { baseUrl, pair } = await setup();
    const { token } = await pair('fixture desktop');
    const response = await fetch(`${baseUrl}/api/v1/changes`, { method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'fixture-digest-check',
    }, body: JSON.stringify({ objectId: 'memory/partner', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-digest-check', payload: { text: 'actual' }, payloadDigest: '0'.repeat(64) }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'change_digest_mismatch' });
  });
});
