import type { ScreenWatchText } from './index.ts';

const it: ScreenWatchText = {
  group: 'Osservazione dello schermo',
  enabled: 'Osserva continuamente',
  enabledDescription: 'Quando è attiva, acquisisce periodicamente tutti gli schermi collegati e invia le immagini al modello.',
  sampleInterval: 'Intervallo di acquisizione',
  sampleIntervalDescription: 'Secondi tra due acquisizioni locali dello schermo.',
  batchDuration: 'Intervallo di riepilogo',
  batchDurationDescription: 'Secondi tra i gruppi di immagini inviati al modello.',
  framesPerDisplay: 'Fotogrammi per schermo',
  framesPerDisplayDescription: 'Numero di fotogrammi inviati per ogni schermo in un gruppo.',
  promptTitle: 'Screen Watch · Prompt ambientale',
  promptDescription: 'Istruzioni per interpretare i gruppi di osservazione dello schermo.',
  historyTitle: 'Cronologia schermo',
  historyLoading: 'Caricamento della cronologia…',
  historyFailed: 'Impossibile caricare la cronologia dello schermo.',
  historyEmpty: 'Nessuna osservazione dello schermo.',
  historyOlder: 'Osservazioni precedenti',
  historyDisplays: 'Schermi',
  historyImageFailed: 'Impossibile caricare questa immagine.',
};

export default it;
