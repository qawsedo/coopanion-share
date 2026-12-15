import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(testDirectory, '..');
const syncDirectory = resolve(repositoryRoot, 'sync-server');
const importPattern = /(?:from\s*|import\(\s*)['"](\.{1,2}\/[^'"]+\.mjs)['"]/gu;

function runtimeModules(entry) {
  const modules = new Set();
  const pending = [entry];

  while (pending.length) {
    const modulePath = pending.pop();
    if (modules.has(modulePath)) continue;
    modules.add(modulePath);
    const source = readFileSync(modulePath, 'utf8');

    for (const match of source.matchAll(importPattern)) {
      pending.push(resolve(dirname(modulePath), match[1]));
    }
  }

  return modules;
}

it('copies every sync server runtime module into the container image', () => {
  const dockerfile = readFileSync(resolve(syncDirectory, 'Dockerfile'), 'utf8');
  const modules = runtimeModules(resolve(syncDirectory, 'index.mjs'));
  const missing = [...modules].filter((modulePath) => {
    const relativePath = modulePath.slice(syncDirectory.length + 1).replaceAll('\\', '/');
    return !dockerfile.includes(`sync-server/${relativePath}`);
  });

  expect(missing).toEqual([]);
});
