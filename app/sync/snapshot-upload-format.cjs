const crypto = require('node:crypto');

const UPLOAD_FORMAT_VERSION = 1;
const CHUNK_BYTES = 8 * 1024 * 1024;
const UPLOAD_ID = /^[0-9a-f-]{36}$/iu;
const SHA256 = /^[a-f0-9]{64}$/u;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function hashBytes(bytes) {
  if (!Buffer.isBuffer(bytes)) throw new TypeError('upload bytes must be a Buffer');
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function validateHash(value, code = 'upload_invalid_hash') {
  if (typeof value !== 'string' || !SHA256.test(value)) fail(code);
  return value;
}

function validateUploadManifest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.version !== UPLOAD_FORMAT_VERSION || typeof value.archiveSha256 !== 'string'
    || !SHA256.test(value.archiveSha256) || !Number.isSafeInteger(value.archiveBytes)
    || value.archiveBytes < 1 || value.chunkSize !== CHUNK_BYTES
    || !Number.isSafeInteger(value.chunkCount) || value.chunkCount < 1
    || value.chunkCount !== Math.ceil(value.archiveBytes / value.chunkSize)
    || typeof value.manifestSha256 !== 'string' || !SHA256.test(value.manifestSha256)) {
    fail('upload_invalid_manifest');
  }
  return Object.freeze({
    version: value.version,
    archiveSha256: value.archiveSha256,
    archiveBytes: value.archiveBytes,
    chunkSize: value.chunkSize,
    chunkCount: value.chunkCount,
    manifestSha256: value.manifestSha256,
  });
}

function validateUploadSession(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !UPLOAD_ID.test(value.uploadId)
    || !(value.baseRevision === 'none' || UPLOAD_ID.test(value.baseRevision))
    || !Number.isSafeInteger(value.receivedBytes) || value.receivedBytes < 0
    || !Number.isSafeInteger(value.totalBytes) || value.totalBytes < 1
    || value.archiveBytes !== value.totalBytes || value.chunkSize !== CHUNK_BYTES
    || !Number.isSafeInteger(value.chunkCount) || value.chunkCount !== Math.ceil(value.totalBytes / CHUNK_BYTES)
    || !['active', 'failed', 'completed', 'cancelled', 'conflict'].includes(value.status)) {
    fail('upload_invalid_session');
  }
  const ranges = value.receivedRanges ?? (Array.isArray(value.receivedChunks)
    ? value.receivedChunks.map(index => [index, index]) : null);
  if (!Array.isArray(ranges)) fail('upload_invalid_session');
  let receivedChunkCount = 0;
  let receivedBytes = 0;
  let previousEnd = -2;
  for (const range of ranges) {
    if (!Array.isArray(range) || range.length !== 2 || !Number.isSafeInteger(range[0])
      || !Number.isSafeInteger(range[1]) || range[0] < 0 || range[1] < range[0]
      || range[1] >= value.chunkCount || range[0] <= previousEnd + 1) fail('upload_invalid_session');
    receivedChunkCount += range[1] - range[0] + 1;
    receivedBytes += (range[1] - range[0] + 1) * CHUNK_BYTES;
    if (range[1] === value.chunkCount - 1) receivedBytes -= CHUNK_BYTES - (value.totalBytes - range[1] * CHUNK_BYTES);
    previousEnd = range[1];
  }
  if (receivedChunkCount !== (value.receivedChunkCount ?? value.receivedChunks?.length ?? 0)
    || receivedBytes !== value.receivedBytes) fail('upload_invalid_session');
  return value;
}

function validateChunkDescriptor({ index, bytes, sha256 }, manifest) {
  if (!manifest || !Number.isSafeInteger(index) || index < 0 || index >= manifest.chunkCount
    || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > manifest.chunkSize
    || index < manifest.chunkCount - 1 && bytes !== manifest.chunkSize
    || index === manifest.chunkCount - 1 && bytes !== manifest.archiveBytes - (manifest.chunkCount - 1) * manifest.chunkSize) {
    fail('upload_invalid_chunk');
  }
  validateHash(sha256);
  return { index, bytes, sha256 };
}

module.exports = { UPLOAD_FORMAT_VERSION, CHUNK_BYTES, hashBytes, validateUploadManifest, validateUploadSession, validateChunkDescriptor };
