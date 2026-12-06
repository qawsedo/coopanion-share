import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Run bundled World regressions against the framework pinned by this application.
export default defineConfig({
  resolve: { alias: [{ find: /^cortico\//, replacement: fileURLToPath(new URL('./vendor/cortico/src/', import.meta.url)) }] },
  test: {
    setupFiles: ['tests/setup/scratch.ts'],
    include: [
      'packages/cortico-world-desktop-pet/tests/**/*.test.ts',
      'packages/cortico-world-screen-watch/tests/**/*.test.ts',
      'packages/cortico-world-meme-manager/tests/**/*.test.ts',
      'tests/worlds/**/*.test.ts',
    ],
    exclude: ['**/tests/cua/e2e/**', '**/node_modules/**'],
    env: { CORTICO_LANGUAGE: 'zh' },
    testTimeout: 20000,
    expect: { poll: { timeout: 10_000 } },
    pool: 'forks',
    maxWorkers: 2,
  },
});