import { randomUUID } from 'node:crypto';
import { selectExpiredBackups } from './backup-format.mjs';

const RETRY_DELAYS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 6 * 60 * 60_000];

function partsAt(timestamp, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(timestamp);
  return Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
}

function localDate(timestamp, timezone) {
  const { year, month, day } = partsAt(timestamp, timezone);
  return { year, month, day };
}

function localToUtc({ year, month, day, hour, minute }, timezone) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const actual = partsAt(guess, timezone);
    const represented = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    guess += target - represented;
  }
  return guess;
}

export function nextBackupTime(now = Date.now(), timezone = 'Asia/Shanghai', hour = 3, minute = 0) {
  if (!Number.isFinite(now) || !Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) throw new TypeError('invalid backup schedule');
  const date = localDate(now, timezone);
  let next = localToUtc({ ...date, hour, minute }, timezone);
  if (next <= now) {
    const tomorrow = new Date(Date.UTC(date.year, date.month - 1, date.day + 1));
    next = localToUtc({ year: tomorrow.getUTCFullYear(), month: tomorrow.getUTCMonth() + 1, day: tomorrow.getUTCDate(), hour, minute }, timezone);
  }
  return new Date(next).toISOString();
}

export function createBackupScheduler({ store, backups, now = Date.now, setTimer = setInterval, clearTimer = clearInterval, remote = null }) {
  if (!store || !backups) throw new TypeError('backup scheduler dependencies required');
  let timer = null;
  let active = null;
  let lastScheduledDate = null;

  async function execute({ trigger = 'manual', jobId = randomUUID(), attempts = 1 } = {}) {
    if (active) return active;
    active = (async () => {
      const createdAt = new Date(now()).toISOString();
      store.createJob({ id: jobId, trigger, status: 'running', attempts, startedAt: createdAt, createdAt });
      try {
        store.checkpoint?.();
        const backup = backups.create({ backupId: `backup-${randomUUID()}`, now: createdAt });
        let remoteStatus = 'disabled';
        if (remote?.enabled?.()) {
          try { await remote.upload(backup.backupId); remoteStatus = 'succeeded'; }
          catch (error) { remoteStatus = 'failed'; store.setRemoteError?.(backup.backupId, errorMessage(error)); }
        }
        const totalBytes = backup.manifest.files.reduce((sum, file) => sum + file.bytes, 0);
        store.recordBackup?.({ backupId: backup.backupId, createdAt, keyId: backup.manifest.keyId, bytes: totalBytes, fileCount: backup.manifest.files.length, remoteStatus });
        const result = { status: 'succeeded', attempts, backupId: backup.backupId, remoteStatus, finishedAt: new Date(now()).toISOString(), error: null };
        store.finishJob(jobId, result);
        prune();
        return { ...backup, remoteStatus };
      } catch (error) {
        const message = errorMessage(error);
        const nextAttemptAt = new Date(now() + (RETRY_DELAYS[Math.min(attempts - 1, RETRY_DELAYS.length - 1)])).toISOString();
        store.finishJob(jobId, { status: 'failed', attempts, error: message, nextAttemptAt, finishedAt: new Date(now()).toISOString() });
        throw error;
      }
    })();
    try { return await active; } finally { active = null; }
  }

  function prune() {
    const settings = store.settings();
    const expired = selectExpiredBackups(backups.list(), settings.retentionDays, now());
    for (const record of expired) { backups.delete(record.backupId); store.removeBackup?.(record.backupId); }
  }

  async function tick() {
    const settings = store.settings();
    if (settings?.enabled) {
      const date = localDate(now(), settings.timezone ?? 'Asia/Shanghai');
      const today = `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
      const next = () => nextBackupTime(now(), settings.timezone ?? 'Asia/Shanghai', settings.hour ?? 3, settings.minute ?? 0);
      const due = Date.parse(settings.nextRunAt ?? next()) <= now();
      if (due && lastScheduledDate !== today) {
        lastScheduledDate = today;
        store.updateNextRun?.(next());
        await execute({ trigger: 'scheduled' });
      }
    }
    const retryable = store.dueRetries?.(new Date(now()).toISOString()) ?? [];
    for (const job of retryable) {
      try { await execute({ trigger: job.trigger, jobId: job.id, attempts: job.attempts + 1 }); }
      catch { /* The job record carries the next retry time. */ }
    }
  }

  return {
    runNow: () => execute(),
    tick,
    start() { if (!timer) { timer = setTimer(() => { void tick().catch(() => {}); }, 60_000); timer?.unref?.(); } },
    stop() { if (timer) clearTimer(timer); timer = null; },
  };
}

function errorMessage(error) { return String(error?.message ?? 'backup_failed').slice(0, 200); }
