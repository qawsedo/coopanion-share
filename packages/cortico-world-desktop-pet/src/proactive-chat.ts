export interface ProactiveChatConfig {
  enabled: boolean;
  minIntervalMs: number;
  maxIntervalMs: number;
  maxUnanswered: number;
}

export type ProactiveChatPhase = 'disabled' | 'waiting' | 'triggering' | 'paused' | 'limit';

export interface ProactiveChatState {
  enabled: boolean;
  paused: boolean;
  phase: ProactiveChatPhase;
  unansweredCount: number;
  nextTriggerAtMs: number | null;
  lastTriggerAtMs: number | null;
  lastResult: 'queued' | 'sent' | 'no-opening' | 'failed' | null;
}

interface SchedulerOptions {
  trigger(): Promise<boolean>;
  now?(): number;
  random?(): number;
  setTimer?(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimer?(timer: ReturnType<typeof setTimeout>): void;
  onChange?(): void;
}

interface StartOptions {
  config: ProactiveChatConfig;
  hasHistory: boolean;
  unansweredCount: number;
}

/** Owns the desktop pet's one proactive conversation timer and its unanswered count. */
export class ProactiveChatScheduler {
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly setTimer: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
  private readonly onChange: () => void;
  private readonly trigger: () => Promise<boolean>;
  private config: ProactiveChatConfig = { enabled: false, minIntervalMs: 0, maxIntervalMs: 0, maxUnanswered: 0 };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private started = false;
  private stateValue: ProactiveChatState = {
    enabled: false,
    paused: false,
    phase: 'disabled',
    unansweredCount: 0,
    nextTriggerAtMs: null,
    lastTriggerAtMs: null,
    lastResult: null,
  };

  constructor(options: SchedulerOptions) {
    this.trigger = options.trigger;
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.setTimer = options.setTimer ?? setTimeout;
    this.clearTimer = options.clearTimer ?? clearTimeout;
    this.onChange = options.onChange ?? (() => {});
  }

  get state(): Readonly<ProactiveChatState> {
    return { ...this.stateValue };
  }

  async start(options: StartOptions): Promise<void> {
    this.invalidateTimer();
    this.started = true;
    this.config = this.normalizeConfig(options.config);
    this.stateValue.enabled = this.config.enabled;
    this.stateValue.unansweredCount = Math.max(0, Math.floor(options.unansweredCount));
    this.stateValue.paused = false;
    if (!this.config.enabled) {
      this.stateValue.phase = 'disabled';
      this.changed();
      return;
    }
    if (this.atLimit()) {
      this.stateValue.phase = 'limit';
      this.changed();
      return;
    }
    if (options.hasHistory) this.schedule();
    else await this.triggerNow();
  }

  setConfig(config: ProactiveChatConfig): void {
    const wasEnabled = this.config.enabled;
    this.config = this.normalizeConfig(config);
    this.stateValue.enabled = this.config.enabled;
    this.invalidateTimer();

    if (!this.config.enabled) {
      this.stateValue.paused = false;
      this.stateValue.phase = 'disabled';
      this.changed();
      return;
    }
    if (this.atLimit()) {
      this.stateValue.phase = 'limit';
      this.changed();
      return;
    }
    if (!wasEnabled && this.started) {
      this.stateValue.paused = false;
      void this.triggerNow();
      return;
    }
    if (!this.stateValue.paused && this.started) {
      this.schedule();
      return;
    }
    this.changed();
  }

  noteUserActivity(): void {
    if (!this.started) return;
    this.generation++;
    this.clearScheduledTimer();
    this.stateValue.unansweredCount = 0;
    this.stateValue.lastResult = null;
    if (!this.config.enabled) {
      this.stateValue.phase = 'disabled';
    } else if (this.stateValue.paused) {
      this.stateValue.phase = 'paused';
    } else {
      this.schedule();
      return;
    }
    this.changed();
  }

