import { afterEach, describe, expect, it } from 'vitest';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createChangeQueue } = require('../app/sync/change-queue.cjs') as {
  createChangeQueue(options: { filePath: string; safeStorage: any }): {
    enqueue(change: Record<string, unknown>): Record<string, unknown>;
    pending(limit?: number): Array<Record<string, unknown>>;
    acknowledge(operationIds: string[]): number;
  };
};
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-change-queue-'));
  roots.push(root);
  const key = randomBytes(32);
  const safeStorage = {
    isEncryptionAvailable: () => true,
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
  const filePath = join(root, 'sync-local', 'changes.bin');
  return { filePath, safeStorage, queue: () => createChangeQueue({ filePath, safeStorage }) };
}

describe('desktop change queue', () => {
  it('recovers ordered unacknowledged changes after restart and removes only acknowledged operations', () => {
    const { queue } = setup();
    const first = { objectId: 'memory/partner', objectType: 'memory', baseVersion: null,
      operationId: 'fixture-queue-0001', payload: { text: 'first' } };
    const second = { ...first, operationId: 'fixture-queue-0002', payload: { text: 'second' } };
    queue().enqueue(first);
    queue().enqueue(second);

    const recovered = queue();
    expect(recovered.pending()).toEqual([first, second]);
    expect(recovered.acknowledge([first.operationId])).toBe(1);
    expect(queue().pending()).toEqual([second]);
  });

  it('treats an exact operation retry as one queue entry and rejects changed content under its id', () => {
    const { queue } = setup();
    const item = { objectId: 'memory/partner', objectType: 'memory', baseVersion: 1,
      operationId: 'fixture-queue-retry', payload: { text: 'same' } };
    queue().enqueue(item);
    queue().enqueue(item);
    expect(queue().pending()).toEqual([item]);
    expect(() => queue().enqueue({ ...item, payload: { text: 'different' } })).toThrow('sync_operation_id_reused');
  });
});
