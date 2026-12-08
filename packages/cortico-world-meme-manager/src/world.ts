import type { ToolDef, ToolOutcome, World, WorldHost, WorldWebUiDecl } from 'cortico/core/types.ts';
import type { Language } from 'cortico/core/language.ts';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { MEME_MANAGER_CONFIG_GROUP } from './config.ts';
import { COMMUNITY_INDEX_API_URL, COMMUNITY_INDEX_URL, parseCommunityIndex, type MarketPack } from './market.ts';
import { discoverMemePacks, type MemeCategory } from './meme-packs.ts';
import { MemeInstaller } from './meme-install.ts';
import { createMemeSyncAdapter } from './sync-data.ts';
import { MEME_MANAGER_TOOL_DECLS } from './tools.ts';
import { text } from './i18n/index.ts';

const ENV_PROMPT_FILES = {
  zh: fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url)),
  en: fileURLToPath(new URL('./ENV_PROMPT.en.md', import.meta.url)),
} as const;
type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface MemeManagerWorldOptions {
  dataDir: string;
  timezone: string;
  fetcher?: Fetcher;
  random?: () => number;
}

export class MemeManagerWorld implements World {
  readonly id = 'meme-manager';
  private readonly installer: MemeInstaller;
  private readonly syncAdapter: ReturnType<typeof createMemeSyncAdapter>;
  private categoryText = 'No meme categories are installed.';
  private readonly fetcher: Fetcher;
  private readonly random: () => number;

  constructor(private readonly opts: MemeManagerWorldOptions) {
    this.fetcher = opts.fetcher ?? fetch;
    this.random = opts.random ?? Math.random;
    this.installer = new MemeInstaller(join(opts.dataDir, 'meme-manager'), this.fetcher);
    this.syncAdapter = createMemeSyncAdapter({ dataDir: join(opts.dataDir, 'meme-manager'), installer: this.installer,
      refresh: () => this.refreshCategories() });
  }

  envPromptVars(): Record<string, string> {
    return { 'meme.categories': this.categoryText };
  }

  async start(_host: WorldHost): Promise<void> {
    await this.refreshCategories();
  }

  async stop(): Promise<void> {}

  tools(): ToolDef[] {
    return [{
      ...MEME_MANAGER_TOOL_DECLS[0],
      handler: async (args) => this.show(args),
    }];
  }

  syncData(): ReturnType<typeof createMemeSyncAdapter> {
    return this.syncAdapter;
  }

  webUi(language: Language = 'zh'): WorldWebUiDecl {
    const t = text(language);
    return {
      label: t.title,
      config: [MEME_MANAGER_CONFIG_GROUP],
      panels: [{ id: 'market', title: t.title, description: t.description, getMethods: ['market', 'installed'] }],
      invoke: (panel, method, args) => this.invoke(panel, method, args),
      promptDocs: [{
        key: 'worlds.meme-manager.envPrompt',
        title: t.promptTitle,
        description: t.promptDescription,
        path: ENV_PROMPT_FILES[language === 'en' ? 'en' : 'zh'],
        role: 'envPrompt',
        vars: [{ name: 'meme.categories', description: 'Installed pack and category references.' }],
      }],
    };
  }

  private async invoke(panel: string, method: string, args: unknown[]): Promise<unknown> {
    if (panel !== 'market') throw new Error(`Unknown panel: ${panel}`);
    if (method === 'market') return this.market();
    if (method === 'installed') return this.installed();
    if (method === 'image') {
      const [packId, categoryKey, fileName] = this.imageArguments(args);
      const image = await this.installer.readImage(packId, categoryKey, fileName);
      return { $binary: { mime: image.mime, base64: Buffer.from(image.bytes).toString('base64') } };
    }
    if (method === 'install') {
      const id = this.argumentId(args);
      const pack = (await this.market()).find((item) => item.id === id);
      if (!pack) throw new Error(`Market pack not found: ${id}`);
      await this.syncAdapter.runExclusive(async () => { await this.installer.install(pack); await this.refreshCategories(); });
      return this.installed();
    }
    if (method === 'remove') {
      await this.syncAdapter.runExclusive(async () => { await this.installer.remove(this.argumentId(args)); await this.refreshCategories(); });
      return this.installed();
    }
    if (method === 'preview') {
      const id = this.argumentId(args);
      const pack = (await this.market()).find((item) => item.id === id);
      if (!pack) throw new Error(`Market pack not found: ${id}`);
      const preview = await this.installer.preview(pack.preview, pack.source);
      return { $binary: preview };
    }
    throw new Error(`Unknown method: ${method}`);
  }

