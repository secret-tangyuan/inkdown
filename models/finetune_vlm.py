# -*- coding: utf-8 -*-
"""在 Qwen3.5 多模态模型上做手写转写的 LoRA 微调。

目标：把"手写图像 -> LaTeX 式子"这件事训进模型，
模型只负责转写，答案仍然由 packages/core 计算。
"""
import os, json, math, random, argparse
import torch
from torch.utils.data import Dataset
from PIL import Image
from transformers import AutoProcessor, AutoModelForImageTextToText, get_cosine_schedule_with_warmup
from peft import LoraConfig, get_peft_model

PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'


class HmeDataset(Dataset):
    def __init__(self, jsonl, processor, max_len=192):
        self.rows = [json.loads(l) for l in open(jsonl, encoding='utf-8')]
        self.processor = processor
        self.max_len = max_len

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        r = self.rows[i]
        image = Image.open(r['image']).convert('RGB')
        messages = [
            {'role': 'user', 'content': [
                {'type': 'image'},
                {'type': 'text', 'text': PROMPT},
            ]},
            {'role': 'assistant', 'content': [{'type': 'text', 'text': r['latex']}]},
        ]
        text = self.processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=False)
        inputs = self.processor(text=[text], images=[image], return_tensors='pt')
        labels = inputs['input_ids'].clone()
        return {'input_ids': inputs['input_ids'][0],
                'attention_mask': inputs['attention_mask'][0],
                'labels': labels[0],
                'pixel_values': inputs['pixel_values']}


def collate(batch, pad_id):
    maxlen = max(len(b['input_ids']) for b in batch)
    input_ids, attn, labels = [], [], []
    for b in batch:
        n = len(b['input_ids'])
        pad = maxlen - n
        input_ids.append(torch.cat([b['input_ids'], torch.full((pad,), pad_id, dtype=torch.long)]))
        attn.append(torch.cat([b['attention_mask'], torch.zeros(pad, dtype=torch.long)]))
        labels.append(torch.cat([b['labels'], torch.full((pad,), -100, dtype=torch.long)]))
    return {
        'input_ids': torch.stack(input_ids),
        'attention_mask': torch.stack(attn),
        'labels': torch.stack(labels),
        'pixel_values': torch.cat([b['pixel_values'] for b in batch]),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='Qwen/Qwen3.5-0.8B')
    ap.add_argument('--data', default='data/expr/train.vlm.jsonl')
    ap.add_argument('--epochs', type=float, default=1.0)
    ap.add_argument('--batch', type=int, default=4)
    ap.add_argument('--accum', type=int, default=8)
    ap.add_argument('--lr', type=float, default=1e-4)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--out', default='models/out/vlm-lora')
    a = ap.parse_args()

    torch.manual_seed(0)
    random.seed(0)

    print('加载处理器与模型...', flush=True)
    processor = AutoProcessor.from_pretrained(a.base, trust_remote_code=True)
    model = AutoModelForImageTextToText.from_pretrained(
        a.base, dtype=torch.bfloat16, device_map='cuda', trust_remote_code=True)
    model.config.use_cache = False

    lora = LoraConfig(
        r=32, lora_alpha=64, lora_dropout=0.05, bias='none', task_type='CAUSAL_LM',
        target_modules=['q_proj', 'k_proj', 'v_proj', 'o_proj',
                        'gate_proj', 'up_proj', 'down_proj'],
        exclude_modules=r'.*visual.*',
    )
    model = get_peft_model(model, lora)
    model.print_trainable_parameters()

    ds = HmeDataset(a.data, processor)
    if a.limit:
        ds.rows = ds.rows[:a.limit]
    pad_id = processor.tokenizer.pad_token_id or processor.tokenizer.eos_token_id
    from torch.utils.data import DataLoader
    dl = DataLoader(ds, batch_size=a.batch, shuffle=True,
                    collate_fn=lambda b: collate(b, pad_id), num_workers=0)

    steps = int(len(dl) * a.epochs) // a.accum
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=a.lr, weight_decay=0.0)
    sched = get_cosine_schedule_with_warmup(opt, int(steps * 0.03), steps)

    print(f'样本 {len(ds)}, 微调步数 {steps}', flush=True)
    model.train()
    step = 0
    done = False
    micro = 0
    running = 0.0
    for epoch in range(math.ceil(a.epochs)):
        if done:
            break
        for batch in dl:
            batch = {k: v.to('cuda') for k, v in batch.items()}
            out = model(**batch)
            loss = out.loss / a.accum
            loss.backward()
            running += float(out.loss)
            micro += 1
            if micro % a.accum == 0:
                torch.nn.utils.clip_grad_norm_([p for p in model.parameters() if p.requires_grad], 1.0)
                opt.step(); sched.step(); opt.zero_grad()
                step += 1
                if step % 10 == 0:
                    print(f'  step {step}/{steps} loss {running/(a.accum*10):.4f}', flush=True)
                    running = 0.0
                if step >= steps:
                    done = True
                    break

    os.makedirs(a.out, exist_ok=True)
    model.save_pretrained(a.out)
    processor.save_pretrained(a.out)
    print('LoRA 已保存到', a.out, flush=True)


if __name__ == '__main__':
    main()
