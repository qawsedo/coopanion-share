const CAPABILITIES = new Set(['screen', 'input', 'microphone', 'camera']);
const MODES = new Set(['once', 'timed', 'end-of-day', 'permanent']);
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/u;
const SAFE_KEYS = new Set(['display', 'x', 'y', 'button', 'keys', 'text', 'durationMs', 'format']);

function parseRemoteRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('invalid remote request');
  if (typeof value.requestId !== 'string' || !REQUEST_ID.test(value.requestId)) throw new TypeError('invalid request id');
  if (typeof value.capability !== 'string' || !CAPABILITIES.has(value.capability)) throw new TypeError('invalid capability');
  if (typeof value.summary !== 'string' || !value.summary.trim() || value.summary.length > 500) throw new TypeError('invalid summary');
  const payload = value.payload ?? {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !SAFE_KEYS.has(key))) throw new TypeError('invalid payload');
  const serialized = JSON.stringify(payload);
  if (serialized.length > 16 * 1024) throw new TypeError('payload too large');
  return Object.freeze({ requestId: value.requestId, capability: value.capability, summary: value.summary.trim(), payload });
}

function parseGrantChoice(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.mode !== 'string' || !MODES.has(value.mode)) throw new TypeError('invalid grant mode');
  if (value.mode === 'timed' && (!Number.isSafeInteger(value.minutes) || value.minutes < 1 || value.minutes > 24 * 60)) throw new TypeError('invalid duration');
  if (value.mode === 'permanent' && value.confirm !== true) throw new TypeError('permanent grant confirmation required');
  return value.mode === 'timed' ? { mode: 'timed', minutes: value.minutes } : value.mode === 'permanent' ? { mode: 'permanent', confirm: true } : { mode: value.mode };
}

function grantExpiresAt(choice, now = Date.now()) {
  const grant = parseGrantChoice(choice);
  if (grant.mode === 'once' || grant.mode === 'permanent') return null;
  if (grant.mode === 'timed') return new Date(now + grant.minutes * 60_000).toISOString();
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return end.toISOString();
}

function auditSummary(request) {
  const parsed = parseRemoteRequest(request);
  return { requestId: parsed.requestId, capability: parsed.capability, summary: parsed.summary };
}

module.exports = { CAPABILITIES, parseRemoteRequest, parseGrantChoice, grantExpiresAt, auditSummary };
