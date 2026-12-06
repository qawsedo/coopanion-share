import { describe, expect, it } from 'vitest';
import { LOCALES, LOCALE_KEYS } from '../src/i18n/index.ts';

describe('market panel translations', () => {
  it('defines the complete panel key set in all eleven languages', () => {
    expect(Object.keys(LOCALES)).toHaveLength(11);
    for (const [language, strings] of Object.entries(LOCALES)) {
      expect(Object.keys(strings).sort(), language).toEqual([...LOCALE_KEYS].sort());
    }
  });
});
