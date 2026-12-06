import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { parseCommunityIndex, previewUrl } from '../src/market.ts';

const entry = {
  id: 'sample-pack',
  name: 'Sample pack',
  version: '1.0',
  description: 'Synthetic fixture',
  maintainer: 'Example maintainer',
  source: { type: 'github', repo: 'fixture-owner/fixture-repo', ref: 'v1', subpath: 'packs/sample' },
  previews: ['https://raw.githubusercontent.com/fixture-owner/fixture-repo/v1/packs/sample/preview.png'],
  tags: ['reaction'],
  license: 'CC0-1.0',
};

describe('parseCommunityIndex', () => {
  it('returns schema version 1 entries with validated GitHub sources', () => {
    const { previews, ...fields } = entry;
    expect(parseCommunityIndex({ schema_version: '1.0.0', packs: [entry] })).toEqual([{ ...fields, preview: previews[0] }]);
  });

  it('rejects duplicate ids and unsupported source URLs', () => {
    expect(() => parseCommunityIndex({ schema_version: '1.0.0', packs: [entry, entry] })).toThrow(/duplicate/i);
    expect(() => parseCommunityIndex({ schema_version: '1.0.0', packs: [{ ...entry, source: { ...entry.source, repo: 'https://example.com/a/b' } }] })).toThrow(/github/i);
  });

  it('accepts the synthetic versioned index shape with an omitted version and repository-root subpath', async () => {
    const raw = JSON.parse(await readFile(new URL('./fixtures/community-index.json', import.meta.url), 'utf8')) as unknown;
    const [pack] = parseCommunityIndex(raw);
    expect(pack.id).toBe('synthetic-root-pack');
    expect(pack.source.subpath).toBe('');
    expect(pack).not.toHaveProperty('version');
  });

  it('rejects unsupported schemas and incomplete display or licence metadata', () => {
    expect(() => parseCommunityIndex({ schema_version: '2.0.0', packs: [entry] })).toThrow(/schema/i);
    expect(() => parseCommunityIndex({ schema_version: '1.0.0', packs: [{ ...entry, license: '' }] })).toThrow(/licen[cs]e/i);
    expect(() => parseCommunityIndex({ schema_version: '1.0.0', packs: [{ ...entry, name: ' ' }] })).toThrow(/name/i);
    expect(() => parseCommunityIndex({ schema_version: '1.0.0', packs: [{ ...entry, license: { html: '<img>' } }] })).toThrow(/licen[cs]e/i);
  });
});

describe('previewUrl', () => {
  it('accepts raw GitHub HTTPS image URLs only', () => {
    expect(previewUrl(entry.previews[0])).toBe(entry.previews[0]);
    expect(() => previewUrl('http://raw.githubusercontent.com/a/b/c.png')).toThrow(/https/i);
    expect(() => previewUrl('https://example.com/p.png')).toThrow(/raw.githubusercontent.com/i);
  });
});
