// 本地推理服务的宿主适配。
//
// 浏览器里没有本地推理服务；桌面壳（Tauri）与移动壳（Capacitor）都能在应用内拉起它，
// 但两边跟宿主的说话方式不同，这里收成一套接口给界面用。

import {
  inferenceStart as desktopStart,
  inferenceStatus as desktopStatus,
  inferenceStop as desktopStop,
  isDesktop,
} from './desktop';
import {
  inferenceStart as mobileStart,
  inferenceStatus as mobileStatus,
  inferenceStop as mobileStop,
  isMobile,
} from './mobile';
import type { InferenceStatus } from './types';

/** 当前环境能不能在应用内拉起本地推理服务。 */
export function canHostInference(): boolean {
  return isDesktop() || isMobile();
}

/** 推理服务状态。浏览器里没有这个能力，返回 null。 */
export async function inferenceStatus(): Promise<InferenceStatus | null> {
  if (isDesktop()) return desktopStatus();
  if (isMobile()) return mobileStatus();
  return null;
}

/** 让宿主拉起推理服务。 */
export async function inferenceStart(): Promise<InferenceStatus | null> {
  if (isDesktop()) return desktopStart();
  if (isMobile()) return mobileStart();
  return null;
}

/** 让宿主停掉推理服务。 */
export async function inferenceStop(): Promise<void> {
  if (isDesktop()) return desktopStop();
  if (isMobile()) return mobileStop();
}
