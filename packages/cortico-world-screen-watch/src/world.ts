import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { World, WorldHost, WorldWebUiDecl } from 'cortico/core/types.ts';
import type { Language } from 'cortico/core/language.ts';
import { nowIso } from 'cortico/core/util.ts';
import { screenWatchConfigGroup, type ScreenWatchConfigSection, type ScreenWatchObservationConfig } from './config.ts';
import { screenWatchText } from './i18n/index.ts';
import { loadScreenWatchSummary, type CompletedBatchRecord } from './summary.ts';

const SCRIPT_FILE = fileURLToPath(new URL('../host/watch-screens.ps1', import.meta.url));
const ENV_PROMPT_FILES = {
  zh: fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url)),
  en: fileURLToPath(new URL('./ENV_PROMPT.en.md', import.meta.url)),
} as const;
const HISTORY_PANEL_ID = 'history';
const HISTORY_EVENT_TYPE = 'screen-watch.activity';
const HISTORY_PAGE_SIZE = 30;

export interface CaptureLaunch {
  command: string;
  args: string[];
}

export interface ScreenWatchWorldOptions {
  cfg: ScreenWatchConfigSection;
  timezone: string;
  /** Parent for short lived capture folders. */
  tempRoot?: string;
  /** Process launch seam for a fixture worker. */
  captureCommand?: (scriptFile: string, outputDir: string, settings: ScreenWatchObservationConfig) => CaptureLaunch;
}

function powershellExe(): string {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function defaultCaptureCommand(scriptFile: string, outputDir: string, settings: ScreenWatchObservationConfig): CaptureLaunch {
  return {
    command: powershellExe(),
    args: [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptFile,
      '-OutputDir', outputDir,
      '-SampleIntervalSec', String(settings.sampleIntervalSec),
      '-BatchDurationSec', String(settings.batchDurationSec),
      '-FramesPerDisplay', String(settings.framesPerDisplay),
    ],
  };
}

function settingsKey(settings: ScreenWatchObservationConfig): string {
  return `${settings.sampleIntervalSec}/${settings.batchDurationSec}/${settings.framesPerDisplay}`;
}

function isBatchRecord(value: unknown): value is CompletedBatchRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<CompletedBatchRecord>;
  return typeof record.startedAt === 'string' && typeof record.endedAt === 'string'
    && Array.isArray(record.displays)
    && record.displays.every((display) => display && typeof display.id === 'string' && typeof display.name === 'string'
      && typeof display.width === 'number' && typeof display.height === 'number'
      && (display.imagePath === undefined || typeof display.imagePath === 'string')
      && (display.error === undefined || typeof display.error === 'string'));
}

