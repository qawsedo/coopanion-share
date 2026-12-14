import { afterEach, describe, expect, it } from 'vitest';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncServer } = require('../sync-server/server.mjs') as {
  createSyncServer(options: { dataDir: string; bootstrapToken?: string; encryptionKey: Buffer; ownerEmail: string; ownerPasswordHash: string }): Server;
};
const { hashPassword } = require('../sync-server/auth.mjs') as { hashPassword(password: string): Promise<string> };
const { createSyncClient, enrollSyncDevice } = require('../app/sync/client.cjs') as {
  createSyncClient(options: { baseUrl: string; deviceToken: string }): {
    appendChange(change: Record<string, unknown>): Promise<Record<string, unknown>>;
  };
  enrollSyncDevice(options: { baseUrl: string; pairingCode: string; label: string }): Promise<{ token: string }>;
};
const { createChangeQueue } = require('../app/sync/change-queue.cjs') as {
  createChangeQueue(options: { filePath: string; safeStorage: any }): any;
};
const { createDeviceStore } = require('../app/sync/device-store.cjs') as {
  createDeviceStore(options: { filePath: string; safeStorage: { isEncryptionAvailable(): boolean; encryptString(value: string): Buffer; decryptString(value: Buffer): string } }): {
    read(): Record<string, any> | null;
    write(value: Record<string, any>): void;
    clear(): void;
  };
};
const { SNAPSHOT_LIMITS } = require('../app/sync/snapshot-format.cjs') as {
  SNAPSHOT_LIMITS: { maxFileBytes: number };
};
const { createDesktopSyncManager } = require('../app/sync/desktop-manager.cjs') as {
  createDesktopSyncManager(options: { dataDir: string; store: ReturnType<typeof createDeviceStore>; changeQueue?: ReturnType<typeof createChangeQueue>; tempDir?: string; fetcher?: typeof fetch; withCoreStopped<T>(run: () => Promise<T>): Promise<T> }): {
    connect(options: { serverUrl: string; pairingCode: string; deviceName: string }): Promise<Record<string, any>>;
    retryConnection(): Promise<Record<string, any>>;
    cancelPendingConnection(): void;
    checkRemote(): Promise<Record<string, any>>;
    status(): Record<string, any>;
    publish(options?: { expectedSnapshot?: Record<string, any> }): Promise<Record<string, any>>;
    prepareSnapshot(options?: Record<string, any>): Promise<Record<string, any>>;
    publishPrepared(prepared: Record<string, any>, options?: Record<string, any>): Promise<Record<string, any>>;
    restore(): Promise<Record<string, any>>;
    prepareRestore(input: { revision: string }): Promise<Record<string, any>>;
    restorePrepared(prepared: Record<string, any>): Promise<Record<string, any>>;
    enqueueChange(change: Record<string, unknown>): Record<string, unknown>;
    pendingChanges(): Array<Record<string, unknown>>;
    syncChanges(options: { applyChange(change: Record<string, any>): Promise<boolean> }): Promise<Record<string, any>>;
  };
};
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs') as {
  createSyncSourceAdapter(options: { homeDir: string }): { scan(): Array<Record<string, any>>; apply(change: Record<string, any>): boolean };
};
const { createSyncSourceState, createSyncCoordinator } = require('../app/sync/source-coordinator.cjs') as {
  createSyncSourceState(options: { filePath: string; safeStorage: any }): any;
  createSyncCoordinator(options: { source: any; state: any; queue: any; manager: any }): { syncOnce(): Promise<Record<string, any>> };
};

