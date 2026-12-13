import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isWindowsX64Pe, verifyArtifact } from './verify-sync-download.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const tag = process.env.RELEASE_TAG ?? '';
const commit = process.env.RELEASE_COMMIT ?? '';
if (!/^v\d+\.\d+\.\d+-share\.\d+$/u.test(tag)) throw new Error('release tag must use the share prerelease format');
if (!/^[0-9a-f]{40}$/iu.test(commit)) throw new Error('release commit is missing');
const version = tag.slice(1);
const installer = join(root, 'dist', `Coopanion-Setup-${version}.exe`);
const manifest = JSON.parse(readFileSync(join(root, 'sync-server', 'downloads', 'manifest.json'), 'utf8'));
const result = verifyArtifact(installer, manifest);
if (result.version !== version || manifest.buildCommit !== commit) throw new Error('release tag, manifest and source commit differ');
const executable = readFileSync(join(root, 'dist', 'win-unpacked', 'Coopanion.exe'));
if (!isWindowsX64Pe(executable)) throw new Error('packed application is not Windows x64');
const shippedModules = join(root, 'dist', 'win-unpacked', 'resources', 'app', 'node_modules');
for (const [name, files] of [
  ['cortico-world-meme-manager', ['src/index.ts', 'dist/webui.js', 'dist/webui.css']],
  ['cortico-world-screen-watch', ['src/index.ts', 'host/watch-screens.ps1', 'host/contact-sheet.ps1', 'dist/webui.js', 'dist/webui.css']],
]) {
  const pkg = JSON.parse(readFileSync(join(shippedModules, name, 'package.json'), 'utf8'));
  if (pkg.name !== name) throw new Error(`bundled World package mismatch: ${name}`);
  for (const file of files) {
    if (statSync(join(shippedModules, name, file)).size === 0) throw new Error(`bundled World file is empty: ${name}/${file}`);
  }
}
const updateInfo = readFileSync(join(root, 'dist', 'share.yml'), 'utf8');
const metadataVersion = updateInfo.split(/\r?\n/u).find(line => line.startsWith('version:'))?.slice('version:'.length).trim();
const metadataSha512 = updateInfo.split(/\r?\n/u).find(line => line.startsWith('sha512:'))?.slice('sha512:'.length).trim();
const installerSha512 = createHash('sha512').update(readFileSync(installer)).digest('base64');
if (metadataVersion !== version
  || !updateInfo.includes(`Coopanion-Setup-${version}.exe`)
  || metadataSha512 !== installerSha512) throw new Error('electron-updater metadata does not match the release');
const blockmap = join(root, 'dist', `Coopanion-Setup-${version}.exe.blockmap`);
if (statSync(blockmap).size === 0) throw new Error('installer blockmap is empty');
process.stdout.write(`${JSON.stringify({ ...result, buildCommit: commit })}\n`);
