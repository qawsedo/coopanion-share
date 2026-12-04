import { describe, expect, it } from 'vitest';
import { coerceGroupValues } from 'cortico/core/config-schema.ts';
import { SCREEN_WATCH_DEFAULTS, screenWatchConfigGroup } from '../src/config.ts';

describe('screen-watch configuration', () => {
  it('defaults to no capture and declares bounded observation settings', () => {
    expect(SCREEN_WATCH_DEFAULTS).toMatchObject({
      enabled: false,
      observation: { enabled: false, sampleIntervalSec: 2, batchDurationSec: 60, framesPerDisplay: 3 },
    });

    const group = screenWatchConfigGroup('zh');
    expect(group.id).toBe('world:screen-watch');
    expect(group.owner).toBe('world:screen-watch');
    expect(group.schema.properties).toMatchObject({
      'worlds.screen-watch.observation.enabled': { type: 'boolean' },
      'worlds.screen-watch.observation.sampleIntervalSec': { type: 'integer', minimum: 1, maximum: 30 },
      'worlds.screen-watch.observation.batchDurationSec': { type: 'integer', minimum: 30, maximum: 300 },
      'worlds.screen-watch.observation.framesPerDisplay': { type: 'integer', minimum: 1, maximum: 30 },
    });
    expect(coerceGroupValues(group, {
      'worlds.screen-watch.observation.framesPerDisplay': SCREEN_WATCH_DEFAULTS.observation.framesPerDisplay,
    }, 'zh')).toEqual({ values: {
      'worlds.screen-watch.observation.framesPerDisplay': SCREEN_WATCH_DEFAULTS.observation.framesPerDisplay,
    } });
  });
});
