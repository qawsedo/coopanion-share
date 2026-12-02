import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRemotePermissions } = require('../app/sync/remote-permissions.cjs');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('desktop remote permissions', () => {
  it('denies by default and isolates grants per capability', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-remote-permissions-')); roots.push(root);
    const permissions = createRemotePermissions({ filePath: join(root, 'remote-permissions.json') });
    expect(permissions.check('screen', Date.now())).toBe(false);
    permissions.grant('screen', { mode: 'timed', minutes: 10 }, Date.parse('2026-12-01T09:00:00Z'));
    expect(permissions.check('screen', Date.parse('2026-12-01T09:05:00Z'))).toBe(true);
    expect(permissions.check('input', Date.parse('2026-12-01T09:05:00Z'))).toBe(false);
    expect(permissions.check('screen', Date.parse('2026-12-01T09:11:00Z'))).toBe(false);
  });

  it('requires explicit second confirmation for permanent trust and supports revoke/one-shot', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-remote-permissions-')); roots.push(root);
    const permissions = createRemotePermissions({ filePath: join(root, 'remote-permissions.json') });
    expect(() => permissions.grant('camera', { mode: 'permanent', confirm: false })).toThrow(/confirm/iu);
    permissions.grant('camera', { mode: 'permanent', confirm: true });
    expect(permissions.check('camera')).toBe(true);
    permissions.revoke('camera');
    expect(permissions.check('camera')).toBe(false);
    permissions.grant('microphone', { mode: 'once' });
    expect(permissions.consume('microphone')).toBe(true);
    expect(permissions.consume('microphone')).toBe(false);
  });
});
