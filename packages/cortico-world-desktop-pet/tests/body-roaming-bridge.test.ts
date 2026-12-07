import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

async function loadSandboxedBody(factory = 'createRoamingBody') {
  const dom = new JSDOM('<div id="layer"></div>', { url: 'http://localhost/' });
  const page = dom.window;
  cleanups.push(() => page.close());
  vi.stubGlobal('document', page.document);
  vi.stubGlobal('location', page.location);
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
  const { loadBody } = await import(new URL('../web/body-host.js', import.meta.url).href);
  const events: Array<{ kind: string; detail: Record<string, unknown> }> = [];
  const errors: unknown[] = [];
  const ready = loadBody({
    layer: page.document.querySelector('#layer'),
    pack: { id: 'fixture', base: 'http://localhost/', entry: 'fixture.js', export: factory, intrinsicScale: 1, presets: [{ id: 'default' }], axes: [], vocab: [] },
    start: { scheme: 'default' }, theme: 'light',
    bounds: { W: 200, H: 200, floorY: 180, S: .42 },
    onEvent: (kind: string, detail: Record<string, unknown>) => events.push({ kind, detail }),
    onError: (error: unknown) => errors.push(error),
  });
  const frame = page.document.querySelector('iframe').contentWindow;
  frame.document.open();
  frame.document.write('<html><head></head><body><div id="root"></div></body></html>');
  frame.document.close();
  // JSDOM does not link MessageEvent.source across windows; preserve the browser's source identity.
  const parent = {
    postMessage(data: unknown) {
      queueMicrotask(() => page.dispatchEvent(new page.MessageEvent('message', { data, source: frame })));
    },
  };
  frame.postMessage = (data: Record<string, unknown>) => {
    const message = data.t === 'init'
      ? { ...data, entry: new URL('./fixtures/roaming-body.js', import.meta.url).href, language: undefined }
      : data;
    queueMicrotask(() => frame.dispatchEvent(new frame.MessageEvent('message', { data: message, source: parent })));
  };
  vi.stubGlobal('parent', parent);
  vi.stubGlobal('document', frame.document);
  vi.stubGlobal('addEventListener', frame.addEventListener.bind(frame));
  await import(new URL('../web/figure-frame.js', import.meta.url).href);
  const body = await ready;
  cleanups.unshift(() => body.dispose());
  async function tick(seconds: number) {
    body.tick(seconds, false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors).toEqual([]);
  }
  await tick(1.3);
  for (let i = 0; i < 4; i++) await tick(10);
  expect(events.some((event) => event.kind === 'edge')).toBe(true);
  const drawnGround = () => {
    const transform = frame.document.querySelector('svg > g').getAttribute('transform');
    return {
      body: Number(/^translate\([^ ]+ ([^)]+)\)/.exec(transform)?.[1]),
      shadow: Number(frame.document.querySelector('svg > ellipse').getAttribute('cy')) + 2,
    };
  };
  return { body, tick, errors, drawnGround };
}

describe('display roaming through the figure sandbox', () => {
  it.each([['left', 1], ['right', -1]] as const)('enters from %s and walks inward after a stage resize', async (entryEdge, facing) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, tick, errors } = await loadSandboxedBody();
    body.set({ bounds: { W: 400, H: 300, floorY: 280, S: .42 } });
    expect(typeof body.continueAcrossEdge).toBe('function');
    const continued = await body.continueAcrossEdge(entryEdge, 100);
    expect(errors).toEqual([]);
    expect(continued).toBe(true);
    expect(body.layout).toMatchObject({ mode: 'walk', facing });
    const x = body.layout.x;
    expect(entryEdge === 'left' ? x < 200 : x > 200).toBe(true);
    await tick(.1);
    expect((body.layout.x - x) * facing).toBeGreaterThan(0);
  });

  it.each([['left', 1], ['right', -1]] as const)('turns inward at the %s outside edge', async (edge, facing) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, tick } = await loadSandboxedBody();
    expect(typeof body.turnInAtEdge).toBe('function');
    expect(await body.turnInAtEdge(edge, 100)).toBe(true);
    expect(body.layout).toMatchObject({ mode: 'walk', facing });
    const x = body.layout.x;
    await tick(.1);
    expect((body.layout.x - x) * facing).toBeGreaterThan(0);
  });

  it.each([
    ['left', 400, 370, 180], ['right', 400, 370, 180],
    ['left', 300, 260, 280], ['right', 300, 260, 280],
  ] as const)('keeps a floor body on the destination floor from %s at height %i', async (edge, height, floor, mappedY) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, tick, drawnGround } = await loadSandboxedBody();
    body.set({ bounds: { W: 400, H: height, floorY: floor, S: .42 } });
    expect(await body.continueAcrossEdge(edge, mappedY)).toBe(true);
    expect(drawnGround()).toEqual({ body: floor, shadow: floor });
    body.set({ roam: 'off' });
    for (let i = 0; i < 240; i++) await tick(1 / 60);
    body.tick(0, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(body.layout.mode).toBe('idle');
    expect(drawnGround()).toEqual({ body: floor, shadow: floor });
  });

  it.each(['left', 'right'] as const)('keeps a free body at its mapped height when entering from %s', async (edge) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, tick } = await loadSandboxedBody('createFreeGroundBody');
    body.set({ bounds: { W: 400, H: 400, floorY: 370, S: .42 } });
    expect(await body.continueAcrossEdge(edge, 120)).toBe(true);
    expect(body.layout.y).toBe(120);
    await tick(.1);
    expect(body.layout.y).toBe(120);
  });

  it('resumes roaming after an unsuccessful display transfer', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, tick } = await loadSandboxedBody();
    expect(typeof body.resumeRoaming).toBe('function');
    body.resumeRoaming();
    vi.mocked(Math.random).mockReturnValue(.2);
    await tick(2);
    expect(body.layout.mode).toBe('look');
  });

  it('reports unsupported edge movement and allows roaming to resume', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body, tick } = await loadSandboxedBody('createBodyWithoutEdgeMethods');
    expect(await body.continueAcrossEdge('right', 100)).toBe(false);
    expect(await body.turnInAtEdge('left', 100)).toBe(false);
    body.resumeRoaming();
    vi.mocked(Math.random).mockReturnValue(.2);
    await tick(2);
    expect(body.layout.mode).toBe('look');
  });

  it('resolves a pending transfer when the body is disposed', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { body } = await loadSandboxedBody();
    const transfer = body.continueAcrossEdge('right', 100);
    body.dispose();
    expect(await transfer).toBe(false);
  });
});
