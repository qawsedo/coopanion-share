import type { WorldDefinition } from 'cortico/world.ts';
import { systemLanguage } from 'cortico/core/language.ts';
import { SCREEN_WATCH_DEFAULTS, SCREEN_WATCH_ID, screenWatchConfigGroup, type ScreenWatchConfigSection } from './config.ts';
import { ScreenWatchWorld } from './world.ts';
import { screenWatchText } from './i18n/index.ts';
import { MODEL_TEXT } from './model-text.ts';

export const SCREEN_WATCH: WorldDefinition<ScreenWatchConfigSection> = {
  id: SCREEN_WATCH_ID,
  get label() { return screenWatchText(systemLanguage()).group; },
  defaults: () => structuredClone(SCREEN_WATCH_DEFAULTS),
  preflight: () => {
    if (process.platform !== 'win32') throw new Error('Screen watch is available on Windows');
  },
  create: (ctx) => new ScreenWatchWorld({ cfg: ctx.cfg, timezone: ctx.timezone, packageDir: ctx.packageDir }),
  describe: {
    tools: [],
    events: [{
      type: 'screen-watch.activity',
      description: {
        zh: '按配置间隔汇总各显示器画面的观察事件，附件按显示器分别标记。',
        en: MODEL_TEXT.eventDescription,
      },
      trigger: 'flush',
    }],
  },
};
