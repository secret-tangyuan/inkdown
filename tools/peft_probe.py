import time, torch
from transformers import AutoModelForImageTextToText
from peft import LoraConfig, get_peft_model
m = AutoModelForImageTextToText.from_pretrained('models/base/Qwen3.5-0.8B', dtype=torch.bfloat16, device_map='cpu', trust_remote_code=True)
names = [n for n,_ in m.named_modules()]
proj = [n for n in names if n.endswith(('q_proj','k_proj','v_proj','o_proj','gate_proj','up_proj','down_proj'))]
lang = [n for n in proj if 'language_model' in n]
vis  = [n for n in proj if 'visual' in n]
print('proj 模块', len(proj), '语言侧', len(lang), '视觉侧', len(vis), flush=True)
cases = [
    ('A r32 七类 无 exclude', dict(r=32, lora_alpha=64, target_modules=['q_proj','k_proj','v_proj','o_proj','gate_proj','up_proj','down_proj'])),
    ('B r32 七类 有 exclude', dict(r=32, lora_alpha=64, target_modules=['q_proj','k_proj','v_proj','o_proj','gate_proj','up_proj','down_proj'], exclude_modules=r'.*visual.*')),
    ('C r32 显式列出语言侧', dict(r=32, lora_alpha=64, target_modules=lang)),
]
for label, kw in cases:
    t0=time.time()
    cfg = LoraConfig(lora_dropout=0.05, bias='none', task_type='CAUSAL_LM', **kw)
    try:
        mm = get_peft_model(m, cfg)
        n = sum(p.numel() for p in mm.parameters() if p.requires_grad)
        print(f'{label}: ok {round(time.time()-t0,1)}s 可训参数 {n}', flush=True)
        mm = mm.unload()
    except Exception as e:
        print(f'{label}: 失败 {type(e).__name__} {e}', flush=True)
