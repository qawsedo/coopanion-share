import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createSyncServer } from '../../sync-server/server.mjs';
import { hashPassword } from '../../sync-server/auth.mjs';

export async function createSyncFixture(options = {}) {
  mkdirSync(join(process.cwd(), 'scratch'), { recursive: true });
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'sync-v2-'));
  const password = 'fixture account password';
  const serverOptions = { dataDir: join(root, 'server'), encryptionKey: Buffer.alloc(32, 73),
    ownerEmail: 'owner@example.test', ownerPasswordHash: await hashPassword(password), ...options };
  let server = createSyncServer(serverOptions);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let baseUrl = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${baseUrl}/api/v1/auth/session`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.test', password }) });
  if (!login.ok) throw new Error(`fixture login: ${login.status}`);
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const { csrfToken } = await login.json();
  const enroll = async (label = 'fixture desktop') => {
    const pairing = await fetch(`${baseUrl}/api/v1/auth/pairing-codes`, { method: 'POST',
      headers: { cookie, 'x-csrf-token': csrfToken } });
    const { code } = await pairing.json();
    const response = await fetch(`${baseUrl}/api/v1/devices/pair`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label }) });
    if (!response.ok) throw new Error(`fixture pairing: ${response.status}`);
    return response.json();
  };
  const { device, token } = await enroll();
  return { root, get server() { return server; }, get baseUrl() { return baseUrl; }, cookie, csrfToken, device, token, enroll,
    async restart() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server = createSyncServer(serverOptions);
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      baseUrl = `http://127.0.0.1:${server.address().port}`;
    },
    async close() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      rmSync(root, { recursive: true, force: true });
    } };
}
