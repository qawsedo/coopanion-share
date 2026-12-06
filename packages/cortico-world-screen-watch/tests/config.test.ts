import { describe, expect, it } from 'vitest';
import { SCREEN_WATCH_DEFAULTS, screenWatchConfigGroup } from '../src/config.ts';

describe('screen-watch config', () => {
  it('defaults observation off with the selected sampling cadence', () => {
    expect(SCREEN_WATCH_DEFAULTS).toMatchObject({
      enabled: false,
      observation: {
        enabled: false,
        sampleIntervalSec: 2,
        batchDurationSec: 60,
        framesPerDisplay: 3,
      },
    });
    expect(SCREEN_WATCH_DEFAULTS.observation.framesPerDisplay).toBe(3);
  });

  it('declares bounded per-display observation settings under its World owner', () => {
    const group = screenWatchConfigGroup('zh');
    expect(group).toMatchObject({ id: 'world:screen-watch', owner: 'world:screen-watch' });
    expect(group.schema.properties['worlds.screen-watch.observation.enabled']?.type).toBe('boolean');
    expect(group.schema.properties['worlds.screen-watch.observation.sampleIntervalSec']).toMatchObject({ type: 'integer', minimum: 1, maximum: 30 });
    expect(group.schema.properties['worlds.screen-watch.observation.batchDurationSec']).toMatchObject({ type: 'integer', minimum: 30, maximum: 300 });
    expect(group.schema.properties['worlds.screen-watch.observation.framesPerDisplay']).toMatchObject({ type: 'integer', minimum: 1, maximum: 30 });
    expect(group.schema.properties['worlds.screen-watch.observation.framesPerDisplay']?.minimum).toBe(1);
  });
});
