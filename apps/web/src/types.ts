// 跨端共享的类型。

/**
 * 本地推理服务现在到哪一步了。
 *
 * 以前只有一个"正在加载模型"的提示，加载到哪儿、还差多少都不知道，
 * 而且提示自己会消失 —— 看着像加载完了，其实服务还没起来。
 * 现在把真实阶段报出来，界面照着说。
 */
export type InferencePhase =
  /** 还没起 */
  | 'idle'
  /** 正在拉起推理服务进程 */
  | 'starting'
  /** 正在准备模型文件（安卓要把几百 MB 从安装包里拷出来） */
  | 'preparing'
  /** 服务起来了，正在把模型读进内存 */
  | 'loading'
  /** 就绪，可以接受请求 */
  | 'ready'
  /** 模型文件不在（没打包，或还没下载） */
  | 'missing'
  /** 起不来 */
  | 'failed';

/** 桌面壳里的本地推理服务状态。 */
export interface InferenceStatus {
  /** 是否已经就绪，可以接受请求 */
  ready: boolean;
  /** 服务实际监听的地址，前端用它拼请求 URL */
  endpoint: string | null;
  /** 失败原因 */
  error: string | null;
  /** 日志文件位置 */
  logPath: string | null;
  /**
   * 宿主里有没有装好模型。
   *
   * 桌面壳恒为真；移动端没打包模型时为假 —— 那不是故障，
   * 只是这台设备上用不了小模型，界面不该把它当成可选。
   */
  modelPresent?: boolean;
  /** 现在到哪一步了 */
  phase?: InferencePhase;
  /**
   * 确定进度（0 到 1）。
   *
   * 只有真的知道进度时才给：安卓拷贝模型文件时能算百分比，
   * 服务启动与模型载入这两步没有可数的进度，就不给 —— 不编数字。
   */
  progress?: number | null;
  /** 一句话说明正在干什么，给界面直接显示 */
  detail?: string | null;
}

/** 运行时资源（模型权重、推理运行库）里一个文件的状态。 */
export interface ResourceFileState {
  /** 文件名 */
  name: string;
  /** 应有的字节数 */
  size: number;
  /** 已经在盘上且大小对得上 */
  present: boolean;
  /** 已经下载了多少字节 */
  downloaded: number;
}

/**
 * 运行时资源的总状态。
 *
 * 小安装包里没有模型：装完只有应用本体，模型与运行库在第一次使用时下载。
 */
export interface ResourceStatus {
  /** 资源放在哪个目录 */
  dir: string;
  /** 是不是齐了 */
  installed: boolean;
  files: ResourceFileState[];
  /** 还缺哪些 */
  missing: string[];
  /** 正在下载 */
  downloading: boolean;
  /** 出错了，原因 */
  error: string | null;
}

/** 清单里的一个下载项。 */
export interface UpdateDownload {
  /** 给用户看的名字，比如"Windows 小包" */
  label: string;
  /** 下载地址 */
  url: string;
  /** 字节数，界面据此说清要下多少 */
  size?: number;
  /** 安装包的 SHA-256。给了就下完核对，对不上不装 */
  sha256?: string;
}

/** 发布清单。 */
export interface UpdateManifest {
  /** 版本号，比如 0.1.0-beta.2 */
  version: string;
  /** 发行说明 */
  notes?: string;
  /** 发布日期 */
  publishedAt?: string;
  /** 各平台的下载项 */
  downloads?: UpdateDownload[];
}

/** 更新检测的结果。 */
export interface UpdateStatus {
  /** 本机现在的版本 */
  current: string;
  /** 取到的清单；取不到就是 null */
  latest: UpdateManifest | null;
  /** 取不到的原因 */
  error: string | null;
}

/** 就地装更新的结果。 */
export interface InstallResult {
  /** 装上了没有 */
  ok: boolean;
  /** 没装上的原因，比如"安装包的校验对不上" */
  error?: string;
}
