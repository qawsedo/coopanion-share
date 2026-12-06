import type { WebUiClientBundle, WebUiPanel, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { text } from '../i18n/index.ts';
import { loadPanelData } from './data.ts';
import { createMarketPackAction, renderPanelData } from './market-action.ts';
import '../../webui.css';

interface MarketPack {
  id: string; name: string; description: string; maintainer: string;
  source: { repo: string; ref: string; subpath: string };
  preview: string; tags: string[]; license: string;
}
interface InstalledPack {
  id: string; name: string; description: string; source: MarketPack['source']; license: string;
  categories: Array<{ key: string; name: string; description: string; imageCount: number }>;
}

const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

const marketPanel: WebUiPanel = {
  mount(ctx: WebUiPanelContext) {
    const t = text(ctx.language);
    const { ui, root } = ctx;
    const notice = ui.msgline();
    const marketRoot = ui.h('section', 'meme-section');
    const installedRoot = ui.h('section', 'meme-section');
    const refresh = ui.button(t.refresh, { size: 'sm', onClick: () => void load() });
    const heading = ui.rowbar();
    heading.append(ui.h('h2', 'meme-heading', t.title), ui.h('span', 'grow'), refresh);
    root.append(heading, notice, marketRoot, installedRoot);

    let installedIds = new Set<string>();

    async function load(): Promise<void> {
      notice.textContent = t.loading;
      notice.className = 'msgline';
      const { market: marketResult, installed: installedResult } = await loadPanelData<MarketPack[], InstalledPack[]>(ctx.invoke.bind(ctx));
      renderPanelData(marketResult, installedResult, {
        market: (packs, ids) => {
          installedIds = new Set(ids);
          if (marketResult.status === 'fulfilled') {
            renderMarket(packs);
            notice.textContent = '';
            notice.className = 'msgline';
          } else {
            renderMarket([]);
            notice.textContent = `${t.offline}: ${message(marketResult.reason)}`;
            notice.className = 'msgline bad';
          }
        },
        installed: (packs) => renderInstalled(packs),
      });
      if (installedResult.status === 'rejected') {
        notice.textContent = `${t.error}: ${message(installedResult.reason)}`;
        notice.className = 'msgline bad';
      }
    }

    function renderMarket(packs: MarketPack[]): void {
      marketRoot.replaceChildren(ui.h('h3', 'meme-subheading', t.title));
      if (packs.length === 0) marketRoot.append(ui.h('p', '', t.emptyMarket));
      for (const pack of packs) {
        const card = ui.h('article', 'meme-card');
        const content = ui.h('div', 'meme-card-content');
        const title = ui.h('h4', '', pack.name);
        const desc = ui.h('p', '', pack.description);
        const facts = ui.h('dl', 'meme-facts');
        addFact(facts, t.maintainer, pack.maintainer);
        addFact(facts, t.sourceRepo, `${pack.source.repo} · ${pack.source.ref} · ${pack.source.subpath}`);
        addFact(facts, t.license, pack.license);
        const preview = ui.h('img', 'meme-preview') as HTMLImageElement;
        const previewError = ui.h('p', 'meme-preview-error');
        previewError.hidden = true;
        preview.alt = pack.name;
        preview.loading = 'lazy';
        void ctx.invokeBinary('preview', [pack.id]).then((blob) => {
          const url = URL.createObjectURL(blob);
          ctx.own({ dispose: () => URL.revokeObjectURL(url) });
          preview.src = url;
        }).catch((error) => {
          preview.alt = t.previewUnavailable;
          previewError.textContent = `${t.previewUnavailable}: ${message(error)}`;
          previewError.hidden = false;
        });
        const action = createMarketPackAction(ui, pack.id, installedIds, { install: t.install, installed: t.installed },
          (id, button) => void install(id, button));
        content.append(title, desc, facts, action);
        card.append(ui.h('div', 'meme-preview-wrap'), content);
        card.firstElementChild?.append(preview, previewError);
        marketRoot.append(card);
      }
    }

    function renderInstalled(packs: InstalledPack[]): void {
      installedRoot.replaceChildren(ui.h('h3', 'meme-subheading', t.installed));
      if (packs.length === 0) installedRoot.append(ui.h('p', '', t.emptyInstalled));
      for (const pack of packs) {
        const card = ui.h('article', 'meme-installed-card');
        const title = ui.h('h4', '', pack.name);
        const facts = ui.h('dl', 'meme-facts');
        addFact(facts, t.sourceRepo, `${pack.source.repo} · ${pack.source.ref}`);
        addFact(facts, t.license, pack.license);
        const categories = ui.h('ul', 'meme-categories');
        for (const category of pack.categories) {
          const row = ui.h('li', '', `${pack.id}/${category.key} · ${category.name} · ${category.imageCount} ${t.images}`);
          categories.append(row);
        }
        const remove = ui.button(t.uninstall, { size: 'sm', variant: 'danger', onClick: () => void uninstall(pack.id) });
        card.append(title, ui.h('p', '', pack.description), facts, ui.h('h5', '', t.categories), categories, remove);
        installedRoot.append(card);
      }
    }

    function addFact(target: HTMLElement, label: string, value: string): void {
      target.append(ui.h('dt', '', label), ui.h('dd', '', value));
    }

    async function install(id: string, button: HTMLButtonElement): Promise<void> {
      const off = ui.disable(button);
      notice.textContent = `${t.installing} ${id}`;
      try {
        await ctx.invoke('install', [id]);
        await load();
        notice.textContent = `${t.installedOk}: ${id}`;
      } catch (error) {
        notice.textContent = `${t.installError}: ${message(error)}`;
        notice.className = 'msgline bad';
      } finally { off.dispose(); }
    }

    async function uninstall(id: string): Promise<void> {
      if (!(await ui.confirm({ title: `${t.confirmRemove} ${id}`, danger: true }))) return;
      notice.textContent = `${t.loading}: ${id}`;
      try {
        await ctx.invoke('remove', [id]);
        await load();
        notice.textContent = `${t.removedOk}: ${id}`;
      } catch (error) {
        notice.textContent = `${t.removeError}: ${message(error)}`;
        notice.className = 'msgline bad';
      }
    }

    void load();
  },
};

const bundle: WebUiClientBundle = { panels: { market: marketPanel } };
export default bundle;
