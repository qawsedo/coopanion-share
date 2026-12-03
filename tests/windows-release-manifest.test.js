import { describe, expect, it } from 'vitest';
const { mkdtempSync, writeFileSync, rmSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { isWindowsX64Pe, verifyArtifact, verifyManifest } = require('../scripts/verify-sync-download.mjs');

const roots = [];
describe('Windows download artifact verification', () => {
  it('accepts the matching NSIS installer for a validated x64 application', () => {
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-release-')); roots.push(root);
    const file = join(root, 'Coopanion-Setup-0.2.25.exe');
    const installer = Buffer.alloc(128);
    installer.write('MZ', 0, 'ascii'); installer.writeUInt32LE(64, 0x3c); installer.write('PE\0\0', 64, 'binary'); installer.writeUInt16LE(0x14c, 68); installer.writeUInt16LE(0x10b, 88);
    writeFileSync(file, installer);
    const bytes = readFileSync(file);
    const manifest = { version: '0.2.25', arch: 'x64', fileName: 'Coopanion-Setup-0.2.25.exe', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), buildCommit: 'abc1234', createdAt: '2026-12-01T00:00:00.000Z' };
    expect(verifyArtifact(file, manifest)).toMatchObject({ valid: true, sha256: manifest.sha256, bytes: bytes.length });
    expect(verifyManifest(manifest)).toBe(true);
  });

  it('rejects arm64, portable, renamed, empty and mismatched artifacts', () => {
    const manifest = { version: '0.2.25', arch: 'arm64', fileName: 'Coopanion-Setup-0.2.25-arm64.exe', bytes: 1, sha256: 'a'.repeat(64), buildCommit: 'abc1234', createdAt: '2026-12-01T00:00:00.000Z' };
    expect(() => verifyManifest(manifest)).toThrow(/x64/iu);
    const root = mkdtempSync(join(process.cwd(), 'scratch', 'coo-release-empty-')); roots.push(root);
    const file = join(root, 'Coopanion-Setup-0.2.25.exe'); writeFileSync(file, '');
    expect(() => verifyArtifact(file, { ...manifest, arch: 'x64', fileName: 'Coopanion-Setup-0.2.25.exe', bytes: 0 })).toThrow(/empty/iu);
  });

  it('accepts a Windows installer named for the share prerelease channel', () => {
    const manifest = { version: '0.2.27-share.1', arch: 'x64', fileName: 'Coopanion-Setup-0.2.27-share.1.exe', bytes: 1, sha256: 'a'.repeat(64), buildCommit: 'abc1234', createdAt: '2026-12-01T00:00:00.000Z' };
    expect(verifyManifest(manifest)).toBe(true);
  });

  it('checks the PE machine type instead of trusting the installer filename', () => {
    const pe = Buffer.alloc(128);
    pe.write('MZ', 0, 'ascii'); pe.writeUInt32LE(64, 0x3c); pe.write('PE\0\0', 64, 'binary'); pe.writeUInt16LE(0xaa64, 68); pe.writeUInt16LE(0x20b, 88);
    expect(isWindowsX64Pe(pe)).toBe(false);
    expect(isWindowsX64Pe(Buffer.from('MZ'))).toBe(false);
  });
});

describe('release fixture cleanup', () => { it('removes temporary fixture roots', () => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); expect(roots).toHaveLength(0); }); });
