import type { SyncBridge } from './sync-bridge.ts';
import { SYNC_COPY as N, syncReason } from './sync-strings.ts';
interface HistoryContext { root: HTMLElement; signal: AbortSignal; bridge: SyncBridge; status: HTMLElement; button: (caption: string, action: () => Promise<void>, danger?: boolean) => HTMLButtonElement; S: { device: string; failed: string }; H: readonly string[]; historyTypeLabel: (type: string) => string; formatHistoryTime: (value: unknown) => string; errorText: (error: unknown) => string }
export function createSyncHistoryPanel({ root, signal, bridge, status, button, S, H, historyTypeLabel, formatHistoryTime, errorText }: HistoryContext) {
    const panel = root.ownerDocument.createElement('section');
    panel.className = 'sync-history';
    const title = root.ownerDocument.createElement('h2'); title.textContent = H[0];
    const filters = root.ownerDocument.createElement('div'); filters.className = 'sync-history-filters';
    const keyword = root.ownerDocument.createElement('input'); keyword.type = 'search'; keyword.placeholder = H[1]; keyword.setAttribute('aria-label', H[1]);
    const makeFilter = (label: string, values: Array<[string, string]>) => {
      const select = root.ownerDocument.createElement('select'); select.setAttribute('aria-label', label);
      for (const [value, caption] of values) { const option = root.ownerDocument.createElement('option'); option.value = value; option.textContent = caption; select.append(option); }
      return select;
    };
    const device = makeFilter(S.device, [['', '—']]);
    const type = makeFilter(H[2], [['', '—'], ['memory', historyTypeLabel('memory')], ['conversation', historyTypeLabel('conversation')],
      ['shared-config', historyTypeLabel('shared-config')], ['extension-data', historyTypeLabel('extension-data')],
      ['device-config', historyTypeLabel('device-config')], ['snapshot', H[7]]]);
    const result = makeFilter(H[3], [['', '—'], ['success', H[16]], ['partial', H[17]], ['conflict', H[18]], ['failed', H[19]]]);
    const direction = makeFilter(H[4], [['', '—'], ['upload', H[14]], ['download', H[15]]]);
    const from = root.ownerDocument.createElement('input'); from.type = 'datetime-local'; from.setAttribute('aria-label', `${H[27]} UTC+8`); from.title = `${H[27]} UTC+8`;
    const to = root.ownerDocument.createElement('input'); to.type = 'datetime-local'; to.setAttribute('aria-label', `${H[28]} UTC+8`); to.title = `${H[28]} UTC+8`;
    const search = root.ownerDocument.createElement('button'); search.type = 'button'; search.className = 'sync-action'; search.textContent = H[5];
    const results = root.ownerDocument.createElement('div'); results.className = 'sync-history-results'; results.setAttribute('aria-live', 'polite');
    const details = root.ownerDocument.createElement('div'); details.className = 'sync-history-details';
    let cursor: string | null = null;
    let events: Array<Record<string, any>> = [];
    let selected: Record<string, any> | null = null;
    const loadEntries = async (revision: string, after: string | null = null) => {
      if (!bridge.listSnapshotEntries) return;
      const page = await bridge.listSnapshotEntries(revision, { cursor: after, limit: 100 });
      const entries = root.ownerDocument.createElement('div'); entries.className = 'sync-history-entries';
      for (const entry of page.entries) {
        const depth = entry.path.split('/').length - 1;
        const row = root.ownerDocument.createElement(entry.kind === 'directory' ? 'div' : 'button');
        row.className = entry.kind === 'directory' ? 'sync-history-folder' : 'sync-history-entry';
        row.textContent = `${entry.path} · ${entry.kind === 'directory' ? H[26] : H[25]} · ${entry.bytes ?? 0} B`;
        (row as HTMLElement).style.paddingInlineStart = `${Math.min(depth, 12) * 12}px`;
        if (entry.kind === 'file') {
          (row as HTMLButtonElement).type = 'button';
          row.addEventListener('click', () => { selected = { kind: 'snapshot-entry', revision, path: entry.path }; void loadPreview(selected); }, { signal });
        }
        entries.append(row);
      }
      details.replaceChildren(entries);
      if (page.cursor) details.append(button(H[6], async () => loadEntries(revision, page.cursor)));
    };
    const loadPreview = async (reference: Record<string, unknown>, reveal = false) => {
      details.replaceChildren();
      if (!bridge.previewHistory) return;
      const output = root.ownerDocument.createElement('pre'); output.className = 'sync-history-preview';
      try {
        const preview = await bridge.previewHistory(reference, { reveal });
        output.textContent = typeof preview.content === 'string' ? preview.content : JSON.stringify(preview.content, null, 2);
        details.append(output);
        if (preview.redacted) details.append(button(H[9], async () => {
          if (root.ownerDocument.defaultView?.confirm(H[10])) await loadPreview(reference, true);
        }));
        if (reference.kind === 'snapshot-entry' && bridge.downloadHistory) details.append(button(H[11], async () => {
          const saved = await bridge.downloadHistory(reference);
          if (saved) status.textContent = saved.path;
        }));
      } catch (error) { output.textContent = `${S.failed}: ${errorText(error)}`; details.append(output); }
    };
    const loadBatchItems = async (event: Record<string, any>, after: string | null = null, append = false) => {
      if (!bridge.listBatchItems) return;
      try {
        const page = await bridge.listBatchItems({ batchId: event.batchId, cursor: after, limit: 200 });
        if (!append) details.replaceChildren();
        const selectedIds = new Set<string>();
        const rows = root.ownerDocument.createElement('div'); rows.className = 'sync-history-entries';
        for (const item of page.items) {
          const row = root.ownerDocument.createElement('div'); row.className = 'sync-batch-item';
          if (bridge.retryBatchItems && (item.status === 'failed' || item.applyStatus === 'failed')) {
            const check = root.ownerDocument.createElement('input'); check.type = 'checkbox'; check.setAttribute('aria-label', `${N.selectFailed}: ${item.path ?? item.objectId}`);
            check.addEventListener('change', () => { if (check.checked) selectedIds.add(item.itemId); else selectedIds.delete(item.itemId); }, { signal }); row.append(check);
          }
          const itemStatus = item.status === 'uploaded' ? H[20] : item.status === 'applied' ? H[21] : item.status === 'pending' ? H[23]
            : item.status === 'failed' ? H[19] : item.status === 'conflict' ? H[18] : H[22];
          const apply = item.applyStatus === 'failed' ? N.applyFailed : item.applyStatus === 'pending' ? N.applyPending : item.applyStatus === 'unsupported' ? H[24] : '';
          const caption = root.ownerDocument.createElement('span');
          caption.textContent = `${item.path ?? item.objectId} · ${item.extensionName ?? historyTypeLabel(item.objectType)} · ${item.direction === 'upload' ? H[14] : H[15]} · ${itemStatus}${apply ? ` · ${apply}` : ''} · ${item.bytes ?? '—'} B`;
          row.append(caption);
          if (item.errorCode) { const error = root.ownerDocument.createElement('details'); const label = root.ownerDocument.createElement('summary'); label.textContent = H[19]; const code = root.ownerDocument.createElement('code'); code.textContent = item.errorCode; error.append(label, code); row.append(error); }
          if (['memory', 'conversation', 'shared-config', 'extension-data'].includes(item.objectType) && ['uploaded', 'applied'].includes(item.status)) {
            const reference = { kind: 'batch-item', batchId: event.batchId, itemId: item.itemId };
            row.append(button(H[8], async () => loadPreview(reference)));
            if (bridge.downloadHistory) row.append(button(H[11], async () => { const saved = await bridge.downloadHistory(reference); if (saved) status.textContent = saved.path; }));
          }
          rows.append(row);
        }
        details.append(rows);
        if (bridge.retryBatchItems && page.items.some(item => item.status === 'failed' || item.applyStatus === 'failed')) {
          details.append(button(N.retry, async () => {
            if (!selectedIds.size) return;
            try { const result = await bridge.retryBatchItems!({ batchId: event.batchId, itemIds: [...selectedIds] }); status.textContent = result.batch?.status === 'partial' ? H[17] : result.batch?.status === 'failed' ? H[19] : H[16]; await loadHistory(true); }
            catch (error) { status.textContent = syncReason(error); }
          }));
        }
        if (page.cursor) details.append(button(H[6], async () => loadBatchItems(event, page.cursor, true)));
      } catch (error) { details.textContent = `${S.failed}: ${errorText(error)}`; }
    };
    const renderEvents = () => {
      results.replaceChildren();
      if (!events.length) { const empty = root.ownerDocument.createElement('p'); empty.textContent = H[12]; results.append(empty); return; }
      for (const event of events) {
        const group = root.ownerDocument.createElement('article'); group.className = 'sync-history-event';
        const summary = root.ownerDocument.createElement('p');
        const statusLabel = event.status === 'success' ? H[16] : event.status === 'partial' ? H[17] : event.status === 'conflict' ? H[18] : H[19];
        const timestamp = event.finishedAt ?? event.startedAt;
        const time = root.ownerDocument.createElement('time'); time.dateTime = timestamp; time.className = 'sync-history-time'; time.textContent = formatHistoryTime(timestamp);
        const deviceName = root.ownerDocument.createElement('span'); deviceName.textContent = event.deviceName ?? '';
        const stateLabel = root.ownerDocument.createElement('span'); stateLabel.className = 'sync-history-state'; stateLabel.textContent = statusLabel;
        summary.className = 'sync-history-summary';
        summary.append(time, deviceName, stateLabel);
        group.append(summary);
        const counts = event.counts ?? {};
        const totals = root.ownerDocument.createElement('p');
        totals.textContent = `${H[20]}: ${counts.uploaded ?? 0} · ${H[21]}: ${counts.applied ?? 0} · ${H[18]}: ${counts.conflicts ?? 0} · ${H[22]}: ${counts.skipped ?? 0} · ${H[19]}: ${counts.failed ?? 0}`;
        group.append(totals);
        if (event.errorCode) {
          const reason = root.ownerDocument.createElement('code'); reason.textContent = event.errorCode; group.append(reason);
        }
        if (event.batchId && bridge.listBatchItems) group.append(button(H[8], async () => loadBatchItems(event)));
        if (!event.batchId && !event.items?.length) { const unknown = root.ownerDocument.createElement('p'); unknown.textContent = H[24]; group.append(unknown); }
        for (const [itemIndex, item] of (event.items ?? []).entries()) {
          const row = root.ownerDocument.createElement('button'); row.type = 'button'; row.className = 'sync-history-row';
          const itemStatus = item.status === 'uploaded' ? H[20] : item.status === 'applied' ? H[21] : item.status === 'conflict' ? H[18]
            : item.status === 'skipped' ? H[22] : item.status === 'pending' ? H[23] : item.status === 'unknown' ? H[24] : H[19];
          row.textContent = `${item.path ?? item.objectId} · ${historyTypeLabel(item.objectType)} · ${item.direction === 'upload' ? H[14] : H[15]} · ${itemStatus}`;
          row.addEventListener('click', () => {
            selected = item.objectType === 'snapshot'
              ? { kind: 'snapshot-entry', revision: item.objectId }
              : { kind: 'change', eventId: event.eventId, itemIndex };
            details.replaceChildren();
            if (item.objectType === 'snapshot') void loadEntries(item.objectId);
            else void loadPreview(selected);
          }, { signal });
          group.append(row);
        }
        results.append(group);
      }
      if (cursor) results.append(button(H[6], async () => loadHistory(false)));
    };
    const loadHistory = async (reset: boolean) => {
      if (!bridge.listHistory) return;
      if (reset) { cursor = null; events = []; details.replaceChildren(); selected = null; }
      const query: Record<string, unknown> = { limit: 100, cursor };
      if (device.value) query.deviceId = device.value;
      if (type.value) query.objectType = type.value;
      if (result.value) query.status = result.value;
      if (direction.value) query.direction = direction.value;
      if (from.value) query.from = new Date(`${from.value}+08:00`).toISOString();
      if (to.value) query.to = new Date(`${to.value}+08:00`).toISOString();
      if (keyword.value.trim()) query.keyword = keyword.value.trim();
      try {
        const page = await bridge.listHistory(query);
        if (reset) {
          const labels = new Map<string, string>();
          for (const event of (page.events ?? (page as any).batches ?? [])) labels.set(event.deviceId, event.deviceName ?? event.deviceId);
          device.replaceChildren();
          const any = root.ownerDocument.createElement('option'); any.value = ''; any.textContent = '—'; device.append(any);
          for (const [id, name] of labels) { const option = root.ownerDocument.createElement('option'); option.value = id; option.textContent = name; device.append(option); }
        }
        const incoming = page.events ?? (page as any).batches ?? [];
        events = reset ? incoming : [...events, ...incoming];
        cursor = page.cursor;
        renderEvents();
      } catch (error) { results.textContent = `${S.failed}: ${errorText(error)}`; }
    };
    search.addEventListener('click', () => { void loadHistory(true); }, { signal });
    filters.append(keyword, device, type, result, direction, from, to, search);
    panel.append(title, filters, results, details);
    void loadHistory(true);
    return panel;
  }
