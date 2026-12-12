# -*- coding: utf-8 -*-
"""从训练好的 checkpoint 导出 ONNX 与词表。"""
import json, os, sys
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from train_symbols import SIZE, PAD
from symbol_net import SymbolNet

def main():
    ckpt = torch.load('models/out/symbols.pt', map_location='cpu', weights_only=False)
    labels = ckpt['labels']
    model = SymbolNet(len(labels))
    model.load_state_dict(ckpt['state'])
    model.eval()

    os.makedirs('models/out', exist_ok=True)
    dummy = torch.zeros(1, 1, SIZE, SIZE)
    torch.onnx.export(
        model, dummy, 'models/out/symbols.onnx',
        input_names=['input'], output_names=['logits'],
        dynamic_axes={'input': {0: 'n'}, 'logits': {0: 'n'}},
        opset_version=17, do_constant_folding=True, dynamo=False)

    with open('models/out/symbols.vocab.json', 'w', encoding='utf-8') as f:
        json.dump({'size': SIZE, 'pad': PAD, 'labels': labels}, f, ensure_ascii=False, indent=1)
    print(f'已导出 ONNX，{len(labels)} 类')

if __name__ == '__main__':
    main()
