#!/usr/bin/env bash
# FileGuard FIM - Kali Linux / Debian Installation Script
# Developed by Isha Sonaria

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_ROOT}"

echo "=== FileGuard FIM Linux Installer ==="

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required but not installed." >&2
  exit 1
fi

PY_VER="$(python3 -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")')"
echo "Detected Python version: ${PY_VER}"

python3 -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)' || {
  echo "Error: Python 3.11+ is required (recommended: 3.12 or 3.13)." >&2
  exit 1
}

if [[ ! -d "${PROJECT_ROOT}/venv" ]]; then
  echo "Creating Python virtual environment..."
  python3 -m venv "${PROJECT_ROOT}/venv"
fi

"${PROJECT_ROOT}/venv/bin/python" -m pip install --upgrade pip
"${PROJECT_ROOT}/venv/bin/pip" install -r "${PROJECT_ROOT}/requirements.txt"

mkdir -p "${PROJECT_ROOT}/data" "${PROJECT_ROOT}/logs"

echo "Initializing SQLite database schema..."
"${PROJECT_ROOT}/venv/bin/python" -c "from pathlib import Path; from services.startup import bootstrap_application; ctx = bootstrap_application(Path('.'), Path('config.json'), auto_start_monitor=False); ctx.shutdown(); print('Database initialized successfully.')"

echo "=== Installation Complete ==="
echo "Start FileGuard FIM with: ./scripts/start_linux.sh"
