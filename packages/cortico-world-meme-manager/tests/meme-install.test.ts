import { afterEach, describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MAX_ARCHIVE_BYTES, MemeInstaller } from '../src/meme-install.ts';

const roots: string[] = [];
const makeRoot = async () => {
  const root = await mkdtemp(join(tmpdir(), 'meme-manager-'));
  roots.push(root);
  return root;
};
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

function archive(prefix = 'repo-v1/packs/sample/') {
  return zipSync({
    'repo-v1/README.txt': strToU8('sibling file'),
    'repo-v1/packs/other/manifest.json': strToU8('{}'),
    [`${prefix}manifest.json`]: strToU8(JSON.stringify({ id: 'sample', name: 'Sample', categories: { hello: { name: 'Hello' } } })),
    [`${prefix}memes/hello/one.png`]: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
}

function symlinkArchive() {
  return zipSync({
    [`repo-v1/packs/sample/manifest.json`]: strToU8('{}'),
    [`repo-v1/packs/sample/memes/hello/linked.png`]: [Uint8Array.of(1), { os: 3, attrs: 0o120777 << 16 }],
  });
}

function repositoryRootArchive() {
  return zipSync({
    'repo-main/README.md': strToU8('ignored pack documentation'),
    'repo-main/manifest.json': strToU8(JSON.stringify({ id: 'sample', name: 'Sample', categories: { hello: { description: 'A synthetic category' } } })),
    'repo-main/memes/hello/one.png': Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
}

describe('MemeInstaller', () => {
  it('installs only the selected subpath and removes the selected pack', async () => {
    const dataDir = await makeRoot();
    const installer = new MemeInstaller(dataDir, async () => new Response(archive()));
    const installed = await installer.install({
      id: 'sample', name: 'Sample', description: 'Synthetic', maintainer: 'Fixture',
      source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, preview: '', tags: ['test'], license: 'CC0-1.0',
    });
    expect(installed.manifest.id).toBe('sample');
    await expect(readFile(join(dataDir, 'packs', 'sample', 'memes', 'hello', 'one.png'))).resolves.toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    await installer.remove('sample');
    await expect(readFile(join(dataDir, 'packs', 'sample', 'manifest.json'))).rejects.toThrow();
  });

  it('installs meme files from the repository root when subpath is dot', async () => {
    const dataDir = await makeRoot();
    const installer = new MemeInstaller(dataDir, async () => new Response(repositoryRootArchive()));
    await installer.install({
      id: 'sample', name: 'Sample', description: '', maintainer: 'Fixture',
      source: { type: 'github', repo: 'fixture/repo', ref: 'main', subpath: '' }, preview: '', tags: [], license: 'CC0',
    });
    await expect(readFile(join(dataDir, 'packs', 'sample', 'memes', 'hello', 'one.png'))).resolves.toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    await expect(readFile(join(dataDir, 'packs', 'sample', 'README.md'))).rejects.toThrow();
  });

  it('preserves an installed pack when replacement validation fails', async () => {
    const dataDir = await makeRoot();
    const dest = join(dataDir, 'packs', 'sample');
    await import('node:fs/promises').then(({ mkdir }) => mkdir(dest, { recursive: true }));
    await writeFile(join(dest, 'sentinel'), 'existing');
    const installer = new MemeInstaller(dataDir, async () => new Response(zipSync({ 'repo-v1/packs/sample/manifest.json': strToU8('{}') })));
    await expect(installer.install({
      id: 'sample', name: 'Sample', description: 'Synthetic', maintainer: 'Fixture',
      source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, preview: '', tags: ['test'], license: 'CC0-1.0',
    })).rejects.toThrow();
    await expect(readFile(join(dest, 'sentinel'), 'utf8')).resolves.toBe('existing');
  });

  it('rejects a streamed archive after it crosses the configured byte cap', async () => {
    const dataDir = await makeRoot();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Uint8Array.of(1, 2)); controller.enqueue(Uint8Array.of(3, 4)); controller.close(); },
    });
    const installer = new MemeInstaller(dataDir, async () => new Response(body), 3);
    await expect(installer.install({ id: 'sample', name: 'Sample', description: '', maintainer: '', source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, preview: '', tags: [], license: 'CC0' })).rejects.toThrow(/3 bytes/i);
  });

  it('rejects a manifest whose id does not match the selected market entry', async () => {
    const dataDir = await makeRoot();
    const mismatched = zipSync({ 'repo-v1/packs/sample/manifest.json': strToU8(JSON.stringify({ id: 'other', name: 'Other', categories: { hello: { name: 'Hello' } } })), 'repo-v1/packs/sample/memes/hello/one.png': Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]) });
    const installer = new MemeInstaller(dataDir, async () => new Response(mismatched));
    await expect(installer.install({ id: 'sample', name: 'Sample', description: '', maintainer: '', source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, preview: '', tags: [], license: 'CC0' })).rejects.toThrow(/does not match market id/i);
  });

  it('rejects symbolic links from central directory attributes before extracting', async () => {
    const dataDir = await makeRoot();
    const installer = new MemeInstaller(dataDir, async () => new Response(symlinkArchive()));
    await expect(installer.install({ id: 'sample', name: 'Sample', description: '', maintainer: '', source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, preview: '', tags: [], license: 'CC0' })).rejects.toThrow(/symbolic link/i);
  });

  it('rejects an archive whose declared expanded size exceeds the aggregate limit', async () => {
    const dataDir = await makeRoot();
    const expanded = zipSync({ 'repo-v1/packs/sample/manifest.json': new Uint8Array(100) });
    const installer = new MemeInstaller(dataDir, async () => new Response(expanded), MAX_ARCHIVE_BYTES, 50);
    await expect(installer.install({ id: 'sample', name: 'Sample', description: '', maintainer: '', source: { type: 'github', repo: 'fixture/repo', ref: 'v1', subpath: 'packs/sample' }, preview: '', tags: [], license: 'CC0' })).rejects.toThrow(/expanded.*limit/i);
  });

  it('rejects pack ids outside the packs directory boundary when removing', async () => {
    const dataDir = await makeRoot();
    const installer = new MemeInstaller(dataDir);
    await expect(installer.remove('../outside')).rejects.toThrow(/id is invalid/i);
  });

  it('fetches bounded preview bytes only from the raw GitHub image host', async () => {
    const dataDir = await makeRoot();
    const installer = new MemeInstaller(dataDir, async () => new Response(Uint8Array.of(1, 2), { headers: { 'content-type': 'image/png' } }));
    await expect(installer.preview('https://raw.githubusercontent.com/fixture/repo/v1/preview.png')).resolves.toMatchObject({ mime: 'image/png', base64: 'AQI=' });
    await expect(installer.preview('https://example.com/preview.png')).rejects.toThrow(/raw.githubusercontent.com/i);
  });

  it('caps declared and streamed archive sizes', async () => {
    const dataDir = await makeRoot();
    const declared = new MemeInstaller(dataDir, async () => new Response(null, { headers: { 'content-length': String(129 * 1024 * 1024) } }));
    await expect(declared.install({ id:'sample', name:'Sample', description:'', maintainer:'', source:{type:'github',repo:'fixture/repo',ref:'v1',subpath:'packs/sample'}, preview:'', tags:[], license:'CC0' })).rejects.toThrow(/128 MiB/i);
  });
});
