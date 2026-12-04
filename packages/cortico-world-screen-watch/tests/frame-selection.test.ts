import { describe, expect, it } from 'vitest';
import { selectFrameIndices } from '../src/frame-selection.ts';

describe('summary frame selection', () => {
  it('selects evenly spaced samples including both ends', () => {
    expect(selectFrameIndices(30, 3)).toEqual([0, 15, 29]);
  });

  it('selects the middle sample when one frame is requested', () => {
    expect(selectFrameIndices(30, 1)).toEqual([14]);
  });

  it('uses each available sample once when fewer samples exist than requested', () => {
    expect(selectFrameIndices(3, 8)).toEqual([0, 1, 2]);
  });

  it('returns no indices for an empty batch', () => {
    expect(selectFrameIndices(0, 3)).toEqual([]);
  });
});
