import { describe, expect, it, vi } from 'vitest';
import { runSyncStagingSmoke } from '../scripts/sync-staging-smoke.mjs';

describe('sync staging smoke checks', () => {
  it('checks health, login, pairing, remote denial, backup status and download', async () => {
    const calls = [];
    const fetcher = vi.fn(async (url, init = {}) => {
      calls.push({ url, init });
      if (url.endsWith('/healthz')) return new Response('ok', { status: 200 });
      if (url.endsWith('/api/v1/auth/session')) return new Response(JSON.stringify({ csrfToken: 'csrf-token' }), { status: 200, headers: { 'set-cookie': 'coopanion_sync_session=session' } });
      if (url.endsWith('/api/v1/auth/pairing-codes')) return new Response(JSON.stringify({ code: 'ABCDEF123456' }), { status: 200 });
      if (url.endsWith('/api/v1/devices/pair')) return new Response(JSON.stringify({ device: { id: 'device-1' }, token: 'device-token-12345678' }), { status: 200 });
      if (url.endsWith('/api/v1/extensions')) return new Response(JSON.stringify({ extensions: [] }), { status: 200 });
      if (url.endsWith('/api/v1/remote/requests')) return new Response(JSON.stringify({ error: 'csrf_required' }), { status: 403 });
      if (url.endsWith('/api/v1/admin/backups')) return new Response(JSON.stringify({ settings: {}, backups: [], jobs: [] }), { status: 200 });
      if (url.endsWith('/api/v1/downloads/windows-x64')) return new Response(JSON.stringify({ version: '0.2.25', arch: 'x64', fileName: 'Coopanion-Setup-0.2.25.exe', bytes: 3, sha256: '9095bdb859308b62acf04036ffd4adfe366d7f737d276eb6c46ae434f3816c9b', buildCommit: 'abc1234', createdAt: '2026-12-01T00:00:00.000Z', url: '/downloads/windows-x64' }), { status: 200 });
      if (url.endsWith('/downloads/windows-x64')) return new Response(Buffer.from('exe'), { status: 200, headers: { etag: '"' + 'a'.repeat(64) + '"' } });
      return new Response('{}', { status: 404 });
    });
    const result = await runSyncStagingSmoke({ baseUrl: 'https://sync.test', email: 'owner@example.test', password: 'fixture', fetcher });
    expect(result).toMatchObject({ health: true, login: true, pairing: true, extensions: true, remoteDenied: true, backups: true, download: true });
    expect(calls.some(call => call.url.endsWith('/api/v1/remote/requests'))).toBe(true);
  });
});
