const REDACTED = '[REDACTED]';
const SENSITIVE_FIELD = /(key|token|password|secret|credential|authorization|private[-_ ]?key)/iu;
const SENSITIVE_ASSIGNMENT = /(\b(?:api[ _-]?key|access[ _-]?token|refresh[ _-]?token|token|password|passwd|secret|credential|authorization|private[ _-]?key)\b)(\s*[:=]\s*)(Bearer\s+[^\s;,]+|"[^"]*"|'[^']*'|[^\s;,]+)/giu;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu;

function redact(value) {
  if (typeof value === 'string') {
    const result = value.replace(SENSITIVE_ASSIGNMENT, (_match, label, separator, secret) =>
      `${label}${separator}${/^authorization$/iu.test(label) && /^Bearer\s/iu.test(secret) ? 'Bearer [REDACTED]' : REDACTED}`)
      .replace(BEARER, 'Bearer [REDACTED]');
    return { value: result, changed: result !== value };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const result = value.map(item => {
      const redacted = redact(item);
      changed ||= redacted.changed;
      return redacted.value;
    });
    return { value: result, changed };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_FIELD.test(key)) {
        result[key] = REDACTED;
        changed = true;
      } else {
        const redacted = redact(item);
        result[key] = redacted.value;
        changed ||= redacted.changed;
      }
    }
    return { value: result, changed };
  }
  return { value, changed: false };
}

export function redactPreview(value) {
  return redact(value).value;
}

export function formatPreview(value, { reveal = false } = {}) {
  if (reveal) return { content: value, redacted: false };
  const result = redact(value);
  return { content: result.value, redacted: result.changed };
}
