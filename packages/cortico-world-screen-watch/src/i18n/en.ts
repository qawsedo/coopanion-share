import type { ScreenWatchText } from './index.ts';

const en: ScreenWatchText = {
  group: 'Screen observation',
  enabled: 'Observe continuously',
  enabledDescription: 'When enabled, periodically capture every connected display and send its images to the model.',
  sampleInterval: 'Sample interval',
  sampleIntervalDescription: 'Seconds between local screen samples.',
  batchDuration: 'Batch duration',
  batchDurationDescription: 'Seconds between screen batches sent to the model.',
  framesPerDisplay: 'Frames per display',
  framesPerDisplayDescription: 'Frames sent for each display in one batch.',
  promptTitle: 'Screen Watch · Environment prompt',
  promptDescription: 'Instructions for interpreting screen observation batches.',
  historyTitle: 'Screen history',
  historyLoading: 'Loading screen history…',
  historyFailed: 'Screen history could not be loaded.',
  historyEmpty: 'No screen observations yet.',
  historyOlder: 'Earlier observations',
  historyDisplays: 'Displays',
  historyImageFailed: 'This image could not be loaded.',
};

export default en;
