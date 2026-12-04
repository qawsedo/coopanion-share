import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadBatchSummary } from '../src/summary.ts';

const roots: string[] = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), 'screen-watch-summary-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('completed screen-watch batch', () => {
  it('preserves display order and attaches one labeled image per successful display', async () => {
    const root = await tempRoot();
    const first = join(root, 'first.png'), second = join(root, 'second.png');
    await writeFile(first, Buffer.from([1, 2, 3]));
    await writeFile(second, Buffer.from([4, 5, 6]));
    const record = join(root, 'batch.json');
    await writeFile(record, JSON.stringify({
      batchId: 'batch-1',
      displays: [
        { id: 'display-a', name: 'DISPLAY-A', width: 1920, height: 1080, fromAt: '2026-11-30T10:00:00.000Z', toAt: '2026-11-30T10:01:00.000Z', imagePath: first },
        { id: 'display-b', name: 'DISPLAY-B', width: 2560, height: 1440, fromAt: '2026-11-30T10:00:02.000Z', toAt: '2026-11-30T10:00:58.000Z', imagePath: second },
      ],
    }));

    const summary = await loadBatchSummary(record);
    expect(summary.text.indexOf('DISPLAY-A')).toBeLessThan(summary.text.indexOf('DISPLAY-B'));
    expect(summary.text).toContain('1920 x 1080');
    expect(summary.text).toContain('2026-11-30T10:00:00.000Z');
    expect(summary.text).toContain('2026-11-30T10:00:58.000Z');
    expect(summary.blobs.map(({ mime, name }) => ({ mime, name }))).toEqual([
      { mime: 'image/png', name: 'DISPLAY-A.png' },
      { mime: 'image/png', name: 'DISPLAY-B.png' },
    ]);
    expect([...summary.blobs[1].bytes]).toEqual([...await readFile(second)]);
  });

  it('reports a failed display and keeps valid display images', async () => {
    const root = await tempRoot();
    const imagePath = join(root, 'display.png');
    await writeFile(imagePath, Buffer.from([9]));
    const record = join(root, 'batch.json');
    await writeFile(record, JSON.stringify({ displays: [
      { id: 'display-a', name: 'DISPLAY-A', width: 100, height: 200, fromAt: 'start', toAt: 'end', imagePath },
      { id: 'display-b', name: 'DISPLAY-B', width: 0, height: 0, fromAt: 'start', toAt: 'end', error: 'capture denied' },
    ] }));

    const summary = await loadBatchSummary(record);
    expect(summary.text).toContain('DISPLAY-B: capture denied');
    expect(summary.blobs).toHaveLength(1);
    expect(summary.blobs[0].name).toBe('DISPLAY-A.png');
  });
});
