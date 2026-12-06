import type { WorldDefinition } from 'cortico/world.ts';
import { SCREEN_WATCH_DEFAULTS, type ScreenWatchConfigSection } from './config.ts';
import { ScreenWatchWorld } from './world.ts';

export const SCREEN_WATCH: WorldDefinition<ScreenWatchConfigSection> = {
  id: 'screen-watch',
  label: 'Screen Watch',
  defaults: () => ({ ...SCREEN_WATCH_DEFAULTS, observation: { ...SCREEN_WATCH_DEFAULTS.observation } }),
  create: (ctx) => new ScreenWatchWorld({ cfg: ctx.cfg, timezone: ctx.timezone }),
  describe: {
    tools: [],
    events: [{
      type: 'screen-watch.activity',
      description: {
        zh: '所有可用显示器在一个观察周期内采集的画面。',
        en: 'Images captured from every available display during one observation batch.',
      },
    }],
  },
};
