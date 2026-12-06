import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { redactPreview, formatPreview } = require('../sync-server/content-preview.mjs') as {
  redactPreview(value: unknown): unknown;
  formatPreview(value: unknown, options?: { reveal?: boolean }): { content: unknown; redacted: boolean };
};
const { SyncStore } = require('../sync-server/store.mjs') as {
  SyncStore: new (options: { dataDir: string; encryptionKey: Buffer; ownerEmail: string; ownerPasswordHash: string }) => any;
};

describe('sync content preview', () => {
  it('redacts credential fields and recognized secrets without changing the input', () => {
    const input = {
      nested: { apiKey: 'key-value', refresh_token: 'token-value', password: 'pass-value', ordinary: 'visible' },
      text: 'Authorization: Bearer abc.def; password = "do-not-show"; normal note',
    };
    const original = structuredClone(input);
    expect(redactPreview(input)).toEqual({
      nested: { apiKey: '[REDACTED]', refresh_token: '[REDACTED]', password: '[REDACTED]', ordinary: 'visible' },
      text: 'Authorization: Bearer [REDACTED]; password = [REDACTED]; normal note',
    });
    expect(input).toEqual(original);
  });

  it('returns the original value only when reveal is explicit', () => {
    const value = { secret: 'fixture-secret', ordinary: 'visible' };
    expect(formatPreview(value)).toEqual({ content: { secret: '[REDACTED]', ordinary: 'visible' }, redacted: true });
    expect(formatPreview(value, { reveal: true })).toEqual({ content: value, redacted: false });
  });

  it('records preview and download access as metadata without content', () => {
    const root = mkdtempSync(join(tmpdir(), 'coo-sync-audit-'));
    const store = new SyncStore({ dataDir: join(root, 'store'), encryptionKey: Buffer.alloc(32, 61),
      ownerEmail: 'audit-owner@example.test', ownerPasswordHash: 'fixture-password-hash' });
    try {
      const accountId = store.ownerAccount('audit-owner@example.test').id as string;
      const { device } = store.createDevice('fixture desktop', accountId);
      store.recordAccess({ accountId, deviceId: device.id, objectKind: 'snapshot-entry', objectId: 'revision:/path/file.txt', action: 'preview-reveal' });
      store.recordAccess({ accountId, deviceId: null, objectKind: 'change', objectId: 'change-0001', action: 'download' });
      const rows = store.db.prepare('SELECT account_id AS accountId, device_id AS deviceId, object_kind AS objectKind, object_id AS objectId, action FROM sync_access_audit ORDER BY id').all();
      expect(rows).toEqual([
        { accountId, deviceId: device.id, objectKind: 'snapshot-entry', objectId: 'revision:/path/file.txt', action: 'preview-reveal' },
        { accountId, deviceId: null, objectKind: 'change', objectId: 'change-0001', action: 'download' },
      ]);
      expect(JSON.stringify(rows)).not.toContain('preview text');
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
