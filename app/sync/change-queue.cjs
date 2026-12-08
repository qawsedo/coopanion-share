const { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { randomUUID } = require('node:crypto');

const TYPES = new Set(['memory', 'conversation', 'shared-config', 'extension-data', 'device-config']);
const OPERATION_ID = /^[A-Za-z0-9._:-]{8,128}$/u;

function createChangeQueue({ filePath, safeStorage }) {
  function requireEncryption() {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('sync_encryption_unavailable');
  }

  function read() {
    if (!existsSync(filePath)) return [];
    requireEncryption();
    const value = JSON.parse(safeStorage.decryptString(readFileSync(filePath)));
    if (value.version !== 1 || !Array.isArray(value.items)) throw new Error('sync_change_queue_corrupt');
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

  function enqueue(change) {
    if (!change || typeof change !== 'object' || Array.isArray(change)
      || typeof change.objectId !== 'string' || Buffer.byteLength(change.objectId) > 4096 || !/^[A-Za-z0-9@~._/-]{1,4096}$/u.test(change.objectId)
      || change.objectId.split('/').some(part => !part || part === '.' || part === '..')
      || !TYPES.has(change.objectType)
      || !(change.baseVersion === null || Number.isSafeInteger(change.baseVersion) && change.baseVersion >= 1)
      || typeof change.operationId !== 'string' || !OPERATION_ID.test(change.operationId)
      || !Object.hasOwn(change, 'payload')) throw new TypeError('invalid sync change');
    const items = read();
    const existing = items.find(item => item.operationId === change.operationId);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(change)) throw new Error('sync_operation_id_reused');
      return existing;
    }
    items.push(change);
    write(items);
    return change;
  }

  function pending(limit = 100) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new TypeError('invalid sync queue limit');
    return read().slice(0, limit);
  }

  function acknowledge(operationIds) {
    if (!Array.isArray(operationIds) || operationIds.some(id => typeof id !== 'string')) throw new TypeError('invalid sync acknowledgements');
    const accepted = new Set(operationIds);
    const items = read();
    const remaining = items.filter(item => !accepted.has(item.operationId));
    const removed = items.length - remaining.length;
    if (removed) write(remaining);
    return removed;
  }

  return Object.freeze({ enqueue, pending, acknowledge });
}

module.exports = { createChangeQueue };
