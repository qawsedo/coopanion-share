import type { ConfigGroup } from 'cortico/core/types.ts';

export interface MemeManagerConfigSection {
  enabled: boolean;
}

export const MEME_MANAGER_DEFAULTS: MemeManagerConfigSection = { enabled: false };

export const MEME_MANAGER_CONFIG_GROUP: ConfigGroup = {
  id: 'world:meme-manager',
  owner: 'world:meme-manager',
  schema: { type: 'object', title: 'Meme Manager', properties: {} },
};
