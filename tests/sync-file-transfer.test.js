import { expect, it } from 'vitest';
import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { createSyncFixture } from './helpers/sync-fixture.mjs';
import { createSyncClient } from '../app/sync/client.cjs';
const require = createRequire(import.meta.url), sha = b => createHash('sha256').update(b).digest('hex');
const key = randomBytes(32), scopeId = 'c'.repeat(64);
const safeStorage = { isEncryptionAvailable: () => true,
  encryptString(value) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([iv, c.update(value), c.final(), c.getAuthTag()]); },
  decryptString(bytes) { const d = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12)); d.setAuthTag(bytes.subarray(-16)); return Buffer.concat([d.update(bytes.subarray(12, -16)), d.final()]).toString(); } };
async function approve(c) {
  const archive = Buffer.from(zipSync({ 'package.json': Buffer.from(JSON.stringify({ name: 'fixture-files', version: '1.0.0', main: 'index.js' })), 'index.js': Buffer.from('module.exports={}') }));
  const receipt = await c.publishExtension({ name: 'fixture-files', version: '1.0.0', archive, idempotencyKey: 'file-transfer-package' });
  await c.reportExtensionInstallations([{ name: 'fixture-files', version: '1.0.0', sha256: receipt.package.sha256 }]);
  await c.reportExtensionScopes([{ name: 'fixture-files', scopeId, version: '1.0.0', scopeProof: 'b'.repeat(64) }]);
}

it('restarts an encrypted file spool after an interrupted upload without rereading changed source bytes', async () => {
  const { createFileTransfer } = require('../app/sync/file-transfer.cjs');
  const f = await createSyncFixture();
  try {
    const client = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token }); await approve(client);
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 81), digest = sha(bytes);
    const file = join(f.root, 'data.bin'), spoolDir = join(f.root, 'spool'), destination = join(f.root, 'restored.bin');
    writeFileSync(file, bytes); let successful = 0;
    const interrupted = createSyncClient({ baseUrl: f.baseUrl, deviceToken: f.token, fetcher: async (url, init) => {
      if (init?.method === 'PUT' && String(url).includes('/chunks/')) {
        if (successful++) throw Object.assign(new Error('transfer_interrupted'), { code: 'transfer_interrupted' });
      }
      return fetch(url, init);
    } });
    const first = createFileTransfer({ client: interrupted, spoolDir, safeStorage });
    await expect(first.upload({ file, scopeId, sha256: digest, bytes: bytes.length })).rejects.toMatchObject({ code: 'transfer_interrupted' });
    expect(first.pending()).toEqual([expect.objectContaining({ sha256: digest, bytes: bytes.length })]);
    const directory = join(spoolDir, readdirSync(spoolDir).find(name => !name.startsWith('.')));
    for (const name of readdirSync(directory)) expect(readFileSync(join(directory, name)).includes(bytes.subarray(0, 128))).toBe(false);
    writeFileSync(file, 'changed after first attempt');
    const resumed = createFileTransfer({ client, spoolDir, safeStorage });
    expect(await resumed.upload({ file, scopeId, sha256: digest, bytes: bytes.length })).toMatchObject({ sha256: digest, bytes: bytes.length });
    expect(await resumed.download({ sha256: digest, bytes: bytes.length, destination })).toMatchObject({ verified: true });
    expect(readFileSync(destination)).toEqual(bytes);
    expect(resumed.pending()).toEqual([]);
  } finally { await f.close(); }
});

it('keeps an existing destination when downloaded bytes fail digest validation', async () => {
  const { createFileTransfer } = require('../app/sync/file-transfer.cjs');
  const f = await createSyncFixture();
  try {
    const spoolDir = join(f.root, 'spool'), destination = join(f.root, 'data'); mkdirSync(spoolDir); writeFileSync(destination, 'keep');
    const transfer = createFileTransfer({ spoolDir, safeStorage, client: { async downloadFileObject() { return Buffer.from('bad'); } } });
    await expect(transfer.download({ sha256: sha(Buffer.from('new')), bytes: 3, destination })).rejects.toMatchObject({ code: 'file_digest_mismatch' });
    expect(readFileSync(destination, 'utf8')).toBe('keep');
  } finally { await f.close(); }
});

it('transfers file chunks concurrently with a bounded number of requests', async () => {
  const { createFileTransfer } = require('../app/sync/file-transfer.cjs');
  const scratch = join(process.cwd(), 'scratch'); mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, 'coopanion-parallel-transfer-'));
  try {
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 42), digest = sha(bytes);
    const file = join(root, 'parallel.bin'), spoolDir = join(root, 'parallel-spool'); writeFileSync(file, bytes);
    const stored = new Map(), uploadId = randomUUID(); let uploadActive = 0, maxUploadActive = 0;
    const uploadClient = {
      async beginFileUpload() { return { uploadId, complete: false }; },
      async fileUploadStatus() { return { receivedChunks: [] }; },
      async putFileChunk({ index, bytes: chunk }) {
        uploadActive++; maxUploadActive = Math.max(maxUploadActive, uploadActive);
        try { await new Promise(resolve => setTimeout(resolve, 5)); stored.set(index, Buffer.from(chunk)); }
        finally { uploadActive--; }
      },
      async completeFileUpload() {
        const complete = Buffer.concat([...stored.entries()].sort(([a], [b]) => a - b).map(([, chunk]) => chunk));
        return { sha256: sha(complete), bytes: complete.length };
      },
    };
    const uploader = createFileTransfer({ client: uploadClient, spoolDir, safeStorage });
    await uploader.upload({ file, scopeId, sha256: digest, bytes: bytes.length });
    expect(maxUploadActive).toBeGreaterThan(1);
    expect(maxUploadActive).toBeLessThanOrEqual(4);

    let downloadActive = 0, maxDownloadActive = 0;
    const downloadClient = { async downloadFileObject({ start, end }) {
      downloadActive++; maxDownloadActive = Math.max(maxDownloadActive, downloadActive);
      try { await new Promise(resolve => setTimeout(resolve, 5)); return bytes.subarray(start, end + 1); }
      finally { downloadActive--; }
    } };
    const destination = join(root, 'parallel-restored.bin');
    const downloader = createFileTransfer({ client: downloadClient, spoolDir, safeStorage });
    await downloader.download({ sha256: digest, bytes: bytes.length, destination });
    expect(maxDownloadActive).toBeGreaterThan(1);
    expect(maxDownloadActive).toBeLessThanOrEqual(4);
    expect(readFileSync(destination)).toEqual(bytes);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
