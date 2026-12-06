import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const packageDir = fileURLToPath(new URL('../', import.meta.url));

export async function buildWebUi(outDir = join(packageDir, 'dist')) {
  await mkdir(outDir, { recursive: true });
  const js = resolve(outDir, 'webui.js');
  const css = resolve(outDir, 'webui.css');
  await build({
    entryPoints: [join(packageDir, 'src/webui/client.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    outfile: js,
    minify: true,
  });
  await copyFile(join(packageDir, 'webui.css'), css);
  return { js, css };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await buildWebUi();
