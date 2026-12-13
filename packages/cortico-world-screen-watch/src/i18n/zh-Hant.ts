import type { ScreenWatchText } from './index.ts';

const zhHant: ScreenWatchText = {
  group: '螢幕觀察',
  enabled: '持續觀察',
  enabledDescription: '開啟後定期擷取所有已連接顯示器的畫面並傳送給模型。',
  sampleInterval: '取樣間隔',
  sampleIntervalDescription: '兩次本機螢幕取樣之間的秒數。',
  batchDuration: '整理週期',
  batchDurationDescription: '每批螢幕畫面整理並傳送給模型的間隔秒數。',
  framesPerDisplay: '每個螢幕的影格數',
  framesPerDisplayDescription: '每批從每個顯示器傳送的畫面影格數。',
  promptTitle: '螢幕觀察環境提示詞',
  promptDescription: '說明模型如何理解螢幕觀察批次。',
  historyTitle: '螢幕紀錄',
  historyLoading: '正在載入螢幕紀錄…',
  historyFailed: '無法載入螢幕紀錄。',
  historyEmpty: '目前沒有螢幕紀錄。',
  historyOlder: '更早紀錄',
  historyDisplays: '顯示器',
  historyImageFailed: '無法載入這張圖片。',
};

export default zhHant;
