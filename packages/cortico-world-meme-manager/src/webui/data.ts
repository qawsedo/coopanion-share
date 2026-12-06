export interface PanelDataInvoke {
  <T>(method: string): Promise<T>;
}

export async function loadPanelData<Market, Installed>(invoke: PanelDataInvoke): Promise<{
  market: PromiseSettledResult<Market>;
  installed: PromiseSettledResult<Installed>;
}> {
  const [market, installed] = await Promise.allSettled([
    invoke<Market>('market'),
    invoke<Installed>('installed'),
  ]);
  return { market, installed };
}