  private async market(): Promise<MarketPack[]> {
    try {
      return await this.fetchMarketIndex(COMMUNITY_INDEX_URL);
    } catch (primaryError) {
      try {
        return await this.fetchMarketIndex(COMMUNITY_INDEX_API_URL, { headers: { Accept: 'application/vnd.github.raw' } });
      } catch (fallbackError) {
        const primary = primaryError instanceof Error ? primaryError.message : String(primaryError);
        const fallback = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        throw new Error(`Market index is unavailable: ${primary}; GitHub API fallback failed: ${fallback}`);
      }
    }
  }

  private async fetchMarketIndex(url: string, init: RequestInit = {}): Promise<MarketPack[]> {
    const response = await this.fetcher(url, { ...init, redirect: 'error' });
    if (!response.ok) throw new Error(`Market index request failed with HTTP ${response.status}`);
    let raw: unknown;
    try { raw = await response.json(); } catch { throw new Error('Market index is not valid JSON'); }
    return parseCommunityIndex(raw);
  }

  private async installed(): Promise<unknown[]> {
    const packs = await this.installer.gallery();
    return packs.map((pack) => ({
      id: pack.id,
      name: pack.name,
      description: pack.description,
      source: pack.source,
      license: pack.license,
      categories: pack.categories.map((category) => ({
        key: category.key,
        name: category.name,
        description: category.description,
        imageCount: category.images.length,
        images: category.images,
      })),
    }));
  }

  private imageArguments(args: unknown[]): [string, string, string] {
    if (args.length !== 3 || args.some((value) => typeof value !== 'string' || !value.trim())) {
      throw new Error('Pack id, category key and image filename are required');
    }
    return args as [string, string, string];
  }

  private async show(args: Record<string, unknown>): Promise<ToolOutcome> {
    const categoryRef = typeof args.categoryRef === 'string' ? args.categoryRef : '';
    const [packId, categoryKey, extra] = categoryRef.split('/');
    if (!packId || !categoryKey || extra !== undefined) return { text: 'categoryRef must use <packId>/<categoryKey> form.', failed: true };
    const packs = await this.installer.installed();
    const category: MemeCategory | undefined = packs.find((pack) => pack.id === packId)?.categories[categoryKey];
    if (!category || category.images.length === 0) {
      const available = discoverMemePacks(packs).map((item) => item.ref);
      const list = available.length ? available.join(', ') : 'none';
      return { text: `No installed images are available for ${categoryRef}. Available category references: ${list}.`, failed: true };
    }
    const index = Math.min(category.images.length - 1, Math.floor(Math.max(0, Math.min(0.999999999, this.random())) * category.images.length));
    const image = category.images[index];
    return {
      text: `Selected one image from ${categoryRef}.`,
      blobs: [{
        bytes: image.bytes,
        mime: image.mime,
        name: image.path.split('/').at(-1) ?? 'meme',
        fallbackText: `Meme image selected from ${categoryRef}.`,
      }],
    };
  }

  private async refreshCategories(): Promise<void> {
    const packs = await this.installer.installed();
    const categories = discoverMemePacks(packs);
    this.categoryText = categories.length
      ? categories.map((category) => `${category.ref}: ${category.name}${category.description ? ` — ${category.description}` : ''} (${category.images.length} images)`).join('\n')
      : 'No meme categories are installed.';
  }

  private argumentId(args: unknown[]): string {
    const first = args[0];
    if (typeof first !== 'string' || !first.trim()) throw new Error('A pack id is required');
    return first;
  }
}
