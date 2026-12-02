import { afterEach, expect, it } from 'vitest';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDeviceStore } = require('../app/sync/device-store.cjs') as {
  createDeviceStore(options: { filePath: string; safeStorage: { isEncryptionAvailable(): boolean; encryptString(value: string): Buffer; decryptString(value: Buffer): string } }): {
    read(): Record<string, unknown> | null;
    write(value: Record<string, unknown>): void;
    clear(): void;
  };
};
const { createOfflineSnapshot } = require('../app/sync/offline-snapshot.cjs') as {
  createOfflineSnapshot(options: { sourceDir: string; stopped: boolean }): { entries: Array<{ path: string }>; excluded: Array<{ path: string }> };
};

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function setup(available = true) {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-device-store-'));
  roots.push(root);
  const key = randomBytes(32);
  const safeStorage = {
    isEncryptionAvailable: () => available,
    encryptString(value: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    },
    decryptString(value: Buffer) {
      const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
  return { filePath: join(root, 'sync-local', 'connection.bin'), safeStorage,
    store: createDeviceStore({ filePath: join(root, 'sync-local', 'connection.bin'), safeStorage }) };
}

it('stores device credentials encrypted and reads them after reopening', () => {
  const { filePath, store, safeStorage } = setup();
  const value = { serverUrl: 'https://sync.example', deviceId: 'fixture-device', token: 'fixture-device-secret-token' };
  store.write(value);
  const onDisk = readFileSync(filePath);
  expect(onDisk.includes(Buffer.from(value.token))).toBe(false);
  expect(createDeviceStore({ filePath, safeStorage }).read()).toEqual(value);
});

it('refuses to persist credentials when OS encryption is unavailable', () => {
  const { filePath, store } = setup(false);
  expect(() => store.write({ token: 'fixture-device-secret-token' })).toThrow('sync_encryption_unavailable');
  expect(store.read()).toBeNull();
  expect(() => readFileSync(filePath)).toThrow();
});

it('deletes an enrolled device record when disconnected', () => {
  const { filePath, store } = setup();
  store.write({ deviceId: 'fixture-device', token: 'fixture-device-secret-token' });
  store.clear();
  expect(store.read()).toBeNull();
  expect(() => readFileSync(filePath)).toThrow();
});

it('keeps a local device credential out of portable snapshots', () => {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-sync-local-credential-'));
  roots.push(root);
  mkdirSync(join(root, 'sync-local'));
  writeFileSync(join(root, 'sync-local', 'connection.bin'), 'encrypted device credential');
  const snapshot = createOfflineSnapshot({ sourceDir: root, stopped: true });
  expect(snapshot.entries.some(entry => entry.path.startsWith('sync-local/'))).toBe(false);
  expect(snapshot.excluded.some(entry => entry.path === 'sync-local')).toBe(true);
});
