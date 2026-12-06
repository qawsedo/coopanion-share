export interface PackIdentity {
  id: string;
}

export interface PanelRenderCallbacks<Market extends PackIdentity, Installed extends PackIdentity> {
  market(packs: Market[], installedIds: ReadonlySet<string>): void;
  installed(packs: Installed[]): void;
}

export function renderPanelData<Market extends PackIdentity, Installed extends PackIdentity>(
  marketResult: PromiseSettledResult<Market[]>,
  installedResult: PromiseSettledResult<Installed[]>,
  callbacks: PanelRenderCallbacks<Market, Installed>,
): void {
  const installed = installedResult.status === 'fulfilled' ? installedResult.value : [];
  const installedIds = new Set(installed.map((pack) => pack.id));
  callbacks.market(marketResult.status === 'fulfilled' ? marketResult.value : [], installedIds);
  callbacks.installed(installed);
}

export interface MarketActionButton {
  disabled: boolean;
}

export interface MarketActionUi<Button extends MarketActionButton> {
  button(label: string, options?: {
    size?: 'sm';
    variant?: 'primary';
    onClick?: () => void;
  }): Button;
}

export function createMarketPackAction<Button extends MarketActionButton>(
  ui: MarketActionUi<Button>,
  packId: string,
  installedIds: ReadonlySet<string>,
  labels: { install: string; installed: string },
  onInstall: (id: string, button: Button) => void,
): Button {
  if (installedIds.has(packId)) {
    const button = ui.button(labels.installed, { size: 'sm' });
    button.disabled = true;
    return button;
  }
  const button = ui.button(labels.install, { size: 'sm', variant: 'primary', onClick: () => onInstall(packId, button) });
  return button;
}
