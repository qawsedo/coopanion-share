import { get, post } from '../base/api.ts';
export interface SyncPlan { planId: string; kind: string; createdAt: string; expiresAt: string; totalBytes: number; items: Array<Record<string, any>>; excluded: Array<Record<string, any>>; backupDir?: string | null }
export interface SyncStatus {
  connected: boolean;
  pending?: boolean;
  serverUrl: string | null;
  deviceId: string | null;
  deviceName: string | null;
  baseRevision: string | null;
  remoteRevision?: string | null;
  needsRestore: boolean;
  pendingUpload?: boolean;
  uploadProgress?: { completedBytes: number; totalBytes: number | null; completedChunks: number; totalChunks: number | null } | null;
  lastSyncedAt: string | null;
}

declare global {
  interface Window {
    coopanionSync?: {
      prepare?(input: { kind: string; revision?: string }): Promise<SyncPlan>;
      execute?(input: { planId: string }): Promise<Record<string, any>>;
      cancelPlan?(input: { planId: string }): Promise<unknown>;
      listBatchItems?(input: { batchId: string; cursor?: string | null; limit?: number }): Promise<{ items: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      retryBatchItems?(input: { batchId: string; itemIds: string[] }): Promise<Record<string, any>>;
      status(): Promise<SyncStatus>;
      extensionData(): Promise<Array<{ extensionName: string; extensionVersion: string; scopeId: string; scanDigest: string; rootKind: string; relativeRoot: string; state: string; reason: string | null; scanComplete: boolean; fileCount: number; bytes: number; unresolved: number }>>;
      approveExtensionData(scope: { scopeId: string; scanDigest: string }): Promise<{ state: string }>;
      chooseExtensionDirectory(name: string): Promise<unknown>;
      listHistory(filters?: { cursor?: string | null; limit?: number; deviceId?: string; status?: string; objectType?: string; direction?: string; keyword?: string }): Promise<{ events: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      listSnapshots(filters?: { deviceId?: string; cursor?: string | null; limit?: number }): Promise<{ snapshots: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      listSnapshotEntries(revision: string, filters?: { cursor?: string | null; limit?: number }): Promise<{ entries: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      previewHistory(reference: Record<string, unknown>, options?: { reveal?: boolean }): Promise<{ content: unknown; redacted: boolean }>;
      downloadHistory(reference: Record<string, unknown>): Promise<{ path: string } | null>;
      connect(input: { serverUrl: string; pairingCode: string; deviceName: string }): Promise<SyncStatus>;
      retryConnection(): Promise<SyncStatus>;
      cancelPendingConnection(): Promise<void>;
      syncNow(): Promise<{ offline?: boolean; conflict?: unknown; conflicts?: unknown[]; restartRequired?: boolean; pending?: unknown; needsRestore?: boolean; disconnected?: boolean }>;
      checkRemote(): Promise<SyncStatus>;
      publish(): Promise<{ published: boolean; unchanged: boolean; snapshot: { revision: string } }>;
      restore(): Promise<{ snapshot: { revision: string } }>;
      disconnect(): Promise<void>;
      publishExtension(name: string): Promise<{ package: { name: string; version: string; sha256: string }; duplicate?: boolean }>;
    };
  }
}


export type SyncBridge = NonNullable<Window['coopanionSync']>;
export function createSyncBridge(view: Window, serverMode: boolean): SyncBridge | undefined {
  if (view.coopanionSync) return view.coopanionSync;
  if (!serverMode) return undefined;
  const query = (values: Record<string, unknown>) => new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== '').map(([key, value]) => [key, String(value)]));
  const unavailable = async (): Promise<never> => { throw new Error('sync_desktop_required'); };
  const bridge: SyncBridge = {
    connect: unavailable, retryConnection: unavailable, cancelPendingConnection: unavailable, syncNow: unavailable, checkRemote: unavailable, publish: unavailable, restore: unavailable, disconnect: unavailable, publishExtension: unavailable, approveExtensionData: unavailable, chooseExtensionDirectory: unavailable,
    status: async () => ({ connected: true, serverUrl: view.location.origin, deviceId: null, deviceName: null, baseRevision: null, needsRestore: false, lastSyncedAt: null }),
    extensionData: async () => [],
    listHistory: async (filters = {}) => { const page = await get<any>(`/api/v1/auth/data/history?${query({ ...filters, protocolVersion: 2 })}`); return { ...page, events: page.batches ?? page.events ?? [] }; },
    listBatchItems: input => get(`/api/v1/auth/data/batches/${encodeURIComponent(input.batchId)}/items?${query({ cursor: input.cursor, limit: input.limit ?? 200 })}`),
    listSnapshots: filters => get(`/api/v1/auth/data/snapshots?${query(filters ?? {})}`),
    listSnapshotEntries: (revision, filters) => get(`/api/v1/auth/data/snapshots/${encodeURIComponent(revision)}/entries?${query(filters ?? {})}`),
    previewHistory: (reference, options) => post('/api/v1/auth/data/preview', { ...reference, ...options }),
    downloadHistory: async reference => {
      const csrf = view.document.cookie.split('; ').find(part => part.startsWith('coopanion_sync_csrf='))?.slice('coopanion_sync_csrf='.length);
      const response = await view.fetch('/api/v1/auth/data/download', { method: 'POST', headers: { 'content-type': 'application/json', ...(csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}) }, body: JSON.stringify(reference) });
      if (!response.ok) throw new Error((await response.json()).error);
      const url = URL.createObjectURL(await response.blob());
      const link = view.document.createElement('a'); link.href = url; link.download = String(reference.path ?? 'sync-data'); link.click(); URL.revokeObjectURL(url);
      return null;
    },
  };
  return bridge;
}
