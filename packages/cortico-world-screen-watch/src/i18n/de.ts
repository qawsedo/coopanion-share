import type { ScreenWatchText } from './index.ts';

const de: ScreenWatchText = {
  group: 'Bildschirmbeobachtung',
  enabled: 'Fortlaufend beobachten',
  enabledDescription: 'Erfasst regelmäßig alle verbundenen Bildschirme und sendet die Bilder an das Modell.',
  sampleInterval: 'Abtastintervall',
  sampleIntervalDescription: 'Sekunden zwischen lokalen Bildschirmaufnahmen.',
  batchDuration: 'Zusammenfassungsintervall',
  batchDurationDescription: 'Sekunden zwischen den Bildpaketen, die an das Modell gesendet werden.',
  framesPerDisplay: 'Bilder pro Bildschirm',
  framesPerDisplayDescription: 'Anzahl der Bilder je Bildschirm und Paket.',
  promptTitle: 'Screen Watch · Umgebungshinweis',
  promptDescription: 'Anleitung zur Auswertung von Bildschirmbeobachtungen.',
  historyTitle: 'Bildschirmverlauf',
  historyLoading: 'Bildschirmverlauf wird geladen…',
  historyFailed: 'Der Bildschirmverlauf konnte nicht geladen werden.',
  historyEmpty: 'Noch keine Bildschirmbeobachtungen.',
  historyOlder: 'Frühere Beobachtungen',
  historyDisplays: 'Bildschirme',
  historyImageFailed: 'Dieses Bild konnte nicht geladen werden.',
};

export default de;
