import { describeTools, type WorldDefinition } from 'cortico/world.ts';
import { systemLanguage } from 'cortico/core/language.ts';
import { MEME_MANAGER_DEFAULTS, type MemeManagerConfigSection } from './config.ts';
import { MEME_MANAGER_TOOL_DECLS } from './tools.ts';
import { MemeManagerWorld } from './world.ts';
import { text } from './i18n/index.ts';

export const MEME_MANAGER: WorldDefinition<MemeManagerConfigSection> = {
  id: 'meme-manager',
  get label() { return text(systemLanguage()).title; },
  defaults: () => ({ ...MEME_MANAGER_DEFAULTS }),
  create: (ctx) => new MemeManagerWorld({ dataDir: ctx.dataDir, timezone: ctx.timezone }),
  describe: {
    tools: describeTools(MEME_MANAGER_TOOL_DECLS, {
      meme_show: {
        zh: '从已安装的表情分类中选择一张图片，作为附件返回。',
        en: 'Selects one image from an installed meme category and returns it as an attachment.',
      },
    }),
    events: [],
  },
};
