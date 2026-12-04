import type { ConfigGroup } from 'cortico/core/config-schema.ts';
import type { Language } from 'cortico/core/language.ts';
import type { WorldSection } from 'cortico/world.ts';
import { screenWatchText } from './i18n/index.ts';

export const SCREEN_WATCH_ID = 'screen-watch';
export const SAMPLE_INTERVAL_SEC_RANGE = { min: 1, max: 30 } as const;
export const BATCH_DURATION_SEC_RANGE = { min: 30, max: 300 } as const;
export const FRAMES_PER_DISPLAY_RANGE = { min: 1, max: 30 } as const;

export interface ScreenWatchConfigSection extends WorldSection {
  observation: {
    enabled: boolean;
    sampleIntervalSec: number;
    batchDurationSec: number;
    framesPerDisplay: number;
  };
}

export const SCREEN_WATCH_DEFAULTS: ScreenWatchConfigSection = {
  enabled: false,
  observation: {
    enabled: false,
    sampleIntervalSec: 2,
    batchDurationSec: 60,
    framesPerDisplay: 3,
  },
};

export function screenWatchConfigGroup(language: Language = 'zh'): ConfigGroup {
  const text = screenWatchText(language);
  const prefix = `worlds.${SCREEN_WATCH_ID}.observation`;
  return {
    id: `world:${SCREEN_WATCH_ID}`,
    owner: `world:${SCREEN_WATCH_ID}`,
    schema: {
      type: 'object',
      title: text.group,
      properties: {
        [`${prefix}.enabled`]: { type: 'boolean', title: text.observation, description: text.observationDescription, 'x-hot': true },
        [`${prefix}.sampleIntervalSec`]: {
          type: 'integer', title: text.sampleIntervalSec, description: text.sampleIntervalDescription, minimum: SAMPLE_INTERVAL_SEC_RANGE.min,
          maximum: SAMPLE_INTERVAL_SEC_RANGE.max, 'x-suffix': text.seconds, 'x-hot': true,
        },
        [`${prefix}.batchDurationSec`]: {
          type: 'integer', title: text.batchDurationSec, description: text.batchDurationDescription, minimum: BATCH_DURATION_SEC_RANGE.min,
          maximum: BATCH_DURATION_SEC_RANGE.max, 'x-suffix': text.seconds, 'x-hot': true,
        },
        [`${prefix}.framesPerDisplay`]: {
          type: 'integer', title: text.framesPerDisplay, description: text.framesPerDisplayDescription, minimum: FRAMES_PER_DISPLAY_RANGE.min,
          maximum: FRAMES_PER_DISPLAY_RANGE.max, 'x-suffix': text.frames, 'x-hot': true,
        },
      },
    },
  };
}
