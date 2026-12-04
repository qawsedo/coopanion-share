import type { ScreenWatchText } from './types.ts';

const de: ScreenWatchText = {
  group: 'Bildschirmbeobachtung', observation: 'Kontinuierliche Beobachtung',
  observationDescription: 'Alle Bildschirme lokal aufnehmen. Einzelne Aufnahmen benötigen keine Modelleingabe; der Verbrauch der Übersichtsbilder steigt mit Bildschirm- und Bildanzahl.',
  sampleIntervalSec: 'Aufnahmeintervall', sampleIntervalDescription: 'In diesem Abstand lokal aufnehmen. Einzelne Aufnahmen werden nicht an das Modell gesendet.',
  batchDurationSec: 'Zusammenfassungsintervall', batchDurationDescription: 'Aufnahmedauer pro Durchlauf; am Ende wird für jeden Bildschirm ein Übersichtsbild erstellt.',
  framesPerDisplay: 'Bilder pro Bildschirm', framesPerDisplayDescription: 'Anzahl der aufgenommenen Bilder im Übersichtsbild jedes Bildschirms.',
  envPromptTitle: 'Bildschirmhinweise', envPromptDescription: 'Beschreibt Aktivitätsereignisse und ihre Bildanhänge.',
  seconds: 's', frames: 'Bilder',
};

export default de;
