import type { ScreenWatchText } from './types.ts';

const es419: ScreenWatchText = {
  group: 'Observación de pantallas', observation: 'Observación continua',
  observationDescription: 'Captura todas las pantallas localmente. Las capturas individuales no usan el modelo; el consumo de las imágenes de resumen aumenta con la cantidad de pantallas e imágenes.',
  sampleIntervalSec: 'Intervalo de captura', sampleIntervalDescription: 'Captura localmente con este intervalo. Las capturas individuales no se envían al modelo.',
  batchDurationSec: 'Intervalo del resumen', batchDurationDescription: 'Duración de captura de cada lote; al terminar se crea una imagen de resumen por pantalla.',
  framesPerDisplay: 'Imágenes por pantalla', framesPerDisplayDescription: 'Cantidad de capturas incluidas en el resumen de cada pantalla.',
  envPromptTitle: 'Instrucciones de observación', envPromptDescription: 'Describe los eventos de actividad y sus imágenes adjuntas.',
  seconds: 's', frames: 'imágenes',
};

export default es419;
