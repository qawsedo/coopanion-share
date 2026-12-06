import { describe, expect, it } from 'vitest';
import { selectFrameIndices } from '../src/frame-selection.ts';

describe('screen-watch frame selection', () => {
  it('selects evenly spaced frames including the first and last sample', () => {
    expect(selectFrameIndices(30, 3)).toEqual([0, 15, 29]);
  });

  it('selects the middle frame when a batch requests one frame', () => {
    expect(selectFrameIndices(30, 1)).toEqual([14]);
  });

  it('uses each sample once when the requested count exceeds the batch', () => {
    expect(selectFrameIndices(3, 30)).toEqual([0, 1, 2]);
  });

  it('returns no indices for an empty batch', () => {
    expect(selectFrameIndices(0, 3)).toEqual([]);
  });
});
