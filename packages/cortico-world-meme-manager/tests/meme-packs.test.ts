import { describe, expect, it } from 'vitest';
import { discoverMemePacks, validateMemeImage, validateMemePack } from '../src/meme-packs.ts';

const pack = {
  'manifest.json': JSON.stringify({ id: 'sample', name: 'Sample', categories: { hello: { name: 'Hello' } } }),
  'memes/hello/one.png': Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  'memes/hello/two.webp': Uint8Array.from([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]),
};

describe('validateMemePack', () => {
  it('accepts supported images in manifest categories', () => {
    expect(validateMemePack(pack).categories.hello.images).toHaveLength(2);
  });

  it('rejects traversal, missing images, unknown categories, and unsupported files', () => {
    expect(() => validateMemePack({ ...pack, '../outside.png': Uint8Array.of(1) })).toThrow(/path|unsafe/i);
    expect(() => validateMemePack({ 'manifest.json': pack['manifest.json'] })).toThrow(/image/i);
    expect(() => validateMemePack({ ...pack, 'memes/other/x.png': Uint8Array.of(1) })).toThrow(/categor/i);
    expect(() => validateMemePack({ ...pack, 'memes/hello/readme.txt': Uint8Array.of(1) })).toThrow(/unsupported/i);
  });

  it('maps each supported filename extension and rejects images over the display limit', () => {
    const supported = validateMemePack({
      'manifest.json': JSON.stringify({ id: 'formats', name: 'Formats', categories: { all: { name: 'All' } } }),
      'memes/all/a.png': Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
      'memes/all/b.jpg': Uint8Array.from([255, 216, 255]),
      'memes/all/c.jpeg': Uint8Array.from([255, 216, 255]),
      'memes/all/d.gif': Uint8Array.from([71, 73, 70, 56, 57, 97]),
      'memes/all/e.webp': Uint8Array.from([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]),
    });
    expect(supported.categories.all.images.map((image) => image.mime)).toEqual(['image/png', 'image/jpeg', 'image/jpeg', 'image/gif', 'image/webp']);
    expect(() => validateMemePack({
      'manifest.json': JSON.stringify({ id: 'large', name: 'Large', categories: { all: { name: 'All' } } }),
      'memes/all/large.png': new Uint8Array(8 * 1024 * 1024 + 1),
    })).toThrow(/8 MiB/i);
  });

  it('rejects bytes whose signature does not match the image extension', () => {
    expect(() => validateMemePack({
      'manifest.json': JSON.stringify({ id: 'wrong', name: 'Wrong', categories: { all: { name: 'All' } } }),
      'memes/all/not-png.png': Uint8Array.from([1, 2, 3, 4]),
    })).toThrow(/signature/i);
  });
});

describe('validateMemeImage', () => {
  it('returns the MIME type for every supported image signature', () => {
    const fixtures = [
      { path: 'one.png', bytes: [137, 80, 78, 71, 13, 10, 26, 10], mime: 'image/png' },
      { path: 'two.jpg', bytes: [255, 216, 255], mime: 'image/jpeg' },
      { path: 'three.gif', bytes: [71, 73, 70, 56, 57, 97], mime: 'image/gif' },
      { path: 'four.webp', bytes: [82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80], mime: 'image/webp' },
    ];
    for (const fixture of fixtures) {
      expect(validateMemeImage(fixture.path, Uint8Array.from(fixture.bytes))).toBe(fixture.mime);
    }
  });

  it('rejects mismatched signatures and images over the display limit', () => {
    expect(() => validateMemeImage('wrong.png', Uint8Array.from([255, 216, 255]))).toThrow(/signature.*wrong\.png/i);
    expect(() => validateMemeImage('large.png', new Uint8Array(8 * 1024 * 1024 + 1))).toThrow(/8 MiB.*large\.png/i);
  });
});

describe('discoverMemePacks', () => {
  it('namespaces equal category keys by pack id', () => {
    const installed = discoverMemePacks([
      { id: 'first', ...validateMemePack(pack) },
      { id: 'second', ...validateMemePack(pack) },
    ]);
    expect(installed.map((category) => category.ref)).toEqual(['first/hello', 'second/hello']);
  });
});
