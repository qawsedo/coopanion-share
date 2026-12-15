import type { SyncBridge, SyncPlan } from './sync-bridge.ts';
import { SYNC_COPY as N, syncReason } from './sync-strings.ts';
export function mountSyncPlan({ root, signal, bridge, plan, onResult, onExecuting }: { root: HTMLElement; signal: AbortSignal; bridge: SyncBridge; plan: SyncPlan; onResult: (result: Record<string, any>) => Promise<void>; onExecuting?: () => (() => void) }): HTMLElement {
  const doc = root.ownerDocument;
  const panel = doc.createElement('section'); panel.className = 'sync-plan';
  const heading = doc.createElement('h2'); heading.textContent = N.title;
  const expiry = doc.createElement('p'); expiry.textContent = `${N.expires}: ${new Date(plan.expiresAt).toLocaleString()} · ${plan.totalBytes} B`;
  const state = doc.createElement('p'); state.setAttribute('role', 'status');
  const list = doc.createElement('div'); list.className = 'sync-plan-items';
  let offset = 0; let closed = false;
  const more = doc.createElement('button'); more.className = 'sync-action'; more.textContent = N.more;
  const load = () => {
    for (const item of plan.items.slice(offset, offset + 100)) {
      const row = doc.createElement('p');
      const action = ({ create: N.create, update: N.update, delete: N.delete, backup: N.backup, replace: N.replace } as Record<string, string>)[item.action] ?? item.action;
      const type = item.objectType === 'extension-package' ? N.package : item.objectType === 'extension-inventory' ? N.inventory : item.objectType;
      row.textContent = `${item.path ?? item.objectId} · ${item.extensionName ?? type ?? ''} · ${item.direction === 'upload' ? N.upload : N.download} · ${action} · ${item.bytes ?? 0} B`;
      list.append(row);
    }
    offset += 100; more.hidden = offset >= plan.items.length;
  };
  more.addEventListener('click', load, { signal }); load();
  panel.append(heading, expiry, list, more);
  if (!plan.items.length) { const empty = doc.createElement('p'); empty.textContent = N.noChanges; panel.append(empty); }
  if (plan.backupDir) { const backup = doc.createElement('p'); backup.textContent = `${N.backupDir}: ${plan.backupDir}`; panel.append(backup); }
  for (const item of plan.excluded ?? []) { const excluded = doc.createElement('p'); excluded.textContent = `${N.excluded}: ${item.path ?? ''} · ${item.reason ?? ''}`; panel.append(excluded); }
  const actions = doc.createElement('div'); actions.className = 'sync-actions';
  const execute = doc.createElement('button'); execute.className = 'sync-action'; execute.textContent = N.execute;
  const cancel = doc.createElement('button'); cancel.className = 'sync-action'; cancel.textContent = N.cancel;
  const release = async () => { if (closed) return; closed = true; await bridge.cancelPlan?.({ planId: plan.planId }); };
  signal.addEventListener('abort', () => { void release(); }, { once: true });
  const timer = setTimeout(() => { execute.disabled = true; state.textContent = N.expired; void release(); }, Math.max(0, Date.parse(plan.expiresAt) - Date.now()));
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  cancel.addEventListener('click', () => { void release().then(() => { clearTimeout(timer); panel.remove(); }).catch(error => { state.textContent = syncReason(error); }); }, { signal });
  execute.addEventListener('click', () => {
    execute.disabled = true; cancel.disabled = true;
    const stopProgress = onExecuting?.();
    void bridge.execute!({ planId: plan.planId }).then(async result => { closed = true; clearTimeout(timer); await onResult(result); panel.remove(); }).catch(error => {
      state.textContent = syncReason(error); cancel.disabled = false; execute.disabled = /sync_plan_(?:changed|expired)/u.test(String(error)) || Date.now() >= Date.parse(plan.expiresAt);
    }).finally(() => stopProgress?.());
  }, { signal });
  actions.append(execute, cancel); panel.append(actions, state);
  return panel;
}
