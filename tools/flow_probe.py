import time, torch, faulthandler, sys
faulthandler.enable()
faulthandler.dump_traceback_later(45, exit=True)
T0 = time.time()
def mark(t): print(f'  >> {t} t={time.time()-T0:.1f}s', flush=True)
from transformers import AutoProcessor, AutoModelForImageTextToText
from peft import LoraConfig, get_peft_model
proc = AutoProcessor.from_pretrained('models/base/Qwen3.5-0.8B', trust_remote_code=True)
mark('processor')
load_kwargs = {'dtype': torch.bfloat16, 'device_map': 'cpu', 'trust_remote_code': True}
m = AutoModelForImageTextToText.from_pretrained('models/base/Qwen3.5-0.8B', **load_kwargs)
mark('model')
m.config.use_cache = False
cfg = LoraConfig(r=32, lora_alpha=64, lora_dropout=0.05, bias='none', task_type='CAUSAL_LM',
                  target_modules=['q_proj','k_proj','v_proj','o_proj','gate_proj','up_proj','down_proj'])
m = get_peft_model(m, cfg)
mark('peft')
