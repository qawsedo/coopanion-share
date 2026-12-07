import MEME_MANAGER from 'cortico-world-meme-manager';
import type { WorldDefinition, WorldSection } from 'cortico/world.ts';

/** Shipped Worlds remain disabled until enabled in this device's configuration. */
export async function optionalWorlds(platform: NodeJS.Platform = process.platform): Promise<WorldDefinition<WorldSection>[]> {
  const worlds = [MEME_MANAGER] as WorldDefinition<WorldSection>[];
  if (platform === 'win32') worlds.push((await import('cortico-world-screen-watch')).default as WorldDefinition<WorldSection>);
  return worlds;
}
