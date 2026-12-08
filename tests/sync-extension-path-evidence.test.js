import { afterEach, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function setup() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'path-evidence-')); roots.push(root);
  const packageRoot = join(root, 'node_modules', 'fixture-gallery'); mkdirSync(packageRoot, { recursive: true });
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'fixture-gallery', version: '1.0.0' }));
  const source = join(packageRoot, 'index.ts');
  const localContext = { dataDir: join(root, 'data'), extensions: { 'fixture-gallery': { packageRoot } }, bindings: {
    'fixture-gallery': { module: 'index.ts', roots: { 'ctx.dataDir': { rootKind: 'deployment-data', absoluteRoot: join(root, 'data') } } },
  } };
  return { root, packageRoot, source, localContext, extension: { name: 'fixture-gallery', version: '1.0.0', packageRoot } };
}

it('resolves literal joins from a proven context binding without executing package code', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const fixture = setup();
  writeFileSync(fixture.source, "import {join} from 'node:path';\nconst root = join(ctx.dataDir, 'gallery');\nthrow new Error('must not run');\n");
  const found = collectPathEvidence({ ...fixture, localContext: fixture.localContext, sourceFiles: [fixture.source] });
  expect(found.paths).toEqual([expect.objectContaining({ rootKind: 'deployment-data', relativeRoot: 'gallery', state: 'unavailable',
    evidence: expect.objectContaining({ file: 'index.ts', line: 2, expression: "join(ctx.dataDir, 'gallery')" }) })]);
  expect(found.unresolved).toEqual([]);
});

it('finds package data roots from installed source without executing it', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const fixture = setup();
  writeFileSync(fixture.source, "import {join} from 'node:path';\nconst root = join(__dirname, 'data');\nthrow new Error('must not run');\n");
  const found = collectPathEvidence({ extension: fixture.extension, localContext: fixture.localContext });
  expect(found.paths).toEqual([expect.objectContaining({ rootKind: 'package', relativeRoot: 'data', evidence: expect.objectContaining({ file: 'index.ts', line: 2 }) })]);
  expect(found.unresolved).toEqual([]);
});

it('resolves CommonJS path helpers as static package evidence', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const fixture = setup();
  writeFileSync(fixture.source, "const path = require('node:path');\nconst root = path.resolve(__dirname, 'saved');\n");
  const found = collectPathEvidence({ extension: fixture.extension, localContext: fixture.localContext });
  expect(found.paths).toEqual([expect.objectContaining({ rootKind: 'package', relativeRoot: 'saved' })]);
  writeFileSync(fixture.source, "const root = require('path').join(__dirname, 'direct');\n");
  expect(collectPathEvidence({ extension: fixture.extension, localContext: fixture.localContext }).paths)
    .toEqual([expect.objectContaining({ rootKind: 'package', relativeRoot: 'direct' })]);
});

it('rejects dynamic, shadowed and escaping paths and reports syntax errors as incomplete', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const fixture = setup();
  writeFileSync(fixture.source, "import {join} from 'node:path';\nconst a = join(ctx.dataDir, chooseDirectory());\nconst b = join(ctx.dataDir, '../outside');\nfunction f(ctx) { const c = join(ctx.dataDir, 'shadowed'); }\n");
  const dynamic = collectPathEvidence({ ...fixture, localContext: fixture.localContext, sourceFiles: [fixture.source] });
  expect(dynamic.paths).toEqual([]);
  expect(dynamic.unresolved.map(item => item.reason)).toEqual(expect.arrayContaining(['dynamic_path', 'path_escape', 'unbound_context']));
  writeFileSync(fixture.source, 'const = ;');
  const invalid = collectPathEvidence({ ...fixture, localContext: fixture.localContext, sourceFiles: [fixture.source] });
  expect(invalid).toMatchObject({ complete: false, unresolved: [expect.objectContaining({ reason: 'syntax_error' })] });
});

it('does not resolve unproven names or nonconstant templates', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const fixture = setup();
  writeFileSync(fixture.source, "import {join} from 'node:path';\nconst root = join(ctx.dataDir, `gallery/${name}`);\nconst other = join(dataDir, 'same-name');\n");
  const result = collectPathEvidence({ ...fixture, localContext: fixture.localContext, sourceFiles: [fixture.source] });
  expect(result.paths).toEqual([]);
  expect(result.unresolved.map(item => item.reason)).toEqual(expect.arrayContaining(['dynamic_path']));
});

it('caps source files and bytes without following dependency trees', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const fixture = setup();
  const files = Array.from({ length: 502 }, (_, index) => {
    const file = join(fixture.packageRoot, `file-${index}.ts`); writeFileSync(file, ''); return file;
  });
  const result = collectPathEvidence({ ...fixture, localContext: fixture.localContext, sourceFiles: files });
  expect(result).toMatchObject({ complete: false, unresolved: [expect.objectContaining({ reason: 'source_file_limit' })] });
});

it('keeps chained roots relative to the original root and resolves source directory paths', () => {
  const { collectPathEvidence } = require('../app/sync/extension-path-evidence.cjs');
  const f = setup(); const nested = join(f.packageRoot, 'src'); mkdirSync(nested);
  const source = join(nested, 'main.ts');
  writeFileSync(source, "import {join} from 'node:path'; const a = join(__dirname, 'data'); const b = join(a, 'images');");
  const found = collectPathEvidence({ ...f, sourceFiles: [source] });
  expect(found.paths.map(item => item.relativeRoot)).toEqual(['src/data', 'src/data/images']);
  writeFileSync(source, 'x'.repeat(2 * 1024 * 1024 + 1));
  expect(collectPathEvidence({ ...f, sourceFiles: undefined })).toMatchObject({ complete: false });
});
