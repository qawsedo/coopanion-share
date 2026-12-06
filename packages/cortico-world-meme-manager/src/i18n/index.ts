import type { Language } from 'cortico/core/language.ts';
import zh from './zh.ts';
import en from './en.ts';
import zhHant from './zh-Hant.ts';
import ja from './ja.ts';
import ko from './ko.ts';
import fr from './fr.ts';
import de from './de.ts';
import es419 from './es-419.ts';
import ptBR from './pt-BR.ts';
import it from './it.ts';
import ru from './ru.ts';

export type MemeManagerStrings = typeof zh;
export const LOCALE_KEYS = Object.keys(zh) as Array<keyof MemeManagerStrings>;
export const LOCALES: Record<Language, MemeManagerStrings> = {
  zh, en, 'zh-Hant': zhHant, ja, ko, fr, de, 'es-419': es419, 'pt-BR': ptBR, it, ru,
};
export function text(language: Language): MemeManagerStrings { return LOCALES[language]; }
