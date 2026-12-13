import type { ScreenWatchText } from './index.ts';

const ja: ScreenWatchText = {
  group: '画面の観察',
  enabled: '継続して観察',
  enabledDescription: '有効にすると、接続中のすべてのディスプレイを定期的に撮影し、画像をモデルに送信します。',
  sampleInterval: 'サンプリング間隔',
  sampleIntervalDescription: 'ローカルで画面を撮影する間隔（秒）。',
  batchDuration: '集計周期',
  batchDurationDescription: '画面画像をまとめてモデルに送信する間隔（秒）。',
  framesPerDisplay: 'ディスプレイごとのフレーム数',
  framesPerDisplayDescription: '1 回のバッチで各ディスプレイから送信するフレーム数。',
  promptTitle: '画面観察の環境プロンプト',
  promptDescription: '画面観察バッチの解釈方法をモデルに伝えます。',
  historyTitle: '画面履歴',
  historyLoading: '画面履歴を読み込み中…',
  historyFailed: '画面履歴を読み込めませんでした。',
  historyEmpty: '画面の記録はありません。',
  historyOlder: '以前の記録',
  historyDisplays: 'ディスプレイ',
  historyImageFailed: 'この画像を読み込めませんでした。',
};

export default ja;
