import { describe, expect, it } from 'vitest';
import {
  CUT_MID_MAX,
  CUT_MID_MIN,
  DEFAULT_TUNING,
  getTuning,
  resetTuning,
  setTuning,
} from '../src/tuning.js';

describe('识别的集中旋钮', () => {
  it('默认就是量出来的那一套', () => {
    resetTuning();
    expect(getTuning()).toEqual(DEFAULT_TUNING);
  });

  it('只改给定的字段', () => {
    resetTuning();
    setTuning({ topK: 12 });
    expect(getTuning().topK).toBe(12);
    expect(getTuning().cutMid).toBe(DEFAULT_TUNING.cutMid);
    expect(getTuning().structures).toBe(DEFAULT_TUNING.structures);
  });

  it('切分松紧夹在范围内', () => {
    resetTuning();
    setTuning({ cutMid: 99 });
    expect(getTuning().cutMid).toBe(CUT_MID_MAX);
    setTuning({ cutMid: -1 });
    expect(getTuning().cutMid).toBe(CUT_MID_MIN);
    setTuning({ cutMid: Number.NaN });
    expect(getTuning().cutMid).toBe(CUT_MID_MIN);
  });

  it('恢复默认', () => {
    resetTuning();
    setTuning({ cutMid: 0.12, topK: 4, structures: false });
    resetTuning();
    expect(getTuning()).toEqual(DEFAULT_TUNING);
  });
});
