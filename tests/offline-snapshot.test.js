import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('exports verifies and restores offline snapshots against real files and the CLI', () => {
  const cases = fileURLToPath(new URL('./offline-snapshot.cases.cjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--test', cases], { encoding: 'utf8', timeout: 60000 });
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 65000);
