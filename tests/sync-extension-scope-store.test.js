import { it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
const require = createRequire(import.meta.url);
const key = randomBytes(32);
const safeStorage = { isEncryptionAvailable: () => true,
  encryptString(s) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([iv, c.update(s), c.final(), c.getAuthTag()]); },
  decryptString(b) { const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString(); } };

it('stores candidate scans encrypted and rejects approval when the scan changed', () => {
  const { createExtensionScopeStore } = require('../app/sync/extension-scope-store.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'scope-store-')); const filePath = join(root, 'scopes.bin');
  try {
    const store = createExtensionScopeStore({ filePath, safeStorage });
    const report = [{ extensionName: 'fixture-gallery', scanDigest: 'a'.repeat(64), scopes: [
      { scopeId: 'a'.repeat(64), scopeProof: 'd'.repeat(64), scanDigest: 'c'.repeat(64), state: 'candidate', rootKind: 'confirmed-external', relativeRoot: '.', absoluteRoot: join(root, 'external') },
    ] }];
    store.remember(report);
    expect(readFileSync(filePath).includes(Buffer.from('external'))).toBe(false);
    expect(() => store.approve({ scopeId: 'a'.repeat(64), scanDigest: 'b'.repeat(64) })).toThrow('discovery_changed');
    expect(store.approve({ scopeId: 'a'.repeat(64), scanDigest: 'a'.repeat(64) })).toMatchObject({ state: 'approved' });
    store.bindExternal({ extensionName: 'fixture-gallery', absoluteRoot: join(root, 'external') });
    expect(store.read()).toMatchObject({ bindings: [{ extensionName: 'fixture-gallery', absoluteRoot: join(root, 'external') }] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('retains approvals when synchronized files change and marks revoked scopes unavailable', () => {
  const { createExtensionScopeStore } = require('../app/sync/extension-scope-store.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'scope-store-'));
  try {
    const store = createExtensionScopeStore({ filePath: join(root, 'state.bin'), safeStorage });
    const scopeId = 'a'.repeat(64);
    const scope = { scopeId, scopeProof: 'c'.repeat(64), scanDigest: 'b'.repeat(64), state: 'candidate', scanComplete: true, rootKind: 'deployment-data', absoluteRoot: join(root, 'data') };
    store.remember([{ extensionName: 'fixture-gallery', scanDigest: 'a'.repeat(64), scopes: [scope] }]);
    store.approve({ scopeId, scanDigest: 'a'.repeat(64) });
    store.remember([{ extensionName: 'fixture-gallery', scanDigest: 'd'.repeat(64), scopes: [{ ...scope, scanDigest: 'e'.repeat(64) }] }]);
    expect(store.read().scopes[0]).toMatchObject({ state: 'approved', scanDigest: 'e'.repeat(64) });
    expect(store.markUnavailable(scopeId, 'root_missing')).toMatchObject({ state: 'unavailable', reason: 'root_missing' });
    expect(store.read().scopes).toEqual([expect.objectContaining({ scopeId, state: 'unavailable' })]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('disables a previously approved scope when static discovery no longer finds it', () => {
  const { createExtensionScopeStore } = require('../app/sync/extension-scope-store.cjs');
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'scope-store-'));
  try {
    const store = createExtensionScopeStore({ filePath: join(root, 'state.bin'), safeStorage }); const scopeId = 'a'.repeat(64);
    const scope = { scopeId, scopeProof: 'c'.repeat(64), scanDigest: 'b'.repeat(64), state: 'candidate', rootKind: 'deployment-data', absoluteRoot: join(root, 'data') };
    store.remember([{ extensionName: 'fixture-gallery', scanDigest: 'a'.repeat(64), scopes: [scope] }]); store.approve({ scopeId, scanDigest: 'a'.repeat(64) });
    store.remember([{ extensionName: 'fixture-gallery', scanDigest: 'd'.repeat(64), scopes: [] }]);
    expect(store.read().scopes[0]).toMatchObject({ state: 'unavailable', reason: 'scope_no_longer_discovered', scanComplete: false });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
