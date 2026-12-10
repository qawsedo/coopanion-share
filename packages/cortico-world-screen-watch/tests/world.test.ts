import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorldHost } from 'cortico/core/types.ts';
import { SCREEN_WATCH_DEFAULTS } from '../src/config.ts';
import { ScreenWatchWorld } from '../src/world.ts';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function hostHarness() {
  const events: Array<{ event: Record<string, unknown>; options: unknown }> = [];
  const host = {
    pushEvent: async (event: Record<string, unknown>, options: unknown) => {
      events.push({ event, options });
      return event;
    },
  } as unknown as WorldHost;
  return { host, events };
}

describe('screen-watch World lifecycle', () => {
  it('retains the three most recent activity events in model context', () => {
    const world = new ScreenWatchWorld({ cfg: structuredClone(SCREEN_WATCH_DEFAULTS), timezone: 'UTC' });

    expect(world.eventContextRetention).toEqual([{ type: 'screen-watch.activity', maxEvents: 3 }]);
  });

  it('selects the environment prompt for the requested language', () => {
    const world = new ScreenWatchWorld({ cfg: structuredClone(SCREEN_WATCH_DEFAULTS), timezone: 'UTC' });

    expect(world.webUi('zh').promptDocs?.[0]?.path).toMatch(/ENV_PROMPT\.md$/);
    expect(world.webUi('en').promptDocs?.[0]?.path).toMatch(/ENV_PROMPT\.en\.md$/);
  });

  it('delivers each completed worker batch once with its display image', async () => {
    const base = await mkdtemp(join(tmpdir(), 'screen-watch-world-'));
    directories.push(base);
    const workerRoot = join(base, 'worker');
    const fixtureRoot = join(base, 'fixture');
    await mkdir(fixtureRoot);
    const imagePath = join(fixtureRoot, 'display.png');
    await writeFile(imagePath, Buffer.from([1, 2, 3]));
    const record = JSON.stringify({
      startedAt: '2026-12-06T10:00:00.000Z',
      endedAt: '2026-12-06T10:01:00.000Z',
      displays: [{ id: 'DISPLAY-A', name: '主屏幕', width: 1920, height: 1080, imagePath }],
    });
    const cfg = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.enabled = true;
    cfg.observation.enabled = true;
    const { host, events } = hostHarness();
    const world = new ScreenWatchWorld({
      cfg,
      timezone: 'Asia/Shanghai',
      tempRoot: workerRoot,
      captureCommand: () => ({
        command: process.execPath,
        args: ['-e', `process.stdout.write(${JSON.stringify(`${record}\n`)}); setInterval(() => {}, 1000);`],
      }),
    });

    await world.start(host);
    await expect.poll(() => events.length, { timeout: 3000 }).toBe(1);

    expect(events[0]?.event).toMatchObject({ type: 'screen-watch.activity', source: 'screen-watch', senderKey: 'screen-watch' });
    expect(events[0]?.options).toEqual({ trigger: 'flush' });
    expect((events[0]?.event.blobs as Array<{ name: string }>).map((blob) => blob.name)).toEqual(['screen-DISPLAY-A.png']);
    await world.stop();
    expect(await readdir(workerRoot)).toEqual([]);
  });

  it('stops capture and prevents later worker records from producing events', async () => {
    const base = await mkdtemp(join(tmpdir(), 'screen-watch-stop-'));
    directories.push(base);
    const workerRoot = join(base, 'worker');
    const fixtureRoot = join(base, 'fixture');
    await mkdir(fixtureRoot);
    const imagePath = join(fixtureRoot, 'display.png');
    await writeFile(imagePath, Buffer.from([1]));
    const first = JSON.stringify({ startedAt: 'a', endedAt: 'b', displays: [{ id: 'A', name: 'A', width: 1, height: 1, imagePath }] });
    const second = JSON.stringify({ startedAt: 'c', endedAt: 'd', displays: [{ id: 'A', name: 'A', width: 1, height: 1, imagePath }] });
    const lines = JSON.stringify(`${first}\n`);
    const cfg = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.enabled = true;
    cfg.observation.enabled = true;
    const { host, events } = hostHarness();
    const world = new ScreenWatchWorld({
      cfg,
      timezone: 'Asia/Shanghai',
      tempRoot: workerRoot,
      captureCommand: () => ({
        command: process.execPath,
        args: ['-e', `process.stdout.write(${lines}); setTimeout(() => process.stdout.write(${JSON.stringify(`${second}\n`)}), 100); setInterval(() => {}, 1000);`],
      }),
    });

    await world.start(host);
    await expect.poll(() => events.length, { timeout: 3000 }).toBe(1);
    await world.stop();
    await new Promise((resolve) => setTimeout(resolve, 180));

    expect(events).toHaveLength(1);
    expect(await readdir(workerRoot)).toEqual([]);
  });

  it('stops capture when observation is disabled in live config', async () => {
    const base = await mkdtemp(join(tmpdir(), 'screen-watch-disabled-'));
    directories.push(base);
    const workerRoot = join(base, 'worker');
    const imagePath = join(base, 'display.png');
    await writeFile(imagePath, Buffer.from([2]));
    const record = JSON.stringify({ startedAt: 'a', endedAt: 'b', displays: [{ id: 'A', name: 'A', width: 1, height: 1, imagePath }] });
    const cfg = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.enabled = true;
    cfg.observation.enabled = true;
    const { host, events } = hostHarness();
    const world = new ScreenWatchWorld({
      cfg,
      timezone: 'Asia/Shanghai',
      tempRoot: workerRoot,
      captureCommand: () => ({
        command: process.execPath,
        args: ['-e', `const fs = require('node:fs'); setInterval(() => { fs.writeFileSync(${JSON.stringify(imagePath)}, Buffer.from([2])); process.stdout.write(${JSON.stringify(`${record}\n`)}); }, 180);`],
      }),
    });

    await world.start(host);
    await expect.poll(() => events.length, { timeout: 3000 }).toBe(1);
    cfg.observation.enabled = false;
    await new Promise((resolve) => setTimeout(resolve, 450));
    const stoppedCount = events.length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    await world.stop();

    expect(events).toHaveLength(stoppedCount);
    expect(await readdir(workerRoot)).toEqual([]);
  });

  it('does not deliver a batch when every display failed capture', async () => {
    const base = await mkdtemp(join(tmpdir(), 'screen-watch-failed-'));
    directories.push(base);
    const cfg = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.enabled = true;
    cfg.observation.enabled = true;
    const { host, events } = hostHarness();
    const record = JSON.stringify({ startedAt: 'a', endedAt: 'b', displays: [{ id: 'A', name: 'A', width: 0, height: 0, error: 'capture failed' }] });
    const world = new ScreenWatchWorld({
      cfg,
      timezone: 'Asia/Shanghai',
      tempRoot: join(base, 'worker'),
      captureCommand: () => ({ command: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(`${record}\n`)}); setInterval(() => {}, 1000);`] }),
    });

    await world.start(host);
    await new Promise((resolve) => setTimeout(resolve, 120));
    await world.stop();

    expect(events).toHaveLength(0);
  });

  it('applies changed sampling settings after the current batch', async () => {
    const base = await mkdtemp(join(tmpdir(), 'screen-watch-config-'));
    directories.push(base);
    const workerRoot = join(base, 'worker');
    const imagePath = join(base, 'display.png');
    await writeFile(imagePath, Buffer.from([3, 2, 1]));
    const record = JSON.stringify({ startedAt: 'a', endedAt: 'b', displays: [{ id: 'A', name: 'A', width: 1, height: 1, imagePath }] });
    const cfg = structuredClone(SCREEN_WATCH_DEFAULTS);
    cfg.enabled = true;
    cfg.observation.enabled = true;
    const launches: number[] = [];
    const { host } = hostHarness();
    const world = new ScreenWatchWorld({
      cfg,
      timezone: 'Asia/Shanghai',
      tempRoot: workerRoot,
      captureCommand: (_script, _dir, settings) => {
        launches.push(settings.framesPerDisplay);
        return {
          command: process.execPath,
          args: ['-e', `const fs = require('node:fs'); setInterval(() => { fs.writeFileSync(${JSON.stringify(imagePath)}, Buffer.from([3, 2, 1])); process.stdout.write(${JSON.stringify(`${record}\n`)}); }, 80);`],
        };
      },
    });

    await world.start(host);
    await expect.poll(() => launches.length, { timeout: 3000 }).toBe(1);
    cfg.observation.framesPerDisplay = 5;
    await expect.poll(() => launches.length, { timeout: 3000 }).toBe(2);
    await world.stop();

    expect(launches).toEqual([3, 5]);
    expect(await readdir(workerRoot)).toEqual([]);
  });
});