const roots: string[] = [];
const servers: Server[] = [];
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const ownerEmail = 'owner@example.test';
const ownerPassword = 'correct horse battery staple';
const ownerPasswordHash = await hashPassword(ownerPassword);
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function setup(fetcher: typeof fetch = fetch, tempInsideData = false) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-desktop-sync-'));
  roots.push(root);
  const dataDir = join(root, 'data');
  const server = createSyncServer({ dataDir: join(root, 'server'), encryptionKey: randomBytes(32), ownerEmail, ownerPasswordHash });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sync server did not bind a TCP port');
  const dataPath = join(dataDir, 'deployments', 'fixture');
  mkdirSync(join(dataPath, 'workspace'), { recursive: true });
  writeFileSync(join(dataPath, 'deployment.json'), '{}\n');
  writeFileSync(join(dataPath, 'config.json'), '{}\n');
  writeFileSync(join(dataPath, 'workspace', 'PARTNER.md'), 'Synthetic desktop fixture\n');
  mkdirSync(join(dataDir, 'sync-local'), { recursive: true });
  writeFileSync(join(dataDir, 'sync-local', 'placeholder'), 'local');
  const key = randomBytes(32);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString(value: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    },
    decryptString(value: Buffer) {
      const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
  const changeQueue = createChangeQueue({ filePath: join(dataDir, 'sync-local', 'changes.bin'), safeStorage });
  let stoppedRuns = 0;
  const manager = createDesktopSyncManager({
    dataDir,
    store: createDeviceStore({ filePath: join(dataDir, 'sync-local', 'connection.bin'), safeStorage }),
    changeQueue,
    tempDir: tempInsideData ? join(dataDir, 'tmp') : join(root, 'temp'),
    fetcher,
    withCoreStopped: async run => { stoppedRuns++; return run(); },
  });
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return { root, dataDir, manager, changeQueue, safeStorage, baseUrl, stoppedRuns: () => stoppedRuns };
}

async function pairingCode(baseUrl: string) {
  const response = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ownerEmail, password: ownerPassword }) });
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const { csrfToken } = await response.json() as { csrfToken: string };
  const created = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken } });
  return (await created.json() as { code: string }).code;
}

