import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('limits the reverse proxy request body to one upload chunk', () => {
  const config = readFileSync(fileURLToPath(new URL('../sync-server/Caddyfile.example', import.meta.url)), 'utf8');
  expect(config).toMatch(/max_size\s+16MiB/u);
  expect(config).not.toMatch(/max_size\s+(?:100MB|768MiB)/u);
});
