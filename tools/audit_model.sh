#!/usr/bin/env bash
# 换一个符号模型，跑一遍端到端审计。
#
# 用法：tools/audit_model.sh models/out-exp/e1
# 模型会被拷进 apps/web/public/models（开发服务器直接读这个目录），
# 然后在两个评测集上跑语义审计，只看端侧后端。
set -e
cd "$(dirname "$0")/.."

MODEL_DIR="${1:-models/out}"
if [ ! -f "$MODEL_DIR/symbols.onnx" ]; then
  echo "没有 $MODEL_DIR/symbols.onnx"
  exit 1
fi

cp "$MODEL_DIR/symbols.onnx" apps/web/public/models/symbols.onnx
cp "$MODEL_DIR/symbols.vocab.json" apps/web/public/models/symbols.vocab.json
echo "== $MODEL_DIR =="

for f in /data/audit-arith.json /data/horiz_train.json; do
  MSYS_NO_PATHCONV=1 BACKENDS=onnx node tools/audit_semantic.mjs "$f"
done
