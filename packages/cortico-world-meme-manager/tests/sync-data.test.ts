import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { MemeInstaller } from '../src/meme-install.ts';
import { createMemeSyncAdapter } from '../src/sync-data.ts';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOuoAAAAASUVORK5CYII=', 'base64');
async function fixture() {
  const root = await mkdtemp(join(process.cwd(), 'scratch', 'meme-sync-')); roots.push(root);
  const source = join(root, 'source'); const target = join(root, 'target');
  const pack = join(source, 'packs', 'sample-pack');
  await mkdir(join(pack, 'memes', 'greetings'), { recursive: true });
  await writeFile(join(pack, 'manifest.json'), JSON.stringify({ id: 'sample-pack', name: 'Sample', categories: { greetings: { name: 'Greetings' } } }));
  await writeFile(join(pack, 'source.json'), JSON.stringify({ source: { type: 'github', repo: 'sample/assets', ref: 'main', subpath: '' }, license: 'CC0-1.0' }));
  await writeFile(join(pack, 'memes', 'greetings', 'hello.png'), png);
  return { source, target, from: createMemeSyncAdapter({ dataDir: source, installer: new MemeInstaller(source) }),
    to: createMemeSyncAdapter({ dataDir: target, installer: new MemeInstaller(target) }) };
}
it('captures complete groups and publishes images and source together', async () => {
  const f = await fixture(); const [group] = await f.from.capture();
  expect(group.entries.map(entry => entry.path)).toEqual(['manifest.json', 'memes/greetings/hello.png', 'source.json']);
  await f.to.apply(group);
  expect(await readFile(join(f.target, 'packs/sample-pack/memes/greetings/hello.png'))).toEqual(png);
  expect((await new MemeInstaller(f.target).installed())[0].license).toBe('CC0-1.0');
  expect((await f.to.capture())[0].version).toBe(group.version);
});
it('keeps the previous pack when a group is incomplete or corrupt', async () => {
  const f = await fixture(); const [group] = await f.from.capture(); await f.to.apply(group);
  const image = group.entries.find(entry => entry.path.endsWith('.png'))!;
  const incomplete = { ...group, entries: group.entries.map(entry => entry === image ? { ...entry, contentBase64: undefined } : entry) };
  await expect(f.to.apply(incomplete)).rejects.toMatchObject({ code: 'group_incomplete' });
  await expect(f.to.apply({ ...group, entries: group.entries.map(entry => entry === image ? { ...entry, contentBase64: Buffer.from('corrupt').toString('base64') } : entry) })).rejects.toMatchObject({ code: 'object_integrity_failed' });
  expect(await readFile(join(f.target, 'packs/sample-pack/memes/greetings/hello.png'))).toEqual(png);
});
it('rejects a concurrent group and removes only its selected pack', async () => {
  const f = await fixture(); const [group] = await f.from.capture(); await f.to.apply(group);
  await writeFile(join(f.source, 'packs/sample-pack/manifest.json'), JSON.stringify({ id: 'sample-pack', name: 'Other', categories: { greetings: { name: 'Greetings' } } }));
  const [concurrent] = await f.from.capture();
  await expect(f.to.apply(concurrent)).rejects.toMatchObject({ code: 'group_conflict' });
  await f.to.apply({ ...group, deleted: true, entries: [], baseVersion: group.version, version: createHash('sha256').update('deleted').digest('hex') });
  expect(await new MemeInstaller(f.target).installed()).toEqual([]);
});
