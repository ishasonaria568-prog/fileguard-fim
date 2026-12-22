# FileGuard FIM — Cross-Platform Standalone File Integrity Monitoring System

**Developed by:** Isha Sonaria  
**GitHub:** https://github.com/ishasonaria568-prog  
**Copyright (c) 2026 Isha Sonaria. All Rights Reserved.**

FileGuard FIM is a standalone, local-first File Integrity Monitoring (FIM) system inspired by the FIM capabilities of Wazuh. It is designed for single-endpoint monitoring on **Windows 10/11** and **Kali Linux** without external infrastructure or cloud dependencies.

## Features

- **Real-time filesystem monitoring** via Watchdog (create, modify, delete, rename/move, directory create/delete).
- **Chunk-based stable SHA-256 hashing** with configurable retry window to avoid hashing half-written files.
- **Separate trusted baseline and live inventory**: integrity violations never silently overwrite your trusted baseline.
- **Authorized baseline updates** with full audit trail (`baseline_audit`).
- **Independent periodic reconciliation scanner** with overlap prevention to detect missed changes and recover after restarts.
- **Structured event correlation**: duplicate suppression and high-confidence rename correlation via inode or SHA-256 + size.
- **Configurable alert engine** (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `INFO`) with acknowledgement, resolution, alert history, and notification deduplication.
- **Optional cross-platform notifications**: in-dashboard alerts, Windows toast notifications, Linux `notify-send`, and optional sound alerts.
- **Localhost-bound Flask web dashboard** with Chart.js visualizations and SQLite (WAL mode) persistence.

## Architecture

1. Filesystem monitoring layer (`core/monitor.py`)
2. Real-time event processing & rename correlation (`core/event_processor.py`)
3. SHA-256 integrity verification (`core/hasher.py`, `core/integrity.py`)
4. Baseline management (`core/baseline.py`)
5. Periodic reconciliation scanner (`core/scanner.py`, `core/reconciler.py`)
6. Alert generation & rules (`core/alert_engine.py`, `core/alert_rules.py`)
7. SQLite / SQLAlchemy database layer (`database/`)
8. Background services (`services/`)
9. Flask REST API & dashboard (`backend/`, `frontend/`)

## Installation

### Windows 10 / 11

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install_windows.ps1
.\scripts\start_windows.ps1
```

### Kali Linux

```bash
chmod +x scripts/install_linux.sh scripts/start_linux.sh
./scripts/install_linux.sh
./scripts/start_linux.sh
```

Then open `http://127.0.0.1:5000` in your browser.

## First-Run Configuration

1. Open **Settings** in the web dashboard.
2. Add one or more explicit directories or files to monitor (do not monitor the entire OS root).
3. Configure scan interval, excluded file patterns/directories, alert deduplication window, and notification preferences.
4. Click **Run Reconciliation Scan** at any time to manually verify integrity against the trusted baseline.

## Running Tests

```bash
pytest -v
```

Test coverage includes SHA-256 hashing, Watchdog monitoring, scanner exclusions and incomplete-scan flagging, baseline protection, event deduplication and rename correlation, reconciliation recovery, alert evaluation and deduplication, and Flask REST API workflows.

## Security Limitations

- FileGuard FIM runs as a same-user local process. If an attacker compromises the same OS user account running FileGuard FIM, they may modify monitored files, the SQLite database, or `config.json`.
- For stronger tamper resistance, run the service under a dedicated restricted account, protect `data/` and `config.json` with restrictive OS ACLs/permissions, and schedule off-host backups.
- File modification alone does not prove malware; alerts indicate integrity divergence from the trusted baseline.
- Symlinks are ignored by default (`follow_symlinks: false`).
- Dashboard binds to `127.0.0.1` by default.

## Verification Notes

- Core pure-Python modules (`hasher`, `exclusions`, `integrity`, `baseline`, `scanner`, `event_processor`, `reconciler`, `alert_rules`, `alert_engine`) are tested directly with Python 3.11+ standard library only.
- Flask, SQLAlchemy, Watchdog, and pytest dependencies are declared in `requirements.txt` and installed into `venv/` by `scripts/install_windows.ps1` and `scripts/install_linux.sh`. Windows desktop toast notifications and Linux `notify-send` require testing on target Windows 10/11 and Kali Linux hosts.
