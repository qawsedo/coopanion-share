import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { archiveUrl, type MarketPack, type PackSource } from './market.ts';
import { MAX_IMAGE_BYTES, memeImageMime, parseMemeManifest, validateMemeImage, validateMemePack, type MemeGalleryPack, type MemeImageSummary, type ValidatedMemePack } from './meme-packs.ts';

export const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
export const PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;
const limitLabel = (cap: number) => cap % (1024 * 1024) === 0 ? `${cap / 1024 / 1024} MiB` : `${cap} bytes`;

function isWithin(parent: string, target: string): boolean {
  const relative = target.slice(parent.length);
  return target === parent || (target.startsWith(parent + sep) && !relative.split(sep).includes('..'));
}

function safePackId(id: string): void {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || id.includes('..')) throw new Error('Pack id is invalid');
}

function safeArchivePath(path: string): string {
  const normalized = path.replace(/\/$/, '');
  if (!normalized || normalized.startsWith('/') || normalized.includes('\\') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Unsafe archive path: ${path}`);
  }
  return normalized;
}

function previewContentsUrl(raw: URL, source: PackSource): URL {
  const [owner, repo] = source.repo.split('/');
  let segments: string[];
  try { segments = raw.pathname.split('/').slice(1).map((part) => decodeURIComponent(part)); }
  catch { throw new Error('Preview URL has invalid path encoding'); }
  const ref = source.ref.split('/');
  if (segments[0] !== owner || segments[1] !== repo || !ref.every((part, index) => segments[index + 2] === part)) {
    throw new Error('Preview URL does not match its GitHub source');
  }
  const path = segments.slice(2 + ref.length);
  if (!path.length || path.some((part) => !part || part === '.' || part === '..' || part.includes('/') || part.includes('\\'))) {
    throw new Error('Preview URL has an invalid file path');
  }
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path.map(encodeURIComponent).join('/')}`;
  const api = new URL(endpoint);
  api.searchParams.set('ref', source.ref);
  return api;
}

interface ArchiveFileInfo {
  path: string;
  uncompressedSize: number;
  externalAttributes: number;
  madeBy: number;
}

function centralDirectoryFiles(bytes: Uint8Array, uncompressedLimit: number): ArchiveFileInfo[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdMin = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= eocdMin; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('Pack archive has no ZIP central directory');
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskCount = view.getUint16(eocd + 8, true);
  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const commentLength = view.getUint16(eocd + 20, true);
  if (eocd + 22 + commentLength !== bytes.length || disk !== 0 || centralDisk !== 0 || diskCount !== entryCount ||
      entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff || centralOffset + centralSize > eocd) {
    throw new Error('Pack archive has an unsupported ZIP directory layout');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files: ArchiveFileInfo[] = [];
  const names = new Set<string>();
  let totalSize = 0;
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > centralOffset + centralSize || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Pack archive central directory is invalid');
    const madeBy = view.getUint16(cursor + 4, true);
    const diskStart = view.getUint16(cursor + 34, true);
    const externalAttributes = view.getUint32(cursor + 38, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const entryCommentLength = view.getUint16(cursor + 32, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const recordEnd = cursor + 46 + nameLength + extraLength + entryCommentLength;
    if (diskStart !== 0 || recordEnd > centralOffset + centralSize) throw new Error('Pack archive entry exceeds the central directory');
    let path: string;
    try { path = safeArchivePath(decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))); }
    catch (error) { throw new Error(`Pack archive contains an invalid path: ${error instanceof Error ? error.message : String(error)}`); }
    if (names.has(path)) throw new Error(`Pack archive contains a duplicate path: ${path}`);
    names.add(path);
    const unixMode = externalAttributes >>> 16;
    if (((madeBy >>> 8) === 3 || unixMode !== 0) && (unixMode & 0o170000) === 0o120000) throw new Error(`Pack archive contains a symbolic link: ${path}`);
    totalSize += uncompressedSize;
    if (totalSize > uncompressedLimit) throw new Error(`Pack archive expanded size exceeds ${limitLabel(uncompressedLimit)} limit`);
    files.push({ path, uncompressedSize, externalAttributes, madeBy });
    cursor = recordEnd;
  }
  if (cursor !== centralOffset + centralSize) throw new Error('Pack archive central directory size does not match its entries');
  return files;
}

async function readLimited(response: Response, cap: number): Promise<Uint8Array> {
  if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}`);
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > cap) throw new Error(`Download exceeds ${limitLabel(cap)}`);
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > cap) throw new Error(`Download exceeds ${limitLabel(cap)}`);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel();
      throw new Error(`Download exceeds ${limitLabel(cap)}`);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function selectSubpath(entries: Record<string, Uint8Array>, subpath: string): Record<string, Uint8Array> {
  const wanted = subpath ? safeArchivePath(subpath).split('/') : [];
  const selected: Record<string, Uint8Array> = {};
  const parentRoots = new Set<string>();
  for (const [rawPath, entry] of Object.entries(entries)) {
    const path = safeArchivePath(rawPath);
    if (rawPath.endsWith('/')) continue;
    const parts = path.split('/');
    let start = -1;
    if (wanted.length === 0) {
      start = 0;
    } else {
      for (let i = 0; i <= parts.length - wanted.length; i++) {
        if (wanted.every((part, j) => parts[i + j] === part)) { start = i; break; }
      }
    }
    if (start < 0) continue;
    const root = wanted.length === 0 ? parts[0] : parts.slice(0, start).join('/');
    parentRoots.add(root);
    const relative = wanted.length === 0 ? parts.slice(1).join('/') : parts.slice(start + wanted.length).join('/');
    if (!relative) continue;
    if (relative !== 'manifest.json' && !relative.startsWith('memes/')) continue;
    if (!selected[relative]) selected[relative] = entry;
    else throw new Error(`Archive contains a duplicate file: ${relative}`);
  }
  if (parentRoots.size !== 1 || Object.keys(selected).length === 0) throw new Error('Archive does not contain one selected pack subpath');
  return selected;
}

export interface InstalledPackResult extends ValidatedMemePack {
  id: string;
  source: MarketPack['source'];
  license: string;
}

export class MemeInstaller {
  private packsDir: string;

  constructor(
    private readonly dataDir: string,
    private readonly fetcher: Fetcher = fetch,
    private readonly archiveLimit = MAX_ARCHIVE_BYTES,
    private readonly uncompressedLimit = MAX_UNCOMPRESSED_BYTES,
  ) {
    this.packsDir = resolve(dataDir, 'packs');
  }

  async install(pack: MarketPack): Promise<InstalledPackResult> {
    safePackId(pack.id);
    const response = await this.fetcher(archiveUrl(pack.source), { redirect: 'error' });
    const archive = await readLimited(response, this.archiveLimit);
    centralDirectoryFiles(archive, this.uncompressedLimit);
    let entries: Record<string, Uint8Array>;
    try { entries = unzipSync(archive); }
    catch { throw new Error('Pack archive is invalid'); }
    const extracted = selectSubpath(entries, pack.source.subpath);
    const validated = validateMemePack(extracted);
    if (validated.manifest.id !== pack.id) throw new Error(`Pack manifest id ${validated.manifest.id} does not match market id ${pack.id}`);
    const payload = { ...validated, id: pack.id, source: pack.source, license: pack.license };
    await this.ensurePacksDir();
    const dest = this.packPath(pack.id);
    const staging = resolve(this.packsDir, `.${pack.id}.${randomUUID()}.staging`);
    const backup = resolve(this.packsDir, `.${pack.id}.${randomUUID()}.backup`);
    if (!isWithin(this.packsDir, staging) || !isWithin(this.packsDir, dest)) throw new Error('Pack path escapes the data directory');
    await mkdir(staging, { recursive: true });
    try {
      for (const [path, value] of Object.entries(extracted)) {
        const output = resolve(staging, ...safeArchivePath(path).split('/'));
        if (!isWithin(staging, output)) throw new Error(`Pack file escapes staging directory: ${path}`);
        await mkdir(dirname(output), { recursive: true });
        await writeFile(output, value, { flag: 'wx' });
      }
      await writeFile(join(staging, 'source.json'), `${JSON.stringify({ source: pack.source, license: pack.license }, null, 2)}\n`, { flag: 'wx' });
      let movedExisting = false;
      try {
        try {
          const current = await lstat(dest);
          if (current.isSymbolicLink() || !current.isDirectory()) throw new Error('Installed pack path is not a regular directory');
          await rename(dest, backup);
          movedExisting = true;
        }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        await rename(staging, dest);
      } catch (error) {
        if (movedExisting) await rename(backup, dest);
        throw error;
      }
      if (movedExisting) await rm(backup, { recursive: true, force: true });
      return payload;
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    await this.ensurePacksDir();
    const dest = this.packPath(id);
    if (!isWithin(this.packsDir, dest) || basename(dest) !== id) throw new Error('Pack path escapes the data directory');
    try {
      const info = await lstat(dest);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Installed pack path is not a regular directory');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await rm(dest, { recursive: true, force: true });
  }

  async installed(): Promise<InstalledPackResult[]> {
    await this.ensurePacksDir();
    const dirs = await readdir(this.packsDir, { withFileTypes: true });
    const result: InstalledPackResult[] = [];
    for (const dir of dirs) {
      if (dir.name.startsWith('.')) continue;
      if (dir.isSymbolicLink()) throw new Error(`Installed pack path is a symbolic link: ${dir.name}`);
      if (!dir.isDirectory()) throw new Error(`Unexpected file in packs directory: ${dir.name}`);
      safePackId(dir.name);
      const root = this.packPath(dir.name);
      const rootInfo = await lstat(root);
      if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error(`Installed pack path is invalid: ${dir.name}`);
      const rootEntries = await readdir(root, { withFileTypes: true });
      for (const entry of rootEntries) {
        if (entry.isSymbolicLink()) throw new Error(`Installed pack contains a symbolic link: ${dir.name}/${entry.name}`);
        if (!['manifest.json', 'source.json', 'memes'].includes(entry.name)) throw new Error(`Unexpected installed pack file: ${dir.name}/${entry.name}`);
      }
      const manifestEntry = rootEntries.find((entry) => entry.name === 'manifest.json');
      const memesEntry = rootEntries.find((entry) => entry.name === 'memes');
      if (!manifestEntry?.isFile() || !memesEntry?.isDirectory()) throw new Error(`Installed pack is incomplete: ${dir.name}`);
      const manifest = await readFile(join(root, 'manifest.json'), 'utf8');
      const files: Record<string, Uint8Array | string> = { 'manifest.json': manifest };
      const categoryDirs = await readdir(join(root, 'memes'), { withFileTypes: true });
      for (const category of categoryDirs) {
        if (category.isSymbolicLink() || !category.isDirectory()) throw new Error(`Installed pack category path is invalid: ${dir.name}/${category.name}`);
        for (const image of await readdir(join(root, 'memes', category.name), { withFileTypes: true })) {
          if (image.isSymbolicLink() || !image.isFile()) throw new Error(`Installed meme image path is invalid: ${dir.name}/${category.name}/${image.name}`);
          const imagePath = join(root, 'memes', category.name, image.name);
          const actual = await realpath(imagePath);
          if (!isWithin(root, actual)) throw new Error(`Installed meme image escapes its pack: ${dir.name}/${category.name}/${image.name}`);
          files[`memes/${category.name}/${image.name}`] = new Uint8Array(await readFile(actual));
        }
      }
      const validated = validateMemePack(files);
      if (validated.manifest.id !== dir.name) throw new Error(`Installed pack manifest id does not match directory: ${dir.name}`);
      let source: { source: MarketPack['source']; license: string };
      try { source = JSON.parse(await readFile(join(root, 'source.json'), 'utf8')) as typeof source; }
      catch { source = { source: { type: 'github', repo: '', ref: '', subpath: '' }, license: '' }; }
      result.push({ ...validated, id: dir.name, ...source });
    }
    return result;
  }

  async gallery(): Promise<MemeGalleryPack[]> {
    await this.ensurePacksDir();
    const dirs = await readdir(this.packsDir, { withFileTypes: true });
    const result: MemeGalleryPack[] = [];
    for (const dir of dirs.sort((a, b) => a.name.localeCompare(b.name))) {
      if (dir.name.startsWith('.')) continue;
      if (dir.isSymbolicLink()) throw new Error(`Installed pack path is a symbolic link: ${dir.name}`);
      if (!dir.isDirectory()) throw new Error(`Unexpected file in packs directory: ${dir.name}`);
      safePackId(dir.name);
      const root = this.packPath(dir.name);
      const rootInfo = await lstat(root);
      if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error(`Installed pack path is invalid: ${dir.name}`);
      const canonicalRoot = await realpath(root);
      if (!isWithin(this.packsDir, canonicalRoot)) throw new Error(`Installed pack escapes the packs directory: ${dir.name}`);
      const rootEntries = await readdir(root, { withFileTypes: true });
      for (const entry of rootEntries) {
        if (entry.isSymbolicLink()) throw new Error(`Installed pack contains a symbolic link: ${dir.name}/${entry.name}`);
        if (!['manifest.json', 'source.json', 'memes'].includes(entry.name)) throw new Error(`Unexpected installed pack file: ${dir.name}/${entry.name}`);
      }
      const manifestEntry = rootEntries.find((entry) => entry.name === 'manifest.json');
      const memesEntry = rootEntries.find((entry) => entry.name === 'memes');
      if (!manifestEntry?.isFile() || !memesEntry?.isDirectory()) throw new Error(`Installed pack is incomplete: ${dir.name}`);
      const parsed = parseMemeManifest(await readFile(join(root, 'manifest.json'), 'utf8'));
      if (parsed.manifest.id !== dir.name) throw new Error(`Installed pack manifest id does not match directory: ${dir.name}`);
      const categories = new Map(Object.values(parsed.categories).map((category) => [category.key, {
        key: category.key,
        name: category.name,
        description: category.description,
        images: [] as MemeImageSummary[],
      }]));
      for (const categoryEntry of await readdir(join(root, 'memes'), { withFileTypes: true })) {
        if (categoryEntry.isSymbolicLink() || !categoryEntry.isDirectory()) throw new Error(`Installed pack category path is invalid: ${dir.name}/${categoryEntry.name}`);
        const category = categories.get(categoryEntry.name);
        if (!category) throw new Error(`Installed meme uses an undeclared category: ${dir.name}/${categoryEntry.name}`);
        const categoryPath = join(root, 'memes', categoryEntry.name);
        const canonicalCategory = await realpath(categoryPath);
        if (!isWithin(canonicalRoot, canonicalCategory)) throw new Error(`Installed meme category escapes its pack: ${dir.name}/${categoryEntry.name}`);
        for (const imageEntry of await readdir(categoryPath, { withFileTypes: true })) {
          if (imageEntry.isSymbolicLink() || !imageEntry.isFile()) throw new Error(`Installed meme image path is invalid: ${dir.name}/${categoryEntry.name}/${imageEntry.name}`);
          const actual = await realpath(join(categoryPath, imageEntry.name));
          if (!isWithin(canonicalCategory, actual)) throw new Error(`Installed meme image escapes its category: ${dir.name}/${categoryEntry.name}/${imageEntry.name}`);
          category.images.push({ fileName: imageEntry.name, mime: memeImageMime(imageEntry.name) });
        }
        category.images.sort((a, b) => a.fileName.localeCompare(b.fileName));
      }
      const source = await this.readSource(root);
      result.push({
        id: dir.name,
        name: parsed.manifest.name,
        description: parsed.manifest.description,
        source: source.source,
        license: source.license,
        categories: [...categories.values()],
      });
    }
    return result;
  }

  async readImage(packId: string, categoryKey: string, fileName: string): Promise<{ fileName: string; mime: string; bytes: Uint8Array }> {
    safePackId(packId);
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(categoryKey)) throw new Error('Meme category key is invalid');
    if (!fileName || fileName === '.' || fileName === '..' || /[\\/\0]/.test(fileName) || basename(fileName) !== fileName) throw new Error('Meme image filename is invalid');
    await this.ensurePacksDir();
    const root = this.packPath(packId);
    const rootInfo = await lstat(root);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error(`Installed pack path is invalid: ${packId}`);
    const canonicalRoot = await realpath(root);
    if (!isWithin(this.packsDir, canonicalRoot)) throw new Error(`Installed pack escapes the packs directory: ${packId}`);
    const manifestPath = join(root, 'manifest.json');
    const manifestInfo = await lstat(manifestPath);
    if (manifestInfo.isSymbolicLink() || !manifestInfo.isFile()) throw new Error(`Installed pack manifest path is invalid: ${packId}`);
    const canonicalManifest = await realpath(manifestPath);
    if (!isWithin(canonicalRoot, canonicalManifest)) throw new Error(`Installed pack manifest escapes its pack: ${packId}`);
    const parsed = parseMemeManifest(await readFile(canonicalManifest, 'utf8'));
    if (parsed.manifest.id !== packId) throw new Error(`Installed pack manifest id does not match directory: ${packId}`);
    if (!parsed.categories[categoryKey]) throw new Error(`Installed pack category not found: ${categoryKey}`);
    const categoryPath = join(root, 'memes', categoryKey);
    const categoryInfo = await lstat(categoryPath);
    if (categoryInfo.isSymbolicLink() || !categoryInfo.isDirectory()) throw new Error(`Installed meme category path is invalid: ${categoryKey}`);
    const canonicalCategory = await realpath(categoryPath);
    if (!isWithin(canonicalRoot, canonicalCategory)) throw new Error(`Installed meme category escapes its pack: ${categoryKey}`);
    const imagePath = join(categoryPath, fileName);
    const imageInfo = await lstat(imagePath);
    if (imageInfo.isSymbolicLink() || !imageInfo.isFile()) throw new Error(`Installed meme image path is invalid: ${fileName}`);
    if (imageInfo.size > MAX_IMAGE_BYTES) throw new Error(`Meme image exceeds 8 MiB: ${fileName}`);
    const actual = await realpath(imagePath);
    if (!isWithin(canonicalCategory, actual)) throw new Error(`Installed meme image escapes its category: ${fileName}`);
    const bytes = new Uint8Array(await readFile(actual));
    const mime = validateMemeImage(fileName, bytes);
    return { fileName, mime, bytes };
  }

  async preview(url: string, source?: PackSource): Promise<{ mime: string; base64: string }> {
    const checked = new URL(url);
    if (checked.protocol !== 'https:' || checked.hostname !== 'raw.githubusercontent.com' || checked.username || checked.password || checked.port) {
      throw new Error('Preview must use HTTPS on raw.githubusercontent.com');
    }
    try { return await this.fetchPreview(checked); }
    catch (primaryError) {
      if (!source) throw primaryError;
      const fallbackUrl = previewContentsUrl(checked, source);
      try {
        return await this.fetchPreview(
          fallbackUrl,
          { headers: { Accept: 'application/vnd.github.raw' } },
          memeImageMime(checked.pathname),
        );
      }
      catch (fallbackError) {
        const primary = primaryError instanceof Error ? primaryError.message : String(primaryError);
        const fallback = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        throw new Error(`Preview is unavailable from GitHub raw and API: ${primary}; ${fallback}`);
      }
    }
  }

  private async fetchPreview(url: string | URL, init: RequestInit = {}, expectedMime?: string): Promise<{ mime: string; base64: string }> {
    const response = await this.fetcher(url, { ...init, redirect: 'error' });
    if (!response.ok) throw new Error(`Preview request failed with HTTP ${response.status}`);
    const responseMime = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
    const mime = responseMime === 'application/vnd.github.raw' ? expectedMime : responseMime;
    if (!mime || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mime)) throw new Error('Preview response is not a supported image');
    const bytes = await readLimited(response, PREVIEW_MAX_BYTES);
    validateMemeImage(new URL(url).pathname, bytes);
    return { mime, base64: Buffer.from(bytes).toString('base64') };
  }

  private packPath(id: string): string {
    safePackId(id);
    const dest = resolve(this.packsDir, id);
    if (!isWithin(this.packsDir, dest)) throw new Error('Pack path escapes the data directory');
    return dest;
  }

  private async readSource(root: string): Promise<{ source: MarketPack['source']; license: string }> {
    try {
      return JSON.parse(await readFile(join(root, 'source.json'), 'utf8')) as { source: MarketPack['source']; license: string };
    } catch {
      return { source: { type: 'github', repo: '', ref: '', subpath: '' }, license: '' };
    }
  }

  private async ensurePacksDir(): Promise<void> {
    const dataRoot = resolve(this.dataDir);
    await mkdir(dataRoot, { recursive: true });
    const canonicalDataRoot = await realpath(dataRoot);
    const canonicalPacks = resolve(canonicalDataRoot, 'packs');
    await mkdir(canonicalPacks, { recursive: true });
    const info = await lstat(canonicalPacks);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Pack data path must be a regular directory');
    this.packsDir = canonicalPacks;
  }
}