export class ScreenWatchWorld implements World {
  readonly id = 'screen-watch';
  readonly eventContextRetention = [{ type: 'screen-watch.activity', maxEvents: 3 }];
  private host: WorldHost | null = null;
  private child: ChildProcess | null = null;
  private captureDir: string | null = null;
  private stopped = true;
  private reconciling = false;
  private restartAfterBatch = false;
  private currentSettingsKey: string | null = null;
  private reconcileTimer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: ScreenWatchWorldOptions) {}

  envPromptVars(): Record<string, string> {
    return {};
  }

  tools(): [] {
    return [];
  }

  webUi(language: Language = 'zh'): WorldWebUiDecl {
    const text = screenWatchText(language);
    return {
      panels: [{ id: HISTORY_PANEL_ID, title: text.historyTitle, getMethods: ['list', 'image'] }],
      invoke: (panel, method, args) => this.invokePanel(panel, method, args),
      config: [screenWatchConfigGroup(language)],
      promptDocs: [{
        key: 'worlds.screen-watch.envPrompt',
        title: text.promptTitle,
        description: text.promptDescription,
        path: ENV_PROMPT_FILES[language === 'en' ? 'en' : 'zh'],
        role: 'envPrompt',
      }],
    };
  }

  private async invokePanel(panel: string, method: string, args: unknown[]): Promise<unknown> {
    if (panel !== HISTORY_PANEL_ID) throw new Error(`Unknown Screen Watch panel: ${panel}`);
    const host = this.host;
    if (!host) throw new Error('Screen Watch is not started.');
    if (method === 'list') {
      const options = (args[0] ?? {}) as { beforeCursor?: unknown; limit?: unknown };
      const beforeCursor = Number.isSafeInteger(options.beforeCursor) && Number(options.beforeCursor) > 0
        ? Number(options.beforeCursor) - 1
        : undefined;
      const limit = Number.isSafeInteger(options.limit) ? Math.max(1, Math.min(HISTORY_PAGE_SIZE, Number(options.limit))) : HISTORY_PAGE_SIZE;
      const records = host.store.range({ source: this.id, ...(beforeCursor ? { toCursor: beforeCursor } : {}), limit: limit + 1 })
        .filter((event) => event.type === HISTORY_EVENT_TYPE)
        .sort((a, b) => b.cursor - a.cursor);
      return {
        events: records.slice(0, limit).map((event) => ({
          cursor: event.cursor,
          ts: event.ts,
          text: event.text,
          images: (event.blobs ?? []).filter((blob) => blob.mime.startsWith('image/')).map((blob) => ({
            handle: blob.handle,
            mime: blob.mime,
            name: blob.name ?? blob.fallbackText,
          })),
        })),
        hasOlder: records.length > limit,
      };
    }
    if (method === 'image') {
      const [cursor, handle] = args;
      if (!Number.isSafeInteger(cursor) || typeof handle !== 'string') throw new Error('Invalid image reference.');
      const event = host.store.get(Number(cursor));
      if (event?.source !== this.id || event.type !== HISTORY_EVENT_TYPE || !event.blobs?.some((blob) => blob.handle === handle)) {
        throw new Error('Screen Watch image was not found.');
      }
      const image = host.blob(handle);
      if (!image || !image.mime.startsWith('image/')) throw new Error('Screen Watch image is unavailable.');
      return { $binary: { mime: image.mime, base64: Buffer.from(image.bytes).toString('base64') } };
    }
    throw new Error(`Unknown Screen Watch method: ${method}`);
  }

  async start(host: WorldHost): Promise<void> {
    this.host = host;
    this.stopped = false;
    await this.reconcile();
    this.reconcileTimer = setInterval(() => { void this.reconcile(); }, 200);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    this.reconcileTimer = null;
    await this.stopWorker();
    this.host = null;
  }

  private async reconcile(): Promise<void> {
    if (this.reconciling || this.stopped) return;
    this.reconciling = true;
    try {
      const { observation } = this.opts.cfg;
      const enabled = this.opts.cfg.enabled && observation.enabled;
      if (!enabled) {
        this.restartAfterBatch = false;
        await this.stopWorker();
        return;
      }
      if (!this.child) {
        await this.startWorker(observation);
        return;
      }
      if (this.currentSettingsKey !== settingsKey(observation)) this.restartAfterBatch = true;
    } finally {
      this.reconciling = false;
    }
  }

  private async startWorker(settings: ScreenWatchObservationConfig): Promise<void> {
    if (this.stopped || !this.host) return;
    const root = this.opts.tempRoot ?? tmpdir();
    await mkdir(root, { recursive: true });
    const dir = await mkdtemp(join(root, 'screen-watch-'));
    if (this.stopped || !this.host) {
      await rm(dir, { recursive: true, force: true });
      return;
    }
    this.captureDir = dir;
    this.currentSettingsKey = settingsKey(settings);
    this.restartAfterBatch = false;
    const launch = (this.opts.captureCommand ?? defaultCaptureCommand)(SCRIPT_FILE, dir, settings);
    const child = spawn(launch.command, launch.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    const lines = createInterface({ input: child.stdout! });
    lines.on('line', (line) => {
      let parsed: unknown;
      try { parsed = JSON.parse(line); } catch (error) {
        this.host?.log.warn('screen-watch worker emitted invalid JSON', { err: error });
        return;
      }
      if (!isBatchRecord(parsed)) {
        this.host?.log.warn('screen-watch worker emitted an invalid batch record');
        return;
      }
      void this.deliverBatch(parsed, child).catch((error) => {
        this.host?.log.warn('screen-watch batch delivery failed', { err: error });
      });
    });
    child.stderr?.on('data', (chunk: Buffer) => this.host?.log.warn('screen-watch capture worker', { text: chunk.toString().trim() }));
    child.once('error', (error) => this.host?.log.warn('screen-watch capture worker failed to start', { err: error }));
    child.once('close', () => {
      lines.close();
      if (this.child !== child) return;
      this.child = null;
      this.currentSettingsKey = null;
      const oldDir = this.captureDir;
      this.captureDir = null;
      if (oldDir) void rm(oldDir, { recursive: true, force: true });
    });
  }

  private async deliverBatch(batch: CompletedBatchRecord, child: ChildProcess): Promise<void> {
    if (this.stopped || !this.host || this.child !== child) return;
    const summary = await loadScreenWatchSummary(batch);
    await Promise.all(batch.displays.flatMap((display) => display.imagePath ? [rm(display.imagePath, { force: true })] : []));
    if (this.stopped || !this.host || this.child !== child || summary.blobs.length === 0) return;
    await this.host.pushEvent({
      type: 'screen-watch.activity',
      source: this.id,
      senderKey: this.id,
      ts: nowIso(this.opts.timezone),
      text: summary.text,
      blobs: summary.blobs,
    }, { trigger: 'flush' });
    if (this.restartAfterBatch) {
      const settings = { ...this.opts.cfg.observation };
      await this.stopWorker();
      if (this.opts.cfg.enabled && settings.enabled) await this.startWorker(settings);
    }
  }

  private async stopWorker(): Promise<void> {
    const child = this.child;
    const dir = this.captureDir;
    this.child = null;
    this.captureDir = null;
    this.currentSettingsKey = null;
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