  noteSpoken(): void {
    if (!this.started || !this.config.enabled || this.stateValue.paused || this.atLimit()) return;
    this.stateValue.unansweredCount++;
    this.stateValue.lastResult = 'sent';
    if (this.atLimit()) {
      this.invalidateTimer();
      this.stateValue.phase = 'limit';
      this.stateValue.paused = false;
    }
    this.changed();
  }

  finishAttempt(): void {
    if (!this.started || this.stateValue.lastResult === 'sent') return;
    this.stateValue.lastResult = 'no-opening';
    this.changed();
  }

  async triggerNow(): Promise<boolean> {
    if (!this.started || !this.config.enabled || this.stateValue.paused || this.stateValue.phase === 'triggering' || this.atLimit()) return false;
    this.generation++;
    const token = this.generation;
    this.clearScheduledTimer();
    this.stateValue.phase = 'triggering';
    this.stateValue.lastTriggerAtMs = this.now();
    this.stateValue.lastResult = null;
    this.changed();

    let sent = false;
    try {
      sent = await this.trigger();
    } catch {
      sent = false;
    }
    if (token !== this.generation || !this.config.enabled || this.stateValue.paused) return sent;

    if (this.stateValue.lastResult === null) this.stateValue.lastResult = sent ? 'queued' : 'failed';
    if (this.atLimit()) {
      this.stateValue.phase = 'limit';
      this.changed();
    } else {
      this.schedule();
    }
    return sent;
  }

  pause(): void {
    if (!this.config.enabled || this.stateValue.paused) return;
    this.generation++;
    this.clearScheduledTimer();
    this.stateValue.paused = true;
    this.stateValue.phase = 'paused';
    this.changed();
  }

  resume(): void {
    if (!this.config.enabled || !this.stateValue.paused) return;
    this.generation++;
    this.stateValue.paused = false;
    if (this.atLimit()) {
      this.stateValue.phase = 'limit';
      this.changed();
    } else {
      this.schedule();
    }
  }

  stop(): void {
    this.generation++;
    this.clearScheduledTimer();
    this.started = false;
    this.stateValue.phase = 'disabled';
    this.stateValue.nextTriggerAtMs = null;
    this.changed();
  }

  private schedule(): void {
    this.clearScheduledTimer();
    if (!this.config.enabled) {
      this.stateValue.phase = 'disabled';
      this.stateValue.nextTriggerAtMs = null;
      this.changed();
      return;
    }
    if (this.stateValue.paused) {
      this.stateValue.phase = 'paused';
      this.stateValue.nextTriggerAtMs = null;
      this.changed();
      return;
    }
    if (this.atLimit()) {
      this.stateValue.phase = 'limit';
      this.stateValue.nextTriggerAtMs = null;
      this.changed();
      return;
    }

    const delayMs = this.config.minIntervalMs + Math.floor(this.random() * (this.config.maxIntervalMs - this.config.minIntervalMs + 1));
    const token = ++this.generation;
    this.stateValue.phase = 'waiting';
    this.stateValue.nextTriggerAtMs = this.now() + delayMs;
    this.timer = this.setTimer(() => {
      if (token !== this.generation) return;
      this.timer = null;
      this.stateValue.nextTriggerAtMs = null;
      void this.triggerNow();
    }, delayMs);
    this.changed();
  }

  private clearScheduledTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.stateValue.nextTriggerAtMs = null;
  }

  private invalidateTimer(): void {
    this.generation++;
    this.clearScheduledTimer();
  }

  private atLimit(): boolean {
    return this.config.maxUnanswered > 0 && this.stateValue.unansweredCount >= this.config.maxUnanswered;
  }

  private normalizeConfig(config: ProactiveChatConfig): ProactiveChatConfig {
    const minIntervalMs = Math.max(0, Math.floor(config.minIntervalMs));
    return {
      enabled: config.enabled,
      minIntervalMs,
      maxIntervalMs: Math.max(minIntervalMs, Math.floor(config.maxIntervalMs)),
      maxUnanswered: Math.max(0, Math.floor(config.maxUnanswered)),
    };
  }

  private changed(): void {
    this.onChange();
  }
}
