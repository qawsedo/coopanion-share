import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ToolCallContext, ToolOutcome } from 'cortico/core/types.ts';
import { COMMUNITY_INDEX_URL } from '../src/market.ts';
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

describe('MemeManagerWorld gallery panel', () => {
  it('returns installed image metadata and one image as a binary panel response', async () => {
    const dataDir = await packRoot();
    await writePack(dataDir, 'greetings', 'png', [137, 80, 78, 71, 13, 10, 26, 10, 9]);
    const packDir = join(dataDir, 'meme-manager', 'packs', 'synthetic-pack');
    await writeFile(join(packDir, 'source.json'), JSON.stringify({ source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, license: 'CC0' }));
    const world = new MemeManagerWorld({ dataDir, timezone: 'UTC' });
    const invoke = world.webUi('zh').invoke;
    const installed = await invoke?.('market', 'installed', []) as Array<Record<string, unknown>>;

    expect(installed).toEqual([expect.objectContaining({
      id: 'synthetic-pack', source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, license: 'CC0',
      categories: [{ key: 'greetings', name: 'Sample category', description: '', imageCount: 1, images: [{ fileName: 'image.png', mime: 'image/png' }] }],
    })]);
    expect(JSON.stringify(installed)).not.toContain(dataDir);
    await expect(invoke?.('market', 'image', ['synthetic-pack', 'greetings', 'image.png'])).resolves.toEqual({
      $binary: { mime: 'image/png', base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 9]).toString('base64') },
    });
  });

  it('rejects an uninstalled pack, a cross-pack category and an unknown filename', async () => {
    const dataDir = await packRoot();
    await writePack(dataDir, 'greetings', 'png', [137, 80, 78, 71, 13, 10, 26, 10]);
    const invoke = new MemeManagerWorld({ dataDir, timezone: 'UTC' }).webUi('zh').invoke;
    await expect(invoke?.('market', 'image', ['missing', 'greetings', 'image.png'])).rejects.toThrow(/pack/i);
    await expect(invoke?.('market', 'image', ['synthetic-pack', 'missing', 'image.png'])).rejects.toThrow(/categor/i);
    await expect(invoke?.('market', 'image', ['synthetic-pack', 'greetings', 'missing.png'])).rejects.toThrow(/image|file/i);
  });
});

describe('MemeManagerWorld market index', () => {
  it('uses the GitHub Contents API when the raw index host is unreachable', async () => {
    const attempts: Array<{ url: string; accept: string | null }> = [];
    const index = {
      schema_version: '1.0.0',
      packs: [{
        id: 'sample-pack', name: 'Sample pack', description: 'Fixture pack', maintainer: 'Fixture',
        source: { type: 'github', repo: 'fixture/repo', ref: 'main', subpath: 'packs/sample' },
        previews: ['https://raw.githubusercontent.com/fixture/repo/main/preview.png'], tags: ['sample'], license: 'CC0',
      }],
    };
    const world = new MemeManagerWorld({
      dataDir: await packRoot(),
      timezone: 'UTC',
      fetcher: async (input, init) => {
        const url = String(input);
        attempts.push({ url, accept: new Headers(init?.headers).get('accept') });
        if (url === COMMUNITY_INDEX_URL) throw new TypeError('fetch failed');
        if (!url.startsWith('https://api.github.com/repos/')) throw new Error(`Unexpected index host: ${url}`);
        return new Response(JSON.stringify(index));
      },
    });

    await expect(world.webUi('zh').invoke?.('market', 'market', [])).resolves.toMatchObject([{ id: 'sample-pack' }]);
    expect(attempts).toEqual([
      { url: COMMUNITY_INDEX_URL, accept: null },
      { url: expect.stringMatching(/^https:\/\/api\.github\.com\/repos\/.+\/contents\/community-index\.json\?ref=main$/), accept: 'application/vnd.github.raw' },
    ]);
  });
});
