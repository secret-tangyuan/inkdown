# -*- coding: utf-8 -*-
"""把 LoRA 合并进基座模型，再导出 GGUF 供 llama.cpp 使用。"""
import os, sys, json, argparse, subprocess

BASE = 'models/base/Qwen3.5-0.8B'
LORA = 'models/out/vlm-lora'
MERGED = 'models/out/vlm-merged'
CONVERTER = 'data/raw/llama.cpp-b12898/convert_hf_to_gguf.py'


def merge(base, lora, merged):
    import torch
    from transformers import AutoProcessor, AutoModelForImageTextToText
    from peft import PeftModel

    print('加载基座...', flush=True)
    model = AutoModelForImageTextToText.from_pretrained(
        base, dtype=torch.bfloat16, device_map='cpu', trust_remote_code=True)
    print('套用 LoRA...', flush=True)
    model = PeftModel.from_pretrained(model, lora)
    print('合并中...', flush=True)
    model = model.merge_and_unload()
    os.makedirs(merged, exist_ok=True)
    model.save_pretrained(merged, safe_serialization=True)
    processor = AutoProcessor.from_pretrained(base, trust_remote_code=True)
    processor.save_pretrained(merged)
    print('已保存到', merged, flush=True)


def convert(merged, outfile, outtype):
    env = dict(os.environ)
    env['PYTHONPATH'] = os.path.abspath('data/raw/llama.cpp-b12898/gguf-py')
    cmd = [sys.executable, CONVERTER, merged, '--outfile', outfile, '--outtype', outtype]
    print(' '.join(cmd), flush=True)
    subprocess.run(cmd, env=env, check=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default=BASE)
    ap.add_argument('--lora', default=LORA)
    ap.add_argument('--merged', default=MERGED)
    ap.add_argument('--out', default='models/out/vlm-q8.gguf')
    ap.add_argument('--outtype', default='q8_0')
    ap.add_argument('--skip-merge', action='store_true')
    a = ap.parse_args()

    if not a.skip_merge:
        merge(a.base, a.lora, a.merged)
    convert(a.merged, a.out, a.outtype)
    print('GGUF 已生成:', a.out, os.path.getsize(a.out) / 1e6, 'MB', flush=True)
