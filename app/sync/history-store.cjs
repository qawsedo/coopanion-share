const { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { randomUUID } = require('node:crypto');

const EVENT_KEYS = new Set(['eventId', 'kind', 'startedAt', 'finishedAt', 'status', 'counts', 'requestId', 'errorCode', 'items']);
const ITEM_KEYS = new Set(['objectId', 'objectType', 'direction', 'version', 'status', 'errorCode']);
const TYPES = new Set(['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot']);
const STATUSES = new Set(['uploaded', 'applied', 'conflict', 'skipped', 'failed', 'pending', 'unknown']);
const COUNTS = ['uploaded', 'applied', 'conflicts', 'skipped', 'failed'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function validEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some(key => !EVENT_KEYS.has(key))
    || !UUID.test(event.eventId ?? '') || !['incremental', 'snapshot-publish', 'snapshot-restore'].includes(event.kind)
    || !['success', 'partial', 'conflict', 'failed'].includes(event.status)
    || !Number.isFinite(Date.parse(event.startedAt)) || !Number.isFinite(Date.parse(event.finishedAt))
    || Date.parse(event.finishedAt) < Date.parse(event.startedAt)
    || !event.counts || typeof event.counts !== 'object' || Array.isArray(event.counts)
    || Object.keys(event.counts).some(key => !COUNTS.includes(key))
    || COUNTS.some(key => !Number.isSafeInteger(event.counts[key]) || event.counts[key] < 0 || event.counts[key] > 50000)
    || event.requestId != null && !UUID.test(event.requestId)
    || event.errorCode != null && !/^[a-z0-9_-]{1,80}$/u.test(event.errorCode)
    || !Array.isArray(event.items) || event.items.length > 500) return false;
  return event.items.every(item => item && typeof item === 'object' && !Array.isArray(item)
    && Object.keys(item).every(key => ITEM_KEYS.has(key))
    && typeof item.objectId === 'string' && item.objectId.length > 0 && Buffer.byteLength(item.objectId) <= 4096
    && TYPES.has(item.objectType) && ['upload', 'download'].includes(item.direction)
    && (item.version == null || Number.isSafeInteger(item.version) && item.version >= 1)
    && STATUSES.has(item.status) && (item.errorCode == null || /^[a-z0-9_-]{1,80}$/u.test(item.errorCode)));
}

function createSyncHistoryStore({ filePath, safeStorage }) {
  function requireEncryption() {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('sync_encryption_unavailable');
  }

  function read() {
    if (!existsSync(filePath)) return [];
    requireEncryption();
    const value = JSON.parse(safeStorage.decryptString(readFileSync(filePath)));
    if (value.version !== 1 || !Array.isArray(value.items) || value.items.length > 500
      || !value.items.every(validEvent)) throw new Error('sync_history_store_corrupt');
    return value.items;
  }

  function write(items) {
    requireEncryption();
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const pending = join(dirname(filePath), `.pending-${randomUUID()}`);
    const descriptor = openSync(pending, 'wx', 0o600);
    try {
      writeFileSync(descriptor, safeStorage.encryptString(JSON.stringify({ version: 1, items })));
      fsyncSync(descriptor);
    } catch (error) {
      closeSync(descriptor);
      rmSync(pending, { force: true });
      throw error;
    }
    closeSync(descriptor);
    try { renameSync(pending, filePath); }
    catch (error) { rmSync(pending, { force: true }); throw error; }
  }

  function enqueue(event) {
    if (!validEvent(event)) throw new TypeError('invalid_sync_history_event');
    const items = read();
    const existing = items.find(item => item.eventId === event.eventId);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(event)) throw new Error('sync_history_event_id_reused');
      return existing;
    }
    if (items.length >= 500) throw new Error('sync_history_store_full');
    const next = [...items, event];
    write(next);
    return event;
  }

  function pending(limit = 50) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new TypeError('invalid sync history limit');
    return read().slice(0, limit);
  }

  function acknowledge(eventId) {
    if (typeof eventId !== 'string') throw new TypeError('invalid sync history acknowledgement');
    const items = read();
    const remaining = items.filter(item => item.eventId !== eventId);
    if (remaining.length === items.length) return false;
    write(remaining);
    return true;
  }

  return Object.freeze({ enqueue, pending, acknowledge });
}

module.exports = { createSyncHistoryStore };
