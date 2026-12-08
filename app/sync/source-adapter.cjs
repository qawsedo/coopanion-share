const { createHash } = require('node:crypto');
const { appendFileSync, closeSync, existsSync, openSync, readSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } = require('node:fs');
const { join, relative, resolve, sep } = require('node:path');
const { classifyExtensionPath, sharedExtensionObjectId, parseSharedExtensionObjectId } = require('./extension-policy.cjs');
const { hasSensitiveContent } = require('./extension-discovery.cjs');

const SHARED_COMPANION_KEYS = ['language', 'contextRing'];
const RUN_ID = /^r-[A-Za-z0-9-]{1,100}$/u;

function memoryObjectPath(relative) {
  return relative.split(/[\\/]/u).map(part => `p${Buffer.from(part).toString('hex')}`).join('/');
}

function assertRegularTree(root, path) {
  const relative = path.slice(root.length + 1);
  let current = root;
  for (const part of relative.split(sep)) {
    current = join(current, part);
    if (!existsSync(current)) continue;
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error('invalid_sync_memory_path');
  }
}

function createSyncSourceAdapter({ homeDir, deploymentName = 'companion', extensionsDir = null, extensionScopes = () => [], fileTransfer = null, extensionApply = null, extensionAdapters = null }) {
  const deploymentDir = resolve(homeDir, deploymentName);
  const workspaceDir = join(deploymentDir, 'workspace');
  const runsDir = join(deploymentDir, 'data', 'runs');
  const configFile = join(deploymentDir, 'config.json');
  let availableExtensionRoots = [];

  function normalizedRelative(value) {
    if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/u.test(value)) throw new Error('invalid_extension_data_path');
    const parts = value.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || /[\0]/u.test(part))) throw new Error('invalid_extension_data_path');
    return parts.join('/');
  }

  function extensionName(name) {
    if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)) throw new Error('invalid_extension_name');
    return name;
  }

  function declaredPaths(name, directory) {
    const manifestFile = join(directory, 'package.json');
    if (!existsSync(manifestFile) || lstatSync(manifestFile).isSymbolicLink()) return [];
    let manifest;
    try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); } catch { throw new Error('invalid_extension_manifest'); }
    if (manifest?.name !== name) throw new Error('extension_identity_mismatch');
    const values = manifest?.coopanion?.sharedData ?? manifest?.coopanion?.sharedPaths ?? [];
    if (!Array.isArray(values)) throw new Error('invalid_extension_shared_data');
    return values.map(value => {
      const path = normalizedRelative(value);
      if (classifyExtensionPath(`${name}/${path}`) !== 'shared') throw new Error('private_extension_path_cannot_be_shared');
      return path;
    });
  }

  function extensionDirectories(root = extensionsDir, prefix = '') {
    if (!root || !existsSync(root)) return [];
    const packageRoot = !prefix && existsSync(join(root, 'node_modules')) ? join(root, 'node_modules') : root;
    const result = [];
    for (const entry of readdirSync(packageRoot).sort()) {
      const file = join(packageRoot, entry);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) continue;
      const relative = prefix ? `${prefix}/${entry}` : entry;
      if (stat.isDirectory()) {
        if (existsSync(join(file, 'package.json'))) result.push({ name: relative, directory: file });
        else if (entry.startsWith('@')) result.push(...extensionDirectories(file, relative));
      }
    }
    return result;
  }

  function scanExtensionData(legacyOnly = false) {
    const result = [];
    const availableRoots = [];
    const scopeByExtension = new Map();
    for (const scope of extensionScopes()) if (scope.state === 'approved' && existsSync(scope.absoluteRoot)) {
      const list = scopeByExtension.get(scope.extensionName) ?? []; list.push(scope); scopeByExtension.set(scope.extensionName, list);
    }
    for (const { name: rawName, directory } of extensionDirectories()) {
      const name = extensionName(rawName);
      const paths = declaredPaths(name, directory);
      for (const declared of paths) {
        const root = join(directory, ...declared.split('/'));
        if (legacyOnly && (scopeByExtension.get(name) ?? []).some(scope => resolve(scope.absoluteRoot) === resolve(root))) continue;
        if (!existsSync(root)) continue;
        let complete = true;
        const walk = (file, relative) => {
          const stat = lstatSync(file);
          if (stat.isSymbolicLink()) throw new Error('invalid_extension_data_path');
          if (stat.isDirectory()) {
            for (const entry of readdirSync(file).sort()) walk(join(file, entry), `${relative}/${entry}`);
          } else if (stat.isFile()) {
            const path = normalizedRelative(relative);
            const objectId = sharedExtensionObjectId(name, path);
            const content = readFileSync(file);
            if (hasSensitiveContent(content)) { complete = false; return; }
            result.push({ objectId, objectType: 'extension-data', payload: {
              kind: 'file', path, contentBase64: content.toString('base64'),
            } });
          }
        };
        walk(root, declared);
        if (complete) availableRoots.push({ name, path: declared, root });
      }
      for (const scope of legacyOnly ? [] : scopeByExtension.get(name) ?? []) {
        let complete = true;
        const walkScope = (file, relative = '') => {
          const stat = lstatSync(file);
          if (stat.isSymbolicLink()) throw new Error('invalid_extension_data_path');
          if (stat.isDirectory()) for (const entry of readdirSync(file).sort()) walkScope(join(file, entry), relative ? `${relative}/${entry}` : entry);
          else if (stat.isFile() && classifyExtensionPath(`${name}/${relative}`) === 'shared') {
            const path = normalizedRelative(relative);
            const syncPath = `scope-${scope.scopeId}/${path}`;
            const content = readFileSync(file);
            if (hasSensitiveContent(content)) { complete = false; return; }
            result.push({ objectId: sharedExtensionObjectId(name, syncPath), objectType: 'extension-data', payload: {
              kind: 'file', path: syncPath, contentBase64: content.toString('base64'),
            } });
          }
        };
        walkScope(scope.absoluteRoot);
        if (complete) availableRoots.push({ name, path: `scope-${scope.scopeId}`, root: scope.absoluteRoot });
      }
    }
    availableExtensionRoots = availableRoots;
    return result;
  }

  function scanFiles() {
    const result = [];
    const roots = [];
    const installed = new Set(extensionDirectories().map(item => item.name));
    for (const scope of extensionScopes()) {
      if (scope.state !== 'approved' || scope.scanComplete === false || !installed.has(scope.extensionName) && !Array.isArray(scope.files) || !existsSync(scope.absoluteRoot) || extensionAdapters?.handles?.(scope)) continue;
      const root = resolve(scope.absoluteRoot), name = extensionName(scope.extensionName);
      let complete = true;
      const walk = (file, relative = '') => {
        const info = lstatSync(file);
        if (info.isSymbolicLink()) throw new Error('invalid_extension_data_path');
        if (info.isDirectory()) {
          for (const entry of readdirSync(file).sort()) walk(join(file, entry), relative ? `${relative}/${entry}` : entry);
        } else if (info.isFile()) {
          if (classifyExtensionPath(`${name}/${relative}`) !== 'shared') { complete = false; return; }
          if (/(?:-wal|-shm|-journal)$/u.test(relative)) {
            const base = file.replace(/(?:-wal|-shm|-journal)$/u, '');
            if (existsSync(base)) {
              const descriptor = openSync(base, 'r'), header = Buffer.alloc(16);
              try { readSync(descriptor, header, 0, 16, 0); } finally { closeSync(descriptor); }
              if (header.equals(Buffer.from('SQLite format 3\0'))) return;
            }
          }
          const path = `scope-${scope.scopeId}/${normalizedRelative(relative)}`;
          result.push({ objectId: sharedExtensionObjectId(name, path), objectType: 'extension-data', scopeId: scope.scopeId, path, file, bytes: info.size });
        }
      };
      if (Array.isArray(scope.files)) {
        for (const entry of scope.files) {
          const path = normalizedRelative(entry.path);
          const file = resolve(root, ...path.split('/'));
          assertRegularTree(root, file);
          walk(file, path);
          const descriptor = result.at(-1);
          if (descriptor?.file === file) descriptor.expectedSha256 = entry.sha256;
        }
      } else walk(root);
      if (complete) roots.push({ name, path: `scope-${scope.scopeId}`, root });
    }
    availableExtensionRoots = [...availableExtensionRoots.filter(scope => !/^scope-[a-f0-9]{64}$/u.test(scope.path)), ...roots];
    return result;
  }

  async function prepareRecord(record) {
    if (record.payload?.kind === 'resource-group') {
      if (!fileTransfer) throw new Error('sync_file_transfer_unavailable');
      const payload = record.payload;
      const scope = extensionScopes().find(item => item.extensionName === payload.extensionName && item.state === 'approved'
        && item.scanComplete !== false && (!payload.scopeId || item.scopeId === payload.scopeId));
      if (!scope) throw new Error('file_scope_not_approved');
      const entries = [];
      for (const entry of payload.entries) {
        if (entry.contentBase64 === undefined) { entries.push(entry); continue; }
        const captured = await fileTransfer.capture({ scopeId: scope.scopeId, contentBase64: entry.contentBase64 });
        if (captured.sha256 !== entry.sha256 || captured.bytes !== entry.bytes) throw new Error('file_digest_mismatch');
        await fileTransfer.upload({ scopeId: scope.scopeId, ...captured });
        const { contentBase64, ...metadata } = entry; entries.push(metadata);
      }
      return { ...record, payload: { ...payload, scopeId: scope.scopeId, entries } };
    }
    if (record.payload?.kind === 'file' && record.payload.scopeId) record = { ...record, ...record.payload };
    if (!fileTransfer) throw new Error('sync_file_transfer_unavailable');
    const approved = extensionScopes().some(scope => scope.scopeId === record.scopeId && scope.state === 'approved' && scope.scanComplete !== false);
    if (!approved) throw new Error('file_scope_not_approved');
    const captured = record.sha256 ? record : await fileTransfer.capture({ ...record,
      record: { objectId: record.objectId, objectType: record.objectType, path: record.path } });
    const object = await fileTransfer.upload({ ...record, ...captured });
    return { objectId: record.objectId, objectType: record.objectType, payload: {
      kind: 'file-reference', scopeId: record.scopeId, path: record.path,
      object: { sha256: object.sha256, bytes: object.bytes, mediaType: 'application/octet-stream' }, formatVersion: 2,
    } };
  }

  async function prepareScan() {
    const groups = extensionAdapters?.capture ? await extensionAdapters.capture() : [];
    const records = [...scanMemory(), ...scanTranscripts(), sharedConfig(), ...scanExtensionData(true)].filter(Boolean);
    const pending = fileTransfer?.pending?.().filter(item => item.record) ?? [];
    const frozen = new Map(pending.map(item => [item.record.objectId, { ...item, ...item.record }]));
    for (const descriptor of scanFiles()) if (!frozen.has(descriptor.objectId)) frozen.set(descriptor.objectId, descriptor);
    for (const descriptor of frozen.values()) records.push(await prepareRecord(descriptor));
    for (const record of groups) records.push(await prepareRecord(record));
    return records;
  }

  function canDeleteMissingExtensionObject(objectId) {
    let parsed;
    try { parsed = parseExtensionObject(objectId); } catch { return false; }
    return availableExtensionRoots.some(scope => {
      if (scope.name !== parsed.name || parsed.path !== scope.path && !parsed.path.startsWith(`${scope.path}/`)) return false;
      try {
        const stat = lstatSync(scope.root);
        return stat.isDirectory() && !stat.isSymbolicLink() && relative(scope.root, realpathSync(scope.root)) === '';
      } catch { return false; }
    });
  }

  function parseExtensionObject(objectId) {
    let parsed;
    try { parsed = parseSharedExtensionObjectId(objectId); } catch { throw new Error('invalid_extension_data_object'); }
    const name = extensionName(parsed.name);
    const path = normalizedRelative(parsed.path);
    const nodeModuleDirectory = join(extensionsDir, 'node_modules', ...name.split('/'));
    const flatDirectory = join(extensionsDir, ...name.split('/'));
    return { name, path, directory: existsSync(nodeModuleDirectory) ? nodeModuleDirectory : flatDirectory };
  }

  function isDeclared(name, directory, path) {
    return declaredPaths(name, directory).some(prefix => path === prefix || path.startsWith(`${prefix}/`));
  }

  function scanMemory(dir = workspaceDir, prefix = '') {
    if (!existsSync(dir)) return [];
    const result = [];
    for (const name of readdirSync(dir).sort()) {
      if (!prefix && name === '.git') continue;
      const file = join(dir, name);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) result.push(...scanMemory(file, prefix ? `${prefix}/${name}` : name));
      else if (stat.isFile()) {
        const relative = prefix ? `${prefix}/${name}` : name;
        const encoded = memoryObjectPath(relative);
        if (`memory/${encoded}`.length > 240) throw new Error('sync_memory_path_too_long');
        result.push({ objectId: `memory/${encoded}`, objectType: 'memory', payload: {
          kind: 'file', path: encoded, contentBase64: readFileSync(file).toString('base64'),
        } });
      }
    }
    return result;
  }

  function scanTranscripts() {
    if (!existsSync(runsDir)) return [];
    const result = [];
    for (const run of readdirSync(runsDir).sort()) {
      if (!RUN_ID.test(run)) continue;
      const file = join(runsDir, run, 'transcript.jsonl');
      if (!existsSync(file) || lstatSync(file).isSymbolicLink()) continue;
      const content = readFileSync(file, 'utf8');
      for (const line of content.split(/\r?\n/u).filter(Boolean)) {
        let record;
        try { record = JSON.parse(line); } catch { throw new Error(`invalid_sync_transcript:${run}`); }
        if (record.run !== run || !['item', 'boundary'].includes(record.kind)) throw new Error(`invalid_sync_transcript:${run}`);
        const digest = createHash('sha256').update(JSON.stringify(record)).digest('hex');
        result.push({ objectId: `conversation/${run}/${digest}`, objectType: 'conversation', payload: { kind: 'transcript-record', record } });
      }
    }
    return result;
  }

  function sharedConfig() {
    if (!existsSync(configFile) || lstatSync(configFile).isSymbolicLink()) return null;
    const config = JSON.parse(readFileSync(configFile, 'utf8'));
    const companion = Object.fromEntries(SHARED_COMPANION_KEYS
      .filter(key => Object.hasOwn(config.companion ?? {}, key))
      .map(key => [key, config.companion[key]]));
    const shared = {
      ...(typeof config.displayName === 'string' ? { displayName: config.displayName } : {}),
      ...(Object.keys(companion).length ? { companion } : {}),
    };
    return Object.keys(shared).length ? { objectId: 'shared-config', objectType: 'shared-config', payload: shared } : null;
  }

  async function preview() {
    const groups = extensionAdapters?.capture ? await extensionAdapters.capture({ preview: true }) : [];
    const records = [...scanMemory(), ...scanTranscripts(), sharedConfig(), ...scanExtensionData(true)].filter(Boolean);
    return { records: [...records, ...groups], files: scanFiles(),
      excluded: extensionScopes().filter(scope => scope.state !== 'approved' || scope.scanComplete === false)
        .map(scope => ({ path: scope.relativeRoot, extensionName: scope.extensionName, reason: scope.reason ?? scope.state })) };
  }

  function scan() {
    return [...scanMemory(), ...scanTranscripts(), sharedConfig(), ...scanExtensionData()].filter(Boolean);
  }

  function apply(change) {
    if (change.payload?.kind === 'file-reference' || change.payload?.kind === 'resource-group') {
      if (!extensionApply) return false;
      return Promise.resolve(extensionApply.receive(change)).then(result => result === true || result?.status === 'applied');
    }
    if (change.objectType === 'memory' && change.objectId.startsWith('memory/')) {
      const encoded = change.objectId.slice('memory/'.length);
      const parts = encoded.split('/');
      if (!parts.length || parts.some(part => !/^p(?:[0-9a-f]{2})+$/u.test(part))) throw new Error('invalid_sync_memory_path');
      const relative = parts.map(part => Buffer.from(part.slice(1), 'hex').toString('utf8'));
      if (relative.some(part => !part || part === '.' || part === '..' || /[\\/\0]/u.test(part))) throw new Error('invalid_sync_memory_path');
      const target = resolve(workspaceDir, ...relative);
      if (!target.startsWith(workspaceDir + sep)) throw new Error('invalid_sync_memory_path');
      mkdirSync(workspaceDir, { recursive: true });
      assertRegularTree(workspaceDir, target);
      const payload = change.payload;
      if (payload?.kind === 'deleted') {
        if (existsSync(target)) unlinkSync(target);
        return true;
      }
      if (!payload || payload.kind !== 'file' || payload.path !== encoded || typeof payload.contentBase64 !== 'string'
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(payload.contentBase64)) {
        throw new Error('invalid_sync_memory_payload');
      }
      mkdirSync(resolve(target, '..'), { recursive: true });
      const temporary = `${target}.${process.pid}.sync-tmp`;
      try {
        writeFileSync(temporary, Buffer.from(payload.contentBase64, 'base64'), { flag: 'wx', mode: 0o600 });
        renameSync(temporary, target);
      } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
      }
      return true;
    }

    if (change.objectType === 'shared-config' && change.objectId === 'shared-config') {
      const payload = change.payload;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || Object.keys(payload).some(key => !['displayName', 'companion'].includes(key))
        || Object.hasOwn(payload, 'displayName') && (typeof payload.displayName !== 'string' || payload.displayName.length > 120)
        || Object.hasOwn(payload, 'companion') && (!payload.companion || typeof payload.companion !== 'object' || Array.isArray(payload.companion)
          || Object.keys(payload.companion).some(key => !SHARED_COMPANION_KEYS.includes(key))
          || Object.hasOwn(payload.companion, 'language') && typeof payload.companion.language !== 'string'
          || Object.hasOwn(payload.companion, 'contextRing') && typeof payload.companion.contextRing !== 'boolean')) {
        throw new Error('invalid_sync_shared_config');
      }
      const current = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {};
      const next = { ...current };
      if (Object.hasOwn(payload, 'displayName')) next.displayName = payload.displayName;
      if (payload.companion) next.companion = { ...current.companion, ...payload.companion };
      const temporary = `${configFile}.${process.pid}.sync-tmp`;
      try {
        writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
        renameSync(temporary, configFile);
      } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
      }
      return 'restart-required';
    }

    if (change.objectType === 'conversation' && change.payload?.kind === 'transcript-record') {
      const record = change.payload.record;
      const match = /^conversation\/(r-[A-Za-z0-9-]{1,100})\/([a-f0-9]{64})$/u.exec(change.objectId);
      if (!match || record?.run !== match[1] || !['item', 'boundary'].includes(record.kind)
        || createHash('sha256').update(JSON.stringify(record)).digest('hex') !== match[2]) throw new Error('invalid_sync_transcript_record');
      const runDir = join(runsDir, match[1]);
      const file = join(runDir, 'transcript.jsonl');
      mkdirSync(runDir, { recursive: true });
      const line = JSON.stringify(record);
      if (existsSync(file) && readFileSync(file, 'utf8').split(/\r?\n/u).includes(line)) return false;
      appendFileSync(file, `${line}\n`, { flag: 'a', mode: 0o600 });
      return true;
    }

    if (change.objectType === 'extension-data') {
      const parsed = parseExtensionObject(change.objectId);
      const { name } = parsed;
      const scopeMatch = /^scope-([a-f0-9]{64})\/(.+)$/u.exec(parsed.path);
      const scope = scopeMatch && extensionScopes().find(item => item.extensionName === name && item.scopeId === scopeMatch[1]);
      const path = scopeMatch ? normalizedRelative(scopeMatch[2]) : parsed.path;
      const payloadPath = parsed.path;
      const directory = scope ? resolve(scope.absoluteRoot) : parsed.directory;
      if (scope && scope.state !== 'approved' || !scope && !existsSync(join(directory, 'package.json'))) return false;
      if (scope) {
        const rootStat = lstatSync(directory);
        if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || relative(directory, realpathSync(directory)) !== '') throw new Error('invalid_extension_data_path');
      }
      if (!scope && !isDeclared(name, directory, path) || classifyExtensionPath(`${name}/${path}`) !== 'shared') throw new Error('private_extension_path_cannot_be_shared');
      const payload = change.payload;
      if (payload?.kind === 'deleted') {
        if (payload.path !== payloadPath || Object.keys(payload).some(key => !['kind', 'path'].includes(key))) throw new Error('invalid_extension_data_payload');
        const target = resolve(directory, ...path.split('/'));
        if (!target.startsWith(resolve(directory) + sep)) throw new Error('invalid_extension_data_path');
        assertRegularTree(directory, target);
        if (existsSync(target)) unlinkSync(target);
        return true;
      }
      if (!payload || payload.kind !== 'file' || payload.path !== payloadPath || typeof payload.contentBase64 !== 'string'
        || payload.contentBase64.length > 1024 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(payload.contentBase64)
        || Buffer.from(payload.contentBase64, 'base64').toString('base64') !== payload.contentBase64) throw new Error('invalid_extension_data_payload');
      const target = resolve(directory, ...path.split('/'));
      if (!target.startsWith(resolve(directory) + sep)) throw new Error('invalid_extension_data_path');
      mkdirSync(directory, { recursive: true });
      assertRegularTree(directory, target);
      const temporary = `${target}.${process.pid}.sync-tmp`;
      try {
        mkdirSync(resolve(target, '..'), { recursive: true });
        writeFileSync(temporary, Buffer.from(payload.contentBase64, 'base64'), { flag: 'wx', mode: 0o600 });
        renameSync(temporary, target);
      } catch (error) { rmSync(temporary, { force: true }); throw error; }
      return true;
    }
    throw new Error('sync_source_not_applicable');
  }

  return Object.freeze({ scan, preview, scanFiles, prepareRecord, prepareScan, apply, canDeleteMissingExtensionObject });
}

module.exports = { createSyncSourceAdapter };
