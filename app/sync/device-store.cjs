const { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { randomUUID } = require('node:crypto');

function createDeviceStore({ filePath, safeStorage }) {
  function requireEncryption() {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('sync_encryption_unavailable');
  }

  return Object.freeze({
    read() {
      if (!existsSync(filePath)) return null;
      requireEncryption();
      return JSON.parse(safeStorage.decryptString(readFileSync(filePath)));
    },

    write(value) {
      requireEncryption();
      mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
      const pending = join(dirname(filePath), `.pending-${randomUUID()}`);
      const descriptor = openSync(pending, 'wx', 0o600);
      try {
        writeFileSync(descriptor, safeStorage.encryptString(JSON.stringify(value)));
        fsyncSync(descriptor);
      } catch (error) {
        closeSync(descriptor);
        rmSync(pending, { force: true });
        throw error;
      }
      closeSync(descriptor);
      try { renameSync(pending, filePath); }
      catch (error) { rmSync(pending, { force: true }); throw error; }
    },

    clear() { if (existsSync(filePath)) unlinkSync(filePath); },
  });
}

module.exports = { createDeviceStore };
