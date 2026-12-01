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
    id: 'vlm-local',
    label: '本地多模态模型',
    note: '本机推理服务，全程不联网',
    sizeHint: '0.8B / 9B',
    available: true,
    create: () => import('../vlm/backend.js').then((m) =>
      m.createVlmRecognizer({
        endpoint: '/vlm/chat/completions',
        fallbackEndpoint: 'http://127.0.0.1:8099/v1/chat/completions',
      })),
  },
  {
    id: 'symbols-onnx',
    label: '端侧符号模型',
    note: '本地推理，不联网',
    sizeHint: '约 5 MB',
    available: true,
    create: () => import('../onnx/backend.js').then((m) =>
      m.createOnnxSymbolRecognizer({
        modelUrl: '/models/symbols.onnx',
        vocabUrl: '/models/symbols.vocab.json',
        wasmPath: '/ort/',
      })),
  },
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
