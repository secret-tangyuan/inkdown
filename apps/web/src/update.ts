// 更新检测：看看有没有新版本。
//
// 清单是一份 `latest.json`，放在"资源地址"那个基址下（与模型资源同一个地方）：
//
// ```json
// { "version": "0.1.0-beta.2",
//   "notes": "这次改了什么",
//   "publishedAt": "2026-12-08",
//   "downloads": [ { "label": "Windows 小包", "url": "https://…", "size": 5898070 } ] }
// ```
//
// 基址可以换成任何服务器，所以"发布页在哪"这件事不用写死在代码里。
//
// 宿主只负责把清单取回来（跨域、带认证这些事在那边做）；
// 比版本、挑平台的下载项在前端做 —— 两端的规则一样，写一处就够。

import type { UpdateDownload, UpdateManifest } from './types';

export type { UpdateDownload, UpdateManifest };

/**
 * 版本号比较：`a` 比 `b` 新就是 true。
 *
 * 认得 `0.1.0`、`0.1.0-beta.2` 这种写法：
 * 数字段按数比，"beta.2" 与 "beta.10" 按数字比（不是字符串比，
 * 否则 beta.10 会排在 beta.2 前面）。带预发布标记的版本比不带的小 ——
 * 0.1.0-beta.2 比 0.1.0 老。
 */
export function isNewer(a: string, b: string): boolean {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return false;
  for (let i = 0; i < 3; i += 1) {
    const x = pa.numbers[i] ?? 0;
    const y = pb.numbers[i] ?? 0;
    if (x !== y) return x > y;
  }
  return comparePre(pa.pre, pb.pre) > 0;
}

/** 版本拆成三段数字加一段预发布标记。 */
function parseVersion(text: string): { numbers: number[]; pre: string } | null {
  const trimmed = text.trim().replace(/^v/i, '');
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/.exec(trimmed);
  if (!match) return null;
  return {
    numbers: [Number(match[1] ?? 0), Number(match[2] ?? 0), Number(match[3] ?? 0)],
    pre: match[4] ?? '',
  };
}

/** 比预发布标记：没有标记的更大；标记按 "." 分段比。 */
function comparePre(a: string, b: string): number {
  if (!a && !b) return 0;
  // 没标记的是正式版，比任何预发布版新
  if (!a) return 1;
  if (!b) return -1;
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = Number(x);
    const ny = Number(y);
    // 两段都是数字就按数比（beta.10 > beta.2）
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx > ny ? 1 : -1;
    } else if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}

/** 当前这台机器是哪个平台。 */
export type Platform = 'windows' | 'android' | 'web';

/**
 * 猜平台。
 *
 * 桌面的 Tauri 与安卓的 Capacitor 都能从宿主拿到准确答案，
 * 拿不到就按用户代理猜 —— 猜错了顶多把下载项排错顺序。
 */
export function currentPlatform(): Platform {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/Windows/i.test(ua)) return 'windows';
  return 'web';
}

/**
 * 挑出该平台的下载项。
 *
 * 清单里的项按名字自己标了平台（"Windows 小包"、"Android 完整包"），
 * 按名字里有没有平台名来挑；挑不到就把第一项给出去 —— 让人自己点。
 */
export function pickDownload(manifest: UpdateManifest, platform: Platform): UpdateDownload | null {
  const list = manifest.downloads ?? [];
  if (!list.length) return null;
  const keyword = platform === 'android' ? 'android' : platform === 'windows' ? 'windows' : '';
  if (!keyword) return list[0]!;
  const hit = list.find((d) => d.label.toLowerCase().includes(keyword));
  return hit ?? list[0]!;
}

/** 把字节数说成人话。 */
export function formatSize(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(0)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/**
 * 这个下载项能不能就地装。
 *
 * 只有这台机器自己的安装包能装：Windows 上是 .exe 与 .msi，
 * 安卓上是 .apk。别的平台的包只能下载 —— 装了也装不上。
 */
export function canInstallInPlace(download: UpdateDownload, platform: Platform): boolean {
  const url = download.url.toLowerCase().split('?')[0] ?? '';
  if (platform === 'windows') return url.endsWith('.exe') || url.endsWith('.msi');
  if (platform === 'android') return url.endsWith('.apk');
  return false;
}
