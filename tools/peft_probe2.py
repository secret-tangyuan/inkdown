import time, torch
from transformers import AutoModelForImageTextToText
from peft import LoraConfig, get_peft_model
m = AutoModelForImageTextToText.from_pretrained('models/base/Qwen3.5-0.8B', dtype=torch.bfloat16, device_map='cpu', trust_remote_code=True)
m.config.use_cache = False
print('D: 先 gradient_checkpointing_enable 再 peft', flush=True)
t0=time.time()
m.gradient_checkpointing_enable(); m.enable_input_require_grads()
print('   gc ok', round(time.time()-t0,1), flush=True)
cfg = LoraConfig(r=32, lora_alpha=64, lora_dropout=0.05, bias='none', task_type='CAUSAL_LM',
                  target_modules=['q_proj','k_proj','v_proj','o_proj','gate_proj','up_proj','down_proj'])
m = get_peft_model(m, cfg)
print('   peft ok', round(time.time()-t0,1), flush=True)
