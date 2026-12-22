#!/usr/bin/env bash
# FileGuard FIM - Kali Linux Startup Script
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_ROOT}"

VENV_PY="${PROJECT_ROOT}/venv/bin/python"
if [[ ! -x "${VENV_PY}" ]]; then
  echo "Error: Virtual environment not found. Run ./scripts/install_linux.sh first." >&2
  exit 1
fi

echo "Starting FileGuard FIM on http://127.0.0.1:5000 ..."
exec "${VENV_PY}" "${PROJECT_ROOT}/app.py"
