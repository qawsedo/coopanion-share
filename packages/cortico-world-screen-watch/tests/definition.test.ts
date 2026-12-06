import { describe, expect, it } from 'vitest';
import { SCREEN_WATCH } from '../src/definition.ts';

describe('screen-watch World definition', () => {
  it('declares a disabled World with one periodic activity event', () => {
    expect(SCREEN_WATCH.id).toBe('screen-watch');
    expect(SCREEN_WATCH.defaults()).toMatchObject({ enabled: false, observation: { enabled: false } });
    expect(SCREEN_WATCH.describe?.events).toEqual([
      {
        type: 'screen-watch.activity',
        description: {
          zh: '所有可用显示器在一个观察周期内采集的画面。',
          en: 'Images captured from every available display during one observation batch.',
        },
      },
    ]);
  });
});
