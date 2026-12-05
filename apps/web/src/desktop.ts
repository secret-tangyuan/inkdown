// 桌面壳的能力探测与调用。
//
// 同一份前端要同时跑在浏览器、桌面壳与移动壳里，
// 这里把"有没有桌面壳"和"怎么跟桌面壳说话"收在一处。

import type { InferenceStatus } from './types';

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function internals(): TauriInternals | null {
  const holder = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return holder.__TAURI_INTERNALS__ ?? null;
}

/** 当前是否跑在桌面壳里。 */
export function isDesktop(): boolean {
  return internals() !== null;
}

/** 桌面壳的推理服务状态。浏览器里没有这个能力，返回 null。 */
export async function inferenceStatus(): Promise<InferenceStatus | null> {
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<InferenceStatus>('inference_status');
  } catch {
    return null;
  }
}

/** 让桌面壳拉起推理服务。 */
export async function inferenceStart(): Promise<InferenceStatus | null> {
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<InferenceStatus>('inference_start');
  } catch (error) {
    return {
      ready: false,
      endpoint: null,
      error: error instanceof Error ? error.message : String(error),
      logPath: null,
    };
  }
}

/** 让桌面壳停掉推理服务。 */
export async function inferenceStop(): Promise<void> {
  const api = internals();
  if (!api) return;
  try {
    await api.invoke('inference_stop');
  } catch {
    // 停不掉也不能挡住应用退出，进程退出时会兜底回收
  }
}
