#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT/app"
export JIYI_CORPUS_DIR="$ROOT/corpus"
PORT="${PORT:-8760}"
if ! command -v python3 >/dev/null 2>&1; then
  echo "请先安装 Python 3，然后再运行这个脚本。"
  exit 1
fi
if [[ ! -d .venv ]]; then
  python3 -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/bin/activate
pip install -q -r requirements.txt
export PYTHONPATH="$(pwd):${PYTHONPATH:-}"
echo "启动后，在浏览器打开 http://127.0.0.1:${PORT}"
exec python -m uvicorn jiyi.main:app --host 127.0.0.1 --port "$PORT"
