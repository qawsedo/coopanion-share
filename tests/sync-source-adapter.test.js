import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSyncSourceAdapter } = require('../app/sync/source-adapter.cjs');
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const homeDir = mkdtempSync(join(tmpdir(), 'coo-sync-sources-'));
  roots.push(homeDir);
  const deployment = join(homeDir, 'companion');
  mkdirSync(join(deployment, 'workspace'), { recursive: true });
  mkdirSync(join(deployment, 'data', 'runs', 'r-fixture'), { recursive: true });
  writeFileSync(join(deployment, 'workspace', 'PARTNER.md'), 'shared memory\n');
  writeFileSync(join(deployment, 'data', 'runs', 'r-fixture', 'transcript.jsonl'), `${JSON.stringify({
    kind: 'item', run: 'r-fixture', index: 0, item: { type: 'message', role: 'user', content: 'hello' },
  })}\n`);
  writeFileSync(join(deployment, 'config.json'), JSON.stringify({
    displayName: 'Coo', worlds: { 'desktop-pet': { enabled: true } },
    providers: { local: { secret: 'must stay local', model: 'fixture-model' } },
  }));
  return { homeDir, deployment };
}

describe('desktop sync sources', () => {
  it('collects memory files and transcript records while sharing only allowlisted config', () => {
    const { homeDir } = fixture();
    const source = createSyncSourceAdapter({ homeDir });

    const records = source.scan();
    expect(records).toEqual(expect.arrayContaining([
      expect.objectContaining({ objectId: `memory/p${Buffer.from('PARTNER.md').toString('hex')}`, objectType: 'memory', payload: { kind: 'file', path: `p${Buffer.from('PARTNER.md').toString('hex')}`, contentBase64: Buffer.from('shared memory\n').toString('base64') } }),
      expect.objectContaining({ objectId: expect.stringMatching(/^conversation\//u), objectType: 'conversation', payload: expect.objectContaining({ kind: 'transcript-record' }) }),
      expect.objectContaining({ objectId: 'shared-config', objectType: 'shared-config', payload: { displayName: 'Coo' } }),
    ]));
    expect(JSON.stringify(records)).not.toContain('must stay local');
    expect(JSON.stringify(records)).not.toContain('desktop-pet');
  });

  it('applies a remote memory file under the workspace and rejects paths outside it', () => {
    const { homeDir, deployment } = fixture();
    const source = createSyncSourceAdapter({ homeDir });
    source.apply({ objectId: `memory/p${Buffer.from('partner').toString('hex')}/p${Buffer.from('new.md').toString('hex')}`, objectType: 'memory', payload: {
      kind: 'file', path: `p${Buffer.from('partner').toString('hex')}/p${Buffer.from('new.md').toString('hex')}`,
      contentBase64: Buffer.from('remote note\n').toString('base64'),
    } });
    expect(readFileSync(join(deployment, 'workspace', 'partner', 'new.md'), 'utf8')).toBe('remote note\n');
    expect(() => source.apply({ objectId: 'memory/p2e2e', objectType: 'memory', payload: { kind: 'file', contentBase64: '' } }))
      .toThrow('invalid_sync_memory_path');
  });
});
