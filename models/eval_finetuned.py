# -*- coding: utf-8 -*-
"""用微调后的模型评测手写转写准确率（直接走 transformers，不依赖 GGUF）。"""
import os, json, re, sys, time, argparse
import torch
from PIL import Image
from transformers import AutoProcessor, AutoModelForImageTextToText

PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'


def norm(t):
    t = t.strip()
    t = re.sub(r'```[a-z]*', '', t)
    t = t.replace('```', '')
    for a, b in [('\\left', ''), ('\\right', ''), ('\\!', ''), ('\\,', ''), ('\\;', ''),
                 ('\\dfrac', '\\frac'), ('\\ ', ' '), (' ', ''), ('$', '')]:
        t = t.replace(a, b)
    return t.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='models/base/Qwen3.5-0.8B')
    ap.add_argument('--lora', default='models/out/vlm-lora')
    ap.add_argument('--data', default='data/expr/test.vlm.jsonl')
    ap.add_argument('--limit', type=int, default=60)
    ap.add_argument('--max-image-pixels', type=int, default=262144)
    a = ap.parse_args()

    proc = AutoProcessor.from_pretrained(a.base, trust_remote_code=True)
    try:
        proc.image_processor.max_pixels = a.max_image_pixels
        proc.image_processor.min_pixels = 4096
    except Exception:
        pass

    model = AutoModelForImageTextToText.from_pretrained(
        a.base, dtype=torch.bfloat16, device_map='cuda', trust_remote_code=True)
    if a.lora and os.path.isdir(a.lora):
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, a.lora)
        print('已加载 LoRA:', a.lora, flush=True)
    model.eval()

    rows = [json.loads(l) for l in open(a.data, encoding='utf-8')]
    if a.limit:
        rows = rows[:a.limit]

    ok = 0
    shown = 0
    t0 = time.time()
    for r in rows:
        image = Image.open(r['image']).convert('RGB')
        messages = [{'role': 'user', 'content': [
            {'type': 'image'}, {'type': 'text', 'text': PROMPT}]}]
        text = proc.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = proc(text=[text], images=[image], return_tensors='pt').to('cuda')
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=96, do_sample=False,
                                 chat_template_kwargs={'enable_thinking': False})
        got = proc.decode(out[0][inputs['input_ids'].shape[1]:], skip_special_tokens=True)
        if norm(got) == norm(r['latex']):
            ok += 1
        elif shown < 15:
            shown += 1
            print(f'  真: {r["latex"]}\n  猜: {norm(got)}')
    n = len(rows)
    print(f'转写准确率: {ok}/{n} = {ok/max(n,1):.4f}  平均每条 {(time.time()-t0)/max(n,1):.2f}s')


if __name__ == '__main__':
    main()
