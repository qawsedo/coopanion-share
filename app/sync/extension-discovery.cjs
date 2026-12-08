'use strict';
const { createHash } = require('node:crypto');
const { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } = require('node:fs');
const { isAbsolute, join, relative, resolve, sep } = require('node:path');
const { collectPathEvidence } = require('./extension-path-evidence.cjs');

const OMIT = new Set(['.git', 'node_modules', '.cache', 'cache', 'tmp', 'temp', 'logs', 'log', '.pnpm-store']);
const OMIT_FILE = /(?:^|[._-])(?:lock|cache|log|token|secret|credential|key)(?:[._-]|$)/iu;
const MAX_SYNC_FILE_BYTES = 256 * 1024 * 1024;
const SECRET = /(?:"?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|private[_-]?key)"?\s*[:=]\s*)(?:"[^"]{4,}"|'[^']{4,}'|[^\s,}]{8,})/iu;
const sha = value => createHash('sha256').update(value).digest('hex');
const relativeInside = (root, value) => { const part = relative(root, value); return part === '' ? '.'
  : part && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part) ? part.split(sep).join('/') : null; };
const scopeIdFor = (extensionName, rootKind, relativeRoot) => sha(JSON.stringify([extensionName, rootKind, relativeRoot]));

function discoverExtensionData({ inventory, localContext, evidenceByExtension = {}, evidence = null, approvedScopes = [], externalBindings = [], previousIndex = null }) {
  const approved = new Map(approvedScopes.map(scope => [scope.scopeId, scope]));
  const reports = [];
  for (const extension of inventory.extensions ?? []) {
    if (!['installed', 'pending-install'].includes(extension.installedState ?? 'installed')) continue;
    const local = localContext.extensions?.[extension.name];
    const manifestPath = local?.packageRoot ? join(local.packageRoot, 'package.json') : null;
    let manifest = {};
    try { if (manifestPath) manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/u, '')); }
    catch { /* package metadata already supplies the installed extension identity */ }
    const extensionEvidence = evidenceByExtension[extension.name] ?? evidence ?? collectPathEvidence({ extension: { ...extension, packageRoot: local?.packageRoot }, localContext });
    const candidates = [];
    for (const binding of externalBindings.filter(item => item.extensionName === extension.name)) {
      candidates.push({ rootKind: 'confirmed-external', relativeRoot: sha(resolve(binding.absoluteRoot)), absoluteRoot: binding.absoluteRoot,
        evidence: [{ kind: 'directory-selection', reference: 'local' }] });
    }
    for (const relativeRoot of manifest.coopanion?.sharedData ?? manifest.coopanion?.sharedPaths ?? []) {
      const root = resolve(local?.packageRoot ?? '', relativeRoot);
      if (relativeInside(resolve(local?.packageRoot ?? ''), root) !== null) candidates.push({ rootKind: 'package', relativeRoot, absoluteRoot: root,
        evidence: [{ kind: 'manifest', reference: 'package.json' }], declared: true });
    }
    for (const item of extensionEvidence.paths ?? []) if (['package', 'deployment-data'].includes(item.rootKind)
      && typeof item.relativeRoot === 'string' && typeof item.absoluteRoot === 'string') {
      candidates.push({ rootKind: item.rootKind, relativeRoot: item.relativeRoot || '.', absoluteRoot: item.absoluteRoot,
        evidence: [{ kind: 'source', reference: `${item.evidence?.file ?? ''}:${item.evidence?.line ?? 1}` }], shared: item.shared === true });
    }
    const counts = new Map();
    for (const scope of candidates) counts.set(resolve(scope.absoluteRoot), (counts.get(resolve(scope.absoluteRoot)) ?? 0) + 1);
    const scopes = [];
    let fileCount = 0, bytes = 0;
    for (const candidate of candidates) {
      const absoluteRoot = resolve(candidate.absoluteRoot);
      const scopeId = scopeIdFor(extension.name, candidate.rootKind, candidate.relativeRoot);
      const prior = approved.get(scopeId);
      const scopeProof = sha(JSON.stringify([extension.name, extension.version, candidate.rootKind, candidate.relativeRoot, candidate.evidence]));
      const scope = { protocolVersion: 2, scopeId, extensionName: extension.name, extensionVersion: extension.version,
        rootKind: candidate.rootKind, relativeRoot: candidate.relativeRoot, absoluteRoot,
        evidence: candidate.evidence, scopeProof, state: 'candidate', reason: extensionEvidence.complete === false ? 'source_incomplete' : null,
        scanComplete: extensionEvidence.complete !== false, files: [] };
      if (counts.get(absoluteRoot) > 1 || candidate.shared) scope.reason = 'shared_root';
      let rootStat;
      try {
        rootStat = lstatSync(absoluteRoot);
        const realRoot = realpathSync(absoluteRoot);
        if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || relativeInside(absoluteRoot, realRoot) === null) throw new Error('root_unavailable');
      } catch { scope.state = 'unavailable'; scope.reason = 'root_unavailable'; scope.scanComplete = false; scopes.push(scope); continue; }
      const walk = (directory, base = absoluteRoot) => {
        let entries;
        try { entries = readdirSync(directory, { withFileTypes: true }); }
        catch { scope.scanComplete = false; scope.reason = 'directory_unreadable'; return; }
        for (const entry of entries) {
          if (OMIT.has(entry.name)) continue;
          const full = join(directory, entry.name), path = relative(base, full).split(sep).join('/');
          let stat;
          try { stat = lstatSync(full); } catch { scope.scanComplete = false; scope.reason = 'entry_unavailable'; continue; }
          if (stat.isSymbolicLink()) { scope.scanComplete = false; scope.reason = 'symlink_unavailable'; continue; }
          if (stat.isDirectory()) { walk(full, base); continue; }
          if (!stat.isFile() || OMIT_FILE.test(entry.name)) continue;
          if (scope.files.length >= 10000 || stat.size > MAX_SYNC_FILE_BYTES || bytes + stat.size > 512 * 1024 * 1024) {
            scope.scanComplete = false; scope.reason = stat.size > MAX_SYNC_FILE_BYTES ? 'file_too_large' : 'scan_limit'; continue;
          }
          let content;
          try { content = readFileSync(full); } catch { scope.scanComplete = false; scope.reason = 'file_unreadable'; continue; }
          let after;
          try { after = lstatSync(full); if (after.isSymbolicLink() || relativeInside(absoluteRoot, realpathSync(full)) === null) throw new Error(); }
          catch { scope.scanComplete = false; scope.reason = 'entry_unavailable'; continue; }
          if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || content.length !== stat.size) {
            scope.scanComplete = false; scope.reason = 'file_changed'; continue;
          }
          const digest = sha(content); const file = { path, size: content.length, mtime: stat.mtimeMs, sha256: digest };
          scope.files.push(file); bytes += content.length;
          if (!content.includes(0) && SECRET.test(content.toString('utf8'))) { scope.state = 'blocked'; scope.reason = 'sensitive_content'; }
        }
      };
      walk(absoluteRoot);
      scope.files.sort((a, b) => a.path.localeCompare(b.path));
      fileCount += scope.files.length;
      scope.scanDigest = sha(JSON.stringify({ extension: extension.name, version: extension.version,
        rootKind: scope.rootKind, relativeRoot: scope.relativeRoot, evidence: scope.evidence, files: scope.files }));
      if (scope.state !== 'blocked') {
        if (!scope.scanComplete) scope.state = 'unavailable';
        else if (prior?.state === 'approved' && prior.scopeProof === scope.scopeProof) scope.state = 'approved';
        else if (prior?.state === 'approved') scope.reason = 'discovery_changed';
      }
      scopes.push(scope);
    }
    const scanDigest = sha(JSON.stringify({ name: extension.name, version: extension.version, evidence: extensionEvidence, scopes: scopes.map(({ absoluteRoot: root, files, ...scope }) => scope) }));
    const unavailable = scopes.some(scope => !scope.scanComplete || scope.state === 'unavailable');
    reports.push({ extensionName: extension.name, scanDigest, coverage: unavailable ? 'unavailable'
      : scopes.some(scope => scope.state === 'candidate' || scope.state === 'blocked') ? 'needs-review'
        : scopes.length ? 'discovered' : 'needs-review', inspectedRoots: scopes.map(scope => `${scope.rootKind}:${scope.relativeRoot}`),
      excluded: [], fileCount, bytes, scopes, unresolved: extensionEvidence.unresolved ?? [] });
  }
  return reports;
}
const hasSensitiveContent = content => !content.includes(0) && SECRET.test(content.toString('utf8'));
module.exports = { discoverExtensionData, scopeIdFor, hasSensitiveContent };
