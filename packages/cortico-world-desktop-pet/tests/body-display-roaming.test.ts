import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: { document: Document; close: () => void } } };

type TestBody = {
  set(prefs: { roam?: string }): void;
  step(seconds: number, draw: boolean): void;
  do(word: string): boolean;
  continueAcrossEdge(edge: string, position: number, run?: boolean): boolean;
  layout(): { x: number; mode: string };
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
  it('reports an autonomous walk reaching a horizontal stage edge', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, dom, events } = await makeBody();
    body.set({ roam: 'free' });
    body.step(1.3, false);
    for (let i = 0; i < 4; i++) body.step(10, false);
    expect(events.find((event) => event.kind === 'edge')?.data).toMatchObject({ edge: 'left' });
    expect(body.continueAcrossEdge('left', 100)).toBe(true);
    expect(body.layout().mode).toBe('walk');
    expect(body.layout().x).toBeGreaterThan(100);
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
