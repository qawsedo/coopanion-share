// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountRelease } from '../console/features/release.ts';
import { S } from '../console/features/strings.ts';

/** The preload's bridge in a build that updates itself (app/settings-preload.cjs), driven by the test. */
function updater(first) {
  const listeners = new Set();
  window.coopanionUpdate = {
    step: () => first,
    onStep: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return { tell: (step) => listeners.forEach((l) => l(step)), listening: () => listeners.size };
}

afterEach(() => { delete window.coopanionUpdate; document.body.replaceChildren(); vi.unstubAllGlobals(); });

describe('the version line of a build that updates itself', () => {
  it('shows the updater\'s step in place of a download link, and a link to the releases only once a download failed', () => {
    const run = updater(null);
    const brand = document.createElement('div');
    const life = new AbortController();
    mountRelease(document, brand, life.signal);
    expect(brand.querySelector('.release-hint')).toBeNull();

    run.tell({ phase: 'downloading', version: '9.9.9' });
    expect(brand.querySelector('.release-hint').textContent).toBe(S.updateDownloadingShort('9.9.9'));
    expect(brand.querySelector('a.release-hint')).toBeNull();

    run.tell({ phase: 'ready', version: '9.9.9' });
    expect(brand.querySelectorAll('.release-hint')).toHaveLength(1);
    expect(brand.querySelector('.release-hint').textContent).toBe(S.updateReadyShort('9.9.9'));

    expect(brand.querySelector('.release-hint').title).toBe(S.updateReady('9.9.9'));

    run.tell({ phase: 'failed', version: '9.9.9' });
    const link = brand.querySelector('a.release-hint');
    expect(link.textContent).toBe(S.updateFailedShort('9.9.9'));
    expect(link.title).toBe(S.updateFailed('9.9.9'));
    expect(link.href).toBe('https://github.com/qawsedo/coopanion-share/releases');

    life.abort();
    expect(run.listening()).toBe(0);
  });

  it('shows a step the updater reached before the window opened', () => {
    updater({ phase: 'ready', version: '9.9.9' });
    const brand = document.createElement('div');
    mountRelease(document, brand, new AbortController().signal);
    expect(brand.querySelector('.release-hint').textContent).toBe(S.updateReadyShort('9.9.9'));
  });

  it('clears a ready update when automatic updates are disabled and shows later updates', () => {
    const run = updater({ phase: 'ready', version: '9.9.9' });
    const brand = document.createElement('div');
    const life = new AbortController();
    mountRelease(document, brand, life.signal);
    run.tell(null);
    expect(brand.querySelector('.release-hint')).toBeNull();
    run.tell({ phase: 'downloading', version: '9.9.9' });
    expect(brand.querySelector('.release-hint').textContent).toBe(S.updateDownloadingShort('9.9.9'));
    life.abort();
  });
});

describe('the version line of a build that does not update itself', () => {
  it('selects the newest share release when a newer stable release is listed', async () => {
    vi.stubGlobal('fetch', async (input) => {
      const url = new URL(String(input));
      return {
        ok: url.pathname === '/repos/qawsedo/coopanion-share/releases' && url.searchParams.get('per_page') === '100',
        json: async () => [
          { tag_name: 'v9.9.9', html_url: 'https://github.com/qawsedo/coopanion-share/releases/tag/v9.9.9', prerelease: false },
          { tag_name: 'v0.2.27-share.2', html_url: 'https://github.com/qawsedo/coopanion-share/releases/tag/v0.2.27-share.2', prerelease: true },
          { tag_name: 'v0.2.27-share.1', html_url: 'https://github.com/qawsedo/coopanion-share/releases/tag/v0.2.27-share.1', prerelease: true },
        ],
      };
    });

    const brand = document.createElement('div');
    mountRelease(document, brand, new AbortController().signal);
    await vi.waitFor(() => expect(brand.querySelector('a.release-hint')).not.toBeNull());

    expect(brand.querySelector('a.release-hint').href).toBe('https://github.com/qawsedo/coopanion-share/releases/tag/v0.2.27-share.2');
    expect(brand.querySelector('a.release-hint').textContent).toBe(S.updateShort('0.2.27-share.2'));
  });
});
