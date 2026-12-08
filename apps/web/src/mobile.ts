// 移动壳（Capacitor）的能力探测与调用。
//
// 移动端同样在应用内托管本地推理服务：原生插件把 llama-server 起在本机，
// 端口每次运行都可能不同，前端要等地址出来才发请求。
// 桌面壳与移动壳跟宿主的说话方式不同，分开收着，由 host.ts 统一分发。

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { InferenceStatus, ResourceStatus, UpdateStatus } from './types';

interface InferencePlugin {
  status(): Promise<InferenceStatus>;
  start(): Promise<InferenceStatus>;
  stop(): Promise<void>;
}

/** 运行时资源的原生插件：模型权重装好后由它下载。 */
interface ResourcesPlugin {
  status(): Promise<ResourceStatus>;
  manifest(options: { baseUrl: string }): Promise<ResourceStatus>;
  download(options: { baseUrl: string }): Promise<ResourceStatus>;
  delete(): Promise<ResourceStatus>;
}

/** 更新检测的原生插件。 */
interface UpdatePlugin {
  check(options: { baseUrl: string }): Promise<UpdateStatus>;
  openUrl(options: { url: string }): Promise<void>;
}

const Inference = registerPlugin<InferencePlugin>('Inference');
const Resources = registerPlugin<ResourcesPlugin>('Resources');
const Update = registerPlugin<UpdatePlugin>('Update');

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

/** 运行时资源的状态。 */
export async function resourcesStatus(): Promise<ResourceStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Resources.status();
  } catch {
    return null;
  }
}

/** 让移动壳下载缺的资源。 */
export async function resourcesDownload(baseUrl: string): Promise<ResourceStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Resources.download({ baseUrl });
  } catch {
    return null;
  }
}

/**
 * 取一下资源清单（不下载文件）。
 *
 * 清单只有几 KB：界面要说出"要下多少、缺哪些"，先拿清单比先下六百多兆轻得多。
 */
export async function resourcesManifest(baseUrl: string): Promise<ResourceStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Resources.manifest({ baseUrl });
  } catch {
    return null;
  }
}

/** 让移动壳删掉下载下来的资源。 */
export async function resourcesDelete(): Promise<ResourceStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Resources.delete();
  } catch {
    return null;
  }
}

/**
 * 查一下有没有新版本。
 *
 * 清单在"资源地址"那个基址下（latest.json），只有几百字节。
 */
export async function updateCheck(baseUrl: string): Promise<UpdateStatus | null> {
  if (!isMobile()) return null;
  try {
    return await Update.check({ baseUrl });
  } catch {
    return null;
  }
}

/** 用系统默认的浏览器打开一个链接。 */
export async function openUrl(url: string): Promise<boolean> {
  if (!isMobile()) return false;
  try {
    await Update.openUrl({ url });
    return true;
  } catch {
    return false;
  }
}
