#!/usr/bin/env bash
# One command for the demo on the laptop:
#   scripts/run-demo.sh            # real model via Ollama (must be installed; model is pulled if missing)
# Model and speech settings: server/config.json (env overrides, e.g. AI_MODEL=llama3.2:3b).
# In-app microphone: Whisper if faster-whisper is installed.
# Starts the Constancia server (API + app) on http://127.0.0.1:8800 and loads the 15 fake reports.
set -euo pipefail
cd "$(dirname "$0")/.."
# Pick a Python that really runs (on Windows "python3" can be a Microsoft Store stub).
PY=""
for c in python3 python; do "$c" -c "import sys" >/dev/null 2>&1 && { PY=$c; break; }; done
[[ -n "$PY" ]] || { echo "Python 3 not found" >&2; exit 1; }
PORT=${PORT:-8800}
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

{ read -r AI_PROVIDER; read -r AI_URL; read -r AI_MODEL; } < <("$PY" server/config.py ai.provider ai.url ai.model | tr -d '\r')
echo "AI: $AI_PROVIDER $AI_MODEL at $AI_URL"
if [[ "$AI_PROVIDER" == "ollama" ]]; then  # start Ollama and pull the model if needed
  if ! curl -sf "$AI_URL/api/tags" >/dev/null; then
    ollama serve >/dev/null 2>&1 & pids+=($!)
    for _ in $(seq 50); do curl -sf "$AI_URL/api/tags" >/dev/null && break; sleep 0.2; done
  fi
  ollama list | grep -q "^${AI_MODEL}" || ollama pull "$AI_MODEL"
fi

"$PY" server/devserver.py --port "$PORT" & pids+=($!)
for _ in $(seq 50); do curl -sf "http://127.0.0.1:$PORT/health" >/dev/null && break; sleep 0.2; done
node demo/load-demo.mjs --server "http://127.0.0.1:$PORT"

cat <<EOF

Constancia demo running.
  Reporter (phone):  http://127.0.0.1:$PORT/       (Chrome DevTools > mobile emulation, or
                     on an Android phone over USB: adb reverse tcp:$PORT tcp:$PORT)
  Advocate (laptop): http://127.0.0.1:$PORT/#/advocate  -> Load key file: demo/advocate-demo-key.json
Ctrl+C to stop.
EOF
wait
