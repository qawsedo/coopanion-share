import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyPackTree } from '../scripts/pack-copy.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('copyPackTree', () => {
  it('copies runtime files and omits source maps throughout the packaged tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'coopanion-pack-copy-'));
    roots.push(root);
    const source = join(root, 'source');
    const destination = join(root, 'destination');
    mkdirSync(join(source, 'nested'), { recursive: true });
    writeFileSync(join(source, 'main.cjs'), 'runtime');
    writeFileSync(join(source, 'main.cjs.map'), '{}');
    writeFileSync(join(source, 'nested', 'core.js'), 'runtime');
    writeFileSync(join(source, 'nested', 'core.js.map'), '{}');

    copyPackTree(source, destination);

    expect(readFileSync(join(destination, 'main.cjs'), 'utf8')).toBe('runtime');
    expect(readFileSync(join(destination, 'nested', 'core.js'), 'utf8')).toBe('runtime');
    expect(() => readFileSync(join(destination, 'main.cjs.map'))).toThrow();
    expect(() => readFileSync(join(destination, 'nested', 'core.js.map'))).toThrow();
    writeFileSync(join(source, 'main.cjs'), 'updated');
    copyPackTree(source, destination);
    expect(readFileSync(join(destination, 'main.cjs'), 'utf8')).toBe('updated');
  });
});
