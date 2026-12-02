import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { verifyManifest, verifyArtifact } from './verify-sync-download.mjs';

export async function checkSyncProduction({ baseUrl, email, password, manifestPath = null, artifactPath = null, fetcher = fetch }) {
  const origin = new URL(baseUrl).toString().replace(/\/$/u, '');
  const health = await fetcher(`${origin}/healthz`);
  if (!health.ok) throw new Error(`production_health_failed:${health.status}`);
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) throw new Error('production_credentials_required');
  const login = await fetcher(`${origin}/api/v1/auth/session`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw new Error(`production_login_failed:${login.status}`);
  const cookie = login.headers.getSetCookie?.()[0]?.split(';', 1)[0] ?? login.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
  if (!cookie) throw new Error('production_session_cookie_missing');
  const headers = { cookie };
  const response = await fetcher(`${origin}/api/v1/downloads/windows-x64`, { headers });
  if (!response.ok) throw new Error(`production_manifest_failed:${response.status}`);
  const manifest = await response.json(); verifyManifest(manifest);
  if (manifest.url !== '/downloads/windows-x64') throw new Error('production_download_url_invalid');
  if (manifestPath) verifyManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const download = await fetcher(`${origin}${manifest.url}`, { headers });
  if (!download.ok) throw new Error(`production_download_failed:${download.status}`);
  const bytes = Buffer.from(await download.arrayBuffer());
  if (bytes.length !== manifest.bytes || createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) throw new Error('production_download_digest_mismatch');
  if (artifactPath) verifyArtifact(artifactPath, manifest);
  return { health: true, manifest, download: true };
}

if (process.argv[1]?.endsWith('check-sync-production.mjs')) {
  const result = await checkSyncProduction({ baseUrl: process.env.SYNC_PRODUCTION_URL ?? 'https://desk-share.axxdww.top', email: process.env.SYNC_OWNER_EMAIL, password: process.env.SYNC_OWNER_PASSWORD, manifestPath: process.env.SYNC_MANIFEST, artifactPath: process.env.SYNC_ARTIFACT });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
