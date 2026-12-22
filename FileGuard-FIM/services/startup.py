"""Application startup bootstrap, logging setup, and configuration loading."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Dict

from database.db import DatabaseManager
from services.monitor_service import MonitorService


@dataclass
class AppContext:
    base_dir: Path
    config_path: Path
    config: Dict[str, object]
    db: DatabaseManager
    monitor_service: MonitorService

    def shutdown(self) -> None:
        try:
            self.monitor_service.stop()
        finally:
            self.db.dispose()


def configure_logging(base_dir: Path, config: Dict[str, object]) -> None:
    log_cfg = config.get("logging", {})
    if not isinstance(log_cfg, dict):
        log_cfg = {}

    level_name = str(log_cfg.get("level", "INFO")).upper()
    level = getattr(logging, level_name, logging.INFO)
    log_file = base_dir / str(log_cfg.get("file", "logs/fileguard.log"))
    log_file.parent.mkdir(parents=True, exist_ok=True)
    max_bytes = int(log_cfg.get("max_bytes", 5 * 1024 * 1024))
    backup_count = int(log_cfg.get("backup_count", 5))

    root_logger = logging.getLogger("fileguard")
    root_logger.setLevel(level)
    if not root_logger.handlers:
        fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s")
        file_handler = RotatingFileHandler(log_file, maxBytes=max_bytes, backupCount=backup_count, encoding="utf-8")
        file_handler.setFormatter(fmt)
        stream_handler = logging.StreamHandler()
        stream_handler.setFormatter(fmt)
        root_logger.addHandler(file_handler)
        root_logger.addHandler(stream_handler)


def load_config(config_path: Path) -> Dict[str, object]:
    if not config_path.exists():
        raise FileNotFoundError(f"Configuration file not found: {config_path}")
    data = json.loads(config_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Configuration root must be a JSON object.")
    return data


def bootstrap_application(
    base_dir: Path,
    config_path: Path,
    auto_start_monitor: bool = True,
) -> AppContext:
    config = load_config(config_path)
    configure_logging(base_dir, config)

    db_cfg = config.get("database", {})
    if not isinstance(db_cfg, dict):
        db_cfg = {}
    db_path = base_dir / str(db_cfg.get("path", "data/fileguard.db"))
    backup_dir = base_dir / str(db_cfg.get("backup_dir", "data/backups"))
    wal_mode = bool(db_cfg.get("wal_mode", True))

    db = DatabaseManager(db_path=db_path, wal_mode=wal_mode, backup_dir=backup_dir)
    db.init_schema()

    monitor_service = MonitorService(
        base_dir=base_dir,
        config_path=config_path,
        config=config,
        db=db,
    )
    if auto_start_monitor:
        monitor_service.start()

    return AppContext(
        base_dir=base_dir,
        config_path=config_path,
        config=config,
        db=db,
        monitor_service=monitor_service,
    )
