import { afterEach, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSnapshotUploadStore } = require('../sync-server/snapshot-upload-store.mjs') as {
  createSnapshotUploadStore(options: { dataDir: string; ttlMs?: number; safetyMarginBytes?: number }): any;
};
const { hashBytes } = require('../app/sync/snapshot-upload-format.cjs') as { hashBytes(bytes: Buffer): string };

describe('snapshot upload session storage', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

  function setup() {
    const root = mkdtempSync(join(tmpdir(), 'snapshot-upload-'));
    roots.push(root);
    return createSnapshotUploadStore({ dataDir: root, safetyMarginBytes: 0 });
  }

  function input(bytes: Buffer) {
    const idempotencyKey = `fixture-${randomUUID()}`;
    return {
      deviceId: randomUUID(), accountId: randomUUID(), baseRevision: 'none', idempotencyKey,
      manifest: { version: 1, archiveSha256: hashBytes(bytes), archiveBytes: bytes.length,
        chunkSize: 8 * 1024 * 1024, chunkCount: 1, manifestSha256: 'a'.repeat(64) },
    };
  }

  it('persists accepted chunks and reports only missing chunk indexes', async () => {
    const uploads = setup();
    const bytes = Buffer.from('first chunk');
    const request = input(bytes);
    const session = uploads.create(request);
    expect(uploads.missing(session.uploadId, session.deviceId)).toMatchObject({ missing: [0], receivedBytes: 0 });
    const received = await uploads.writeChunk({ uploadId: session.uploadId, deviceId: session.deviceId,
      index: 0, bytes, sha256: hashBytes(bytes) });
    expect(received).toMatchObject({ receivedBytes: bytes.length, receivedChunks: [0] });
    expect(uploads.missing(session.uploadId, session.deviceId).missing).toEqual([]);
    expect(uploads.create(request).uploadId).toBe(session.uploadId);
  });

  it('hides upload sessions from other devices and removes cancelled sessions', () => {
    const uploads = setup();
    const session = uploads.create(input(Buffer.from('data')));
    expect(() => uploads.status(session.uploadId, randomUUID())).toThrow('upload_not_found');
    uploads.cancel(session.uploadId, session.deviceId);
    expect(() => uploads.status(session.uploadId, session.deviceId)).toThrow('upload_not_found');
  });

  it('rejects chunks with an incorrect digest', async () => {
    const uploads = setup();
    const bytes = Buffer.from('data');
    const session = uploads.create(input(bytes));
    await expect(uploads.writeChunk({ uploadId: session.uploadId, deviceId: session.deviceId,
      index: 0, bytes, sha256: createHash('sha256').update('other').digest('hex') })).rejects.toMatchObject({ code: 'upload_chunk_hash_mismatch' });
  });

  it('removes staged bytes after publication while retaining the completion record', async () => {
    const uploads = setup();
    const bytes = Buffer.from('data');
    const session = uploads.create(input(bytes));
    await uploads.writeChunk({ uploadId: session.uploadId, deviceId: session.deviceId,
      index: 0, bytes, sha256: hashBytes(bytes) });

    const completed = uploads.markCompleted(session.uploadId, session.deviceId, randomUUID());

    expect(completed.status).toBe('completed');
    expect(existsSync(join(uploads.root, session.uploadId))).toBe(false);
    expect(uploads.status(session.uploadId, session.deviceId).publishedRevision).toBe(completed.publishedRevision);
  });

  it('cleans expired failed sessions and their staged bytes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'snapshot-upload-'));
    roots.push(root);
    const uploads = createSnapshotUploadStore({ dataDir: root, ttlMs: 60_000, safetyMarginBytes: 0 });
    const bytes = Buffer.from('data');
    const session = uploads.create(input(bytes));
    await uploads.writeChunk({ uploadId: session.uploadId, deviceId: session.deviceId,
      index: 0, bytes, sha256: hashBytes(bytes) });
    uploads.failUpload(session.uploadId, session.deviceId, 'invalid_snapshot');

    uploads.cleanup(Date.now() + 60_001);

    expect(() => uploads.status(session.uploadId, session.deviceId)).toThrow('upload_not_found');
    expect(existsSync(join(uploads.root, session.uploadId))).toBe(false);
  });
});
