import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadScreenWatchSummary } from '../src/summary.ts';

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('screen-watch batch summary', () => {
  it('keeps each display label and image attached in batch order', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'screen-watch-'));
    temporaryDirectories.push(dir);
    const first = join(dir, 'first.png');
    const second = join(dir, 'second.png');
    await writeFile(first, Buffer.from([1, 2, 3]));
    await writeFile(second, Buffer.from([4, 5, 6]));

    const result = await loadScreenWatchSummary({
      startedAt: '2026-12-06T10:00:00.000Z',
      endedAt: '2026-12-06T10:01:00.000Z',
      displays: [
        { id: 'DISPLAY-A', name: '左侧屏幕', width: 1920, height: 1080, imagePath: first },
        { id: 'DISPLAY-B', name: '右侧屏幕', width: 2560, height: 1440, imagePath: second },
      ],
    });

    expect(result.text.indexOf('DISPLAY-A')).toBeLessThan(result.text.indexOf('DISPLAY-B'));
    expect(result.text).toContain('1920×1080');
    expect(result.blobs.map((blob) => blob.name)).toEqual(['screen-DISPLAY-A.jpg', 'screen-DISPLAY-B.jpg']);
    expect(result.blobs.map((blob) => blob.mime)).toEqual(['image/jpeg', 'image/jpeg']);
    expect(result.blobs.map((blob) => blob.fallbackText)).toEqual([
      'Screen contact sheet for display DISPLAY-A (左侧屏幕), 1920×1080.',
      'Screen contact sheet for display DISPLAY-B (右侧屏幕), 2560×1440.',
    ]);
    expect(result.blobs.map((blob) => Array.from(blob.bytes))).toEqual([[1, 2, 3], [4, 5, 6]]);
  });

  it('reports a failed display while keeping successful display images', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'screen-watch-'));
    temporaryDirectories.push(dir);
    const imagePath = join(dir, 'display.png');
    await writeFile(imagePath, Buffer.from([9, 8, 7]));

    const result = await loadScreenWatchSummary({
      startedAt: '2026-12-06T10:00:00.000Z',
      endedAt: '2026-12-06T10:01:00.000Z',
      displays: [
        { id: 'DISPLAY-A', name: '主屏幕', width: 1920, height: 1080, imagePath },
        { id: 'DISPLAY-B', name: '副屏幕', width: 0, height: 0, error: 'capture failed' },
      ],
    });

    expect(result.text).toContain('副屏幕');
    expect(result.text).toContain('capture failed');
    expect(result.blobs).toHaveLength(1);
    expect(result.blobs[0]?.name).toBe('screen-DISPLAY-A.jpg');
  });

  it('keeps a display image and reports frame failures from the same display', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'screen-watch-'));
    temporaryDirectories.push(dir);
    const imagePath = join(dir, 'partial.png');
    await writeFile(imagePath, Buffer.from([6, 5, 4]));

    const result = await loadScreenWatchSummary({
      startedAt: '2026-12-06T10:00:00.000Z',
      endedAt: '2026-12-06T10:01:00.000Z',
      displays: [{ id: 'DISPLAY-A', name: '主屏幕', width: 1920, height: 1080, imagePath, error: 'some samples failed' }],
    });

    expect(result.text).toContain('some samples failed');
    expect(result.blobs).toHaveLength(1);
  });
});
