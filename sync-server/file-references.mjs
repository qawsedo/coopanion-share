import { parseSharedExtensionObjectId } from '../app/sync/extension-policy.cjs';

export function payloadFileReferences(payload) {
  if (payload?.kind === 'file-reference') return [payload.object];
  if (payload?.kind === 'resource-group') return payload.entries ?? [];
  return [];
}

export function validResourceGroup(objectId, payload) {
  let parsed; try { parsed = parseSharedExtensionObjectId(objectId); } catch { return false; }
  if (payload?.kind !== 'resource-group' || payload.formatVersion !== 2 || payload.extensionName !== parsed.name
    || !/^[a-f0-9]{64}$/u.test(payload.scopeId ?? '') || payload.adapterScope !== 'meme-manager/packs'
    || parsed.name !== 'cortico-world-meme-manager' || !/^[a-z0-9][a-z0-9._-]{0,127}$/u.test(payload.groupId ?? '')
    || payload.groupId.includes('..') || parsed.path !== `scope-${payload.scopeId}/groups/${payload.groupId}`
    || !/^[a-f0-9]{64}$/u.test(payload.version ?? '') || payload.baseVersion !== null && !/^[a-f0-9]{64}$/u.test(payload.baseVersion ?? '')
    || typeof payload.deleted !== 'boolean' || !Array.isArray(payload.entries) || payload.entries.length > 10000
    || payload.deleted && payload.entries.length) return false;
  const paths = new Set(); let total = 0;
  for (const entry of payload.entries) {
    if (!entry || typeof entry.path !== 'string' || !/^(?:manifest\.json|source\.json|memes\/[a-z0-9][a-z0-9_-]*\/[^/\\\x00-\x1f:]+)$/u.test(entry.path)
      || entry.path.split('/').some(part => !part || part === '.' || part === '..') || paths.has(entry.path)
      || !/^[a-f0-9]{64}$/u.test(entry.sha256 ?? '') || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0
      || Object.keys(entry).some(key => !['path', 'sha256', 'bytes'].includes(key))) return false;
    paths.add(entry.path); total += entry.bytes;
    if (total > 256 * 1024 * 1024) return false;
  }
  return payload.deleted || paths.has('manifest.json');
}

export function validateFileReferences({ db, accountId, objectId, payload }) {
  const references = payloadFileReferences(payload);
  if (!references.length && payload?.kind !== 'file-reference') return;
  const { name, path } = parseSharedExtensionObjectId(objectId);
  const scopeId = payload.scopeId;
  if (!/^[a-f0-9]{64}$/u.test(scopeId ?? '') || !path.startsWith(`scope-${scopeId}/`)) {
    throw Object.assign(new Error('file_scope_mismatch'), { status: 400, code: 'file_scope_mismatch' });
  }
  for (const reference of references) {
    const row = reference && db.prepare('SELECT bytes FROM file_object_accounts WHERE account_id=? AND sha256=?').get(accountId, reference.sha256);
    if (!row || row.bytes !== reference.bytes) throw Object.assign(new Error('file_reference_unavailable'), { status: 400, code: 'file_reference_unavailable' });
  }
  return { name, scopeId };
}

export function retainFileReferences({ db, accountId, objectId, sequence, payload }) {
  for (const reference of payloadFileReferences(payload)) db.prepare('INSERT OR IGNORE INTO file_object_refs(account_id,object_id,sha256) VALUES(?,?,?)')
    .run(accountId, `change:${sequence}:${objectId}`, reference.sha256);
}
