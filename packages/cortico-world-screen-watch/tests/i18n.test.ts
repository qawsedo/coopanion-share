import { describe, expect, it } from 'vitest';
import { LANGUAGES } from 'cortico/core/language.ts';
import { screenWatchConfigGroup } from '../src/config.ts';
import { screenWatchText } from '../src/i18n/index.ts';

describe('screen-watch configuration text', () => {
  it('provides translated labels for each supported language', () => {
    const groupTitles = LANGUAGES.map((language) => {
      const text = screenWatchText(language);
      const group = screenWatchConfigGroup(language);
      expect(group.schema.title).toBe(text.group);
      expect(Object.values(text).every((value) => value.trim().length > 0)).toBe(true);
      expect(Object.values(group.schema.properties).every((property) => property.title.trim().length > 0)).toBe(true);
      return text.group;
    });

    expect(new Set(groupTitles).size).toBe(LANGUAGES.length);
  });
});
