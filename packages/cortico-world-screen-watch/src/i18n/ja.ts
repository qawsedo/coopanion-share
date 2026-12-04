import type { ScreenWatchText } from './types.ts';

const ja: ScreenWatchText = {
  group: '画面の監視', observation: '継続して監視',
  observationDescription: 'すべてのディスプレイをローカルで撮影します。個々のサンプルではモデルを呼び出しません。バッチ画像の入力使用量は画面数とフレーム数に応じて増えます。',
  sampleIntervalSec: 'サンプリング間隔', sampleIntervalDescription: '指定した秒数ごとにローカルで撮影します。個々の画像はモデルに送信されません。',
  batchDurationSec: '要約間隔', batchDurationDescription: '1バッチの撮影時間です。終了時にディスプレイごとの要約画像を作成します。',
  framesPerDisplay: '画面ごとの送信フレーム数', framesPerDisplayDescription: '各ディスプレイの要約画像に含めるサンプル数です。',
  envPromptTitle: '画面監視プロンプト', envPromptDescription: '画面観察イベントと画像添付について説明します。',
  seconds: '秒', frames: 'フレーム',
};

export default ja;
