import { createHash } from 'node:crypto';

export async function runSyncStagingSmoke({ baseUrl, email, password, fetcher = fetch }) {
  const origin = new URL(baseUrl).toString().replace(/\/$/u, '');
  const result = {};
  const health = await fetcher(`${origin}/healthz`); result.health = health.ok;
  if (!health.ok) throw new Error('staging_health_failed');
  const login = await fetcher(`${origin}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  result.login = login.ok;
  if (!login.ok) throw new Error('staging_login_failed');
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  const loginBody = await login.json();
  const csrf = loginBody.csrfToken;
  const sessionHeaders = { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' };
  const pairing = await fetcher(`${origin}/api/v1/auth/pairing-codes`, { method: 'POST', headers: sessionHeaders });
  result.pairing = pairing.ok;
  const pairingBody = await pairing.json();
  const enrolled = await fetcher(`${origin}/api/v1/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairingBody.code, label: 'staging-smoke' }) });
  result.pairing = result.pairing && enrolled.ok;
  const device = await enrolled.json();
  const deviceHeaders = { authorization: `Bearer ${device.token}` };
  const extensions = await fetcher(`${origin}/api/v1/extensions`, { headers: deviceHeaders }); result.extensions = extensions.ok;
  const remote = await fetcher(`${origin}/api/v1/remote/requests`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ targetDeviceId: device.device.id, request: { requestId: 'staging-smoke-1234', capability: 'screen', summary: 'staging', payload: {} } }) });
  result.remoteDenied = remote.status === 403;
  const backups = await fetcher(`${origin}/api/v1/admin/backups`, { headers: { cookie } }); result.backups = backups.ok;
  const metadata = await fetcher(`${origin}/api/v1/downloads/windows-x64`, { headers: { cookie } });
  const manifest = await metadata.json();
  if (manifest.url !== '/downloads/windows-x64') throw new Error('staging_download_url_invalid');
  const installer = await fetcher(`${origin}${manifest.url}`, { headers: { cookie } });
  const bytes = Buffer.from(await installer.arrayBuffer());
  result.download = installer.ok && bytes.length === manifest.bytes && createHash('sha256').update(bytes).digest('hex') === manifest.sha256;
  return result;
}

if (process.argv[1]?.endsWith('sync-staging-smoke.mjs')) {
  const result = await runSyncStagingSmoke({ baseUrl: process.env.SYNC_SMOKE_URL ?? 'http://127.0.0.1:8791', email: process.env.SYNC_OWNER_EMAIL, password: process.env.SYNC_OWNER_PASSWORD });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!Object.values(result).every(Boolean)) process.exitCode = 1;
}
