import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const ARCHIVE_NAME = /^Coopanion-Setup-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.exe$/u;

export function verifyManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || manifest.arch !== 'x64') throw new Error('Windows x64 manifest required');
  if (typeof manifest.version !== 'string' || !VERSION.test(manifest.version)) throw new Error('invalid release version');
  if (typeof manifest.fileName !== 'string' || manifest.fileName !== `Coopanion-Setup-${manifest.version}.exe` || !ARCHIVE_NAME.test(manifest.fileName)) throw new Error('invalid x64 installer name');
  if (!Number.isSafeInteger(manifest.bytes) || manifest.bytes <= 0) throw new Error('installer is empty');
  if (typeof manifest.sha256 !== 'string' || !SHA256.test(manifest.sha256)) throw new Error('invalid installer digest');
  if (typeof manifest.buildCommit !== 'string' || !/^[0-9a-f]{7,64}$/iu.test(manifest.buildCommit)) throw new Error('invalid build commit');
  if (typeof manifest.createdAt !== 'string' || !Number.isFinite(Date.parse(manifest.createdAt))) throw new Error('invalid build timestamp');
  return true;
}

export function verifyArtifact(filePath, manifest) {
  verifyManifest(manifest);
  if (basename(filePath) !== manifest.fileName) throw new Error('installer name mismatch');
  const stat = statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) throw new Error('installer is empty');
  if (stat.size !== manifest.bytes) throw new Error('installer byte count mismatch');
  const bytes = readFileSync(filePath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== manifest.sha256) throw new Error('installer digest mismatch');
  return { valid: true, bytes: stat.size, sha256, fileName: manifest.fileName, version: manifest.version, arch: manifest.arch };
}

export function isWindowsX64Pe(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') return false;
  const peOffset = bytes.readUInt32LE(0x3c);
  return peOffset <= bytes.length - 26
    && bytes.toString('ascii', peOffset, peOffset + 4) === 'PE\0\0'
    && bytes.readUInt16LE(peOffset + 4) === 0x8664
    && bytes.readUInt16LE(peOffset + 24) === 0x20b;
}

if (process.argv[1] && process.argv[1].endsWith('verify-sync-download.mjs')) {
  const [filePath, manifestPath] = process.argv.slice(2);
  if (!filePath || !manifestPath) throw new Error('usage: node verify-sync-download.mjs <installer> <manifest>');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  process.stdout.write(`${JSON.stringify(verifyArtifact(filePath, manifest))}\n`);
}
