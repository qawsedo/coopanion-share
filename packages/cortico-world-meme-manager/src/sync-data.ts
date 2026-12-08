import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { MemeInstaller, MAX_UNCOMPRESSED_BYTES } from './meme-install.ts';
import { validateMemePack } from './meme-packs.ts';

export interface MemeSyncEntry { path: string; sha256: string; bytes: number; contentBase64?: string }
export interface MemeSyncGroup {
  kind: 'resource-group'; formatVersion: 2; extensionName: 'cortico-world-meme-manager';
  scopeId: string; adapterScope: 'meme-manager/packs'; groupId: string;
  version: string; baseVersion: string | null; entries: MemeSyncEntry[]; deleted: boolean;
}
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const fail = (code: string): never => { throw Object.assign(new Error(code), { code }); };
const packId = (value: string) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(value) && !value.includes('..');
const entryPath = (value: string) => typeof value === 'string' && !/[\\\0:]/.test(value)
  && (value === 'manifest.json' || value === 'source.json' || /^memes\/[a-z0-9][a-z0-9_-]*\/[^/]+$/.test(value))
  && value.split('/').every(part => part && part !== '.' && part !== '..');
const versionOf = (entries: MemeSyncEntry[]) => digest(JSON.stringify(entries.map(({ path, sha256, bytes }) => ({ path, sha256, bytes })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)));

