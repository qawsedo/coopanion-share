import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { crossingForEdge, crossDisplay, entryEdgeForExit, mapEdgePosition, neighborForEdge } = require('../host/display-neighbor.cjs') as {
  crossingForEdge: (displays: Display[], currentId: number, edge: string, position: number) => { display: Display; entryEdge: string; position: number } | null;
  crossDisplay: (displays: Display[], currentId: number, edge: string, position: number, moveTo: (display: Display) => { x: number; y: number; width: number; height: number }) => { display: Display; position: number; area: { x: number; y: number; width: number; height: number } } | null;
  entryEdgeForExit: (edge: string) => string | null;
  neighborForEdge: (displays: Display[], currentId: number, edge: string) => Display | null;
  mapEdgePosition: (current: Display, next: Display, edge: string, position: number) => number | null;
};

type Display = { id: number; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number };
const display = (id: number, x: number, y: number, width: number, height: number, scaleFactor = 1): Display => ({ id, bounds: { x, y, width, height }, scaleFactor });

describe('displays sharing an edge', () => {
  it.each([
    ['left', 'right'], ['right', 'left'], ['top', 'bottom'], ['bottom', 'top'],
  ] as const)('maps exit edge %s to entry edge %s', (exitEdge, entryEdge) => {
    expect(entryEdgeForExit(exitEdge)).toBe(entryEdge);
  });

  it('finds horizontal and vertical neighbors at negative origins', () => {
    const displays = [display(1, -1280, 0, 1280, 1024), display(2, 0, 0, 1920, 1080), display(3, 0, 1080, 1920, 1080)];
    expect(neighborForEdge(displays, 2, 'left')).toBe(displays[0]);
    expect(neighborForEdge(displays, 2, 'bottom')).toBe(displays[2]);
  });

  it('accepts a partial shared edge and ignores scale when deciding adjacency', () => {
    const displays = [display(1, 0, 0, 1920, 1080), display(2, 1920, 300, 1280, 720, 1.5)];
    expect(neighborForEdge(displays, 1, 'right')).toBe(displays[1]);
  });

  it('leaves gaps and corner-only contact disconnected', () => {
    const displays = [display(1, 0, 0, 100, 100), display(2, 102, 0, 100, 100), display(3, 100, 100, 100, 100)];
    expect(neighborForEdge(displays, 1, 'right')).toBeNull();
    expect(crossingForEdge(displays, 1, 'right', 50)).toBeNull();
    expect(neighborForEdge(displays, 1, 'bottom')).toBeNull();
  });

  it('chooses the neighbor with the largest shared interval', () => {
    const displays = [display(1, 0, 0, 100, 100), display(2, 100, 0, 100, 20), display(3, 100, 20, 100, 80)];
    expect(neighborForEdge(displays, 1, 'right')).toBe(displays[2]);
  });

  it('maps and clamps a position through the shared interval', () => {
    const current = display(1, 0, 0, 100, 100);
    const next = display(2, 100, 25, 200, 100);
    expect(mapEdgePosition(current, next, 'right', 10)).toBe(0);
    expect(mapEdgePosition(current, next, 'right', 50)).toBe(25);
    expect(mapEdgePosition(current, next, 'right', 110)).toBe(75);
    expect(mapEdgePosition(current, next, 'right', Number.NaN)).toBeNull();
  });

  it('moves the pet window onto the adjacent display before returning its new area', () => {
    const displays = [display(1, 0, 0, 100, 100), display(2, 100, 0, 200, 120)];
    let windowBounds = { x: 0, y: 0, width: 100, height: 100 };
    const crossing = crossDisplay(displays, 1, 'right', 50, target => {
      windowBounds = { ...target.bounds };
      return windowBounds;
    });

    expect(windowBounds).toEqual({ x: 100, y: 0, width: 200, height: 120 });
    expect(crossing).toEqual({ display: displays[1], entryEdge: 'left', position: 50, area: windowBounds });
  });

  it('rejects stale display ids, unsupported edges, invalid positions and missing neighbors', () => {
    const displays = [display(1, 0, 0, 100, 100), display(2, 100, 0, 100, 100)];
    expect(crossingForEdge(displays, 3, 'right', 50)).toBeNull();
    expect(crossingForEdge(displays, 1, 'diagonal', 50)).toBeNull();
    expect(crossingForEdge(displays, 1, 'right', Infinity)).toBeNull();
    expect(crossingForEdge(displays, 2, 'right', 50)).toBeNull();
    expect(crossingForEdge(displays, 1, 'right', 50)).toEqual({ display: displays[1], entryEdge: 'left', position: 50 });
    expect(crossingForEdge(displays, 2, 'right', 50)).toBeNull();
  });
});
