// 推理服务状态怎么翻译成人话。
//
// 以前顶栏只有一句"正在加载模型"，而且 60 秒后自己消失 ——
// 服务还在加载，提示却没了，看着像加载完了。
// 现在宿主报真实阶段与进度，这里只负责把它说清楚。

import type { InferenceStatus } from './types';

/**
 * 把宿主报来的阶段说成人话。
 *
 * 宿主给了细节就用它的（安卓能算拷贝进度，会给出"正在准备模型文件 45%…"），
 * 没给就按阶段说。不编百分比：没有可数的进度就不给数字。
 */
export function describePhase(status: InferenceStatus): string {
  if (status.detail) return status.detail;
  switch (status.phase) {
    case 'starting':
      return '正在启动本地推理服务';
    case 'preparing':
      return '正在准备模型文件';
    case 'loading':
      return '正在把模型读进内存';
    default:
      return '正在加载模型';
  }
}

/**
 * 这一轮是不是已经到头了。
 *
 * 到头了才轮询得停 —— 否则界面会一直显示"正在加载"，
 * 而服务其实已经起不来了。
 */
export function isTerminal(status: InferenceStatus): boolean {
  if (status.ready) return true;
  return status.phase === 'failed' || status.phase === 'missing' || status.phase === 'ready';
}

/**
 * 这个状态是不是"本机没有这个模型"。
 *
 * 不是故障：端侧符号模型照样能用，多模态只是可选。
 */
export function isMissing(status: InferenceStatus): boolean {
  return status.phase === 'missing' || status.modelPresent === false;
}
