// 桌面壳的能力探测与调用。
//
// 同一份前端要同时跑在浏览器、桌面壳与移动壳里，
// 这里把"有没有桌面壳"和"怎么跟桌面壳说话"收在一处。

import type { InferenceStatus, InstallResult, ResourceStatus, UpdateStatus } from './types';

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

/** 启动参数。安装器用它告诉应用「顺便把模型补齐」。 */
export async function startupOptions(): Promise<{ fetchModels: boolean }> {
  const api = internals();
  if (!api) return { fetchModels: false };
  try {
    return await api.invoke<{ fetchModels: boolean }>('startup_options');
  } catch {
    return { fetchModels: false };
  }
}

/** 运行时资源（模型权重、推理运行库）的状态。 */
export async function resourcesStatus(): Promise<ResourceStatus | null> {
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<ResourceStatus>('resources_status');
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
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<ResourceStatus>('resources_manifest', { baseUrl });
  } catch {
    return null;
  }
}

/** 让桌面壳下载缺的资源。 */
export async function resourcesDownload(baseUrl: string): Promise<ResourceStatus | null> {
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<ResourceStatus>('resources_download', { baseUrl });
  } catch {
    return null;
  }
}

/** 让桌面壳删掉下载下来的资源。 */
export async function resourcesDelete(): Promise<ResourceStatus | null> {
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<ResourceStatus>('resources_delete');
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
  const api = internals();
  if (!api) return null;
  try {
    return await api.invoke<UpdateStatus>('update_check', { baseUrl });
  } catch {
    return null;
  }
}

/** 用系统默认的浏览器打开一个链接。 */
export async function openUrl(url: string): Promise<boolean> {
  const api = internals();
  if (!api) return false;
  try {
    await api.invoke('open_url', { url });
    return true;
  } catch {
    return false;
  }
}

/**
 * 下安装包并交给安装器。
 *
 * 桌面壳下完核对 SHA-256，再拉起安装器；应用随后退出，装完由安装器拉回来。
 * 浏览器与移动壳没有这个能力，返回装不上的原因 —— 那边用浏览器下载。
 */
export async function updateInstall(url: string, sha256?: string): Promise<InstallResult> {
  const api = internals();
  if (!api) return { ok: false, error: '这个环境不能就地装更新' };
  try {
    await api.invoke('update_install', { url, sha256: sha256 ?? null });
    return { ok: true };
  } catch (error) {
    // 宿主那边给的是人话（"安装包的校验对不上"之类），原样带回去
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
