// 本地推理服务的宿主适配。
//
// 浏览器里没有本地推理服务；桌面壳（Tauri）与移动壳（Capacitor）都能在应用内拉起它，
// 但两边跟宿主的说话方式不同，这里收成一套接口给界面用。
//
// 运行时资源（模型权重、推理运行库）也走这里：
// 小安装包里没有它们，第一次使用时由宿主下载。

import {
  inferenceStart as desktopStart,
  inferenceStatus as desktopStatus,
  inferenceStop as desktopStop,
  isDesktop,
  resourcesDelete as desktopDelete,
  resourcesDownload as desktopDownload,
  resourcesManifest as desktopManifest,
  resourcesStatus as desktopResources,
} from './desktop';
import {
  inferenceStart as mobileStart,
  inferenceStatus as mobileStatus,
  inferenceStop as mobileStop,
  isMobile,
  resourcesDelete as mobileDelete,
  resourcesDownload as mobileDownload,
  resourcesManifest as mobileManifest,
  resourcesStatus as mobileResources,
} from './mobile';
import type { InferenceStatus, ResourceStatus } from './types';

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

/** 运行时资源的状态。浏览器里没法往应用目录写东西，返回 null。 */
export async function resourcesStatus(): Promise<ResourceStatus | null> {
  if (isDesktop()) return desktopResources();
  if (isMobile()) return mobileResources();
  return null;
}

/** 让宿主下载缺的资源。立刻返回，下载在后台跑，界面轮询 resourcesStatus 看进度。 */
export async function resourcesDownload(baseUrl: string): Promise<ResourceStatus | null> {
  if (isDesktop()) return desktopDownload(baseUrl);
  if (isMobile()) return mobileDownload(baseUrl);
  return null;
}

/**
 * 取一下资源清单（不下载文件）。
 *
 * 清单只有几 KB：界面要说出"要下多少、缺哪些"，先拿清单比先下六百多兆轻得多。
 */
export async function resourcesManifest(baseUrl: string): Promise<ResourceStatus | null> {
  if (isDesktop()) return desktopManifest(baseUrl);
  if (isMobile()) return mobileManifest(baseUrl);
  return null;
}

/** 让宿主删掉下载下来的资源，腾地方。 */
export async function resourcesDelete(): Promise<ResourceStatus | null> {
  if (isDesktop()) return desktopDelete();
  if (isMobile()) return mobileDelete();
  return null;
}
