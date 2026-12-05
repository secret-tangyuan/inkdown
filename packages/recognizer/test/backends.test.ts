import { describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../src/backends/index.js';

interface VlmOptions {
  endpoint: string | (() => string);
  fallbackEndpoint?: string;
}

const { createVlmRecognizer } = vi.hoisted(() => ({
  createVlmRecognizer: vi.fn(async (_options: VlmOptions) => ({
    recognize: async () => ({ lines: [] }),
  })),
}));

vi.mock('../src/vlm/backend.js', () => ({ createVlmRecognizer }));

/** 取出多模态后端创建时收到的参数。 */
async function vlmOptionsOf(vlmEndpoint?: () => string): Promise<VlmOptions> {
  createVlmRecognizer.mockClear();
  const registry = createRegistry(vlmEndpoint ? { vlmEndpoint } : {});
  await registry.get('vlm-local')!.create();
  return createVlmRecognizer.mock.calls[0]![0];
}

describe('后端注册表', () => {
  it('不给地址时，多模态后端用开发服务器的转发地址', async () => {
    const options = await vlmOptionsOf();
    expect(typeof options.endpoint).toBe('function');
    expect((options.endpoint as () => string)()).toBe('/vlm/chat/completions');
  });

  it('给了地址函数时，多模态后端在发请求时才求值', async () => {
    // 桌面端的推理服务端口每次运行都不同，地址要等推理服务起来才知道
    let endpoint = 'http://127.0.0.1:50001/v1/chat/completions';
    const options = await vlmOptionsOf(() => endpoint);
    expect((options.endpoint as () => string)()).toBe('http://127.0.0.1:50001/v1/chat/completions');

    endpoint = 'http://127.0.0.1:50002/v1/chat/completions';
    expect((options.endpoint as () => string)()).toBe('http://127.0.0.1:50002/v1/chat/completions');
  });

  it('list 与 get 只按 id 找后端', () => {
    const registry = createRegistry();
    expect(registry.list().map((d) => d.id)).toEqual(['vlm-local', 'symbols-onnx']);
    expect(registry.get('没有这个引擎')).toBeUndefined();
  });
});
