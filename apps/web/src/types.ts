// 跨端共享的类型。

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
}
