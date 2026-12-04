import type { Language } from 'cortico/core/language.ts';
import de from './de.ts';
import en from './en.ts';
import es419 from './es-419.ts';
import fr from './fr.ts';
import it from './it.ts';
import ja from './ja.ts';
import ko from './ko.ts';
import ptBR from './pt-BR.ts';
import ru from './ru.ts';
import zhHant from './zh-Hant.ts';
import zh from './zh.ts';
import type { ScreenWatchText } from './types.ts';

const TEXT: Record<Language, ScreenWatchText> = {
  zh, 'zh-Hant': zhHant, en, ja, ko, fr, de, 'es-419': es419, 'pt-BR': ptBR, it, ru,
};

export function screenWatchText(language: Language): ScreenWatchText {
  return TEXT[language];
}

export type { ScreenWatchText } from './types.ts';
