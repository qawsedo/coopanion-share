const PRIVATE_SEGMENTS = new Set(['auth', 'cache', 'caches', 'tmp', 'temp', 'sessions', 'session', 'secrets', 'credentials', 'node_modules']);

function normalizedExtensionPath(value) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > 1024 || /[\u0000-\u001f\u007f]/u.test(value)
    || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/u.test(value)) throw new TypeError('invalid extension path');
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw new TypeError('invalid extension path');
  return parts;
}

function classifyExtensionPath(value) {
  const parts = normalizedExtensionPath(value);
  return parts.some(part => PRIVATE_SEGMENTS.has(part.toLowerCase()) || /(?:key|token|password|secret|cookie|credential)/iu.test(part)) ? 'private' : 'shared';
}

function sharedExtensionObjectId(name, path) {
  if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)) throw new TypeError('invalid extension name');
  const relative = normalizedExtensionPath(path).join('/');
  if (classifyExtensionPath(`${name}/${relative}`) !== 'shared') throw new TypeError('private extension path cannot be shared');
  const scoped = /^scope-([a-f0-9]{64})\/(.+)$/u.exec(relative);
  if (scoped) return `extension-v2/${Buffer.from(name).toString('hex')}/${scoped[1]}/${Buffer.from(scoped[2]).toString('hex')}`;
  const legacy = `extension/${name}/${relative}`;
  if (/^[\x20-\x7e]+$/u.test(legacy) && Buffer.byteLength(legacy) <= 240) return legacy;
  return `extension-v2/${Buffer.from(name).toString('hex')}/${Buffer.from(relative).toString('hex')}`;
}

function parseSharedExtensionObjectId(objectId) {
  if (typeof objectId !== 'string') throw new TypeError('invalid extension object id');
  if (objectId.startsWith('extension-v2/')) {
    const parts = objectId.split('/');
    const scoped = parts.length === 4 && /^[a-f0-9]{64}$/u.test(parts[2]);
    const tailIndex = scoped ? 3 : 2;
    if (!(scoped || parts.length === 3) || !/^(?:[0-9a-f]{2})+$/u.test(parts[1]) || !/^(?:[0-9a-f]{2})+$/u.test(parts[tailIndex])) throw new TypeError('invalid extension object id');
    const name = Buffer.from(parts[1], 'hex').toString('utf8'), tail = Buffer.from(parts[tailIndex], 'hex').toString('utf8');
    const path = scoped ? `scope-${parts[2]}/${tail}` : tail;
    if (Buffer.from(name).toString('hex') !== parts[1] || Buffer.from(tail).toString('hex') !== parts[tailIndex]
      || sharedExtensionObjectId(name, path) !== objectId) throw new TypeError('invalid extension object id');
    return { name, path };
  }
  if (!objectId.startsWith('extension/')) throw new TypeError('invalid extension object id');
  const parts = objectId.slice('extension/'.length).split('/');
  const nameLength = parts[0]?.startsWith('@') ? 2 : 1;
  if (parts.length <= nameLength) throw new TypeError('invalid extension object id');
  const name = parts.slice(0, nameLength).join('/');
  const path = parts.slice(nameLength).join('/');
  if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name)
    || normalizedExtensionPath(path).join('/') !== path || classifyExtensionPath(`${name}/${path}`) !== 'shared'
    || objectId !== `extension/${name}/${path}`) throw new TypeError('invalid extension object id');
  return { name, path };
}

function sharedExtensionPathFromObjectId(objectId) { return parseSharedExtensionObjectId(objectId).path; }

module.exports = { classifyExtensionPath, sharedExtensionObjectId, sharedExtensionPathFromObjectId, parseSharedExtensionObjectId };
