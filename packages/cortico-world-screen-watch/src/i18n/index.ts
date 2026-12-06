import type { Language } from 'cortico/core/language.ts';
import zh from './zh.ts';
import zhHant from './zh-Hant.ts';
import en from './en.ts';
import ja from './ja.ts';
import ko from './ko.ts';
import fr from './fr.ts';
import de from './de.ts';
import es419 from './es-419.ts';
import ptBR from './pt-BR.ts';
import it from './it.ts';
import ru from './ru.ts';

export type ScreenWatchText = typeof zh;

export const SCREEN_WATCH_TEXT: Readonly<Record<Language, ScreenWatchText>> = {
  zh, 'zh-Hant': zhHant, en, ja, ko, fr, de, 'es-419': es419, 'pt-BR': ptBR, it, ru,
};

export function screenWatchText(language: Language = 'zh'): ScreenWatchText {
  return SCREEN_WATCH_TEXT[language];
}
