import type { Disposable, WebUiClientBundle, WebUiPanel, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { text } from '../i18n/index.ts';
import { imagesForPack } from './gallery.ts';
import { createMarketPackAction } from './market-action.ts';
import '../../webui.css';

interface MarketPack {
  id: string; name: string; description: string; maintainer: string;
  source: { repo: string; ref: string; subpath: string };
  preview: string; tags: string[]; license: string;
}
interface InstalledPack {
  id: string; name: string; description: string; source: { type: 'github' } & MarketPack['source']; license: string;
  categories: Array<{
    key: string; name: string; description: string; imageCount: number;
    images: Array<{ fileName: string; mime: string }>;
  }>;
}

const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

const marketPanel: WebUiPanel = {
  mount(ctx: WebUiPanelContext) {
    const t = text(ctx.language);
    const { ui, root } = ctx;
    const marketNotice = ui.msgline();
    const galleryNotice = ui.msgline();
    const marketRoot = ui.h('section', 'meme-section');
    const galleryRoot = ui.h('section', 'meme-gallery');
    const marketTab = ui.button(t.marketTab, { size: 'sm', onClick: () => showTab('market') });
    const galleryTab = ui.button(t.galleryTab, { size: 'sm', onClick: () => showTab('gallery') });
    marketTab.classList.add('meme-tab');
    galleryTab.classList.add('meme-tab');
    const tabs = ui.h('nav', 'meme-tabs');
    tabs.setAttribute('aria-label', t.title);
    tabs.append(marketTab, galleryTab);
    const refresh = ui.button(t.refresh, { size: 'sm', onClick: () => void load() });
    const heading = ui.rowbar();
    heading.append(ui.h('h2', 'meme-heading', t.title), ui.h('span', 'grow'), refresh);
    root.append(heading, tabs, marketNotice, galleryNotice, marketRoot, galleryRoot);

    let marketPacks: MarketPack[] = [];
    let installedPacks: InstalledPack[] = [];
    let marketLoaded = false;
    let selectedPackId: string | null = null;
    let selectedCategoryKey: string | null = null;
    let galleryGeneration = 0;
    let loadGeneration = 0;
    let galleryObserver: IntersectionObserver | null = null;
    let detailDrawer: Disposable | null = null;
    let detailGeneration = 0;
    const galleryUrls = new Set<string>();
    const marketUrls = new Set<string>();

    function showTab(tab: 'market' | 'gallery'): void {
      marketRoot.hidden = tab !== 'market';
      marketNotice.hidden = tab !== 'market';
      galleryRoot.hidden = tab !== 'gallery';
      galleryNotice.hidden = tab !== 'gallery';
      marketTab.setAttribute('aria-pressed', String(tab === 'market'));
      galleryTab.setAttribute('aria-pressed', String(tab === 'gallery'));
    }

    function clearGalleryResources(): void {
      galleryGeneration++;
      galleryObserver?.disconnect();
      galleryObserver = null;
      for (const url of galleryUrls) URL.revokeObjectURL(url);
      galleryUrls.clear();
    }

    function clearMarketUrls(): void {
      for (const url of marketUrls) URL.revokeObjectURL(url);
      marketUrls.clear();
    }

    ctx.own({ dispose: () => {
      clearGalleryResources();
      clearMarketUrls();
      detailGeneration++;
      detailDrawer?.dispose();
      detailDrawer = null;
    } });
    showTab('market');

    async function load(): Promise<void> {
      const generation = ++loadGeneration;
      marketNotice.textContent = t.loading;
      marketNotice.className = 'msgline';
      galleryNotice.textContent = t.loading;
      galleryNotice.className = 'msgline';
      await Promise.all([loadMarket(generation), loadInstalled(generation)]);
    }

    async function loadMarket(generation: number): Promise<void> {
      try {
        const packs = await ctx.invoke<MarketPack[]>('market');
        if (ctx.signal.aborted || generation !== loadGeneration) return;
        marketPacks = packs;
        marketLoaded = true;
        marketNotice.textContent = '';
        marketNotice.className = 'msgline';
        renderMarket();
      } catch (error) {
        if (ctx.signal.aborted || generation !== loadGeneration) return;
        marketPacks = [];
        marketLoaded = true;
        clearMarketUrls();
        marketRoot.replaceChildren(ui.h('p', '', t.emptyMarket));
        marketNotice.textContent = `${t.offline}: ${message(error)}`;
        marketNotice.className = 'msgline bad';
      }
    }

    async function loadInstalled(generation: number): Promise<void> {
      try {
        const packs = await ctx.invoke<InstalledPack[]>('installed');
        if (ctx.signal.aborted || generation !== loadGeneration) return;
        installedPacks = packs;
        if (!installedPacks.some((pack) => pack.id === selectedPackId)) selectedPackId = installedPacks[0]?.id ?? null;
        selectedCategoryKey = null;
        galleryNotice.textContent = '';
        galleryNotice.className = 'msgline';
        if (marketLoaded) renderMarket();
        renderGallery();
      } catch (error) {
        if (ctx.signal.aborted || generation !== loadGeneration) return;
        installedPacks = [];
        selectedPackId = null;
        selectedCategoryKey = null;
        clearGalleryResources();
        galleryRoot.replaceChildren();
        galleryNotice.textContent = `${t.error}: ${message(error)}`;
        galleryNotice.className = 'msgline bad';
        if (marketLoaded) renderMarket();
      }
    }

    function renderMarket(): void {
      clearMarketUrls();
      marketRoot.replaceChildren(ui.h('h3', 'meme-subheading', t.marketTab));
      if (marketPacks.length === 0) marketRoot.append(ui.h('p', '', t.emptyMarket));
      const installedIds = new Set(installedPacks.map((pack) => pack.id));
      for (const pack of marketPacks) {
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
          if (ctx.signal.aborted || !marketRoot.contains(card)) return;
          const url = URL.createObjectURL(blob);
          marketUrls.add(url);
          preview.src = url;
        }).catch((error) => {
          if (ctx.signal.aborted || !marketRoot.contains(card)) return;
          preview.alt = t.previewUnavailable;
          previewError.textContent = `${t.previewUnavailable}: ${message(error)}`;
          previewError.hidden = false;
        });
        const action = createMarketPackAction(ui, pack.id, installedIds, { install: t.install, installed: t.installed },
          (id, button) => void install(id, button));
        content.append(title, desc, facts, action);
        const previewWrap = ui.h('div', 'meme-preview-wrap');
        previewWrap.append(preview, previewError);
        card.append(previewWrap, content);
        marketRoot.append(card);
      }
    }

    function renderGallery(): void {
      clearGalleryResources();
      galleryRoot.replaceChildren();
      if (installedPacks.length === 0) {
        const empty = ui.h('div', 'meme-gallery-empty');
        empty.append(ui.h('p', '', t.emptyInstalled), ui.button(t.browseMarket, { size: 'sm', onClick: () => showTab('market') }));
        galleryRoot.append(empty);
        return;
      }

      const selectedPack = installedPacks.find((pack) => pack.id === selectedPackId) ?? installedPacks[0];
      selectedPackId = selectedPack.id;
      const layout = ui.h('div', 'meme-gallery-layout');
      const packList = ui.h('nav', 'meme-pack-list');
      packList.setAttribute('aria-label', t.selectPack);
      for (const pack of installedPacks) {
        const button = ui.button(pack.name, { size: 'sm', onClick: () => {
          if (selectedPackId === pack.id) return;
          selectedPackId = pack.id;
          selectedCategoryKey = null;
          renderGallery();
        } });
        button.classList.add('meme-pack-choice');
        button.setAttribute('aria-pressed', String(pack.id === selectedPack.id));
        packList.append(button);
      }

      const content = ui.h('div', 'meme-gallery-content');
      const title = ui.h('h3', 'meme-subheading', selectedPack.name);
      const description = ui.h('p', 'meme-pack-description', selectedPack.description);
      const facts = ui.h('dl', 'meme-facts');
      addFact(facts, t.sourceRepo, `${selectedPack.source.repo} · ${selectedPack.source.ref} · ${selectedPack.source.subpath}`);
      addFact(facts, t.license, selectedPack.license);
      const remove = ui.button(t.uninstall, { size: 'sm', variant: 'danger', onClick: () => void uninstall(selectedPack.id) });
      const categories = ui.h('nav', 'meme-category-list');
      categories.setAttribute('aria-label', t.categories);
      const categoryButton = (key: string | null, label: string): HTMLButtonElement => {
        const button = ui.button(label, { size: 'sm', onClick: () => {
          if (selectedCategoryKey === key) return;
          selectedCategoryKey = key;
          renderGallery();
        } });
        button.classList.add('meme-category-choice');
        button.setAttribute('aria-pressed', String(selectedCategoryKey === key));
        return button;
      };
      categories.append(categoryButton(null, `${t.allCategories} · ${selectedPack.categories.reduce((sum, category) => sum + category.imageCount, 0)}`));
      for (const category of selectedPack.categories) {
        categories.append(categoryButton(category.key, `${category.name} · ${category.imageCount}`));
      }

      const images = imagesForPack(selectedPack, selectedCategoryKey);
      if (images.length === 0) {
        content.append(title, description, facts, remove, categories, ui.h('p', 'meme-gallery-empty', t.categoryEmpty));
        layout.append(packList, content);
        galleryRoot.append(layout);
        return;
      }
      const grid = ui.h('div', 'meme-image-grid');
      const generation = galleryGeneration;
      const targets: Array<{ card: HTMLElement; image: HTMLImageElement; error: HTMLElement; item: typeof images[number] }> = [];
      for (const item of images) {
        const card = ui.h('button', 'meme-image-card') as HTMLButtonElement;
        card.type = 'button';
        const image = ui.h('img', 'meme-image-thumb') as HTMLImageElement;
        image.alt = `${selectedPack.name} · ${item.categoryName} · ${item.fileName}`;
        image.loading = 'lazy';
        const error = ui.h('span', 'meme-image-error', t.imageUnavailable);
        error.hidden = true;
        const fileName = ui.h('span', 'meme-image-name', item.fileName);
        card.append(image, error, fileName);
        card.addEventListener('click', () => void openDetails(selectedPack, item), { signal: ctx.signal });
        grid.append(card);
        targets.push({ card, image, error, item });
      }
      content.append(title, description, facts, remove, categories, grid);
      layout.append(packList, content);
      galleryRoot.append(layout);

      const loadImage = ({ card, image, error, item }: typeof targets[number]): void => {
        if (image.dataset.loading || image.src) return;
        image.dataset.loading = 'true';
        void ctx.invokeBinary('image', [selectedPack.id, item.categoryKey, item.fileName]).then((blob) => {
          if (ctx.signal.aborted || generation !== galleryGeneration || !galleryRoot.contains(card)) return;
          const url = URL.createObjectURL(blob);
          galleryUrls.add(url);
          image.src = url;
        }).catch(() => {
          if (ctx.signal.aborted || generation !== galleryGeneration || !galleryRoot.contains(card)) return;
          error.hidden = false;
        });
      };
      if (typeof IntersectionObserver === 'undefined') {
        for (const target of targets) loadImage(target);
      } else {
        galleryObserver = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const target = targets.find((candidate) => candidate.card === entry.target);
            if (target) loadImage(target);
            galleryObserver?.unobserve(entry.target);
          }
        }, { rootMargin: '180px' });
        for (const target of targets) galleryObserver.observe(target.card);
      }
    }

    async function openDetails(pack: InstalledPack, item: ReturnType<typeof imagesForPack>[number]): Promise<void> {
      const generation = ++detailGeneration;
      detailDrawer?.dispose();
      detailDrawer = null;
      try {
        const blob = await ctx.invokeBinary('image', [pack.id, item.categoryKey, item.fileName]);
        if (ctx.signal.aborted || generation !== detailGeneration) return;
        const url = URL.createObjectURL(blob);
        const body = ui.h('div', 'meme-detail');
        const image = ui.h('img', 'meme-detail-image') as HTMLImageElement;
        image.src = url;
        image.alt = `${pack.name} · ${item.categoryName} · ${item.fileName}`;
        const facts = ui.h('dl', 'meme-facts');
        addFact(facts, t.fileName, item.fileName);
        addFact(facts, t.packName, pack.name);
        addFact(facts, t.categoryName, item.categoryName);
        addFact(facts, t.sourceRepo, `${pack.source.repo} · ${pack.source.ref} · ${pack.source.subpath}`);
        addFact(facts, t.license, pack.license);
        body.append(image, facts);
        const drawer = ui.drawer(t.detailTitle, body);
        detailDrawer = { dispose: () => { drawer.dispose(); URL.revokeObjectURL(url); } };
      } catch (error) {
        if (ctx.signal.aborted || generation !== detailGeneration) return;
        galleryNotice.textContent = `${t.imageUnavailable}: ${message(error)}`;
        galleryNotice.className = 'msgline bad';
      }
    }

    function addFact(target: HTMLElement, label: string, value: string): void {
      target.append(ui.h('dt', '', label), ui.h('dd', '', value));
    }

    async function install(id: string, button: HTMLButtonElement): Promise<void> {
      const off = ui.disable(button);
      marketNotice.textContent = `${t.installing} ${id}`;
      try {
        await ctx.invoke('install', [id]);
        await load();
        showTab('market');
        marketNotice.textContent = `${t.installedOk}: ${id}`;
      } catch (error) {
        marketNotice.textContent = `${t.installError}: ${message(error)}`;
        marketNotice.className = 'msgline bad';
      } finally { off.dispose(); }
    }

    async function uninstall(id: string): Promise<void> {
      if (!(await ui.confirm({ title: `${t.confirmRemove} ${id}`, danger: true }))) return;
      galleryNotice.textContent = `${t.loading}: ${id}`;
      try {
        await ctx.invoke('remove', [id]);
        await load();
        showTab('gallery');
        galleryNotice.textContent = `${t.removedOk}: ${id}`;
      } catch (error) {
        galleryNotice.textContent = `${t.removeError}: ${message(error)}`;
        galleryNotice.className = 'msgline bad';
      }
    }

    void load();
  },
};

const bundle: WebUiClientBundle = { panels: { market: marketPanel } };
export default bundle;
