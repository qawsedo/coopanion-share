import { afterEach, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(process.cwd(), 'scratch', 'discovery-')); roots.push(root);
  const packageRoot = join(root, 'packages', 'fixture-gallery');
  const dataDir = join(root, 'data'); const gallery = join(dataDir, 'gallery');
  mkdirSync(packageRoot, { recursive: true }); mkdirSync(gallery, { recursive: true });
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'fixture-gallery', version: '1.0.0' }));
  writeFileSync(join(gallery, 'items.json'), '{"items":[]}');
  return { root, packageRoot, dataDir, gallery, inventory: { extensions: [{ name: 'fixture-gallery', version: '1.0.0', source: 'installed' }] },
    localContext: { dataDir, extensions: { 'fixture-gallery': { packageRoot } },
      bindings: { 'fixture-gallery': { roots: { 'ctx.dataDir': { rootKind: 'deployment-data', absoluteRoot: dataDir } } } } },
    evidence: { paths: [{ rootKind: 'deployment-data', relativeRoot: 'gallery', absoluteRoot: gallery,
      evidence: { kind: 'source', reference: 'index.ts:1' } }], unresolved: [], complete: true } };
}

it('discovers evidence as a review candidate and approves only the current complete scan', () => {
  const { discoverExtensionData } = require('../app/sync/extension-discovery.cjs');
  const f = fixture();
  const before = discoverExtensionData({ ...f, approvedScopes: [], previousIndex: null });
  expect(before[0]).toMatchObject({ extensionName: 'fixture-gallery', coverage: 'needs-review', fileCount: 1, bytes: 12 });
  expect(before[0].scopes[0]).toMatchObject({ state: 'candidate', rootKind: 'deployment-data', relativeRoot: 'gallery', scanComplete: true });
  const approved = { ...before[0].scopes[0], state: 'approved' };
  const after = discoverExtensionData({ ...f, approvedScopes: [approved], previousIndex: null });
  expect(after[0].scopes[0].state).toBe('approved');
  writeFileSync(join(f.gallery, 'new.json'), '{}');
  const changed = discoverExtensionData({ ...f, approvedScopes: [approved], previousIndex: null });
  expect(changed[0].scanDigest).not.toBe(before[0].scanDigest);
  expect(changed[0].scopes[0].scanComplete).toBe(true);
  expect(changed[0].scopes[0].state).toBe('approved');
});

it('discovers package data roots by analyzing source without executing extension code', () => {
  const { discoverExtensionData } = require('../app/sync/extension-discovery.cjs');
  const f = fixture();
  writeFileSync(join(f.packageRoot, 'index.js'), "import {join} from 'node:path';\nconst root = join(__dirname, 'data');\nthrow new Error('must not run');\n");
  const result = discoverExtensionData({ ...f, evidence: null, evidenceByExtension: {} });
  expect(result[0].scopes).toEqual(expect.arrayContaining([expect.objectContaining({ rootKind: 'package', relativeRoot: 'data', state: 'unavailable' })]));
});

it('marks sensitive contents blocked and treats unreadable, missing or linked roots as incomplete', () => {
  const { discoverExtensionData } = require('../app/sync/extension-discovery.cjs');
  const f = fixture();
  writeFileSync(join(f.gallery, 'settings.json'), '{"apiKey":"secret-value"}');
  const blocked = discoverExtensionData({ ...f, approvedScopes: [] });
  expect(blocked[0].scopes[0]).toMatchObject({ state: 'blocked', reason: 'sensitive_content' });
  const missingRoot = join(f.root, 'missing');
  const missing = discoverExtensionData({ ...f, localContext: { ...f.localContext, dataDir: missingRoot },
    evidence: { ...f.evidence, paths: [{ ...f.evidence.paths[0], absoluteRoot: join(missingRoot, 'gallery') }] }, approvedScopes: [] });
  expect(missing[0]).toMatchObject({ coverage: 'unavailable', fileCount: 0 });
  expect(missing[0].scopes[0]).toMatchObject({ state: 'unavailable', scanComplete: false });
  const linkRoot = join(f.root, 'linked');
  try { require('node:fs').symlinkSync(f.gallery, linkRoot, 'junction'); } catch { return; }
  const linked = discoverExtensionData({ ...f, evidence: { paths: [{ ...f.evidence.paths[0], absoluteRoot: linkRoot }], unresolved: [], complete: true }, approvedScopes: [] });
  expect(linked[0].scopes[0]).toMatchObject({ state: 'unavailable', reason: 'root_unavailable', scanComplete: false });
});

it('keeps an over-limit file out of a complete shared scope', () => {
  const { discoverExtensionData } = require('../app/sync/extension-discovery.cjs');
  const f = fixture(); writeFileSync(join(f.gallery, 'large.json'), '');
  truncateSync(join(f.gallery, 'large.json'), require('../app/sync/protocol.cjs').SYNC_V2_LIMITS.maxFileBytes + 1);
  const result = discoverExtensionData({ ...f, approvedScopes: [] });
  expect(result[0].scopes[0]).toMatchObject({ state: 'unavailable', reason: 'file_too_large', scanComplete: false });
  expect(result[0].fileCount).toBe(1);
});

it('retains bundled extensions and prevents incomplete source scans from granting approval', () => {
  const { discoverExtensionData } = require('../app/sync/extension-discovery.cjs');
  const f = fixture(); f.inventory.extensions[0].source = 'bundled';
  f.evidence.complete = false;
  const reports = discoverExtensionData(f);
  expect(reports[0].scopes[0]).toMatchObject({ state: 'unavailable', scanComplete: false, reason: 'source_incomplete' });
});

it('does not bind one extension to an ambiguous root used by multiple extensions', () => {
  const { discoverExtensionData } = require('../app/sync/extension-discovery.cjs');
  const f = fixture();
  f.inventory.extensions.push({ name: 'fixture-other', version: '1.0.0', source: 'installed' });
  f.localContext.extensions['fixture-other'] = { packageRoot: join(f.root, 'packages', 'fixture-other') };
  f.evidence.paths[0].shared = true;
  const result = discoverExtensionData({ ...f, approvedScopes: [] });
  expect(result[0].scopes[0]).toMatchObject({ state: 'candidate', reason: 'shared_root' });
});
