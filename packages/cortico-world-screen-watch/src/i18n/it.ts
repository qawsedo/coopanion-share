import type { ScreenWatchText } from './types.ts';

const it: ScreenWatchText = {
  group: 'Osservazione degli schermi', observation: 'Osservazione continua',
  observationDescription: 'Acquisisce localmente tutti gli schermi. Le singole immagini non usano il modello; il consumo dei riepiloghi cresce con il numero di schermi e immagini.',
  sampleIntervalSec: 'Intervallo di acquisizione', sampleIntervalDescription: 'Acquisisce localmente a questo intervallo. Le singole immagini non vengono inviate al modello.',
  batchDurationSec: 'Intervallo riepilogo', batchDurationDescription: 'Durata di acquisizione di ogni ciclo; al termine crea un’immagine riepilogativa per ogni schermo.',
  framesPerDisplay: 'Immagini per schermo', framesPerDisplayDescription: 'Numero di immagini campionate incluse nel riepilogo di ogni schermo.',
  envPromptTitle: 'Istruzioni per l’osservazione', envPromptDescription: 'Descrive gli eventi di attività e le immagini allegate.',
  seconds: 's', frames: 'immagini',
};

export default it;
