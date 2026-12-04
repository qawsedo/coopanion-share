import type { ScreenWatchText } from './types.ts';

const zhHant: ScreenWatchText = {
  group: '螢幕觀察', observation: '持續觀察',
  observationDescription: '在本機擷取所有顯示器。單張取樣不會呼叫模型；每批傳送的圖片會消耗模型用量，並隨顯示器數量和每螢幕影格數增加。',
  sampleIntervalSec: '取樣間隔', sampleIntervalDescription: '每隔指定秒數在本機取樣一次，單張影格不會傳送給模型。',
  batchDurationSec: '摘要間隔', batchDurationDescription: '每批擷取時間；結束後為每台顯示器產生一張摘要圖。',
  framesPerDisplay: '每螢幕傳送影格數', framesPerDisplayDescription: '每張顯示器摘要圖包含的取樣影格數。',
  envPromptTitle: '螢幕觀察提示詞', envPromptDescription: '說明螢幕觀察事件及其圖片附件。',
  seconds: '秒', frames: '格',
};

export default zhHant;
