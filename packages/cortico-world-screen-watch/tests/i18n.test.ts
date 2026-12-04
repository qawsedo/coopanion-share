import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from 'cortico/core/language.ts';
import { screenWatchConfigGroup } from '../src/config.ts';
import { SCREEN_WATCH } from '../src/definition.ts';
import { screenWatchText } from '../src/i18n/index.ts';

describe('screen-watch settings text', () => {
  it('provides labels and descriptions for every application language', () => {
    for (const language of LANGUAGES) {
      const text = screenWatchText(language);
      const group = screenWatchConfigGroup(language);
      expect(group.schema.title).toBe(text.group);
      expect(group.schema.properties['worlds.screen-watch.observation.enabled']).toMatchObject({ title: text.observation, description: expect.any(String) });
      expect(group.schema.properties['worlds.screen-watch.observation.sampleIntervalSec']).toMatchObject({ title: text.sampleIntervalSec, description: expect.any(String) });
      expect(group.schema.properties['worlds.screen-watch.observation.batchDurationSec']).toMatchObject({ title: text.batchDurationSec, description: expect.any(String) });
      expect(group.schema.properties['worlds.screen-watch.observation.framesPerDisplay']).toMatchObject({ title: text.framesPerDisplay, description: expect.any(String) });
      expect(text.envPromptTitle.length).toBeGreaterThan(0);
      expect(text.envPromptDescription.length).toBeGreaterThan(0);
    }
  });

  it('keeps the generated extension description aligned with its event and prompt', async () => {
    const generated = JSON.parse(await readFile(new URL('../describe.json', import.meta.url), 'utf8')) as {
      events: Array<{ type: string; trigger: string }>;
      prompts: Array<{ key: string; role: string; content: string }>;
    };
    expect(generated.events).toEqual(SCREEN_WATCH.describe?.events);
    expect(generated.prompts).toHaveLength(1);
    expect(generated.prompts[0]).toMatchObject({ key: 'worlds.screen-watch.envPrompt', role: 'envPrompt' });
    expect(generated.prompts[0].content).toContain('one `screen-watch.activity` event');
  });
});
