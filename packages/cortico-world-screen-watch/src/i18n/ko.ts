import type { ScreenWatchText } from './types.ts';

const ko: ScreenWatchText = {
  group: '화면 관찰', observation: '지속 관찰',
  observationDescription: '모든 디스플레이를 로컬에서 캡처합니다. 개별 샘플은 모델을 호출하지 않습니다. 배치 이미지의 모델 입력 사용량은 디스플레이와 프레임 수에 따라 늘어납니다.',
  sampleIntervalSec: '샘플 간격', sampleIntervalDescription: '지정한 초마다 로컬에서 캡처합니다. 개별 샘플은 모델에 전송되지 않습니다.',
  batchDurationSec: '요약 간격', batchDurationDescription: '배치별 캡처 시간입니다. 종료 시 디스플레이마다 요약 이미지 하나를 만듭니다.',
  framesPerDisplay: '디스플레이별 전송 프레임', framesPerDisplayDescription: '각 디스플레이 요약 이미지에 포함할 샘플 수입니다.',
  envPromptTitle: '화면 관찰 프롬프트', envPromptDescription: '화면 관찰 이벤트와 이미지 첨부를 설명합니다.',
  seconds: '초', frames: '프레임',
};

export default ko;
