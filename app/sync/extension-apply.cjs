'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync } = require('node:fs');
const { dirname, join, resolve, sep } = require('node:path');
const { parseSharedExtensionObjectId } = require('./extension-policy.cjs');
const failure = code => Object.assign(new Error(code), { code });
const safePath = value => typeof value === 'string' && value.length > 0 && !/[\\\0:]/u.test(value)
  && value.split('/').every(part => part && part !== '.' && part !== '..');
function sqliteFile(file) {
  if (!existsSync(file)) return false;
  const descriptor = openSync(file, 'r');
  try { const header = Buffer.alloc(16); return readSync(descriptor, header, 0, 16, 0) === 16 && header.toString() === 'SQLite format 3\0'; }
  finally { closeSync(descriptor); }
}

/** Receipt persistence is independent of the download cursor and records only successful heads. */
function createExtensionApply({ scopeStore, pendingStore, fileTransfer, adapters = {}, targetId = 'desktop', onReceipt = async () => {} }) {
  const read = () => pendingStore.read() ?? { version: 1, items: {}, heads: {} };
  let tail = Promise.resolve();
  const serial = run => { const next = tail.then(run, run); tail = next.catch(() => {}); return next; };
  const key = change => `${change.objectId}\n${change.version}`;
  function receipt(state, change, status, reason = null) {
    const value = { objectId: change.objectId, version: change.version, targetId, status, reason, appliedAt: status === 'applied' ? new Date().toISOString() : null };
    state.items[key(change)] = { change, receipt: value };
    if (status === 'applied') state.heads[change.objectId] = Math.max(state.heads[change.objectId] ?? 0, change.version);
    pendingStore.write(state); return value;
  }
  function mappedPath(root, path) {
    if (!safePath(path)) throw failure('invalid_extension_data_path');
    const base = resolve(root); const file = resolve(base, ...path.split('/'));
    if (!file.startsWith(base + sep)) throw failure('invalid_extension_data_path');
    let current = base;
    const baseInfo = lstatSync(base); if (baseInfo.isSymbolicLink() || !baseInfo.isDirectory()) throw failure('invalid_extension_data_path');
    for (const part of path.split('/')) {
      current = join(current, part);
      if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw failure('invalid_extension_data_path');
    }
    return file;
  }
  async function receive(change) {
    if (!change || change.objectType !== 'extension-data' || typeof change.objectId !== 'string' || !Number.isSafeInteger(change.version) || change.version < 1 || !change.payload) throw failure('invalid_extension_change');
    const state = read(); const previous = state.items[key(change)];
    if (previous?.receipt.status === 'applied') return previous.receipt;
    let result;
    if ((state.heads[change.objectId] ?? 0) > change.version) result = receipt(state, change, 'unsupported', 'stale_version');
    else {
      receipt(state, change, 'pending');
      const payload = change.payload;
      const scope = scopeStore.read().scopes.find(item => item.scopeId === payload.scopeId && item.state === 'approved' && item.scanComplete === true);
      if (!scope || !scope.absoluteRoot || !existsSync(scope.absoluteRoot)) result = receipt(state, change, 'pending', 'target_unavailable');
      else {
        let parsed;
        try { parsed = parseSharedExtensionObjectId(change.objectId); } catch { result = receipt(state, change, 'failed', 'invalid_extension_identity'); }
        if (parsed && parsed.name !== scope.extensionName) result = receipt(state, change, 'failed', 'invalid_extension_identity');
        if (result) { await onReceipt(result); return result; }
        const adapter = adapters[payload.adapterScope ?? scope.adapterScope ?? scope.extensionName];
        if (payload.kind === 'resource-group' || scope.format === 'sqlite' || /\.(?:db|sqlite|sqlite3)$/iu.test(payload.path ?? '')) {
          if (!adapter || payload.kind !== 'resource-group' && (typeof adapter.quiesce !== 'function' || typeof adapter.resume !== 'function')) result = receipt(state, change, 'unsupported', 'adapter_required');
          else {
            try {
              let hydrated = payload; const temporaryFiles = [];
              try {
                if (payload.kind === 'resource-group') {
                  const entries = [];
                  for (const entry of payload.entries) {
                    if (!safePath(entry.path)) throw failure('invalid_extension_data_path');
                    const temporary = join(scope.absoluteRoot, `.sync-${randomUUID()}`); temporaryFiles.push(temporary);
                    await fileTransfer.download({ sha256: entry.sha256, bytes: entry.bytes, destination: temporary });
                    const bytes = readFileSync(temporary);
                    if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw failure('object_integrity_failed');
                    entries.push({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes, contentBase64: bytes.toString('base64') });
                  }
                  hydrated = { ...payload, entries };
                }
                if (payload.kind !== 'resource-group') await adapter.quiesce(change);
                let applied;
                try { applied = await adapter.apply(hydrated, change); }
                finally { if (payload.kind !== 'resource-group') await adapter.resume(change); }
                result = receipt(state, change, applied?.status ?? 'applied', applied?.reason ?? null);
              } finally { for (const file of temporaryFiles) rmSync(file, { force: true }); }
            } catch (error) { result = receipt(state, change, error.code === 'group_incomplete' ? 'pending' : 'failed', error.code ?? 'apply_failed'); }
          }
        } else {
          let temporary;
          try {
            if (parsed.path !== payload.path) throw failure('invalid_extension_identity');
            const prefix = `scope-${scope.scopeId}/`;
            const path = payload.path.startsWith(prefix) ? payload.path.slice(prefix.length) : payload.path;
            if (payload.path.startsWith('scope-') && !payload.path.startsWith(prefix)) throw failure('invalid_extension_identity');
            const destination = mappedPath(scope.absoluteRoot, path);
            if (sqliteFile(destination)) result = receipt(state, change, 'unsupported', 'adapter_required');
            else if (payload.kind === 'deleted') { rmSync(destination, { force: true }); result = receipt(state, change, 'applied'); }
            else if (payload.kind !== 'file-reference') result = receipt(state, change, 'unsupported', 'unsupported_format');
            else {
              mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
              temporary = join(dirname(destination), `.sync-${randomUUID()}`);
              await fileTransfer.download({ ...payload.object, destination: temporary });
              const bytes = readFileSync(temporary);
              if (bytes.length !== payload.object.bytes || createHash('sha256').update(bytes).digest('hex') !== payload.object.sha256) throw failure('object_integrity_failed');
              if (bytes.subarray(0, 16).toString() === 'SQLite format 3\0') result = receipt(state, change, 'unsupported', 'adapter_required');
              else { mappedPath(scope.absoluteRoot, path); renameSync(temporary, destination); result = receipt(state, change, 'applied'); }
            }
          } catch (error) { result = receipt(state, change, 'failed', error.code ?? 'apply_failed'); }
          finally { if (temporary) rmSync(temporary, { force: true }); }
        }
      }
    }
    await onReceipt(result); return result;
  }
  return Object.freeze({
    receive: change => serial(() => receive(change)),
    retryPending: () => serial(async () => {
      const pending = Object.values(read().items).filter(item => item.receipt.status !== 'applied');
      const results = []; for (const item of pending) results.push(await receive(item.change)); return results;
    }),
    status: ({ objectId, version }) => read().items[`${objectId}\n${version}`]?.receipt ?? null,
  });
}
module.exports = { createExtensionApply };
