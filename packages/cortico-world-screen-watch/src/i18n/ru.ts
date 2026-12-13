import type { ScreenWatchText } from './index.ts';

const ru: ScreenWatchText = {
  group: 'Наблюдение за экраном',
  enabled: 'Наблюдать постоянно',
  enabledDescription: 'При включении периодически снимает все подключённые дисплеи и отправляет изображения модели.',
  sampleInterval: 'Интервал снимков',
  sampleIntervalDescription: 'Интервал между локальными снимками экрана в секундах.',
  batchDuration: 'Период сводки',
  batchDurationDescription: 'Интервал между наборами изображений, отправляемыми модели, в секундах.',
  framesPerDisplay: 'Кадров на дисплей',
  framesPerDisplayDescription: 'Количество кадров с каждого дисплея в одном наборе.',
  promptTitle: 'Screen Watch · Контекстная подсказка',
  promptDescription: 'Инструкции по интерпретации наборов наблюдений экрана.',
  historyTitle: 'История экрана',
  historyLoading: 'Загрузка истории экрана…',
  historyFailed: 'Не удалось загрузить историю экрана.',
  historyEmpty: 'Наблюдений экрана пока нет.',
  historyOlder: 'Предыдущие наблюдения',
  historyDisplays: 'Дисплеи',
  historyImageFailed: 'Не удалось загрузить это изображение.',
};

export default ru;
