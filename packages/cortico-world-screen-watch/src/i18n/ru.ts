import type { ScreenWatchText } from './types.ts';

const ru: ScreenWatchText = {
  group: 'Наблюдение за экранами', observation: 'Непрерывное наблюдение',
  observationDescription: 'Снимайте все дисплеи локально. Отдельные снимки не используют модель; расход на сводные изображения растёт с числом экранов и кадров.',
  sampleIntervalSec: 'Интервал снимков', sampleIntervalDescription: 'Делайте снимки локально с этим интервалом. Отдельные снимки модели не отправляются.',
  batchDurationSec: 'Интервал сводки', batchDurationDescription: 'Длительность сбора снимков; по завершении создаётся сводное изображение для каждого дисплея.',
  framesPerDisplay: 'Кадры на дисплей', framesPerDisplayDescription: 'Количество снимков в сводном изображении каждого дисплея.',
  envPromptTitle: 'Подсказка наблюдения', envPromptDescription: 'Описывает события активности и приложенные изображения.',
  seconds: 'с', frames: 'кадров',
};

export default ru;
