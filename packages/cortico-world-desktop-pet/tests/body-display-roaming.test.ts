import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: { document: Document; close: () => void } } };

type TestBody = {
  set(prefs: { roam?: string }): void;
  step(seconds: number, draw: boolean): void;
  do(word: string): boolean;
  continueAcrossEdge(entryEdge: string, position: number, run?: boolean): boolean;
  turnInAtEdge(edge: string, position: number, run?: boolean): boolean;
  layout(): { x: number; mode: string; facing: number };
  dispose(): void;
};

async function makeBody() {
  const dom = new JSDOM('<div id="root"></div>');
  const root = dom.window.document.querySelector('#root')!;
  const events: Array<{ kind: string; data: Record<string, unknown> }> = [];
  const { createBody } = await import(new URL('../web/kit/body.js', import.meta.url).href) as { createBody: (...args: unknown[]) => TestBody };
  const body = createBody({
    root,
    bounds: () => ({ W: 200, H: 200, floorY: 180, S: .42 }),
    emit: (kind: string, data: Record<string, unknown>) => events.push({ kind, data }),
    sound: () => {},
  }, { figure: {}, roam: 'free' });
  return { body, dom, events };
}

afterEach(() => vi.restoreAllMocks());

describe('autonomous display roaming', () => {
  it.each([
    ['left', 1], ['right', -1],
  ] as const)('enters from the %s side and walks inward', async (entryEdge, facing) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, dom, events } = await makeBody();
    body.set({ roam: 'free' });
    body.step(1.3, false);
    for (let i = 0; i < 4; i++) body.step(10, false);
    expect(events.find((event) => event.kind === 'edge')?.data).toMatchObject({ edge: 'left' });
    expect(body.continueAcrossEdge(entryEdge, 100)).toBe(true);
    expect(body.layout().mode).toBe('walk');
    if (entryEdge === 'left') expect(body.layout().x).toBeLessThan(100);
    else expect(body.layout().x).toBeGreaterThan(100);
    expect(body.layout().facing).toBe(facing);
    const entryX = body.layout().x;
    body.step(.1, false);
    if (entryEdge === 'left') expect(body.layout().x).toBeGreaterThan(entryX);
    else expect(body.layout().x).toBeLessThan(entryX);
    body.dispose();
    dom.window.close();
  });

  it.each([
    ['left', 1], ['right', -1],
  ] as const)('turns inward from the %s outer edge', async (edge, facing) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, dom } = await makeBody();
    body.set({ roam: 'free' });
    body.step(1.3, false);
    for (let i = 0; i < 4; i++) body.step(10, false);
    expect(body.turnInAtEdge(edge, 100)).toBe(true);
    expect(body.layout().mode).toBe('walk');
    expect(body.layout().facing).toBe(facing);
    const startX = body.layout().x;
    body.step(.1, false);
    if (edge === 'left') expect(body.layout().x).toBeGreaterThan(startX);
    else expect(body.layout().x).toBeLessThan(startX);
    body.dispose();
    dom.window.close();
  });

  it('does not report pack scripted walks as autonomous roaming', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, dom, events } = await makeBody();
    body.do('walk');
    body.step(10, false);
    expect(events.some((event) => event.kind === 'edge')).toBe(false);
    body.dispose();
    dom.window.close();
  });
});
