import type { ScreenWatchText } from './index.ts';

const ptBR: ScreenWatchText = {
  group: 'Observação de tela',
  enabled: 'Observar continuamente',
  enabledDescription: 'Quando ativado, captura periodicamente todas as telas conectadas e envia as imagens ao modelo.',
  sampleInterval: 'Intervalo de captura',
  sampleIntervalDescription: 'Segundos entre as capturas locais da tela.',
  batchDuration: 'Período do resumo',
  batchDurationDescription: 'Segundos entre os lotes de imagens enviados ao modelo.',
  framesPerDisplay: 'Quadros por tela',
  framesPerDisplayDescription: 'Quantidade de quadros enviados de cada tela por lote.',
  promptTitle: 'Screen Watch · Prompt de ambiente',
  promptDescription: 'Instruções para interpretar os grupos de observação de tela.',
  historyTitle: 'Histórico de tela',
  historyLoading: 'Carregando o histórico de tela…',
  historyFailed: 'Não foi possível carregar o histórico de tela.',
  historyEmpty: 'Ainda não há observações da tela.',
  historyOlder: 'Observações anteriores',
  historyDisplays: 'Monitores',
  historyImageFailed: 'Não foi possível carregar esta imagem.',
};

export default ptBR;
