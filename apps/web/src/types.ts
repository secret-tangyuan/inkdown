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
}
