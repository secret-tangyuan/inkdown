import type { Recognizer } from '../types.js';

/**
 * 识别后端描述。
 *
 * 模型与运行时都通过描述文件声明，调用方只认 id，
 * 换模型只换注册表条目，不改业务代码。
 */
export interface BackendDescriptor {
  id: string;
  label: string;
  /** 一句话说明这个后端做什么 */
  note: string;
  /** 模型体积描述，用于界面展示 */
  sizeHint?: string;
  /** 当前环境是否可用 */
  available: boolean;
  create: () => Recognizer | Promise<Recognizer>;
}

export interface BackendRegistry {
  list: () => BackendDescriptor[];
  get: (id: string) => BackendDescriptor | undefined;
  /** 多模态后端当前该用的地址 */
  endpoint: () => string;
}
