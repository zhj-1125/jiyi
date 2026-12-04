#!/bin/sh
set -eu
# 云托管控制台里填写的「端口」必须与这里实际监听的端口一致。
# 若控制台设置了环境变量 PORT，则使用该值；默认 80。
PORT="${PORT:-80}"
cd /app/app
export PYTHONPATH="/app/app${PYTHONPATH:+:$PYTHONPATH}"
export JIYI_CORPUS_DIR="${JIYI_CORPUS_DIR:-/app/corpus}"
exec python -m uvicorn jiyi.main:app --host 0.0.0.0 --port "$PORT"
