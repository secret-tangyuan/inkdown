import type { BackendDescriptor, BackendRegistry } from './types.js';
import { createMockRecognizer } from './mock.js';

/**
 * 后端注册表。
 *
 * 新增真实识别后端时在这里追加条目即可，
 * 界面与业务逻辑都通过 id 引用，不感知具体模型。
 */
const DESCRIPTORS: BackendDescriptor[] = [
  {
    id: 'mock',
    label: '模拟识别',
    note: '不读像素，按笔画数估算结果',
    available: true,
    create: () => createMockRecognizer(),
  },
];

export function createRegistry(): BackendRegistry {
  return {
    list: () => DESCRIPTORS.slice(),
    get: (id) => DESCRIPTORS.find((d) => d.id === id),
  };
}

export type { BackendDescriptor, BackendRegistry };
