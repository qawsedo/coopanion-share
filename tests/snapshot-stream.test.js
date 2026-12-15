import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import snapshots from '../app/sync/offline-snapshot.cjs';
import streamFormat from '../app/sync/snapshot-stream.cjs';

const { writeStreamSnapshot, readSnapshot, restoreOfflineSnapshot } = snapshots;

describe('stream snapshot format', () => {
  const roots = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

  function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-snapshot-'));
    roots.push(root);
    const sourceDir = path.join(root, 'source');
    const targetDir = path.join(root, 'restored');
    const archiveFile = path.join(root, 'snapshot.coo');
    fs.mkdirSync(sourceDir);
    fs.mkdirSync(path.join(sourceDir, 'home'));
    fs.writeFileSync(path.join(sourceDir, 'home', 'empty'), '');
    fs.writeFileSync(path.join(sourceDir, 'home', 'data.bin'), Buffer.from([0, 1, 2, 255]));
    return { sourceDir, targetDir, archiveFile };
  }

  it('stores file bytes outside the manifest and restores empty and binary files', async () => {
    const value = fixture();
    const report = await writeStreamSnapshot({ sourceDir: value.sourceDir, archiveFile: value.archiveFile, stopped: true });
    const manifest = readSnapshot(value.archiveFile);

    expect(manifest.version).toBe(3);
    expect(manifest.entries.find(entry => entry.path === 'home/data.bin')).not.toHaveProperty('content');
    expect(report.totalBytes).toBe(4);
    expect(restoreOfflineSnapshot({ archiveFile: value.archiveFile, targetDir: value.targetDir }).totalBytes).toBe(4);
    expect(fs.readFileSync(path.join(value.targetDir, 'home', 'data.bin'))).toEqual(Buffer.from([0, 1, 2, 255]));
    expect(fs.readFileSync(path.join(value.targetDir, 'home', 'empty'))).toEqual(Buffer.alloc(0));
  });

  it('rejects payload bytes that do not match the manifest hashes', async () => {
    const value = fixture();
    await writeStreamSnapshot({ sourceDir: value.sourceDir, archiveFile: value.archiveFile, stopped: true });
    const descriptor = fs.openSync(value.archiveFile, 'r+');
    try {
      const byte = Buffer.from([7]);
      fs.writeSync(descriptor, byte, 0, 1, fs.fstatSync(descriptor).size - 1);
    } finally { fs.closeSync(descriptor); }

    expect(() => readSnapshot(value.archiveFile)).toThrow('snapshot_integrity_failed');
  });

  it('validates metadata for snapshots larger than the former aggregate limit', () => {
    const bytes = 513 * 1024 * 1024;
    const manifest = {
      version: 3,
      inventoryVersion: 1,
      entries: [
        { path: 'home', kind: 'directory', category: 'configuration', recovery: 'byte-copy' },
        { path: 'home/providers', kind: 'directory', category: 'configuration', recovery: 'byte-copy' },
        { path: 'home/providers/data.bin', kind: 'file', bytes, sha256: 'a'.repeat(64), offset: 0,
          category: 'configuration', recovery: 'byte-copy' },
      ],
      excluded: [],
      limitations: [],
      dataBytes: bytes,
    };

    expect(streamFormat.validateSnapshotManifestMetadata(manifest).dataBytes).toBe(bytes);
  });

  it('binds embedded deployment configuration to its binary file hash', () => {
    const manifest = {
      version: 3,
      inventoryVersion: 1,
      entries: [
        { path: 'home', kind: 'directory', category: 'configuration', recovery: 'byte-copy' },
        { path: 'home/providers', kind: 'directory', category: 'configuration', recovery: 'byte-copy' },
        { path: 'home/providers/config.json', kind: 'file', bytes: 1, sha256: 'b'.repeat(64), offset: 0,
          content: Buffer.from('a').toString('base64'), category: 'configuration', recovery: 'byte-copy' },
      ],
      excluded: [],
      limitations: [],
      dataBytes: 1,
    };

    expect(() => streamFormat.validateSnapshotManifestMetadata(manifest)).toThrow('snapshot_integrity_failed');
  });

  it('writes and restores a file larger than the former per-file limit', async () => {
    const value = fixture();
    const largeFile = path.join(value.sourceDir, 'home', 'large.bin');
    const descriptor = fs.openSync(largeFile, 'wx', 0o600);
    fs.ftruncateSync(descriptor, 33 * 1024 * 1024);
    fs.closeSync(descriptor);

    await writeStreamSnapshot({ sourceDir: value.sourceDir, archiveFile: value.archiveFile, stopped: true });
    const manifest = readSnapshot(value.archiveFile);
    restoreOfflineSnapshot({ archiveFile: value.archiveFile, targetDir: value.targetDir });

    expect(manifest.entries.find(entry => entry.path === 'home/large.bin').bytes).toBe(33 * 1024 * 1024);
    expect(fs.statSync(path.join(value.targetDir, 'home', 'large.bin')).size).toBe(33 * 1024 * 1024);
  });
});
