import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ToolCallContext, ToolOutcome } from 'cortico/core/types.ts';
import { MemeManagerWorld } from '../src/world.ts';

const roots: string[] = [];
async function packRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'meme-world-'));
  roots.push(root);
  return root;
}
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

async function writePack(root: string, category: string, extension: string, payload: number[]): Promise<void> {
  const dir = join(root, 'meme-manager', 'packs', 'synthetic-pack', 'memes', category);
  await mkdir(dir, { recursive: true });
  await writeFile(join(root, 'meme-manager', 'packs', 'synthetic-pack', 'manifest.json'), JSON.stringify({ id: 'synthetic-pack', name: 'Synthetic', categories: { [category]: { name: 'Sample category' } } }));
  await writeFile(join(root, 'meme-manager', 'packs', 'synthetic-pack', 'memes', category, `image.${extension}`), Uint8Array.from(payload));
}

describe('MemeManagerWorld.meme_show', () => {
  it('returns one selected category image as an attachment with its category fallback', async () => {
    const dataDir = await packRoot();
    await writePack(dataDir, 'greetings', 'png', [137, 80, 78, 71, 13, 10, 26, 10]);
    const world = new MemeManagerWorld({ dataDir, timezone: 'UTC', random: () => 0 });
    const outcome = await world.tools()[0].handler({ categoryRef: 'synthetic-pack/greetings' }, {} as ToolCallContext) as ToolOutcome;
    const blob = outcome.blobs?.[0];
    expect(blob && 'bytes' in blob).toBe(true);
    expect(outcome).toMatchObject({ text: expect.stringContaining('synthetic-pack/greetings') });
    expect(outcome).toHaveProperty('blobs.0.mime', 'image/png');
    expect(outcome).toHaveProperty('blobs.0.fallbackText', expect.stringContaining('synthetic-pack/greetings'));
    expect(blob && 'bytes' in blob ? blob.bytes : undefined).toEqual(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]));
  });

  it('fails when the requested category is absent or empty', async () => {
    const dataDir = await packRoot();
    const world = new MemeManagerWorld({ dataDir, timezone: 'UTC' });
    const outcome = await world.tools()[0].handler({ categoryRef: 'missing/category' }, {} as ToolCallContext) as ToolOutcome;
    expect(outcome).toMatchObject({ failed: true });
  });

  it('returns every supported image MIME from the selected category', async () => {
    const fixtures = [
      { extension: 'png', bytes: [137, 80, 78, 71, 13, 10, 26, 10] },
      { extension: 'jpg', bytes: [255, 216, 255] },
      { extension: 'gif', bytes: [71, 73, 70, 56, 57, 97] },
      { extension: 'webp', bytes: [82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80] },
    ];
    const expected = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
    for (let index = 0; index < fixtures.length; index++) {
      const dataDir = await packRoot();
      await writePack(dataDir, 'pictures', fixtures[index].extension, fixtures[index].bytes);
      const world = new MemeManagerWorld({ dataDir, timezone: 'UTC', random: () => 0 });
      const outcome = await world.tools()[0].handler({ categoryRef: 'synthetic-pack/pictures' }, {} as ToolCallContext) as ToolOutcome;
      const blob = outcome.blobs?.[0];
      expect(blob && 'bytes' in blob ? blob.mime : undefined).toBe(expected[index]);
    }
  });

  it('uses an injected random value to select across images in a category', async () => {
    const dataDir = await packRoot();
    const dir = join(dataDir, 'meme-manager', 'packs', 'synthetic-pack', 'memes', 'faces');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dataDir, 'meme-manager', 'packs', 'synthetic-pack', 'manifest.json'), JSON.stringify({ id: 'synthetic-pack', name: 'Synthetic', categories: { faces: { name: 'Faces' } } }));
    await writeFile(join(dir, 'a.png'), Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]));
    await writeFile(join(dir, 'b.png'), Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 2]));
    const world = new MemeManagerWorld({ dataDir, timezone: 'UTC', random: () => 0.75 });
    const outcome = await world.tools()[0].handler({ categoryRef: 'synthetic-pack/faces' }, {} as ToolCallContext) as ToolOutcome;
    const blob = outcome.blobs?.[0];
    expect(blob && 'bytes' in blob ? blob.bytes : undefined).toEqual(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 2]));
  });
});
