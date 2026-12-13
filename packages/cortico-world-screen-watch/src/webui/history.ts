import type { WebUiPanel, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { screenWatchText } from '../i18n/index.ts';

interface HistoryImage { handle: string; mime: string; name: string }
interface HistoryBatch { cursor: number; ts: string; text: string; images: HistoryImage[] }
interface HistoryPage { events: HistoryBatch[]; hasOlder: boolean }

const PAGE_SIZE = 30;
const RECENT_SIZE = 6;
const IMAGE_URL_CACHE_SIZE = 24;

export const historyPanel: WebUiPanel = {
  mount(ctx: WebUiPanelContext) {
    const text = screenWatchText(ctx.language);
    const doc = ctx.root.ownerDocument;
    const shell = doc.createElement('section');
    shell.className = 'screen-watch-history';
    const message = doc.createElement('p');
    message.className = 'screen-watch-status';
    message.textContent = text.historyLoading;
    const viewer = doc.createElement('div');
    viewer.className = 'screen-watch-viewer';
    const displayTabs = doc.createElement('div');
    displayTabs.className = 'screen-watch-displays';
    displayTabs.setAttribute('aria-label', text.historyDisplays);
    const image = doc.createElement('img');
    image.className = 'screen-watch-image';
    image.alt = text.historyTitle;
    const caption = doc.createElement('p');
    caption.className = 'screen-watch-caption';
    viewer.append(displayTabs, image, caption);
    const history = doc.createElement('div');
    history.className = 'screen-watch-thumbnails';
    const more = ctx.ui.button(text.historyOlder, { size: 'sm' });
    more.hidden = true;
    shell.append(message, viewer, history, more);
    ctx.root.append(shell);

    let batches: HistoryBatch[] = [];
    let selected: HistoryBatch | null = null;
    let selectedImageKey: string | null = null;
    let loading = false;
    let hasOlder = false;
    const objectUrls = new Map<string, string>();
    const imageLoads = new Map<string, Promise<string>>();

    const cachedImageUrl = (key: string): string | undefined => {
      const cached = objectUrls.get(key);
      if (!cached) return undefined;
      objectUrls.delete(key);
      objectUrls.set(key, cached);
      return cached;
    };

    const cacheImageUrl = (key: string, url: string): void => {
      objectUrls.set(key, url);
      while (objectUrls.size > IMAGE_URL_CACHE_SIZE) {
        const oldest = objectUrls.entries().next().value as [string, string] | undefined;
        if (!oldest) break;
        objectUrls.delete(oldest[0]);
        URL.revokeObjectURL(oldest[1]);
      }
    };

    const imageUrl = (batch: HistoryBatch, ref: HistoryImage): Promise<string> => {
      const key = `${batch.cursor}:${ref.handle}`;
      const cached = cachedImageUrl(key);
      if (cached) return Promise.resolve(cached);
      const pending = imageLoads.get(key);
      if (pending) return pending;
      const request = ctx.invokeBinary('image', [batch.cursor, ref.handle]).then((blob) => {
        if (ctx.signal.aborted) throw new Error('Panel disposed');
        const url = URL.createObjectURL(blob);
        cacheImageUrl(key, url);
        return url;
      }).finally(() => imageLoads.delete(key));
      imageLoads.set(key, request);
      return request;
    };

    const loadImage = async (batch: HistoryBatch, ref: HistoryImage): Promise<void> => {
      const key = `${batch.cursor}:${ref.handle}`;
      selectedImageKey = key;
      caption.textContent = `${new Date(batch.ts).toLocaleString()} · ${ref.name}`;
      image.alt = ref.name;
      const cached = cachedImageUrl(key);
      if (cached) { image.src = cached; message.textContent = ''; return; }
      image.removeAttribute('src');
      message.textContent = text.historyLoading;
      try {
        const url = await imageUrl(batch, ref);
        if (ctx.signal.aborted || selectedImageKey !== key) return;
        image.src = url;
        message.textContent = '';
      } catch {
        if (!ctx.signal.aborted && selectedImageKey === key) message.textContent = text.historyImageFailed;
      }
    };

    const selectBatch = (batch: HistoryBatch): void => {
      selected = batch;
      selectedImageKey = null;
      for (const button of history.querySelectorAll<HTMLButtonElement>('[data-cursor]')) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.cursor) === batch.cursor));
      }
      displayTabs.replaceChildren();
      image.removeAttribute('src');
      if (!batch.images.length) {
        caption.textContent = `${new Date(batch.ts).toLocaleString()} · ${batch.text}`;
        message.textContent = text.historyImageFailed;
        return;
      }
      for (const ref of batch.images) {
        displayTabs.append(ctx.ui.button(ref.name, { size: 'sm', variant: 'plain', onClick: () => void loadImage(batch, ref) }));
      }
      void loadImage(batch, batch.images[0]!);
    };

    const drawBatches = (): void => {
      history.replaceChildren();
      for (const batch of batches) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'screen-watch-thumbnail';
        button.dataset.cursor = String(batch.cursor);
        button.setAttribute('aria-pressed', String(selected?.cursor === batch.cursor));
        const label = doc.createElement('span');
        label.textContent = new Date(batch.ts).toLocaleString();
        button.append(label);
        const ref = batch.images[0];
        if (ref && batches.indexOf(batch) < RECENT_SIZE) {
          const thumbnail = doc.createElement('img');
          thumbnail.className = 'screen-watch-thumbnail-image';
          thumbnail.alt = ref.name;
          button.prepend(thumbnail);
          void imageUrl(batch, ref).then((url) => {
            if (!ctx.signal.aborted) thumbnail.src = url;
          }).catch(() => thumbnail.remove());
        }
        button.addEventListener('click', () => selectBatch(batch), { signal: ctx.signal });
        history.append(button);
      }
      more.hidden = !hasOlder;
    };

    const fetchPage = async (beforeCursor?: number): Promise<HistoryPage> =>
      ctx.invoke<HistoryPage>('list', [{ ...(beforeCursor ? { beforeCursor } : {}), limit: PAGE_SIZE }]);

    const refresh = async (): Promise<void> => {
      if (loading || ctx.signal.aborted) return;
      loading = true;
      try {
        const page = await fetchPage();
        if (ctx.signal.aborted) return;
        const latest = page.events;
        if (latest.length && latest[0]?.cursor !== batches[0]?.cursor) {
          const cursor = latest[0]?.cursor;
          const oldestLoaded = batches.at(-1)?.cursor ?? 0;
          const oldestInPage = latest.at(-1)?.cursor ?? cursor ?? 0;
          batches = [...latest, ...batches.filter((batch) => batch.cursor < oldestInPage)];
          hasOlder = page.hasOlder;
          drawBatches();
          selectBatch(latest[0]!);
        } else if (!batches.length) {
          batches = latest;
          hasOlder = page.hasOlder;
          drawBatches();
          if (latest[0]) selectBatch(latest[0]);
          else message.textContent = text.historyEmpty;
        }
      } catch {
        if (!ctx.signal.aborted) message.textContent = text.historyFailed;
      } finally {
        loading = false;
      }
    };

    more.addEventListener('click', () => {
      const oldest = batches.at(-1)?.cursor;
      if (!oldest || loading) return;
      loading = true;
      void fetchPage(oldest).then((page) => {
        if (ctx.signal.aborted) return;
        batches = [...batches, ...page.events];
        hasOlder = page.hasOlder;
        drawBatches();
      }).catch(() => {
        if (!ctx.signal.aborted) message.textContent = text.historyFailed;
      }).finally(() => { loading = false; });
    }, { signal: ctx.signal });

    void refresh();
    ctx.interval(() => void refresh(), 10_000);
    ctx.own({ dispose: () => {
      for (const url of objectUrls.values()) URL.revokeObjectURL(url);
      objectUrls.clear();
    } });
  },
};
