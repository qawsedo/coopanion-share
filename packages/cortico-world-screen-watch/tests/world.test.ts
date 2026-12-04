import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Logger, WorldHost } from 'cortico/core/types.ts';
import { SCREEN_WATCH_DEFAULTS, type ScreenWatchConfigSection } from '../src/config.ts';
import { ScreenWatchWorld } from '../src/world.ts';

const roots: string[] = [];
const quietLog = Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error', 'emit', 'child'].map((key) => [key, () => quietLog])) as unknown as Logger;

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'screen-watch-world-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function fixtureWorker() {
  return (outputDir: string, config: ScreenWatchConfigSection['observation']) => {
    const aName = `DISPLAY-A-${config.framesPerDisplay}`;
    const bName = `DISPLAY-B-${config.framesPerDisplay}`;
    const script = [
      "const fs = require('node:fs'); const path = require('node:path');",
      'const out = process.argv[1];',
      "const batch = path.join(out, 'fixture'); fs.mkdirSync(batch, { recursive: true });",
      `const aName = ${JSON.stringify(aName)}; const bName = ${JSON.stringify(bName)};`,
      'const a = path.join(batch, aName + ".png"); const b = path.join(batch, bName + ".png");',
      'fs.writeFileSync(a, Buffer.from([1,2])); fs.writeFileSync(b, Buffer.from([3,4]));',
      "const record = path.join(batch, 'batch.json');",
      "fs.writeFileSync(record, JSON.stringify({ displays: [",
      "{ id: 'a', name: aName, width: 100, height: 200, fromAt: 'start-a', toAt: 'end-a', imagePath: a },",
      "{ id: 'b', name: bName, width: 300, height: 400, fromAt: 'start-b', toAt: 'end-b', imagePath: b }]}));",
      'process.stdout.write(Buffer.from(record).toString("base64") + "\\n"); setInterval(() => {}, 1000);',
    ].join('');
    return spawn(process.execPath, ['-e', script, outputDir], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  };
}

function makeHost(
  events: Array<{ event: Record<string, unknown>; options?: { trigger?: string } }>,
  afterPush?: (event: Record<string, unknown>) => void,
): WorldHost {
  return {
    pushEvent: async (event: Parameters<WorldHost['pushEvent']>[0], options?: Parameters<WorldHost['pushEvent']>[1]) => {
      events.push({ event: event as Record<string, unknown>, options });
      afterPush?.(event as Record<string, unknown>);
      return { ...event, cursor: events.length, origin: 'external' } as never;
    },
    log: quietLog,
  } as unknown as WorldHost;
}

describe('screen-watch World lifecycle', () => {
  it('delivers one flush event with all display images and removes capture files on stop', async () => {
    const root = await makeRoot();
    const cfg: ScreenWatchConfigSection = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.observation.enabled = true;
    const events: Array<{ event: Record<string, unknown>; options?: { trigger?: string } }> = [];
    const world = new ScreenWatchWorld({ cfg, timezone: 'UTC', platform: 'win32', runtimeDir: root, spawnWorker: fixtureWorker() });
    await world.start(makeHost(events));
    await vi.waitFor(() => expect(events).toHaveLength(1));

    const [{ event, options }] = events;
    expect(event).toMatchObject({ type: 'screen-watch.activity', source: 'screen-watch', senderKey: 'screen-watch' });
    expect(event.ts).toEqual(expect.any(String));
    expect(event.text).toContain('DISPLAY-A-3');
    expect(event.text).toContain('DISPLAY-B-3');
    expect((event.blobs as Array<{ name: string; mime: string }>).map(({ name, mime }) => ({ name, mime }))).toEqual([
      { name: 'DISPLAY-A-3.png', mime: 'image/png' },
      { name: 'DISPLAY-B-3.png', mime: 'image/png' },
    ]);
    expect(options).toEqual({ trigger: 'flush' });

    const files = await import('node:fs/promises').then(({ readdir }) => readdir(root));
    expect(files).toHaveLength(1);
    await world.stop();
    expect(await import('node:fs/promises').then(({ readdir }) => readdir(root))).toEqual([]);
    expect(events).toHaveLength(1);
  });

  it('does not start capture when observation is disabled', async () => {
    const cfg: ScreenWatchConfigSection = structuredClone(SCREEN_WATCH_DEFAULTS);
    const events: Array<{ event: Record<string, unknown> }> = [];
    const world = new ScreenWatchWorld({ cfg, timezone: 'UTC', spawnWorker: () => { throw new Error('worker should not start'); } });
    await world.start(makeHost(events));
    await new Promise((resolve) => setTimeout(resolve, 80));
    await world.stop();
    expect(events).toEqual([]);
  });

  it('applies capture changes after a completed batch', async () => {
    const root = await makeRoot();
    const cfg: ScreenWatchConfigSection = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.observation.enabled = true;
    const events: Array<{ event: Record<string, unknown>; options?: { trigger?: string } }> = [];
    const world = new ScreenWatchWorld({ cfg, timezone: 'UTC', platform: 'win32', runtimeDir: root, spawnWorker: fixtureWorker() });
    await world.start(makeHost(events, () => { cfg.observation.framesPerDisplay = 7; }));
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events[0].event.text).toContain('DISPLAY-A-3');
    expect(events[1].event.text).toContain('DISPLAY-A-7');
    await world.stop();
  });

  it('stops the worker and clears capture files when observation is turned off', async () => {
    const root = await makeRoot();
    const cfg: ScreenWatchConfigSection = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.observation.enabled = true;
    const events: Array<{ event: Record<string, unknown>; options?: { trigger?: string } }> = [];
    const world = new ScreenWatchWorld({ cfg, timezone: 'UTC', platform: 'win32', runtimeDir: root, spawnWorker: fixtureWorker() });
    await world.start(makeHost(events));
    await vi.waitFor(() => expect(events).toHaveLength(1));
    cfg.observation.enabled = false;
    await vi.waitFor(async () => expect(await readdir(root)).toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 80));
    await world.stop();
    expect(events).toHaveLength(1);
  });
});
