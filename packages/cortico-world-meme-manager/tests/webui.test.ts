import { describe, expect, it } from 'vitest';
import { loadPanelData } from '../src/webui/data.ts';
import { createMarketPackAction, renderPanelData } from '../src/webui/market-action.ts';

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
