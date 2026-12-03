/** Title-bar version link and update status. Native builds use the updater bridge;
 * other builds check GitHub. Steam manages its own updates.
 */
import { APP_CHANNEL, APP_VERSION } from '../app-version.ts';
import { S } from './strings.ts';

const REPO_URL = 'https://github.com/qawsedo/coopanion-share';
const RELEASES_URL = `${REPO_URL}/releases/latest`;

/** 更新器的一步(app/updater.cjs)。 */
export interface UpdateStep { phase: 'downloading' | 'ready' | 'failed'; version: string }
declare global {
  interface Window {
    /** 只在能自己更新的版本里有:上一步(还没有就是 null),以及订阅之后每一步、返回退订。 */
    coopanionUpdate?: { step(): UpdateStep | null; onStep(listener: (step: UpdateStep | null) => void): () => void };
  }
}
const RELEASE_API = 'https://api.github.com/repos/qawsedo/coopanion-share/releases?per_page=100';
/** 与 Cortico WebUI 查框架 Release 同一时限。 */
const RELEASE_TIMEOUT_MS = 15_000;

interface ReleaseUpdate { version: string; url: string }

function versionParts(version: string): { core: number[]; share: number | null } | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-share\.(\d+))?$/.exec(version);
  return match ? { core: match.slice(1, 4).map(Number), share: match[4] === undefined ? null : Number(match[4]) } : null;
}

function isNewer(latest: string, current: string): boolean {
  const left = versionParts(latest);
  const right = versionParts(current);
  if (!left || !right) return false;
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i]! > right.core[i]!;
  }
  if (left.share === null || right.share === null) return false;
  return left.share > right.share;
}

/** Share one release check across mounts. */
let pending: Promise<ReleaseUpdate | null> | null = null;

function checkRelease(): Promise<ReleaseUpdate | null> {
  pending ??= fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS) })
    .then((res) => (res.ok ? res.json() as Promise<Array<{ tag_name?: unknown; html_url?: unknown; prerelease?: unknown }>> : null))
    .then((releases) => {
      if (!Array.isArray(releases)) return null;
      for (const release of releases) {
        if (release.prerelease !== true || typeof release.tag_name !== 'string' || typeof release.html_url !== 'string') continue;
        if (!/^v?\d+\.\d+\.\d+-share\.\d+$/u.test(release.tag_name) || !isNewer(release.tag_name, APP_VERSION)) continue;
        const url = new URL(release.html_url);
        if (url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith('/qawsedo/coopanion-share/releases/')) {
          return { version: release.tag_name.replace(/^v/, ''), url: url.href };
        }
      }
      return null;
    })
    .catch(() => null);
  return pending;
}

function link(doc: Document, className: string, text: string, href: string): HTMLAnchorElement {
  const a = doc.createElement('a');
  a.className = className;
  a.textContent = text;
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

/** The short status line; the full sentence is its tooltip, which screen readers read after the line. */
function hint(doc: Document, text: string, detail: string, href?: string): HTMLElement {
  const el = href ? link(doc, 'release-hint', text, href) : Object.assign(doc.createElement('span'), { className: 'release-hint', textContent: text });
  el.title = detail;
  return el;
}

function stepHint(doc: Document, { phase, version }: UpdateStep): HTMLElement {
  if (phase === 'failed') return hint(doc, S.updateFailedShort(version), S.updateFailed(version), RELEASES_URL);
  return phase === 'downloading'
    ? hint(doc, S.updateDownloadingShort(version), S.updateDownloading(version))
    : hint(doc, S.updateReadyShort(version), S.updateReady(version));
}

export function mountRelease(doc: Document, container: Element, signal: AbortSignal): void {
  const repo = link(doc, 'companion-version', `v${APP_VERSION} - GitHub`, REPO_URL);
  repo.title = S.repoHint;
  container.appendChild(repo);
  if (APP_CHANNEL === 'steam') return;
  const status = doc.createElement('div');
  status.className = 'companion-update';
  status.setAttribute('role', 'status');
  container.append(status);
  const updater = doc.defaultView?.coopanionUpdate;
  if (updater) {
    const show = (step: UpdateStep | null) => {
      status.replaceChildren(...(step ? [stepHint(doc, step)] : []));
    };
    show(updater.step());
    const stop = updater.onStep(show);
    signal.addEventListener('abort', stop, { once: true });
    return;
  }
  void checkRelease().then((update) => {
    if (signal.aborted || !update) return;
    status.append(hint(doc, S.updateShort(update.version), S.update(update.version), update.url));
  });
}
