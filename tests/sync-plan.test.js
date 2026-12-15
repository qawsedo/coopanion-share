import { it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
const require = createRequire(import.meta.url);
const { createSyncPlanManager, PLAN_TTL_MS } = require('../app/sync/plan.cjs');
const { createSyncClient } = require('../app/sync/client.cjs');
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs');
const { createSyncCoordinator, createSyncSourceState } = require('../app/sync/source-coordinator.cjs');
const { createChangeQueue } = require('../app/sync/change-queue.cjs');
const { createDesktopSyncManager } = require('../app/sync/desktop-manager.cjs');
const { createSyncOperationQueue } = require('../app/sync/operation-queue.cjs');
const { readSnapshot } = require('../app/sync/offline-snapshot.cjs');
const key = randomBytes(32);
const safeStorage = { isEncryptionAvailable: () => true,
  encryptString(value) { const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]); },
  decryptString(value) { const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12)); cipher.setAuthTag(value.subarray(-16)); return Buffer.concat([cipher.update(value.subarray(12, -16)), cipher.final()]).toString(); } };
async function setup() {
  const fixture = await createSyncFixture(); const dataDir = join(fixture.root, 'desktop'); const homeDir = join(dataDir, 'deployments');
  const workspace = join(homeDir, 'companion', 'workspace'); mkdirSync(workspace, { recursive: true });
  const notesFile = join(workspace, 'notes.json'); writeFileSync(notesFile, '{"value":"before preview"}');
  let connection = { phase: 'authorized', token: fixture.token, serverUrl: fixture.baseUrl, deviceId: fixture.device.id, deviceName: 'fixture desktop', baseRevision: null, changeCursor: 0, needsRestore: false };
  const store = { read: () => structuredClone(connection), write: value => { connection = structuredClone(value); } };
  const queue = createChangeQueue({ filePath: join(dataDir, 'sync-local', 'queue.bin'), safeStorage });
  const manager = createDesktopSyncManager({ dataDir, store, changeQueue: queue, withCoreStopped: async run => run() });
  const source = createSyncSourceAdapter({ homeDir });
  const state = createSyncSourceState({ filePath: join(dataDir, 'sync-local', 'heads.bin'), safeStorage });
  const coordinator = createSyncCoordinator({ source, state, queue, manager });
  const client = createSyncClient({ baseUrl: fixture.baseUrl, deviceToken: fixture.token });
  let time = Date.now(); const stateFile = join(dataDir, 'sync-local', 'plan.bin'); const diagnostics = [];
  const plans = createSyncPlanManager({ stateFile, safeStorage, source, coordinator, desktopManager: manager, client,
    runOperation: createSyncOperationQueue(), diagnosticLog: { write: entry => diagnostics.push(entry) }, clock: () => time });
  return { ...fixture, notesFile, source, coordinator, manager, plans, client, stateFile, diagnostics, advance: () => { time += PLAN_TTL_MS; } };
}
it('records restore preparation stages and terminal failures without recording error messages', async () => {
  const f = await setup();
  try {
    await expect(f.plans.prepare({ kind: 'snapshot-restore' })).rejects.toMatchObject({ code: 'sync_restore_not_required' });
    expect(f.diagnostics.map(item => [item.stage, item.outcome])).toEqual([
      ['prepare', 'started'], ['remote-state', 'started'], ['remote-latest', 'started'], ['remote-latest', 'completed'],
      ['remote-changes-page', 'started'], ['remote-changes-page', 'completed'], ['remote-state', 'completed'],
      ['local-state', 'started'], ['local-scan', 'started'], ['local-scan', 'completed'], ['local-state', 'completed'],
      ['snapshot-restore', 'started'], ['snapshot-restore', 'failed'], ['prepare', 'failed'],
    ]);
    expect(f.diagnostics.at(-1).error.code).toBe('sync_restore_not_required');
    expect(JSON.stringify(f.diagnostics)).not.toContain(f.baseUrl);
  } finally { await f.close(); }
});
it('rejects changed local bytes after a read-only preview without uploading them', async () => {
  const f = await setup();
  try {
    const plan = await f.plans.prepare({ kind: 'incremental' });
    expect(plan.items).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'notes.json', direction: 'upload', action: 'create' })]));
    expect((await f.client.listChanges()).changes).toEqual([]);
    expect((await f.coordinator.preview()).pending).toEqual([]);
    expect(readFileSync(f.stateFile).includes(Buffer.from('before preview'))).toBe(false);
    writeFileSync(f.notesFile, '{"value":"changed after preview"}');
    await expect(f.plans.execute({ planId: plan.planId })).rejects.toMatchObject({ code: 'sync_plan_changed' });
    expect((await f.client.listChanges()).changes).toEqual([]);
  } finally { await f.close(); }
});
it('executes frozen records once and releases the reservation', async () => {
  const f = await setup();
  try {
    const plan = await f.plans.prepare({ kind: 'incremental' }); expect(f.plans.hasReservation()).toBe(true);
    expect(await f.plans.execute({ planId: plan.planId })).toMatchObject({ uploaded: 1 });
    expect(f.plans.hasReservation()).toBe(false);
    await expect(f.plans.execute({ planId: plan.planId })).rejects.toMatchObject({ code: 'sync_plan_expired' });
    expect((await f.client.listChanges()).changes).toHaveLength(1);
  } finally { await f.close(); }
});
it('rejects remote changes, expiry and cancelled plans', async () => {
  const f = await setup();
  try {
    const plan = await f.plans.prepare({ kind: 'incremental' });
    const other = await f.enroll('other fixture'); const remote = createSyncClient({ baseUrl: f.baseUrl, deviceToken: other.token });
    await remote.appendChange({ objectId: 'memory/p6f74686572', objectType: 'memory', baseVersion: null, operationId: 'fixture-remote-change', payload: { kind: 'file', path: 'p6f74686572', contentBase64: 'e30=' } });
    await expect(f.plans.execute({ planId: plan.planId })).rejects.toMatchObject({ code: 'sync_plan_changed' });
    const next = await f.plans.prepare({ kind: 'incremental' }); await f.plans.cancel({ planId: next.planId });
    expect(f.plans.hasReservation()).toBe(false);
    await expect(f.plans.execute({ planId: next.planId })).rejects.toMatchObject({ code: 'sync_plan_expired' });
    const expired = await f.plans.prepare({ kind: 'incremental' }); f.advance(); expect(f.plans.hasReservation()).toBe(false);
    await expect(f.plans.execute({ planId: expired.planId })).rejects.toMatchObject({ code: 'sync_plan_expired' });
  } finally { await f.close(); }
});
it('uploads the reviewed snapshot and refuses a snapshot after local changes', async () => {
  const f = await setup();
  try {
    const plan = await f.plans.prepare({ kind: 'snapshot-publish' });
    expect(plan.items.some(item => item.path.endsWith('notes.json'))).toBe(true);
    const saved = JSON.parse(safeStorage.decryptString(readFileSync(f.stateFile)));
    const result = await f.plans.execute({ planId: plan.planId });
    const downloaded = await f.client.download(result.snapshot.revision);
    const archiveFile = join(f.root, 'downloaded.snapshot');
    writeFileSync(archiveFile, downloaded.archive);
    const uploaded = readSnapshot(archiveFile);
    expect(uploaded.entries.map(({ path, kind, bytes, sha256 }) => ({ path, kind, bytes: bytes ?? 0, sha256: sha256 ?? null })))
      .toEqual(saved.prepared.manifest.entries.map(({ path, kind, bytes, sha256 }) => ({ path, kind, bytes: bytes ?? 0, sha256: sha256 ?? null })));
    const next = await f.plans.prepare({ kind: 'snapshot-publish' }); writeFileSync(f.notesFile, 'changed');
    await expect(f.plans.execute({ planId: next.planId })).rejects.toMatchObject({ code: 'sync_plan_changed' });
  } finally { await f.close(); }
});
it('returns all preview items beyond a single result page', async () => {
  const f = await setup();
  try {
    for (let index = 0; index < 501; index++) writeFileSync(join(f.notesFile, '..', `file-${index}.json`), '{}');
    const plan = await f.plans.prepare({ kind: 'incremental' }); expect(plan.items).toHaveLength(502);
    expect((await f.client.listChanges()).changes).toEqual([]);
  } finally { await f.close(); }
});
