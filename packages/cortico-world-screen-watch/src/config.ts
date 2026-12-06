import type { ConfigGroup } from 'cortico/core/config-schema.ts';
import type { Language } from 'cortico/core/language.ts';
import { screenWatchText } from './i18n/index.ts';

export interface ScreenWatchObservationConfig {
  enabled: boolean;
  sampleIntervalSec: number;
  batchDurationSec: number;
  framesPerDisplay: number;
}

export interface ScreenWatchConfigSection {
  enabled: boolean;
  observation: ScreenWatchObservationConfig;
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

const K = 'worlds.screen-watch.observation';

export function screenWatchConfigGroup(language: Language = 'zh'): ConfigGroup {
  const labels = screenWatchText(language);
  return {
    id: 'world:screen-watch',
    owner: 'world:screen-watch',
    schema: {
      type: 'object',
      title: labels.group,
      properties: {
        [`${K}.enabled`]: { type: 'boolean', title: labels.enabled, description: labels.enabledDescription, 'x-hot': true },
        [`${K}.sampleIntervalSec`]: { type: 'integer', title: labels.sampleInterval, description: labels.sampleIntervalDescription, minimum: 1, maximum: 30, 'x-hot': true },
        [`${K}.batchDurationSec`]: { type: 'integer', title: labels.batchDuration, description: labels.batchDurationDescription, minimum: 30, maximum: 300, 'x-hot': true },
        [`${K}.framesPerDisplay`]: { type: 'integer', title: labels.framesPerDisplay, description: labels.framesPerDisplayDescription, minimum: 1, maximum: 30, 'x-hot': true },
      },
    },
  };
}
