import { expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createS3BackupRemote } = require('../sync-server/backup-remote.mjs') as any;

it('uploads only encrypted backup files and manifest to a path-style S3 endpoint', async () => {
  const calls: any[] = [];
  const remote = createS3BackupRemote({
    endpoint: 'https://objects.example.test/root', bucket: 'coo-backups', prefix: 'account/one', region: 'us-east-1',
    accessKey: 'fixture-access', secretKey: 'fixture-secret',
    backups: {
      readManifest: () => ({ backupId: 'backup-12345678', encryption: 'aes-256-gcm', files: [{ path: 'sync.sqlite' }] }),
      readStoredFile: (_id: string, path: string) => Buffer.from(`cipher:${path}`),
    },
    fetchImpl: async (url: URL, request: any) => { calls.push({ url: url.toString(), request }); return new Response('', { status: 200 }); },
  });
  expect(remote.enabled()).toBe(true);
  await remote.upload('backup-12345678');
  expect(calls).toHaveLength(2);
  expect(calls[0].url).toBe('https://objects.example.test/root/coo-backups/account/one/backup-12345678/sync.sqlite');
  expect(calls[0].request.body.toString()).toBe('cipher:sync.sqlite');
  expect(calls[0].request.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=fixture-access\//u);
  expect(calls[1].url).toContain('/manifest.json');
});

it('rejects incomplete remote configuration and reports HTTP status without exposing credentials', async () => {
  expect(() => createS3BackupRemote({ endpoint: 'https://objects.example.test', bucket: '', accessKey: 'a', secretKey: 'secret', backups: {} })).toThrow(/configuration/iu);
  const remote = createS3BackupRemote({ endpoint: 'https://objects.example.test', bucket: 'bucket', accessKey: 'private-access', secretKey: 'private-secret', backups: { readManifest: () => ({ backupId: 'backup-12345678', encryption: 'aes-256-gcm', files: [] }) }, fetchImpl: async () => new Response('', { status: 403 }) });
  await expect(remote.upload('backup-12345678')).rejects.toThrow('s3_upload_failed:403');
});
