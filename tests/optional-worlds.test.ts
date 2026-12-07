import { expect, it } from 'vitest';
import { optionalWorlds } from '../core/optional-worlds.ts';

it.skipIf(process.platform !== 'win32')('offers disabled screen observation on Windows', async () => {
  const windows = await optionalWorlds('win32');
  expect(windows.map(world => world.id)).toEqual(['meme-manager', 'screen-watch']);
  expect(windows.every(world => world.defaults().enabled === false)).toBe(true);
});

it('offers the disabled gallery on other platforms', async () => {
  for (const platform of ['linux', 'darwin'] as const) {
    const worlds = await optionalWorlds(platform);
    expect(worlds.map(world => world.id)).toEqual(['meme-manager']);
    expect(worlds.every(world => world.defaults().enabled === false)).toBe(true);
  }
});
