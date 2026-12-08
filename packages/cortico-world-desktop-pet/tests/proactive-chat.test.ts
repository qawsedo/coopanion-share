import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProactiveChatScheduler } from '../src/proactive-chat.ts';

const config = { enabled: true, minIntervalMs: 60_000, maxIntervalMs: 180_000, maxUnanswered: 2 };

function scheduler(trigger = vi.fn(async () => true)) {
  return new ProactiveChatScheduler({ trigger });
}

afterEach(() => vi.useRealTimers());

describe('ProactiveChatScheduler', () => {
  it('triggers immediately on first enable and schedules one random follow-up', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const trigger = vi.fn(async () => true);
    const subject = scheduler(trigger);

    await subject.start({ config, hasHistory: false, unansweredCount: 0 });

    expect(trigger).toHaveBeenCalledTimes(1);
    expect(subject.state.phase).toBe('waiting');
    expect(subject.state.nextTriggerAtMs).toBe(Date.now() + 120_000);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('restores history and restarts the wait after user activity, invalidating the old callback', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const trigger = vi.fn(async () => true);
    const callbacks: Array<() => void> = [];
    const subject = new ProactiveChatScheduler({
      trigger,
      setTimer: (callback, delayMs) => { callbacks.push(callback); return setTimeout(callback, delayMs); },
    });
    await subject.start({ config, hasHistory: true, unansweredCount: 1 });
    const stale = callbacks[0]!;

    subject.noteUserActivity();
    stale();
    expect(trigger).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(subject.state.unansweredCount).toBe(0);
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(subject.state.nextTriggerAtMs).toBe(Date.now() + config.minIntervalMs);
  });

  it('pauses, resumes, and disables scheduled work', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const trigger = vi.fn(async () => true);
    const subject = scheduler(trigger);
    await subject.start({ config, hasHistory: true, unansweredCount: 0 });

    subject.pause();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(trigger).not.toHaveBeenCalled();
    expect(subject.state.phase).toBe('paused');

    subject.resume();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(trigger).toHaveBeenCalledTimes(1);

    subject.setConfig({ ...config, enabled: false });
    await subject.triggerNow();
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(subject.state.phase).toBe('disabled');
    subject.stop();
  });

  it('counts one unanswered proactive turn only after speech and pauses at the configured cap', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const trigger = vi.fn(async () => true);
    const subject = scheduler(trigger);
    await subject.start({ config, hasHistory: true, unansweredCount: 0 });

    subject.noteSpoken();
    subject.noteSpoken();
    expect(subject.state.unansweredCount).toBe(2);
    expect(subject.state.phase).toBe('limit');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the full configured range, including both random boundaries', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(1 - Number.EPSILON);
    const subject = scheduler();
    await subject.start({ config, hasHistory: true, unansweredCount: 0 });
    expect(subject.state.nextTriggerAtMs).toBe(Date.now() + config.minIntervalMs);

    subject.noteUserActivity();
    expect(subject.state.nextTriggerAtMs).toBe(Date.now() + config.maxIntervalMs);
  });

  it('continues scheduling when the unanswered cap is zero', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const subject = scheduler();
    await subject.start({ config: { ...config, maxUnanswered: 0 }, hasHistory: true, unansweredCount: 0 });

    subject.noteSpoken();
    subject.noteSpoken();

    expect(subject.state.unansweredCount).toBe(2);
    expect(subject.state.phase).toBe('waiting');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('keeps the restored cap when disabled and enabled again', async () => {
    vi.useFakeTimers();
    const subject = scheduler();
    await subject.start({ config: { ...config, enabled: false }, hasHistory: true, unansweredCount: config.maxUnanswered });
    subject.setConfig(config);
    expect(subject.state).toMatchObject({ enabled: true, phase: 'limit', nextTriggerAtMs: null });
    subject.noteUserActivity();
    expect(subject.state).toMatchObject({ phase: 'waiting', unansweredCount: 0 });
  });

  it('does not restart after a pending trigger resolves following stop', async () => {
    vi.useFakeTimers();
    let complete!: (sent: boolean) => void;
    const subject = new ProactiveChatScheduler({ trigger: () => new Promise((resolve) => { complete = resolve; }) });
    const started = subject.start({ config, hasHistory: false, unansweredCount: 0 });
    subject.stop();
    complete(true);
    await started;
    expect(subject.state.nextTriggerAtMs).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(await subject.triggerNow()).toBe(false);
  });
});
