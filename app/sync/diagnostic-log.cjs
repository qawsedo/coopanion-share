'use strict';
const { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } = require('node:fs');
const { dirname } = require('node:path');

const identifier = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(value) ? value : undefined;
const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(value) ? value : undefined;
const safeCount = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function createSyncDiagnosticLog({ filePath, clock = Date.now, maxBytes = 2 * 1024 * 1024 }) {
  if (typeof filePath !== 'string' || !filePath || !Number.isSafeInteger(maxBytes) || maxBytes < 256) throw new TypeError('invalid_sync_log_options');

  function write(value) {
    const entry = {
      timestamp: new Date(clock()).toISOString(),
      ...(identifier(value.operationId) ? { operationId: value.operationId } : {}),
      ...(safeCode(value.kind) ? { kind: value.kind } : {}),
      ...(safeCode(value.stage) ? { stage: value.stage } : {}),
      ...(safeCode(value.outcome) ? { outcome: value.outcome } : {}),
      ...(safeCount(value.durationMs) !== undefined ? { durationMs: value.durationMs } : {}),
      ...(safeCount(value.archiveBytes) !== undefined ? { archiveBytes: value.archiveBytes } : {}),
      ...(safeCount(value.entryCount) !== undefined ? { entryCount: value.entryCount } : {}),
    };
    const error = value.error;
    if (error && typeof error === 'object') {
      const details = {
        ...(safeCode(error.code) ? { code: error.code } : {}),
        ...(Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? { status: error.status } : {}),
        ...(identifier(error.requestId) ? { requestId: error.requestId } : {}),
      };
      if (Object.keys(details).length) entry.error = details;
    }
    const line = Buffer.from(`${JSON.stringify(entry)}\n`, 'utf8');
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    if (existsSync(filePath) && statSync(filePath).size + line.length > maxBytes) {
      const previous = `${filePath}.1`;
      rmSync(previous, { force: true });
      renameSync(filePath, previous);
    }
    const fd = openSync(filePath, 'a', 0o600);
    try { writeSync(fd, line); fsyncSync(fd); }
    finally { closeSync(fd); }
  }

  return Object.freeze({ write, read: () => existsSync(filePath) ? readFileSync(filePath, 'utf8') : '' });
}

module.exports = { createSyncDiagnosticLog };
