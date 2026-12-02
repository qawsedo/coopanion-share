import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseRemoteRequest, parseGrantChoice, grantExpiresAt, auditSummary } = require('../app/sync/remote-agent-protocol.cjs');

describe('remote agent protocol', () => {
  it('accepts bounded capability requests and redacts action payloads in audits', () => {
    const request = parseRemoteRequest({ requestId: 'request-12345678', capability: 'screen', summary: '查看当前屏幕', payload: { display: 1 } });
    expect(request).toMatchObject({ requestId: 'request-12345678', capability: 'screen', summary: '查看当前屏幕' });
    expect(auditSummary(request)).toEqual({ requestId: 'request-12345678', capability: 'screen', summary: '查看当前屏幕' });
  });

  it('supports one-shot, timed and permanent grants with explicit duration limits', () => {
    expect(parseGrantChoice({ mode: 'once' })).toEqual({ mode: 'once' });
    expect(parseGrantChoice({ mode: 'timed', minutes: 10 })).toEqual({ mode: 'timed', minutes: 10 });
    expect(parseGrantChoice({ mode: 'end-of-day' })).toEqual({ mode: 'end-of-day' });
    expect(parseGrantChoice({ mode: 'permanent', confirm: true })).toEqual({ mode: 'permanent', confirm: true });
    expect(() => parseGrantChoice({ mode: 'timed', minutes: 0 })).toThrow(/duration/iu);
    expect(() => parseGrantChoice({ mode: 'permanent', confirm: false })).toThrow(/confirm/iu);
    expect(grantExpiresAt({ mode: 'once' }, Date.parse('2026-12-01T09:00:00.000Z'))).toBeNull();
  });

  it('rejects unsupported capabilities, oversized summaries and arbitrary executable payloads', () => {
    expect(() => parseRemoteRequest({ requestId: 'request-12345678', capability: 'shell', summary: 'run' })).toThrow(/capability/iu);
    expect(() => parseRemoteRequest({ requestId: 'request-12345678', capability: 'input', summary: 'x'.repeat(501) })).toThrow(/summary/iu);
    expect(() => parseRemoteRequest({ requestId: 'request-12345678', capability: 'input', summary: 'type', payload: { javascript: 'alert(1)' } })).toThrow(/payload/iu);
  });
});