describe('desktop sync manager', () => {
  it('stages a snapshot outside the source when the OS temp path is inside the data directory', async () => {
    const { manager, baseUrl } = await setup(fetch, true);
    const code = await pairingCode(baseUrl);
    await manager.connect({ serverUrl: baseUrl, pairingCode: code, deviceName: 'fixture desktop' });

    await expect(manager.publish()).resolves.toMatchObject({ published: true, unchanged: false });
  });

  it('retains an encrypted pending credential when the first device verification is rejected', async () => {
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/snapshots/latest')) {
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      }
      return fetch(input, init);
    };
    const { manager, baseUrl, dataDir, safeStorage } = await setup(fetcher);
    await expect(manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' }))
      .rejects.toMatchObject({ stage: 'device-verification', status: 401 });

    expect(manager.status()).toMatchObject({ connected: false, pending: true });
    expect(createDeviceStore({ filePath: join(dataDir, 'sync-local', 'connection.bin'), safeStorage }).read())
      .toMatchObject({ phase: 'pending', token: expect.any(String), requestId: expect.any(String) });
  });

  it('retries the saved credential and promotes it without consuming another pairing code', async () => {
    let failVerification = true;
    const requestHeaders: Headers[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/v1/devices/pair') || url.endsWith('/api/v1/snapshots/latest')) requestHeaders.push(new Headers(init?.headers));
      if (url.endsWith('/api/v1/snapshots/latest') && failVerification) {
        failVerification = false;
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      }
      return fetch(input, init);
    };
    const { manager, baseUrl } = await setup(fetcher);
    await expect(manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' })).rejects.toBeTruthy();

    expect(await manager.retryConnection()).toMatchObject({ connected: true, pending: false });
    expect(requestHeaders).toHaveLength(3);
    expect(requestHeaders.map(headers => headers.get('x-request-id'))[0]).toBeTruthy();
    expect(new Set(requestHeaders.map(headers => headers.get('x-request-id'))).size).toBe(1);
    expect(requestHeaders[1].get('authorization')).toBe(requestHeaders[2].get('authorization'));
    expect(manager.status()).toMatchObject({ connected: true, pending: false });
  });

  it('cancels only a pending pairing attempt', async () => {
    let failVerification = true;
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/snapshots/latest') && failVerification) {
        failVerification = false;
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      }
      return fetch(input, init);
    };
    const { manager, baseUrl, dataDir, safeStorage } = await setup(fetcher);
    await expect(manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' })).rejects.toBeTruthy();
    manager.cancelPendingConnection();
    expect(manager.status()).toMatchObject({ connected: false, pending: false });
    expect(createDeviceStore({ filePath: join(dataDir, 'sync-local', 'connection.bin'), safeStorage }).read()).toBeNull();
    expect(() => manager.cancelPendingConnection()).toThrow('sync_device_not_pending');
  });

  it('does not verify a device before its credential is safely stored', async () => {
    let verificationRequests = 0;
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/snapshots/latest')) verificationRequests++;
      return fetch(input, init);
    };
    const { manager, baseUrl, safeStorage } = await setup(fetcher);
    safeStorage.encryptString = () => { throw new Error('sync_encryption_unavailable'); };

    await expect(manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' }))
      .rejects.toMatchObject({ stage: 'local-credential-storage' });
    expect(verificationRequests).toBe(0);
  });

  it('uploads Core Memory and transcript changes and restores them on a second device', async () => {
    const first = await setup();
    await first.manager.connect({ serverUrl: first.baseUrl, pairingCode: await pairingCode(first.baseUrl), deviceName: 'fixture desktop' });
    const homeDir = join(first.dataDir, 'home');
    const workspace = join(homeDir, 'companion', 'workspace');
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(workspace, 'note.md'), 'first version\n');
    mkdirSync(join(homeDir, 'companion', 'data', 'runs', 'r-sync-fixture'), { recursive: true });
    writeFileSync(join(homeDir, 'companion', 'data', 'runs', 'r-sync-fixture', 'transcript.jsonl'), `${JSON.stringify({
      kind: 'item', run: 'r-sync-fixture', index: 0, item: { type: 'message', role: 'user', content: 'hello' },
    })}\n`);
    const source = createSyncSourceAdapter({ homeDir });
    const state = createSyncSourceState({ filePath: join(first.dataDir, 'sync-local', 'sources.bin'), safeStorage: first.safeStorage });
    const coordinator = createSyncCoordinator({ source, state, queue: first.changeQueue, manager: first.manager });
    expect(await coordinator.syncOnce()).toMatchObject({ queued: 2, uploaded: 2 });

    const secondDir = join(first.root, 'second-device');
    mkdirSync(join(secondDir, 'sync-local'), { recursive: true });
    const secondQueue = createChangeQueue({ filePath: join(secondDir, 'sync-local', 'changes.bin'), safeStorage: first.safeStorage });
    const secondStore = createDeviceStore({ filePath: join(secondDir, 'sync-local', 'connection.bin'), safeStorage: first.safeStorage });
    const secondManager = createDesktopSyncManager({ dataDir: secondDir, store: secondStore, changeQueue: secondQueue,
      tempDir: join(first.root, 'temp'), fetcher: fetch, withCoreStopped: async run => run() });
    await secondManager.connect({ serverUrl: first.baseUrl, pairingCode: await pairingCode(first.baseUrl), deviceName: 'fixture laptop' });
    const secondHome = join(secondDir, 'home');
    mkdirSync(join(secondHome, 'companion', 'workspace'), { recursive: true });
    const secondSource = createSyncSourceAdapter({ homeDir: secondHome });
    const secondState = createSyncSourceState({ filePath: join(secondDir, 'sync-local', 'sources.bin'), safeStorage: first.safeStorage });
    const secondCoordinator = createSyncCoordinator({ source: secondSource, state: secondState, queue: secondQueue, manager: secondManager });
    expect(await secondCoordinator.syncOnce()).toMatchObject({ applied: 2, queued: 0, uploaded: 0 });
    expect(readFileSync(join(secondHome, 'companion', 'workspace', 'note.md'), 'utf8')).toBe('first version\n');
    expect(readFileSync(join(secondHome, 'companion', 'data', 'runs', 'r-sync-fixture', 'transcript.jsonl'), 'utf8')).toContain('hello');
  });

  it('enrolls a device and publishes a safe snapshot against the saved base revision', async () => {
    const { manager, baseUrl, stoppedRuns } = await setup();
    const connected = await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    expect(connected).toMatchObject({ connected: true, baseRevision: null, needsRestore: false });
    const result = await manager.publish();
    expect(result.published).toBe(true);
    expect(result.snapshot.revision).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(result.inventory.excluded.some((entry: { path: string }) => entry.path === 'sync-local')).toBe(true);
    expect(manager.status()).toMatchObject({ baseRevision: result.snapshot.revision, needsRestore: false });
    expect(stoppedRuns()).toBe(1);
  });

  it('publishes the reviewed snapshot through resumable upload', async () => {
    const { manager, baseUrl } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    const prepared = await manager.prepareSnapshot();
    const published = await manager.publishPrepared(prepared);

    expect(published.published).toBe(true);
    expect(published.snapshot.revision).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(manager.status()).toMatchObject({ baseRevision: published.snapshot.revision, pendingUpload: false });
  });

  it('publishes and restores through the sync server when both devices have stale Core locks', async () => {
    const { manager, baseUrl, root, dataDir, safeStorage } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    const lockPath = 'home/companion/data/instance.lock';
    const firstLock = join(dataDir, ...lockPath.split('/'));
    mkdirSync(join(firstLock, '..'), { recursive: true });
    writeFileSync(firstLock, JSON.stringify({ pid: deadPid() }));

    const published = await manager.publish();
    expect(published).toMatchObject({ published: true });
    expect(published.inventory.excluded.some((entry: { path: string }) => entry.path === lockPath)).toBe(true);
    expect(manager.status().baseRevision).toBe(published.snapshot.revision);
    expect(readFileSync(firstLock, 'utf8')).toContain('"pid"');

    const secondDataDir = join(root, 'second-device');
    const secondLock = join(secondDataDir, ...lockPath.split('/'));
    mkdirSync(join(secondLock, '..'), { recursive: true });
    writeFileSync(secondLock, JSON.stringify({ pid: deadPid() }));
    mkdirSync(join(secondDataDir, 'sync-local'), { recursive: true });
    const second = createDesktopSyncManager({
      dataDir: secondDataDir,
      store: createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage }),
      tempDir: join(root, 'temp'),
      withCoreStopped: async run => run(),
    });
    await second.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture laptop' });
    const restored = await second.restore();
    expect(restored.snapshot.revision).toBe(published.snapshot.revision);
    expect(second.status()).toMatchObject({ needsRestore: false, baseRevision: restored.snapshot.revision });
    expect(existsSync(secondLock)).toBe(false);
    expect(existsSync(join(restored.backupDir, lockPath))).toBe(true);
  });

  it('uploads and restores a file larger than the former per-file limit', async () => {
    const { manager, baseUrl, root, dataDir, safeStorage } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    const largeFile = join(dataDir, 'home', 'providers', 'large.bin');
    mkdirSync(join(largeFile, '..'), { recursive: true });
    const descriptor = openSync(largeFile, 'wx', 0o600);
    ftruncateSync(descriptor, 33 * 1024 * 1024);
    closeSync(descriptor);

    const published = await manager.publish();
    const secondDataDir = join(root, 'large-file-device');
    mkdirSync(join(secondDataDir, 'sync-local'), { recursive: true });
    const second = createDesktopSyncManager({
      dataDir: secondDataDir,
      store: createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage }),
      tempDir: join(root, 'temp-second'),
      withCoreStopped: async run => run(),
    });
    await second.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture laptop' });
    await second.restore();

    expect(published.published).toBe(true);
    expect(statSync(join(secondDataDir, 'home', 'providers', 'large.bin')).size).toBe(33 * 1024 * 1024);
  });

  it('requires the remote snapshot to be restored before first publication on a new device', async () => {
    const { manager, baseUrl, root, safeStorage } = await setup();
    const first = await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    await manager.publish();
    const secondDataDir = join(root, 'new-device');
    mkdirSync(join(secondDataDir, 'sync-local'), { recursive: true });
    const second = createDesktopSyncManager({
      dataDir: secondDataDir,
      store: createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage }),
      tempDir: join(root, 'temp'),
      withCoreStopped: async run => run(),
    });
    expect(first.connected).toBe(true);
    const connected = await second.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture laptop' });
    expect(connected).toMatchObject({ connected: true, needsRestore: true });
    await expect(second.publish()).rejects.toMatchObject({ code: 'remote_snapshot_requires_restore' });
    const restored = await second.restore();
    expect(restored.snapshot.revision).toBe(manager.status().baseRevision);
    expect(second.status()).toMatchObject({ needsRestore: false, baseRevision: restored.snapshot.revision });
    expect(readFileSync(join(secondDataDir, 'deployments', 'fixture', 'workspace', 'PARTNER.md'), 'utf8')).toBe('Synthetic desktop fixture\n');
    expect(createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage }).read()).toMatchObject({ deviceName: 'fixture laptop' });
    expect(readdirSync(root).some(name => name.startsWith('new-device.sync-backup-'))).toBe(true);
  });

  it('detects a revision published by another device and restores it with a local backup', async () => {
    const { manager, baseUrl, root, safeStorage } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    const initial = await manager.publish();
    const secondDataDir = join(root, 'second-device');
    mkdirSync(join(secondDataDir, 'sync-local'), { recursive: true });
    const second = createDesktopSyncManager({
      dataDir: secondDataDir,
      store: createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage }),
      tempDir: join(root, 'temp'),
      withCoreStopped: async run => run(),
    });
    await second.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture laptop' });
    await second.restore();

    const sharedMemory = join(root, 'data', 'deployments', 'fixture', 'workspace', 'PARTNER.md');
    writeFileSync(sharedMemory, 'updated on the first computer\n');
    const updated = await manager.publish();
    expect(updated.snapshot.revision).not.toBe(initial.snapshot.revision);

    expect(await second.checkRemote()).toMatchObject({ needsRestore: true, remoteRevision: updated.snapshot.revision });
    const restored = await second.restore();
    expect(restored.snapshot.revision).toBe(updated.snapshot.revision);
    expect(readFileSync(join(secondDataDir, 'deployments', 'fixture', 'workspace', 'PARTNER.md'), 'utf8'))
      .toBe('updated on the first computer\n');
    expect(readdirSync(root).some(name => name.startsWith('second-device.sync-backup-'))).toBe(true);
  });

  it('prepares and restores a server snapshot when local-only data exceeds upload snapshot limits', async () => {
    const { manager, baseUrl, root, safeStorage } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    await manager.publish();

    const secondDataDir = join(root, 'large-local-device');
    mkdirSync(join(secondDataDir, 'sync-local'), { recursive: true });
    const localOnlyBytes = SNAPSHOT_LIMITS.maxFileBytes + 1;
    writeFileSync(join(secondDataDir, 'local-only.bin'), Buffer.alloc(localOnlyBytes, 7));
    const second = createDesktopSyncManager({
      dataDir: secondDataDir,
      store: createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage }),
      tempDir: join(root, 'temp'),
      withCoreStopped: async run => run(),
    });
    const connected = await second.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture laptop' });

    const prepared = await second.prepareRestore({ revision: connected.remoteRevision });
    expect(prepared.items).toContainEqual(expect.objectContaining({ path: 'local-only.bin', action: 'backup', bytes: localOnlyBytes }));
    const restored = await second.restorePrepared(prepared);
    expect(readFileSync(join(restored.backupDir, 'local-only.bin'))).toHaveLength(localOnlyBytes);
    expect(readFileSync(join(secondDataDir, 'deployments', 'fixture', 'workspace', 'PARTNER.md'), 'utf8'))
      .toBe('Synthetic desktop fixture\n');
  });

  it('retries a publication with the same persisted bytes after losing the response', async () => {
    let loseResponse = false;
    const fetcher: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (loseResponse && String(input).endsWith('/finish') && init?.method === 'POST') {
        loseResponse = false;
        throw new Error('connection closed after server commit');
      }
      return response;
    };
    const { manager, baseUrl } = await setup(fetcher);
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    loseResponse = true;
    await expect(manager.publish()).rejects.toThrow('connection closed after server commit');
    expect(manager.status().pendingUpload).toBe(true);
    const retry = await manager.publish();
    expect(retry.published).toBe(false);
    expect(manager.status()).toMatchObject({ pendingUpload: false, baseRevision: retry.snapshot.revision });
  });

  it('keeps a rejected offline branch and exposes its server conflict for review', async () => {
    const { manager, baseUrl, root, dataDir, safeStorage } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    await manager.publish();
    const secondDataDir = join(root, 'conflict-device');
    mkdirSync(join(secondDataDir, 'sync-local'), { recursive: true });
    const secondStore = createDeviceStore({ filePath: join(secondDataDir, 'sync-local', 'connection.bin'), safeStorage });
    const second = createDesktopSyncManager({ dataDir: secondDataDir, store: secondStore, tempDir: join(root, 'temp'),
      withCoreStopped: async run => run() });
    await second.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture laptop' });
    await second.restore();

    const memoryFile = join(dataDir, 'deployments', 'fixture', 'workspace', 'PARTNER.md');
    writeFileSync(memoryFile, 'desktop branch memory\n');
    await manager.publish();
    writeFileSync(join(secondDataDir, 'deployments', 'fixture', 'workspace', 'PARTNER.md'), 'laptop branch memory\n');

    await expect(second.publish()).rejects.toMatchObject({ status: 409, code: 'revision_conflict',
      details: { conflictId: expect.stringMatching(/^[0-9a-f-]{36}$/iu), branchId: expect.stringMatching(/^[0-9a-f-]{36}$/iu) } });
    const firstConflict = second.status();
    expect(firstConflict).toMatchObject({ pendingUpload: true, conflictId: expect.any(String), conflictBranchId: expect.any(String) });
    await expect(second.publish()).rejects.toMatchObject({ code: 'revision_conflict', details: { branchId: firstConflict.conflictBranchId } });
  });

  it('uploads queued changes and applies remote changes before acknowledging their cursor', async () => {
    const { manager, baseUrl } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    manager.enqueueChange({ objectId: 'memory/local', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-local-operation', payload: { text: 'local edit' } });

    const remotePairing = await pairingCode(baseUrl);
    const { token } = await enrollSyncDevice({ baseUrl, pairingCode: remotePairing, label: 'fixture laptop' });
    const remote = createSyncClient({ baseUrl, deviceToken: token });
    await remote.appendChange({ objectId: 'memory/remote', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-remote-operation', payload: { text: 'remote edit' } });
    const received: Array<Record<string, unknown>> = [];
    const result = await manager.syncChanges({ applyChange: async change => { received.push(change); return true; } });

    expect(result).toMatchObject({ uploaded: 1, applied: 1 });
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ objectId: 'memory/local', objectType: 'memory', direction: 'upload', version: 1, status: 'uploaded' }),
      expect.objectContaining({ objectId: 'memory/remote', objectType: 'memory', direction: 'download', version: 1, status: 'applied' }),
    ]));
    expect(received).toMatchObject([{ objectId: 'memory/remote', payload: { text: 'remote edit' } }]);
    expect(manager.pendingChanges()).toEqual([]);
  });

  it('pauses only the conflicted object and preserves its queued operations', async () => {
    const { manager, baseUrl } = await setup();
    await manager.connect({ serverUrl: baseUrl, pairingCode: await pairingCode(baseUrl), deviceName: 'fixture desktop' });
    const remotePairing = await pairingCode(baseUrl);
    const { token } = await enrollSyncDevice({ baseUrl, pairingCode: remotePairing, label: 'fixture laptop' });
    const remote = createSyncClient({ baseUrl, deviceToken: token });
    await remote.appendChange({ objectId: 'memory/shared', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-remote-head', payload: { text: 'accepted edit' } });
    manager.enqueueChange({ objectId: 'memory/shared', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-local-branch', payload: { text: 'local edit' } });
    manager.enqueueChange({ objectId: 'memory/shared', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-local-followup', payload: { text: 'local followup' } });
    manager.enqueueChange({ objectId: 'shared-config', objectType: 'shared-config', baseVersion: null,
      operationId: 'fixture-unrelated-config', payload: { displayName: 'shared' } });

    const result = await manager.syncChanges({ applyChange: async () => true });
    expect(result.conflicts).toMatchObject([{ objectId: 'memory/shared', branchOperationIds: ['fixture-local-branch'] }]);
    expect(result.uploaded).toBe(1);
    expect(manager.pendingChanges().map(item => item.operationId)).toEqual(['fixture-local-branch', 'fixture-local-followup']);
  });
});
