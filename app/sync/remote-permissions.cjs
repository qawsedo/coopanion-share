const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const { CAPABILITIES, grantExpiresAt, parseGrantChoice } = require('./remote-agent-protocol.cjs');

function createRemotePermissions({ filePath, now = () => Date.now() }) {
  const read = () => {
    if (!existsSync(filePath)) return { version: 1, capabilities: {} };
    const value = JSON.parse(readFileSync(filePath, 'utf8'));
    if (value?.version !== 1 || !value.capabilities || typeof value.capabilities !== 'object' || Array.isArray(value.capabilities)) throw new Error('remote_permissions_corrupt');
    return value;
  };
  const write = value => { mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 }); writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); };
  const valid = capability => { if (!CAPABILITIES.has(capability)) throw new TypeError('invalid capability'); return capability; };
  const check = (capability, at = now()) => {
    valid(capability);
    const entry = read().capabilities[capability];
    if (!entry) return false;
    if (entry.mode === 'permanent') return true;
    if (entry.mode === 'once') return entry.remaining === 1;
    if (!entry.expiresAt || Date.parse(entry.expiresAt) <= at) return false;
    return true;
  };
  return Object.freeze({
    state: read,
    check,
    grant(capability, choice, at = now()) {
      valid(capability);
      const parsed = parseGrantChoice(choice);
      const state = read();
      state.capabilities[capability] = { ...parsed, ...(parsed.mode === 'once' ? { remaining: 1 } : {}), ...(parsed.mode !== 'once' && parsed.mode !== 'permanent' ? { expiresAt: grantExpiresAt(parsed, at) } : {}) };
      write(state);
      return state.capabilities[capability];
    },
    consume(capability, at = now()) {
      if (!check(capability, at)) return false;
      const state = read();
      const entry = state.capabilities[capability];
      if (entry.mode !== 'once') return true;
      delete state.capabilities[capability];
      write(state);
      return true;
    },
    revoke(capability) {
      valid(capability);
      const state = read();
      delete state.capabilities[capability];
      write(state);
    },
  });
}

module.exports = { createRemotePermissions };
