import type { ScreenWatchText } from './index.ts';

const es419: ScreenWatchText = {
  group: 'Observación de pantalla',
  enabled: 'Observar continuamente',
  enabledDescription: 'Al activarlo, captura periódicamente todas las pantallas conectadas y envía las imágenes al modelo.',
  sampleInterval: 'Intervalo de captura',
  sampleIntervalDescription: 'Segundos entre capturas locales de pantalla.',
  batchDuration: 'Frecuencia de resumen',
  batchDurationDescription: 'Segundos entre los grupos de imágenes enviados al modelo.',
  framesPerDisplay: 'Fotogramas por pantalla',
  framesPerDisplayDescription: 'Cantidad de fotogramas enviados por pantalla en cada grupo.',
  promptTitle: 'Screen Watch · Instrucciones de contexto',
  promptDescription: 'Instrucciones para interpretar los grupos de observación de pantalla.',
};

export default es419;
