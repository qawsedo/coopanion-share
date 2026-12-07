export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const IMAGE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

export interface MemeImageFile {
  path: string;
  mime: string;
  bytes: Uint8Array;
}

export interface MemeCategory {
  key: string;
  name: string;
  description: string;
  images: MemeImageFile[];
}

export interface ValidatedMemePack {
  manifest: { id: string; name: string; description: string; categories: Record<string, { name: string; description: string }> };
  categories: Record<string, MemeCategory>;
}

export interface InstalledMemePack extends ValidatedMemePack {
  id: string;
}

export interface MemeImageSummary {
  fileName: string;
  mime: string;
}

export interface MemeGalleryCategory {
  key: string;
  name: string;
  description: string;
  images: MemeImageSummary[];
}

export interface MemeGalleryPack {
  id: string;
  name: string;
  description: string;
  source: { type: 'github'; repo: string; ref: string; subpath: string };
  license: string;
  categories: MemeGalleryCategory[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safePath(path: string): boolean {
  return path.length > 0 && !path.startsWith('/') && !path.includes('\\') &&
    !/^[A-Za-z]:/.test(path) && !path.split('/').some((part) => !part || part === '.' || part === '..');
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Pack manifest ${label} must be a non-empty string`);
  return value.trim();
}

export function memeImageMime(path: string): string {
  const extension = `.${path.split('.').at(-1)?.toLowerCase() ?? ''}`;
  const mime = IMAGE_MIME_BY_EXTENSION[extension];
  if (!mime) throw new Error(`Unsupported meme file type: ${path}`);
  return mime;
}

export function validateMemeImage(path: string, bytes: Uint8Array): string {
  const mime = memeImageMime(path);
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error(`Meme image exceeds 8 MiB: ${path}`);
  if (!hasImageSignature(mime, bytes)) throw new Error(`Meme image signature does not match ${mime}: ${path}`);
  return mime;
}

export function parseMemeManifest(rawManifest: string | Uint8Array): ValidatedMemePack {
  let parsed: unknown;
  try { parsed = JSON.parse(typeof rawManifest === 'string' ? rawManifest : new TextDecoder().decode(rawManifest)); }
  catch { throw new Error('Pack manifest.json is invalid JSON'); }
  if (!isRecord(parsed) || !isRecord(parsed.categories)) throw new Error('Pack manifest categories must be an object');
  const manifest = {
    id: string(parsed.id, 'id'),
    name: string(parsed.name, 'name'),
    description: typeof parsed.description === 'string' ? parsed.description : '',
    categories: {} as Record<string, { name: string; description: string }>,
  };
  for (const [key, category] of Object.entries(parsed.categories)) {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(key) || !isRecord(category)) throw new Error(`Pack category key is invalid: ${key}`);
    manifest.categories[key] = {
      name: typeof category.name === 'string' && category.name.trim() ? category.name.trim() : key,
      description: typeof category.description === 'string' ? category.description : '',
    };
  }
  if (Object.keys(manifest.categories).length === 0) throw new Error('Pack manifest has no categories');
  const categories: Record<string, MemeCategory> = {};
  for (const [key, metadata] of Object.entries(manifest.categories)) categories[key] = { key, ...metadata, images: [] };
  return { manifest, categories };
}

function hasImageSignature(mime: string, bytes: Uint8Array): boolean {
  switch (mime) {
    case 'image/png': return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
    case 'image/jpeg': return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/gif': return bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 6)).match(/^GIF8[79]a$/) !== null;
    case 'image/webp': return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
    default: return false;
  }
}

export function validateMemePack(files: Record<string, Uint8Array | string>): ValidatedMemePack {
  for (const path of Object.keys(files)) {
    if (!safePath(path)) throw new Error(`Unsafe pack path: ${path}`);
    if (path !== 'manifest.json' && !path.startsWith('memes/')) throw new Error(`File is outside the pack contents: ${path}`);
  }
  const rawManifest = files['manifest.json'];
  if (typeof rawManifest !== 'string' && !(rawManifest instanceof Uint8Array)) throw new Error('Pack manifest.json is missing');
  const { manifest, categories } = parseMemeManifest(rawManifest);
  for (const [path, raw] of Object.entries(files)) {
    if (path === 'manifest.json') continue;
    const parts = path.split('/');
    if (parts.length !== 3 || parts[0] !== 'memes' || !parts[2]) throw new Error(`Meme files must use memes/<category>/<file>: ${path}`);
    const category = categories[parts[1]];
    if (!category) throw new Error(`Meme file uses an undeclared category: ${parts[1]}`);
    if (!(raw instanceof Uint8Array)) throw new Error(`Meme image is not binary: ${path}`);
    const mime = validateMemeImage(path, raw);
    category.images.push({ path, mime, bytes: raw });
  }
  for (const category of Object.values(categories)) {
    if (!category.images.length) throw new Error(`Pack category has no images: ${category.key}`);
  }
  return { manifest, categories };
}

export function discoverMemePacks(packs: InstalledMemePack[]): Array<MemeCategory & { ref: string; packId: string }> {
  return packs.flatMap((pack) => Object.values(pack.categories).map((category) => ({
    ...category,
    ref: `${pack.id}/${category.key}`,
    packId: pack.id,
  })));
}
