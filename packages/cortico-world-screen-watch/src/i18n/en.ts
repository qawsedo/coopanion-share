import type { ScreenWatchText } from './types.ts';

const en: ScreenWatchText = {
  group: 'Screen watch', observation: 'Continuous observation',
  observationDescription: 'Capture every display locally. Individual samples use no model input; batch images do, with usage growing by display and frame count.',
  sampleIntervalSec: 'Sample interval', sampleIntervalDescription: 'Capture locally at this interval. Individual samples are not sent to the model.',
  batchDurationSec: 'Summary interval', batchDurationDescription: 'Capture duration for each batch; one summary image is made for each display at the end.',
  framesPerDisplay: 'Frames per display', framesPerDisplayDescription: 'Number of sampled frames in each display summary image.',
  envPromptTitle: 'Screen watch prompt', envPromptDescription: 'Describes screen activity events and their image attachments.',
  seconds: 's', frames: 'frames',
};

export default en;
