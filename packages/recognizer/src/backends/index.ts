import type { BackendDescriptor, BackendRegistry } from './types.js';

export interface RegistryOptions {
  /**
   * 多模态后端该往哪个地址发请求。
   *
   * 桌面端的推理服务由应用自己拉起，端口每次运行都可能不同，
   * 地址要等到真正发请求时才知道，所以这里给的是个函数。
   * 不给就用开发服务器的转发地址。
   */
  vlmEndpoint?: () => string;
}

const DEFAULT_VLM_ENDPOINT = '/vlm/chat/completions';

/** 同源转发不可用时直连本机：浏览器版要自己起推理服务，固定在 8099 端口 */
const FALLBACK_VLM_ENDPOINT = 'http://127.0.0.1:8099/v1/chat/completions';

/**
 * 后端注册表。
 *
 * 新增真实识别后端时在这里追加条目即可，
 * 界面与业务代码只认 id，不感知具体模型。
 *
 * 多模态后端的地址按注册表实例给：桌面端的推理服务端口每次运行都不同，
 * 而且要等推理服务起来才知道，所以传函数、在发请求时才求值。
 */
function buildDescriptors(vlmEndpoint: () => string): BackendDescriptor[] {
  return [
    {
      id: 'vlm-local',
      label: '本地多模态模型',
      note: '本机推理服务，全程不联网',
      sizeHint: '0.8B / 9B',
      available: true,
      create: () => import('../vlm/backend.js').then((m) =>
        m.createVlmRecognizer({
          endpoint: vlmEndpoint,
          fallbackEndpoint: FALLBACK_VLM_ENDPOINT,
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
  ];
}

export function createRegistry(options: RegistryOptions = {}): BackendRegistry {
  const resolve = options.vlmEndpoint ?? (() => DEFAULT_VLM_ENDPOINT);
  const descriptors = buildDescriptors(resolve);
  return {
    list: () => descriptors.slice(),
    get: (id) => descriptors.find((d) => d.id === id),
    endpoint: resolve,
  };
}

export type { BackendDescriptor, BackendRegistry };
