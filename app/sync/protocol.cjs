'use strict';

const { createHash } = require('node:crypto');

const SYNC_V2_LIMITS = Object.freeze({ batchPageItems: 200, batchMaxItems: 50_000,
  batchPageBytes: 2 * 1024 * 1024, objectIdBytes: 4096, pathBytes: 1024,
  chunkBytes: 1024 * 1024, maxFileBytes: 256 * 1024 * 1024, maxBatchBytes: 1024 ** 3,
  accountFileBytes: 5 * 1024 ** 3, unfinishedUploadTtlMs: 24 * 60 * 60 * 1000,
  candidateSourceBytes: 2 * 1024 * 1024, candidateSourceFiles: 500 });
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value) && Number.isFinite(Date.parse(value));
const text = (value, max) => typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= max && !/[\u0000-\u001f\u007f]/u.test(value);
const nullable = (value, check) => value === null || check(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const relativePath = value => text(value, SYNC_V2_LIMITS.pathBytes) && !/^[A-Za-z]:/u.test(value)
  && !value.includes('\\') && value.split('/').every(part => part && part !== '.' && part !== '..');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const objectTypes = ['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot',
  'extension-inventory', 'extension-package', 'extension-scope'];
const itemKeys = ['itemId', 'objectId', 'objectType', 'direction', 'action', 'extensionName', 'scopeId', 'path',
  'bytes', 'sha256', 'version', 'status', 'applyStatus', 'errorCode'];

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (record(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
const batchPageDigest = items => createHash('sha256').update(canonicalJson(items)).digest('hex');

function validateBatchStart(value) {
  return exact(value, ['protocolVersion', 'batchId', 'parentBatchId', 'kind', 'trigger', 'startedAt'])
    && value.protocolVersion === 2 && uuid(value.batchId) && nullable(value.parentBatchId, uuid)
    && value.parentBatchId !== value.batchId && ['incremental', 'snapshot-publish', 'snapshot-restore'].includes(value.kind)
    && ['manual', 'background'].includes(value.trigger) && timestamp(value.startedAt);
}
function validateBatchItem(value) {
  return exact(value, itemKeys) && text(value.itemId, 128)
    && text(value.objectId, SYNC_V2_LIMITS.objectIdBytes) && /^[\x20-\x7e]+$/u.test(value.objectId)
    && objectTypes.includes(value.objectType) && ['upload', 'download'].includes(value.direction)
    && ['create', 'update', 'delete', 'report', 'install'].includes(value.action)
    && nullable(value.extensionName, name => text(name, 214) && /^(?:@[a-z0-9][a-z0-9._~-]{0,63}\/)?[a-z0-9][a-z0-9._~-]{0,127}$/u.test(name))
    && nullable(value.scopeId, id => text(id, 128)) && nullable(value.path, relativePath)
    && nullable(value.bytes, integer) && nullable(value.sha256, digest)
    && nullable(value.version, version => integer(version) && version > 0)
    && ['pending', 'uploaded', 'applied', 'conflict', 'skipped', 'failed'].includes(value.status)
    && nullable(value.applyStatus, status => ['pending', 'applied', 'unsupported', 'failed'].includes(status))
    && nullable(value.errorCode, code => text(code, 128));
}
function validateBatchPage(value) {
  return exact(value, ['items', 'pageDigest']) && Array.isArray(value.items)
    && value.items.length > 0 && value.items.length <= SYNC_V2_LIMITS.batchPageItems
    && value.items.every(validateBatchItem) && new Set(value.items.map(item => item.itemId)).size === value.items.length
    && digest(value.pageDigest) && batchPageDigest(value.items) === value.pageDigest;
}
function validateBatchFinish(value) {
  return exact(value, ['pageCount', 'finishedAt']) && integer(value.pageCount)
    && value.pageCount <= Math.ceil(SYNC_V2_LIMITS.batchMaxItems / SYNC_V2_LIMITS.batchPageItems)
    && timestamp(value.finishedAt);
}

module.exports = { SYNC_V2_LIMITS, validateBatchStart, validateBatchItem, validateBatchPage, validateBatchFinish,
  batchPageDigest, canonicalJson };
