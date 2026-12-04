import type { ScreenWatchText } from './types.ts';

const ptBR: ScreenWatchText = {
  group: 'Observação de telas', observation: 'Observação contínua',
  observationDescription: 'Capture todas as telas localmente. Capturas individuais não usam o modelo; o consumo das imagens de resumo aumenta com o número de telas e imagens.',
  sampleIntervalSec: 'Intervalo de captura', sampleIntervalDescription: 'Capture localmente neste intervalo. As capturas individuais não são enviadas ao modelo.',
  batchDurationSec: 'Intervalo do resumo', batchDurationDescription: 'Duração da captura de cada lote; ao final, uma imagem de resumo é criada para cada tela.',
  framesPerDisplay: 'Imagens por tela', framesPerDisplayDescription: 'Quantidade de capturas incluídas no resumo de cada tela.',
  envPromptTitle: 'Instruções de observação', envPromptDescription: 'Descreve os eventos de atividade e as imagens anexadas.',
  seconds: 's', frames: 'imagens',
};

export default ptBR;
