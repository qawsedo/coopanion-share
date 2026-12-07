export const COMMUNITY_INDEX_URL = 'https://raw.githubusercontent.com/anka-afk/astrbot-meme-pack-index/main/community-index.json';
export const COMMUNITY_INDEX_API_URL = 'https://api.github.com/repos/anka-afk/astrbot-meme-pack-index/contents/community-index.json?ref=main';

export interface PackSource {
  type: 'github';
  repo: string;
  ref: string;
  subpath: string;
}

export interface MarketPack {
  id: string;
  name: string;
  version?: string;
  description: string;
  maintainer: string;
  source: PackSource;
  preview: string;
  tags: string[];
  license: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Market entry ${label} must be a non-empty string`);
  return value.trim();
}

function safeRelativePath(value: string): boolean {
  return value.length > 0 && !value.startsWith('/') && !value.includes('\\') &&
    !value.split('/').some((part) => !part || part === '.' || part === '..');
}

function checkedSource(value: unknown): PackSource {
  if (!record(value)) throw new Error('Market source is missing');
  if (value.type !== 'github') throw new Error('Market source type must be github');
  const repo = nonEmpty(value.repo, 'source.repo');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.includes('..')) throw new Error('Market source repo must be owner/repository on GitHub');
  const ref = nonEmpty(value.ref, 'source.ref');
  if (ref.startsWith('-') || ref.includes('..') || /[\s?#]/.test(ref)) throw new Error('Market source ref is invalid');
  if (typeof value.subpath !== 'string') throw new Error('Market source subpath must be a string');
  const rawSubpath = value.subpath.trim().replace(/\/$/, '');
  const subpath = rawSubpath === '.' ? '' : rawSubpath.replace(/^\.\//, '');
  if (subpath && !safeRelativePath(subpath)) throw new Error('Market source subpath must be a safe relative path');
  return { type: 'github', repo, ref, subpath };
}

export function parseCommunityIndex(value: unknown): MarketPack[] {
  if (!record(value) || !['1.0.0', 1].includes(value.schema_version as string | number) || !Array.isArray(value.packs)) {
    throw new Error('Community index must use schema version 1 and contain packs');
  }
  const ids = new Set<string>();
  return value.packs.map((raw, index) => {
    if (!record(raw)) throw new Error(`Market entry ${index} must be an object`);
    const id = nonEmpty(raw.id, 'id');
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id)) throw new Error(`Market entry id is invalid: ${id}`);
    if (ids.has(id)) throw new Error(`Duplicate market pack id: ${id}`);
    ids.add(id);
    const previews = raw.previews;
    if (!Array.isArray(previews) || previews.length === 0) throw new Error(`Market entry ${id} must include at least one preview`);
    const preview = nonEmpty(previews[0], 'previews[0]');
    previewUrl(preview);
    const tags = raw.tags;
    if (!Array.isArray(tags) || tags.length === 0 || tags.some((tag) => typeof tag !== 'string' || !tag.trim())) throw new Error(`Market entry ${id} tags must be non-empty strings`);
    return {
      id,
      name: nonEmpty(raw.name, 'name'),
      ...(typeof raw.version === 'string' && raw.version.trim() ? { version: raw.version.trim() } : {}),
      description: nonEmpty(raw.description, 'description'),
      maintainer: nonEmpty(raw.maintainer, 'maintainer'),
      source: checkedSource(raw.source),
      preview,
      tags: tags.map((tag) => tag.trim()),
      license: nonEmpty(raw.license ?? raw.licence, 'license'),
    };
  });
}

export function previewUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Preview must be an HTTPS raw.githubusercontent.com URL'); }
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com' || url.username || url.password || url.port) {
    throw new Error('Preview must use HTTPS on raw.githubusercontent.com');
  }
  return url.href;
}

export function archiveUrl(source: PackSource): string {
  const checked = checkedSource(source);
  const [owner, repo] = checked.repo.split('/');
  return `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${encodeURIComponent(checked.ref)}`;
}
