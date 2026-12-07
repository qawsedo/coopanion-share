// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL as FileURL } from 'node:url';
import type { Disposable, WebUi, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import bundle from '../src/webui/client.ts';
import { text } from '../src/i18n/index.ts';

const t = text('en');
const packs = [
  {
    id: 'first', name: 'First pack', description: 'First fixture',
    source: { type: 'github', repo: 'fixture/first', ref: 'v1', subpath: 'packs/first' }, license: 'CC0',
    categories: [
      { key: 'hello', name: 'First greeting', description: '', imageCount: 1, images: [{ fileName: 'one.png', mime: 'image/png' }] },
      { key: 'bye', name: 'Farewell', description: '', imageCount: 1, images: [{ fileName: 'two.png', mime: 'image/png' }] },
    ],
  },
  {
    id: 'second', name: 'Second pack', description: 'Second fixture',
    source: { type: 'github', repo: 'fixture/second', ref: 'v2', subpath: '' }, license: 'CC-BY',
    categories: [{ key: 'hello', name: 'Second greeting', description: '', imageCount: 1, images: [{ fileName: 'three.png', mime: 'image/png' }] }],
  },
];
const cleanups: Array<() => void> = [];
const liveUrls = new Set<string>();
let nextUrl = 0;

beforeEach(() => {
  class ImageURL extends URL {
    static createObjectURL(): string {
      const url = `blob:fixture/${++nextUrl}`;
      liveUrls.add(url);
      return url;
    }
    static revokeObjectURL(url: string): void { liveUrls.delete(url); }
  }
  vi.stubGlobal('URL', ImageURL);
  vi.stubGlobal('IntersectionObserver', undefined);
  const style = document.createElement('style');
  style.textContent = readFileSync(new FileURL('../webui.css', import.meta.url), 'utf8');
  document.head.append(style);
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  expect(liveUrls.size).toBe(0);
  liveUrls.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function mount(
  market: () => Promise<unknown> = async () => { throw new Error('index offline'); },
  binary?: (method: string, args: unknown[]) => Promise<Blob>,
) {
  const root = document.createElement('main');
  const overlays = document.createElement('aside');
  document.body.append(root, overlays);
  const controller = new AbortController();
  const owned: Disposable[] = [];
  const binaryRequests: Array<{ method: string; args: unknown[] }> = [];
  const ui: Pick<WebUi, 'h' | 'button' | 'msgline' | 'rowbar' | 'drawer'> = {
    h(tag, cls, content) {
      const element = document.createElement(tag);
      if (cls) element.className = cls;
      if (content) element.textContent = content;
      return element;
    },
    button(label, options) {
      const button = document.createElement('button');
      button.textContent = label;
      if (options?.onClick) button.addEventListener('click', options.onClick, { signal: controller.signal });
      return button;
    },
    msgline(content) { return ui.h('div', 'msgline', content); },
    rowbar() { return ui.h('div', 'rowbar'); },
    drawer(title, body) {
      const drawer = ui.h('section', 'fixture-drawer');
      drawer.setAttribute('aria-label', title);
      drawer.append(body);
      overlays.append(drawer);
      return { dispose: () => drawer.remove() };
    },
  };
  const ctx = {
    root, ui, language: 'en', signal: controller.signal,
    own<T extends Disposable>(resource: T): T { owned.push(resource); return resource; },
    invoke: async (method: string) => method === 'market' ? market() : packs,
    invokeBinary: async (method: string, args: unknown[] = []) => {
      binaryRequests.push({ method, args });
      if (binary) return binary(method, args);
      return new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' });
    },
  } as unknown as WebUiPanelContext;
  bundle.panels.market.mount(ctx);
  cleanups.push(() => { controller.abort(); for (const resource of owned) resource.dispose(); });
  const click = (label: string, parent: ParentNode = root): void => {
    const button = [...parent.querySelectorAll('button')].find((candidate) => candidate.textContent === label);
    expect(button, label).toBeDefined();
    button!.click();
  };
  return { root, overlays, click, binaryRequests };
}

describe('gallery panel interactions', () => {
  it('loads installed images while the market request is pending and hides the market tab', async () => {
    const panel = mount(() => new Promise(() => {}));
    await vi.waitFor(() => expect(panel.root.querySelectorAll('.meme-image-card')).toHaveLength(2));
    panel.click(t.galleryTab);
    expect(getComputedStyle(panel.root.querySelector('.meme-section')!).display).toBe('none');
    expect(getComputedStyle(panel.root.querySelector('.meme-gallery')!).display).not.toBe('none');
    expect(panel.root.querySelector('.meme-image-thumb')?.getAttribute('src')).toMatch(/^blob:/);
  });

  it('keeps category selection inside each pack and opens image facts when the market is offline', async () => {
    const panel = mount();
    await vi.waitFor(() => expect(panel.root.textContent).toContain(t.offline));
    panel.click(t.galleryTab);
    panel.click('First greeting · 1');
    expect([...panel.root.querySelectorAll('.meme-image-name')].map((element) => element.textContent)).toEqual(['one.png']);
    panel.click('Second pack');
    expect([...panel.root.querySelectorAll('.meme-image-name')].map((element) => element.textContent)).toEqual(['three.png']);
    expect(panel.root.querySelector('.meme-category-list')?.textContent).not.toContain('First greeting');
    panel.root.querySelector<HTMLButtonElement>('.meme-image-card')!.click();
    await vi.waitFor(() => expect(panel.overlays.querySelector('.meme-detail-image')).not.toBeNull());
    expect([...panel.overlays.querySelectorAll('dt')].map((element) => element.textContent)).toEqual([
      t.fileName, t.packName, t.categoryName, t.sourceRepo, t.license,
    ]);
    expect([...panel.overlays.querySelectorAll('dd')].map((element) => element.textContent)).toEqual([
      'three.png', 'Second pack', 'Second greeting', 'fixture/second · v2 · ', 'CC-BY',
    ]);
    expect(panel.binaryRequests.every((request) => request.method === 'image')).toBe(true);
  });

  it('replaces the previous image drawer and releases its image URL', async () => {
    const panel = mount();
    await vi.waitFor(() => expect(panel.root.querySelectorAll('.meme-image-card')).toHaveLength(2));
    panel.click(t.galleryTab);
    const cards = panel.root.querySelectorAll<HTMLButtonElement>('.meme-image-card');
    cards[0].click();
    await vi.waitFor(() => expect(panel.overlays.querySelectorAll('.fixture-drawer')).toHaveLength(1));
    const firstUrl = panel.overlays.querySelector('img')!.src;
    cards[1].click();
    await vi.waitFor(() => expect(panel.overlays.textContent).toContain('two.png'));
    expect(panel.overlays.querySelectorAll('.fixture-drawer')).toHaveLength(1);
    expect(liveUrls.has(firstUrl)).toBe(false);
    expect(liveUrls.size).toBe(cards.length + 1);
  });

  it('keeps the latest image details when an earlier image request finishes later', async () => {
    let holdFirst = false;
    let releaseFirst!: (blob: Blob) => void;
    const panel = mount(undefined, async (_method, args) => {
      if (holdFirst && args[2] === 'one.png') return new Promise<Blob>((resolve) => { releaseFirst = resolve; });
      return new Blob(['fixture'], { type: 'image/png' });
    });
    await vi.waitFor(() => expect(panel.root.querySelectorAll('.meme-image-card')).toHaveLength(2));
    panel.click(t.galleryTab);
    const cards = panel.root.querySelectorAll<HTMLButtonElement>('.meme-image-card');
    holdFirst = true;
    cards[0].click();
    cards[1].click();
    await vi.waitFor(() => expect(panel.overlays.textContent).toContain('two.png'));
    releaseFirst(new Blob(['fixture'], { type: 'image/png' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(panel.overlays.textContent).not.toContain('one.png');
    expect(panel.overlays.querySelectorAll('.fixture-drawer')).toHaveLength(1);
    expect(liveUrls.size).toBe(cards.length + 1);
  });
});
