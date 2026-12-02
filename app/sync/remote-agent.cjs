const { parseGrantChoice, parseRemoteRequest } = require('./remote-agent-protocol.cjs');

function createRemoteAgentDesktop({ permissions, confirm, execute, now = () => Date.now() }) {
  if (!permissions || typeof permissions.check !== 'function' || typeof permissions.grant !== 'function' || typeof confirm !== 'function' || typeof execute !== 'function') throw new TypeError('invalid remote agent desktop');
  return Object.freeze({
    async handle(input) {
      const request = parseRemoteRequest(input);
      let granted = permissions.check(request.capability, now());
      let choice = null;
      if (!granted) {
        choice = parseGrantChoice(await confirm({ ...request, stage: 'initial' }));
        if (choice.mode === 'permanent') {
          const second = await confirm({ ...request, stage: 'permanent-confirmation' });
          if (second?.mode !== 'permanent' || second.confirm !== true) throw new Error('remote_permission_denied');
        }
        permissions.grant(request.capability, choice, now());
        granted = true;
      }
      if (!granted) throw new Error('remote_permission_denied');
      const result = await execute(request);
      if (choice?.mode === 'once' || permissions.state().capabilities?.[request.capability]?.mode === 'once') permissions.consume(request.capability, now());
      return result;
    },
  });
}

module.exports = { createRemoteAgentDesktop };
