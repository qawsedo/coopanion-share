import type { ExtensionView } from '../extensions/index.ts';
import type { WorldView } from './index.ts';

export interface WorldLibraryItem {
  key: string;
  label: string;
  world?: WorldView;
  extension?: ExtensionView;
  directory?: { name: string; versions: Array<{ version: string }>; installations: Array<{ deviceName: string; version: string; reportedAt: string }> };
}

/** Installed or removed since the process started, and not running as it is: it waits in its own group. */
export function needsRestart(item: WorldLibraryItem): boolean {
  return item.extension?.state === 'removed' || (item.extension?.state === 'pending-restart' && !updatePending(item));
}

/** A new version installed over one the process loaded: the loaded one goes on as it was until the process restarts. */
export function updatePending(item: WorldLibraryItem): boolean {
  return item.extension?.state === 'pending-restart' && item.extension.loaded;
}

export function extensionForWorld(id: string, extensions: readonly ExtensionView[]): ExtensionView | undefined {
  return extensions.find(item => (!item.kind || item.kind === 'world') && item.worldId === id && (item.loaded || item.builtin));
}

/** Pending downloads lead the list; every other item retains the server's assembly order. */
export function worldLibrary(worlds: readonly WorldView[], extensions: readonly ExtensionView[], recent: readonly string[] = [], directory: readonly WorldLibraryItem['directory'][] = []): WorldLibraryItem[] {
  const available = extensions.filter(item => item.kind === 'world' || !item.kind);
  const used = new Set<string>();
  const items: WorldLibraryItem[] = [];
  for (const world of worlds) {
    const extension = extensionForWorld(world.id, extensions);
    // Package removal takes precedence over an older World snapshot.
    if (extension?.state === 'removed') continue;
    if (extension) used.add(extension.name);
    items.push({ key: extension?.name ?? `world:${world.id}`, label: world.label || extension?.metadata?.displayName || world.id, world, extension });
  }
  for (const extension of available) if (!used.has(extension.name)) {
    used.add(extension.name);
    items.push({ key: extension.name, label: extension.metadata?.displayName || extension.label || extension.worldId || extension.name, extension });
  }
  for (const entry of directory) if (entry && !used.has(entry.name) && !items.some(item => item.key === `directory:${entry.name}`)) {
    items.push({ key: `directory:${entry.name}`, label: entry.name, directory: entry });
  }
  const rank = (item: WorldLibraryItem) => {
    if (!needsRestart(item)) return recent.length + 1;
    const index = recent.indexOf(item.key);
    return index < 0 ? recent.length : index;
  };
  return items.sort((a, b) => rank(a) - rank(b));
}
