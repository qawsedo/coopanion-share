const PRIVATE_SEGMENTS = new Set(['auth', 'cache', 'caches', 'tmp', 'temp', 'sessions', 'session', 'secrets', 'credentials', 'node_modules']);

function normalizedExtensionPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/u.test(value)) throw new TypeError('invalid extension path');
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
  return `extension/${name}/${relative}`;
}

function sharedExtensionPathFromObjectId(objectId) {
  if (typeof objectId !== 'string' || !objectId.startsWith('extension/')) throw new TypeError('invalid extension object id');
  const parts = objectId.slice('extension/'.length).split('/');
  const nameLength = parts[0]?.startsWith('@') ? 2 : 1;
  if (parts.length <= nameLength) throw new TypeError('invalid extension object id');
  const name = parts.slice(0, nameLength).join('/');
  const path = parts.slice(nameLength).join('/');
  if (sharedExtensionObjectId(name, path) !== objectId) throw new TypeError('invalid extension object id');
  return path;
}

module.exports = { classifyExtensionPath, sharedExtensionObjectId, sharedExtensionPathFromObjectId };
