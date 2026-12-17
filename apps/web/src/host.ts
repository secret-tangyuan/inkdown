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
  startupOptions as desktopStartupOptions,
  updateCheck as desktopUpdate,
  updateInstall as desktopUpdateInstall,
  openUrl as desktopOpenUrl,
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
  updateCheck as mobileUpdate,
  openUrl as mobileOpenUrl,
} from './mobile';
import type { InferenceStatus, InstallResult, ResourceStatus, UpdateStatus } from './types';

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

/**
 * 启动参数。
 *
 * 安装器装完应用时可能让应用顺手把模型补齐（`--fetch-models`）。
 * 只有桌面壳认这个参数，其他环境一律当作没有。
 */
export async function startupOptions(): Promise<{ fetchModels: boolean }> {
  if (isDesktop()) return desktopStartupOptions();
  return { fetchModels: false };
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

/**
 * 查一下有没有新版本。
 *
 * 浏览器里没法直接读本机版本，也不该在页面里发跨域请求，返回 null。
 */
export async function updateCheck(baseUrl: string): Promise<UpdateStatus | null> {
  if (isDesktop()) return desktopUpdate(baseUrl);
  if (isMobile()) return mobileUpdate(baseUrl);
  return null;
}

/**
 * 用系统默认的浏览器打开一个链接。
 *
 * 浏览器里直接开新窗口；两端要问宿主 —— 应用窗口里直接跳到外网会把应用顶掉。
 */
export async function openUrl(url: string): Promise<boolean> {
  if (isDesktop()) return desktopOpenUrl(url);
  if (isMobile()) return mobileOpenUrl(url);
  try {
    window.open(url, '_blank', 'noopener');
    return true;
  } catch {
    return false;
  }
}

/**
 * 下安装包并就地装上。
 *
 * 只有桌面壳做得到：它能下文件、核对哈希、拉起安装器。
 * 别的环境做不了 —— 那边的下载还是走浏览器。
 */
export async function updateInstall(url: string, sha256?: string): Promise<InstallResult> {
  if (isDesktop()) return desktopUpdateInstall(url, sha256);
  return { ok: false, error: '这个环境不能就地装更新，用浏览器下载吧' };
}

/** 当前环境能不能在应用里就地装更新。 */
export function canInstallUpdate(): boolean {
  return isDesktop();
}
