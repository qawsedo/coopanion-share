import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isWindowsX64Pe } from './verify-sync-download.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const expectedName = `Coopanion-Setup-${version}.exe`;
const source = resolve(process.argv[2] ?? join(ROOT, 'dist', expectedName));
const destination = resolve(process.argv[3] ?? join(ROOT, 'sync-server', 'downloads'));
if (basename(source) !== expectedName) throw new Error(`expected ${expectedName}, received ${basename(source)}`);
const fileBytes = readFileSync(source);
if (!statSync(source).size || !fileBytes.length) throw new Error('installer is empty');
const payloadPath = resolve(process.env.COOPANION_WINDOWS_PAYLOAD ?? join(ROOT, 'dist', 'win-unpacked', 'Coopanion.exe'));
if (!isWindowsX64Pe(readFileSync(payloadPath))) throw new Error('Windows x64 application payload required');
const buildCommit = process.env.COOPANION_BUILD_COMMIT ?? (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { throw new Error('build commit unavailable'); } })();
if (!/^[0-9a-f]{7,64}$/iu.test(buildCommit)) throw new Error('invalid build commit');

mkdirSync(destination, { recursive: true });
const target = join(destination, expectedName);
const manifest = {
  version,
  arch: 'x64',
  fileName: expectedName,
  bytes: fileBytes.length,
  sha256: createHash('sha256').update(fileBytes).digest('hex'),
  buildCommit,
  createdAt: new Date().toISOString(),
};
const publishFileAtomically = (targetPath, content, mode) => {
  const stagedPath = `${targetPath}.${process.pid}.tmp`;
  const previousPath = `${targetPath}.${process.pid}.previous`;
  writeFileSync(stagedPath, content, mode === undefined ? undefined : { mode });
  let movedPrevious = false;
  try {
    try { renameSync(targetPath, previousPath); movedPrevious = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    renameSync(stagedPath, targetPath);
    if (movedPrevious) rmSync(previousPath, { force: true });
  } catch (error) {
    rmSync(targetPath, { force: true });
    if (movedPrevious) renameSync(previousPath, targetPath);
    throw error;
  } finally {
    rmSync(stagedPath, { force: true });
  }
};
publishFileAtomically(target, fileBytes);
const manifestPath = join(destination, 'manifest.json');
publishFileAtomically(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 0o644);
process.stdout.write(`${target}\n${manifest.sha256}\n`);
