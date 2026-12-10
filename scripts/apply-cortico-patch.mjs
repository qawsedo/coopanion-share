import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const patch = fileURLToPath(new URL('../patches/cortico-event-context-retention.patch', import.meta.url));

function apply(args) {
  const result = spawnSync('git', ['apply', ...args, patch], { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

if (apply(['--reverse', '--check', '--unidiff-zero']).status === 0) process.exit(0);

const check = apply(['--check', '--unidiff-zero']);
if (check.status !== 0) {
  process.stderr.write(check.stderr);
  process.exit(check.status ?? 1);
}

const result = apply(['--unidiff-zero']);
if (result.status !== 0) {
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
}
