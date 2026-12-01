import time, torch
from transformers import AutoModelForImageTextToText
from peft import LoraConfig, get_peft_model
print('E: 显式传 quantization_config=None', flush=True)
t0=time.time()
m = AutoModelForImageTextToText.from_pretrained('models/base/Qwen3.5-0.8B', dtype=torch.bfloat16,
        device_map='cpu', trust_remote_code=True, quantization_config=None)
print('  加载 ok', round(time.time()-t0,1), flush=True)
cfg = LoraConfig(r=32, lora_alpha=64, lora_dropout=0.05, bias='none', task_type='CAUSAL_LM',
                  target_modules=['q_proj','k_proj','v_proj','o_proj','gate_proj','up_proj','down_proj'])
m = get_peft_model(m, cfg)
m.print_trainable_parameters()
print('  peft ok', round(time.time()-t0,1), flush=True)
