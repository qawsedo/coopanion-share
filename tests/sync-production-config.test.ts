import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

it('proxy configuration exposes only the sync service and applies HTTPS/security limits', () => {
  const caddy = readFileSync(join(process.cwd(), 'sync-server', 'Caddyfile.example'), 'utf8');
  expect(caddy).toContain('desk-share.axxdww.top');
  expect(caddy).toContain('reverse_proxy 127.0.0.1:8791');
  expect(caddy).toContain('redir https://{host}{uri} permanent');
  expect(caddy).toContain('request_body');
  expect(caddy).not.toContain('core:17788');
});

it('copies every server module imported by the sync entry point into the image', () => {
  const dockerfile = readFileSync(join(process.cwd(), 'sync-server', 'Dockerfile'), 'utf8');
  for (const module of ['sync-server/monitoring.mjs', 'sync-server/remote-agent.mjs']) expect(dockerfile).toContain(module);
  expect(dockerfile).toContain('org.opencontainers.image.revision');
  const compose = readFileSync(join(process.cwd(), 'sync-server', 'docker-compose.yml'), 'utf8');
  expect(compose).toContain('org.opencontainers.image.version');
});

it('connects the sync service to a configured external proxy network', () => {
  const compose = readFileSync(join(process.cwd(), 'sync-server', 'docker-compose.yml'), 'utf8');
  expect(compose).toContain('SYNC_DOCKER_NETWORK_EXTERNAL');
  expect(compose).toContain('SYNC_DOCKER_NETWORK');
  expect(compose).toContain('SYNC_DOCKER_SERVICE_ALIAS');
});

it('stores Corepack downloads on the writable Core data volume', () => {
  const compose = readFileSync(join(process.cwd(), 'sync-server', 'docker-compose.yml'), 'utf8');
  const coreService = compose.split('  sync:\n', 1)[0]!;
  expect(coreService).toContain('COREPACK_HOME: /data/corepack');
  expect(coreService).toContain('./core-data:/data');
});

it('monitoring summary excludes credentials and media payloads', async () => {
  const modulePath: string = '../sync-server/monitoring.mjs';
  const { createMonitoring } = await import(modulePath);
  const result = createMonitoring({ read: () => ({ disk: { freeBytes: 10 }, backups: { latestAgeMs: 20 }, jobs: { failed: 1 }, remote: { authorizationErrors: 2 }, secret: 'hidden', media: 'hidden' }) }).summary();
  expect(result).toMatchObject({ disk: { freeBytes: 10 }, jobs: { failed: 1 }, remote: { authorizationErrors: 2 } });
  expect(result).not.toHaveProperty('secret');
  expect(result).not.toHaveProperty('media');
});
