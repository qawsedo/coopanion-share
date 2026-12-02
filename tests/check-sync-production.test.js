import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { checkSyncProduction } from '../scripts/check-sync-production.mjs';

it('logs in before checking the Windows release and verifies authenticated download bytes', async () => {
  const bytes = Buffer.from('verified installer fixture');
  const manifest = {
    version: '1.2.3', arch: 'x64', fileName: 'Coopanion-Setup-1.2.3.exe', bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), buildCommit: 'abc1234',
    createdAt: '2026-12-02T00:00:00.000Z', url: '/downloads/windows-x64',
  };
  const fetcher = vi.fn(async (url, init = {}) => {
    if (url.endsWith('/healthz')) return new Response('{}', { status: 200 });
    if (url.endsWith('/api/v1/auth/session')) return new Response('{}', { status: 200, headers: { 'set-cookie': 'coopanion_sync_session=fixture; Path=/; HttpOnly' } });
    if (url.endsWith('/api/v1/downloads/windows-x64')) {
      expect(init.headers).toEqual({ cookie: 'coopanion_sync_session=fixture' });
      return new Response(JSON.stringify(manifest), { status: 200 });
    }
    if (url.endsWith('/downloads/windows-x64')) {
      expect(init.headers).toEqual({ cookie: 'coopanion_sync_session=fixture' });
      return new Response(bytes, { status: 200 });
    }
    return new Response('', { status: 404 });
  });

  const result = await checkSyncProduction({ baseUrl: 'https://sync.example.test', email: 'owner@example.test', password: 'fixture', fetcher });
  expect(result).toMatchObject({ health: true, download: true, manifest });
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it('rejects a download URL outside the fixed service route', async () => {
  const fetcher = vi.fn(async url => {
    if (url.endsWith('/healthz')) return new Response('{}', { status: 200 });
    if (url.endsWith('/api/v1/auth/session')) return new Response('{}', { status: 200, headers: { 'set-cookie': 'session=fixture' } });
    return new Response(JSON.stringify({ version: '1.2.3', arch: 'x64', fileName: 'Coopanion-Setup-1.2.3.exe', bytes: 1,
      sha256: 'a'.repeat(64), buildCommit: 'abc1234', createdAt: '2026-12-02T00:00:00.000Z', url: 'https://attacker.example/file' }), { status: 200 });
  });
  await expect(checkSyncProduction({ baseUrl: 'https://sync.example.test', email: 'owner@example.test', password: 'fixture', fetcher }))
    .rejects.toThrow('production_download_url_invalid');
});
