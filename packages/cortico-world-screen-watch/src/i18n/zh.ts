import type { ScreenWatchText } from './types.ts';

const zh: ScreenWatchText = {
  group: '屏幕观察', observation: '持续观察',
  observationDescription: '开启后在本机采集所有显示器。单帧采样不调用模型；每批发送的图像会消耗模型用量，随显示器数量和每屏帧数增加。',
  sampleIntervalSec: '采样间隔', sampleIntervalDescription: '每隔指定秒数在本机采样一次，单帧不会发送给模型。',
  batchDurationSec: '汇总间隔', batchDurationDescription: '每批采集持续时间；结束后每块显示器生成一张汇总图。',
  framesPerDisplay: '每屏发送帧数', framesPerDisplayDescription: '每张显示器汇总图包含的采样帧数。',
  envPromptTitle: '屏幕观察提示词', envPromptDescription: '说明屏幕观察事件的内容和附件格式。',
  seconds: '秒', frames: '帧',
};

export default zh;
