import { describe, expect, it } from 'vitest';
import { loadPanelData } from '../src/webui/data.ts';
import { createMarketPackAction, renderPanelData } from '../src/webui/market-action.ts';
import { imagesForPack } from '../src/webui/gallery.ts';

describe('market panel data', () => {
  it('keeps installed packs available when the community index is offline', async () => {
    const localPacks = [{ id: 'local-pack', name: 'Local pack' }];
    const data = await loadPanelData(async <T>(method: string): Promise<T> => {
      if (method === 'market') throw new Error('index offline');
      return localPacks as T;
    });
    expect(data.market).toMatchObject({ status: 'rejected', reason: new Error('index offline') });
    expect(data.installed).toEqual({ status: 'fulfilled', value: localPacks });
  });

  it('renders an installed market pack with a disabled installed action', () => {
    const marketPack = { id: 'shared-pack', name: 'Shared pack' };
    const installedPack = { id: 'shared-pack', name: 'Shared pack' };
    const buttonCalls: Array<{ label: string; options?: { variant?: string } }> = [];
    const ui = {
      button(label: string, options?: { size?: 'sm'; variant?: 'primary'; onClick?: () => void }) {
        buttonCalls.push({ label, options });
        return { label, disabled: false, ...options };
      },
    };
    let renderedAction: { label: string; disabled: boolean } | undefined;

    renderPanelData(
      { status: 'fulfilled', value: [marketPack] },
      { status: 'fulfilled', value: [installedPack] },
      {
        market(packs, installedIds) {
          renderedAction = createMarketPackAction(ui, packs[0].id, installedIds, { install: 'Install', installed: 'Installed' }, () => {});
        },
        installed() {},
      },
    );

    expect(renderedAction).toMatchObject({ label: 'Installed', disabled: true });
    expect(buttonCalls[0].options?.variant).toBeUndefined();
  });
});

describe('installed gallery selection', () => {
  it('filters categories and images within the selected pack', () => {
    const first = {
      id: 'first', name: 'First', description: '', source: { type: 'github' as const, repo: 'fixture/one', ref: 'v1', subpath: '' }, license: 'CC0',
      categories: [
        { key: 'happy', name: 'Happy one', description: '', images: [{ fileName: 'one.png', mime: 'image/png' }] },
        { key: 'sad', name: 'Sad', description: '', images: [{ fileName: 'two.png', mime: 'image/png' }] },
      ],
    };
    const second = {
      id: 'second', name: 'Second', description: '', source: { type: 'github' as const, repo: 'fixture/two', ref: 'v1', subpath: '' }, license: 'CC0',
      categories: [{ key: 'happy', name: 'Happy two', description: '', images: [{ fileName: 'three.png', mime: 'image/png' }] }],
    };

    expect(imagesForPack(first, 'happy')).toEqual([{ fileName: 'one.png', mime: 'image/png', categoryKey: 'happy', categoryName: 'Happy one' }]);
    expect(imagesForPack(first, null).map((image) => image.fileName)).toEqual(['one.png', 'two.png']);
    expect(imagesForPack(second, 'happy')).toEqual([{ fileName: 'three.png', mime: 'image/png', categoryKey: 'happy', categoryName: 'Happy two' }]);
  });
});