/** One version owns every manifest, source record and image of a pack. */
export function createMemeSyncAdapter({ dataDir, installer, refresh = async () => {} }: {
  dataDir: string; installer: MemeInstaller; refresh?: () => Promise<void>;
}) {
  const packsDir = resolve(dataDir, 'packs');
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run, run); tail = next.catch(() => {}); return next;
  };
  const regular = async (file: string, directory = false) => {
    const info = await lstat(file);
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) fail('invalid_pack_path');
    return info;
  };
  async function capturePack(id: string): Promise<MemeSyncGroup> {
    const root = join(packsDir, id); await regular(root, true);
    const files: string[] = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) fail('invalid_pack_path');
      if (entry.name === 'memes' && entry.isDirectory()) {
        for (const category of await readdir(join(root, 'memes'), { withFileTypes: true })) {
          if (!category.isDirectory() || category.isSymbolicLink()) fail('invalid_pack_path');
          for (const image of await readdir(join(root, 'memes', category.name), { withFileTypes: true })) {
            if (!image.isFile() || image.isSymbolicLink()) fail('invalid_pack_path');
            files.push(`memes/${category.name}/${image.name}`);
          }
        }
      } else if (entry.isFile() && ['manifest.json', 'source.json'].includes(entry.name)) files.push(entry.name);
      else fail('invalid_pack_path');
    }
    const entries: MemeSyncEntry[] = []; let total = 0;
    for (const path of files.sort()) {
      if (!entryPath(path)) fail('invalid_pack_path');
      const file = join(root, ...path.split('/')); const before = await regular(file);
      const bytes = await readFile(file); const after = await regular(file);
      if (before.mtimeMs !== after.mtimeMs || before.size !== after.size || before.ino !== after.ino || bytes.length !== before.size) fail('source_changed');
      total += bytes.length; if (total > MAX_UNCOMPRESSED_BYTES) fail('group_too_large');
      entries.push({ path, sha256: digest(bytes), bytes: bytes.length, contentBase64: bytes.toString('base64') });
    }
    return { kind: 'resource-group', formatVersion: 2, extensionName: 'cortico-world-meme-manager', scopeId: 'meme-manager/packs',
      adapterScope: 'meme-manager/packs', groupId: id, version: versionOf(entries), baseVersion: null, entries, deleted: false };
  }
  return {
    runExclusive: serial,
    describe: () => ({ extensionName: 'cortico-world-meme-manager', scopeId: 'meme-manager/packs', kind: 'resource-group',
      formatVersion: 2, platforms: ['win32', 'linux', 'darwin'] }),
    capture: () => serial(async () => {
      const packs = await installer.installed();
      return Promise.all(packs.map(pack => capturePack(pack.id)));
    }),
    apply: (group: MemeSyncGroup) => serial(async () => {
      if (!group || group.kind !== 'resource-group' || group.formatVersion !== 2 || group.adapterScope !== 'meme-manager/packs'
        || group.extensionName !== 'cortico-world-meme-manager' || !/^[a-f0-9]{64}$/.test(group.version)
        || !(group.baseVersion === null || typeof group.baseVersion === 'string' && /^[a-f0-9]{64}$/.test(group.baseVersion))
        || !packId(group.groupId) || !Array.isArray(group.entries) || typeof group.deleted !== 'boolean') fail('invalid_resource_group');
      await mkdir(dataDir, { recursive: true }); await regular(resolve(dataDir), true);
      await mkdir(packsDir, { recursive: true }); await regular(packsDir, true);
      const files: Record<string, Uint8Array> = {}; let total = 0;
      for (const entry of group.entries) {
        if (!entryPath(entry.path) || Object.hasOwn(files, entry.path) || !/^[a-f0-9]{64}$/.test(entry.sha256)
          || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) fail('invalid_resource_group');
        if (typeof entry.contentBase64 !== 'string') fail('group_incomplete');
        const bytes = Buffer.from(entry.contentBase64!, 'base64');
        if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) fail('object_integrity_failed');
        total += bytes.length; if (total > MAX_UNCOMPRESSED_BYTES) fail('group_too_large');
        files[entry.path] = bytes;
      }
      if (!group.deleted) {
        if (versionOf(group.entries) !== group.version) fail('object_integrity_failed');
        const { 'source.json': source, ...contents } = files;
        const validated = validateMemePack(contents);
        if (validated.manifest.id !== group.groupId) fail('pack_identity_mismatch');
        if (source) {
          let metadata: unknown; try { metadata = JSON.parse(Buffer.from(source).toString('utf8')); } catch { fail('invalid_pack_source'); }
          if (!metadata || typeof metadata !== 'object' || typeof (metadata as { license?: unknown }).license !== 'string') fail('invalid_pack_source');
        }
      } else if (group.entries.length) fail('invalid_resource_group');
      let current: MemeSyncGroup | null = null;
      try { current = await capturePack(group.groupId); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (current?.version === group.version && !group.deleted) return { status: 'applied', duplicate: true };
      if ((current?.version ?? null) !== group.baseVersion) fail('group_conflict');
      if (group.deleted) {
        if (!current) return { status: 'applied', duplicate: true };
        const backup = join(packsDir, `.${group.groupId}.${randomUUID()}.backup`);
        await rename(join(packsDir, group.groupId), backup);
        try { await refresh(); } catch (error) { await rename(backup, join(packsDir, group.groupId)); await refresh(); throw error; }
        await rm(backup, { recursive: true, force: true }); return { status: 'applied', duplicate: false };
      }
      const staging = join(packsDir, `.${group.groupId}.${randomUUID()}.staging`);
      const backup = join(packsDir, `.${group.groupId}.${randomUUID()}.backup`); const destination = join(packsDir, group.groupId);
      await mkdir(staging); let moved = false; let published = false;
      try {
        for (const [path, bytes] of Object.entries(files)) {
          const file = join(staging, ...path.split('/')); await mkdir(dirname(file), { recursive: true }); await writeFile(file, bytes, { flag: 'wx' });
        }
        if (current) { await rename(destination, backup); moved = true; }
        await rename(staging, destination); published = true;
        await refresh();
      } catch (error) {
        if (published) await rm(destination, { recursive: true, force: true });
        if (moved) await rename(backup, destination);
        await refresh(); throw error;
      } finally { await rm(staging, { recursive: true, force: true }); }
      if (moved) await rm(backup, { recursive: true, force: true });
      return { status: 'applied', duplicate: false };
    }),
  };
}
