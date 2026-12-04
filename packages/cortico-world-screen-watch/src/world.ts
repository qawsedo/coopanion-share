import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Language } from 'cortico/core/language.ts';
import { screenWatchText } from './i18n/index.ts';
import type { World, WorldHost, WorldWebUiDecl } from 'cortico/core/types.ts';
import { nowIso } from 'cortico/core/util.ts';
import { SCREEN_WATCH_ID, screenWatchConfigGroup, type ScreenWatchConfigSection } from './config.ts';
import { loadBatchSummary } from './summary.ts';

type ObservationConfig = ScreenWatchConfigSection['observation'];
type SpawnWorker = (outputDir: string, config: ObservationConfig, scriptPath: string) => ChildProcessWithoutNullStreams;

export interface ScreenWatchWorldOptions {
  cfg: ScreenWatchConfigSection;
  timezone: string;
  platform?: NodeJS.Platform;
  packageDir?: string;
  runtimeDir?: string;
  pollIntervalMs?: number;
  spawnWorker?: SpawnWorker;
}

function observationKey(config: ObservationConfig): string {
  return `${config.sampleIntervalSec}:${config.batchDurationSec}:${config.framesPerDisplay}`;
}

function spawnPowerShell(outputDir: string, config: ObservationConfig, scriptPath: string): ChildProcessWithoutNullStreams {
  return nodeSpawn('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
    '-SampleIntervalSec', String(config.sampleIntervalSec),
    '-BatchDurationSec', String(config.batchDurationSec),
    '-FramesPerDisplay', String(config.framesPerDisplay),
    '-OutputDir', outputDir,
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

export class ScreenWatchWorld implements World {
  readonly id = SCREEN_WATCH_ID;
  private readonly rootDir: string;
  private readonly scriptPath: string;
  private readonly pollIntervalMs: number;
  private readonly spawnWorker: SpawnWorker;
  private host: WorldHost | null = null;
  private captureDir: string | null = null;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerKey = '';
  private poller: ReturnType<typeof setInterval> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private transition: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(private readonly options: ScreenWatchWorldOptions) {
    this.rootDir = options.runtimeDir ?? tmpdir();
    this.scriptPath = join(options.packageDir ?? fileURLToPath(new URL('..', import.meta.url)), 'host', 'watch-screens.ps1');
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.spawnWorker = options.spawnWorker ?? spawnPowerShell;
  }

  envPromptVars(): null { return null; }
  tools(): [] { return []; }
  webUi(language: Language = 'zh'): WorldWebUiDecl {
    const text = screenWatchText(language);
    const promptFile = language === 'zh' || language === 'zh-Hant' ? 'ENV_PROMPT.md' : 'ENV_PROMPT.en.md';
    return {
      config: [screenWatchConfigGroup(language)],
      promptDocs: [{
        key: 'worlds.screen-watch.envPrompt',
        title: text.envPromptTitle,
        description: text.envPromptDescription,
        path: join(this.options.packageDir ?? fileURLToPath(new URL('..', import.meta.url)), 'src', promptFile),
        role: 'envPrompt',
      }],
    };
  }

  async start(host: WorldHost): Promise<void> {
    if ((this.options.platform ?? process.platform) !== 'win32' && this.options.cfg.observation.enabled) {
      throw new Error('Screen watch observation requires Windows');
    }
    this.host = host;
    this.stopping = false;
    this.poller = setInterval(() => this.reconcile(), this.pollIntervalMs);
    this.poller.unref?.();
    if (this.options.cfg.observation.enabled) {
      this.transition = this.startCapture();
      await this.transition;
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
    await this.transition;
    await this.stopWorker();
    await this.queue;
    await this.removeCaptureDirectory();
    this.host = null;
  }

  private reconcile(): void {
    if (this.stopping || !this.host) return;
    const enabled = this.options.cfg.observation.enabled;
    if (enabled && !this.worker) {
      this.transition = this.transition.then(() => this.startCapture()).catch((error) => this.logError('Could not start screen capture', error));
    } else if (!enabled && (this.worker || this.captureDir)) {
      this.transition = this.transition.then(async () => {
        await this.stopWorker();
        await this.queue;
        await this.removeCaptureDirectory();
      }).catch((error) => this.logError('Could not stop screen capture', error));
    }
  }

  private async startCapture(): Promise<void> {
    if (this.stopping || !this.host || !this.options.cfg.observation.enabled || this.worker) return;
    await mkdir(this.rootDir, { recursive: true });
    const captureDir = await mkdtemp(join(this.rootDir, 'screen-watch-'));
    this.captureDir = captureDir;
    const config = { ...this.options.cfg.observation };
    this.workerKey = observationKey(config);
    const worker = this.spawnWorker(captureDir, config, this.scriptPath);
    this.worker = worker;
    const lines = createInterface({ input: worker.stdout });
    lines.on('line', (line) => {
      if (!line) return;
      const recordPath = Buffer.from(line, 'base64').toString('utf8');
      this.queue = this.queue.then(() => this.consumeBatch(recordPath, captureDir)).catch((error) => this.logError('Could not deliver screen activity', error));
    });
    worker.stderr.on('data', (chunk: Buffer) => {
      const message = chunk.toString().trim();
      if (message) this.host?.log.warn('Screen capture worker reported an error', { message });
    });
    worker.once('error', (error) => this.logError('Screen capture worker failed', error));
    worker.once('close', (code, signal) => {
      lines.close();
      if (this.worker === worker) this.worker = null;
      if (!this.stopping && this.options.cfg.observation.enabled && (code !== 0 || signal)) {
        this.logError('Screen capture worker exited', { code, signal });
      }
    });
  }

  private async consumeBatch(recordPath: string, root: string): Promise<void> {
    const resolvedRoot = resolve(root), resolvedRecord = resolve(recordPath);
    const pathFromRoot = relative(resolvedRoot, resolvedRecord);
    if (!pathFromRoot || pathFromRoot.startsWith('..') || isAbsolute(pathFromRoot)) {
      this.host?.log.warn('Ignoring a screen batch outside its capture directory', { recordPath });
      return;
    }
    try {
      if (this.options.cfg.observation.enabled && !this.stopping) {
        const summary = await loadBatchSummary(resolvedRecord);
        await this.host?.pushEvent({
          type: 'screen-watch.activity',
          source: SCREEN_WATCH_ID,
          senderKey: SCREEN_WATCH_ID,
          ts: nowIso(this.options.timezone),
          text: summary.text,
          blobs: summary.blobs,
        }, { trigger: 'flush' });
      }
    } finally {
      await rm(dirname(resolvedRecord), { recursive: true, force: true });
    }

    const nextKey = observationKey(this.options.cfg.observation);
    if (!this.stopping && this.options.cfg.observation.enabled && nextKey !== this.workerKey) {
      await this.stopWorker();
      await this.removeCaptureDirectory();
      await this.startCapture();
    }
  }

  private async stopWorker(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    if (!worker) return;
    if (worker.exitCode === null && worker.signalCode === null) {
      const exited = once(worker, 'close').catch(() => undefined);
      worker.kill();
      await Promise.race([exited, new Promise((resolveDelay) => setTimeout(resolveDelay, 3000))]);
    }
  }

  private async removeCaptureDirectory(): Promise<void> {
    const dir = this.captureDir;
    this.captureDir = null;
    this.workerKey = '';
    if (dir) await rm(dir, { recursive: true, force: true });
  }

  private logError(message: string, error: unknown): void {
    this.host?.log.error(message, error);
  }
}
