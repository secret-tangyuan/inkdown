# -*- coding: utf-8 -*-
"""符号分类器的网络定义。

单独一个模块，是为了训练脚本在模块层不 import torch：
并行渲染的子进程（Windows 上是 spawn）要把主模块重新 import 一遍，
那一下会把整套 torch 拉起来 —— 二十个进程就是二十份。
"""
import torch.nn as nn


class SymbolNet(nn.Module):
    def __init__(self, n_classes, width=32):
        super().__init__()

        def block(cin, cout):
            return nn.Sequential(
                nn.Conv2d(cin, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
                nn.Conv2d(cout, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
                nn.MaxPool2d(2),
            )

        self.features = nn.Sequential(block(1, width), block(width, width * 2), block(width * 2, width * 4))
        self.head = nn.Sequential(
            nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Dropout(0.25), nn.Linear(width * 4, n_classes))

    def forward(self, x):
        return self.head(self.features(x))
