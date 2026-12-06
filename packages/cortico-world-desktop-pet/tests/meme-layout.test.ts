import { describe, expect, it } from 'vitest';
import { placeMemeAndBubble } from '../web/meme-layout.js';

const area = (rect: { left: number; top: number; width: number; height: number }) => ({
  right: rect.left + rect.width,
  bottom: rect.top + rect.height,
});

function overlaps(a: { left: number; top: number; width: number; height: number }, b: { left: number; top: number; width: number; height: number }): boolean {
  const aa = area(a), bb = area(b);
  return a.left < bb.right && aa.right > b.left && a.top < bb.bottom && aa.bottom > b.top;
}

function requirePlacement(result: ReturnType<typeof placeMemeAndBubble>): NonNullable<ReturnType<typeof placeMemeAndBubble>> {
  if (!result) throw new Error('Expected a clear image placement');
  return result;
}

describe('placeMemeAndBubble', () => {
  it('keeps the image above and to the right while moving an overlapping bubble left', () => {
    const result = requirePlacement(placeMemeAndBubble({
      head: { x: 400, y: 260 }, facing: 1,
      image: { width: 112, height: 112 }, bubble: { width: 210, height: 110, extraUp: 18 },
      viewport: { width: 800, height: 600 },
    }));
    expect(result.image.left).toBeGreaterThan(400);
    expect(result.image.top).toBeLessThan(260);
    expect(result.bubbleSide).toBe(-1);
    expect(overlaps(result.image, result.bubble)).toBe(false);
  });

  it('mirrors or shrinks the image when the head is near the right edge', () => {
    const result = requirePlacement(placeMemeAndBubble({
      head: { x: 760, y: 240 }, facing: -1,
      image: { width: 120, height: 96 }, bubble: { width: 180, height: 80, extraUp: 18 },
      viewport: { width: 800, height: 600 },
    }));
    expect(result.image.left + result.image.width < 760 || result.image.width < 120).toBe(true);
    expect(overlaps(result.image, result.bubble)).toBe(false);
  });

  it('keeps both rectangles inside a small viewport and shrinks the image around a tall bubble', () => {
    const result = requirePlacement(placeMemeAndBubble({
      head: { x: 150, y: 12 }, facing: 1,
      image: { width: 140, height: 140 }, bubble: { width: 250, height: 240, extraUp: 18 },
      viewport: { width: 320, height: 280 },
    }));
    expect(result.image.width).toBeLessThan(140);
    expect(result.image.left).toBeGreaterThanOrEqual(8);
    expect(result.image.top).toBeGreaterThanOrEqual(8);
    expect(result.image.left + result.image.width).toBeLessThanOrEqual(312);
    expect(result.image.top + result.image.height).toBeLessThanOrEqual(272);
    expect(overlaps(result.image, result.bubble)).toBe(false);
  });

  it.each([-1, 1])('keeps the bubble tail anchor aligned while facing %s', (facing) => {
    const result = requirePlacement(placeMemeAndBubble({
      head: { x: 240, y: 230 }, facing,
      image: { width: 90, height: 90 }, bubble: { width: 160, height: 90, extraUp: 18 },
      viewport: { width: 500, height: 400 },
    }));
    expect(result.bubble.left).toBeLessThanOrEqual(240 + 24);
    expect(result.bubble.left + result.bubble.width).toBeGreaterThanOrEqual(240 - 24);
  });

  it('keeps the bubble aligned to its own anchor when the image uses the head anchor', () => {
    const result = requirePlacement(placeMemeAndBubble({
      head: { x: 310, y: 180 }, facing: 1,
      image: { width: 96, height: 96 },
      bubble: { width: 90, height: 60, extraUp: 18, anchor: { x: 260, y: 230 } },
      viewport: { width: 640, height: 480 },
    }));
    expect(Math.abs(result.bubble.left + result.bubble.width / 2 - 260)).toBeLessThanOrEqual(26);
    expect(result.bubble.top + result.bubble.height).toBeCloseTo(212, 0);
    expect(overlaps(result.image, result.bubble)).toBe(false);
  });

  it('keeps the image clear of other visible text lines', () => {
    const line = { left: 356, top: 116, width: 170, height: 36 };
    const result = requirePlacement(placeMemeAndBubble({
      head: { x: 340, y: 220 }, facing: 1,
      image: { width: 96, height: 96 }, bubble: { width: 140, height: 70, extraUp: 18 },
      obstacles: [line], viewport: { width: 700, height: 500 },
    }));
    expect(overlaps(result.image, line)).toBe(false);
  });

  it('returns no placement when the viewport has no clear area', () => {
    const result = placeMemeAndBubble({
      head: { x: 160, y: 120 }, facing: 1,
      image: { width: 100, height: 100 },
      bubble: { width: 320, height: 240, extraUp: 18 },
      obstacles: [{ left: 0, top: 0, width: 320, height: 240 }],
      viewport: { width: 320, height: 240 },
    });
    expect(result).toBeNull();
  });
});
