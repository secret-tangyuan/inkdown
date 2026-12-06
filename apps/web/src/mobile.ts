// 移动壳（Capacitor）的能力探测与调用。
//
// 移动端同样在应用内托管本地推理服务：原生插件把 llama-server 起在本机，
// 端口每次运行都可能不同，前端要等地址出来才发请求。
// 桌面壳与移动壳跟宿主的说话方式不同，分开收着，由 host.ts 统一分发。

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { InferenceStatus } from './types';

interface InferencePlugin {
  status(): Promise<InferenceStatus>;
  start(): Promise<InferenceStatus>;
  stop(): Promise<void>;
}

const Inference = registerPlugin<InferencePlugin>('Inference');

/** 当前是否跑在原生壳里。浏览器与桌面壳里都是 false。 */
export function isMobile(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** 移动壳的推理服务状态。 */
export async function inferenceStatus(): Promise<InferenceStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Inference.status();
  } catch {
    return null;
  }
}

/** 让移动壳拉起推理服务。 */
export async function inferenceStart(): Promise<InferenceStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Inference.start();
  } catch (error) {
    return {
      ready: false,
      endpoint: null,
      error: error instanceof Error ? error.message : String(error),
      logPath: null,
    };
  }
}

/** 让移动壳停掉推理服务。 */
export async function inferenceStop(): Promise<void> {
  if (!isMobile()) return;
  try {
    await Inference.stop();
  } catch {
    // 停不掉也不能挡住应用退出，应用退出时原生侧会兜底回收
  }
}
