import { describe, expect, it } from 'vitest';
import { describePhase, isMissing, isTerminal } from '../src/inference-state';
import type { InferenceStatus } from '../src/types';

function status(partial: Partial<InferenceStatus>): InferenceStatus {
  return { ready: false, endpoint: null, error: null, logPath: null, ...partial };
}

describe('推理服务状态的说法', () => {
  it('宿主给了细节就用它的', () => {
    const text = describePhase(
      status({ phase: 'preparing', detail: '正在准备模型文件 45%（279 / 620 MB）' }),
    );
    expect(text).toBe('正在准备模型文件 45%（279 / 620 MB）');
  });

  it('没有细节就按阶段说', () => {
    expect(describePhase(status({ phase: 'starting' }))).toBe('正在启动本地推理服务');
    expect(describePhase(status({ phase: 'preparing' }))).toBe('正在准备模型文件');
    expect(describePhase(status({ phase: 'loading' }))).toBe('正在把模型读进内存');
  });

  it('宿主没报阶段时也有话可说', () => {
    expect(describePhase(status({}))).toBe('正在加载模型');
  });

  it('到头了才停轮询', () => {
    expect(isTerminal(status({ phase: 'starting' }))).toBe(false);
    expect(isTerminal(status({ phase: 'loading' }))).toBe(false);
    expect(isTerminal(status({ phase: 'failed' }))).toBe(true);
    expect(isTerminal(status({ phase: 'missing' }))).toBe(true);
    expect(isTerminal(status({ ready: true, endpoint: 'http://127.0.0.1:1' }))).toBe(true);
  });

  it('没装模型算缺，不算故障', () => {
    expect(isMissing(status({ phase: 'missing' }))).toBe(true);
    expect(isMissing(status({ modelPresent: false }))).toBe(true);
    expect(isMissing(status({ phase: 'failed' }))).toBe(false);
  });
});
