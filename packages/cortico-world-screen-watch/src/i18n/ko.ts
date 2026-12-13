import type { ScreenWatchText } from './index.ts';

const ko: ScreenWatchText = {
  group: '화면 관찰',
  enabled: '계속 관찰',
  enabledDescription: '켜면 연결된 모든 디스플레이를 주기적으로 캡처해 이미지를 모델에 보냅니다.',
  sampleInterval: '샘플 간격',
  sampleIntervalDescription: '화면을 로컬에서 캡처하는 간격(초)입니다.',
  batchDuration: '요약 주기',
  batchDurationDescription: '화면 이미지를 모아 모델에 보내는 간격(초)입니다.',
  framesPerDisplay: '디스플레이별 프레임 수',
  framesPerDisplayDescription: '한 번에 각 디스플레이에서 보내는 프레임 수입니다.',
  promptTitle: '화면 관찰 환경 프롬프트',
  promptDescription: '화면 관찰 묶음을 해석하는 방법을 모델에 안내합니다.',
  historyTitle: '화면 기록',
  historyLoading: '화면 기록을 불러오는 중…',
  historyFailed: '화면 기록을 불러오지 못했습니다.',
  historyEmpty: '화면 기록이 없습니다.',
  historyOlder: '이전 기록',
  historyDisplays: '디스플레이',
  historyImageFailed: '이미지를 불러오지 못했습니다.',
};

export default ko;
