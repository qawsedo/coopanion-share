import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildWebUi } from '../scripts/build-webui.mjs';

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

describe('buildWebUi', () => {
  it('emits both the panel JavaScript and the imported source CSS', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'meme-panel-build-'));
    roots.push(outDir);
    const outputs = await buildWebUi(outDir);
    const js = await readFile(outputs.js, 'utf8');
    const css = await readFile(outputs.css, 'utf8');
    const sourceCss = await readFile(new URL('../webui.css', import.meta.url), 'utf8');
    expect(js).toContain('Meme packs');
    expect(css).toBe(sourceCss);
  });
});
