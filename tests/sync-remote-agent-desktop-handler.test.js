import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRemoteAgentDesktop } = require('../app/sync/remote-agent.cjs');

it('confirms an unknown capability, executes it once, and consumes a one-shot grant', async () => {
  const calls = [];
  const state = { capabilities: {} };
  const permissions = {
    check: capability => state.capabilities[capability]?.mode === 'once',
    grant: (capability, choice) => { state.capabilities[capability] = choice; },
    consume: capability => { delete state.capabilities[capability]; },
    state: () => state,
  };
  const agent = createRemoteAgentDesktop({ permissions, confirm: async () => ({ mode: 'once' }), execute: async request => { calls.push(request.capability); return { ok: true }; } });
  await expect(agent.handle({ requestId: 'desktop-12345678', capability: 'screen', summary: '查看屏幕', payload: {} })).resolves.toEqual({ ok: true });
  expect(calls).toEqual(['screen']);
  expect(state.capabilities.screen).toBeUndefined();
});

it('requires the second confirmation before permanent trust', async () => {
  const prompts = [];
  const permissions = { check: () => false, grant: () => {}, state: () => ({ capabilities: {} }) };
  const agent = createRemoteAgentDesktop({ permissions, confirm: async value => { prompts.push(value.stage); return prompts.length === 1 ? { mode: 'permanent', confirm: true } : { mode: 'once' }; }, execute: async () => ({}) });
  await expect(agent.handle({ requestId: 'desktop-22345678', capability: 'camera', summary: '打开摄像头', payload: {} })).rejects.toThrow(/denied/iu);
  expect(prompts).toEqual(['initial', 'permanent-confirmation']);
});
