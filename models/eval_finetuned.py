# -*- coding: utf-8 -*-
"""微调后模型的转写评测：归一化后比对，并单独统计四则运算子集。"""
import os, json, re, time, argparse
import torch
from PIL import Image
from transformers import AutoProcessor, AutoModelForImageTextToText

PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'
ARITH = set('0123456789+-x/=().')


def norm(t):
    t = t.strip()
    t = re.sub(r'```[a-z]*', '', t)
    t = t.replace('```', '')
    t = re.sub(r'\\(mbox|mathrm|text|mathbf)\s*\{([^{}]*)\}', r'\2', t)
    t = re.sub(r'\\(left|right|!|,|;|quad|qquad)', '', t)
    t = t.replace('\\dfrac', '\\frac').replace('\\cdot', '\\times')
    t = t.replace('$', '').replace(' ', '')
    return t.strip()


def is_arith(latex):
    plain = latex.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    plain = plain.replace('\\frac', '/')
    plain = re.sub(r'[a-zA-Z]', '', plain)
    return set(plain) <= ARITH and plain != ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='models/base/Qwen3.5-0.8B')
    ap.add_argument('--lora', default='models/out/vlm-lora')
    ap.add_argument('--data', default='data/expr/test.vlm.jsonl')
    ap.add_argument('--limit', type=int, default=60)
    a = ap.parse_args()

    proc = AutoProcessor.from_pretrained(a.base, trust_remote_code=True)
    try:
        proc.image_processor.max_pixels = 262144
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

    rows = [json.loads(l) for l in open(a.data, encoding='utf-8')][:a.limit]
    ok = ok_arith = n_arith = 0
    t0 = time.time()
    shown = 0
    for r in rows:
        image = Image.open(r['image']).convert('RGB')
        messages = [{'role': 'user', 'content': [
            {'type': 'image'}, {'type': 'text', 'text': PROMPT}]}]
        try:
            text = proc.apply_chat_template(messages, tokenize=False,
                                            add_generation_prompt=True, enable_thinking=False)
        except TypeError:
            text = proc.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = proc(text=[text], images=[image], return_tensors='pt').to('cuda')
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=96, do_sample=False)
        got = proc.decode(out[0][inputs['input_ids'].shape[1]:], skip_special_tokens=True)
        hit = norm(got) == norm(r['latex'])
        ok += hit
        if is_arith(r['latex']):
            n_arith += 1
            ok_arith += hit
            if not hit and shown < 10:
                shown += 1
                print(f'  [算术] 真: {r["latex"]}\n          猜: {norm(got)}')
    n = len(rows)
    print(f'全部样本: {ok}/{n} = {ok/max(n,1):.4f}')
    print(f'四则运算子集: {ok_arith}/{n_arith} = {ok_arith/max(n_arith,1):.4f}   平均每条 {(time.time()-t0)/max(n,1):.2f}s')


if __name__ == '__main__':
    main()
