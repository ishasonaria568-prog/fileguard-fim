"""SQLite database engine management, WAL mode setup, transactions, and safe backups."""

from __future__ import annotations

import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from database import alert_models as _alert_models  # noqa: F401
from database.models import Base

logger = logging.getLogger("fileguard.database")


class DatabaseManager:
    def __init__(self, db_path: str | Path, wal_mode: bool = True, backup_dir: str | Path | None = None) -> None:
        self.db_path = Path(db_path).resolve(strict=False)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.backup_dir = Path(backup_dir).resolve(strict=False) if backup_dir else self.db_path.parent / "backups"
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        self.wal_mode = wal_mode

        sqlite_url = f"sqlite:///{self.db_path.as_posix()}"
        self.engine: Engine = create_engine(
            sqlite_url,
            connect_args={"check_same_thread": False, "timeout": 30},
            future=True,
        )

        @event.listens_for(self.engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: sqlite3.Connection, _connection_record: object) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA busy_timeout=30000")
            if self.wal_mode:
                cursor.execute("PRAGMA journal_mode=WAL")
                cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.close()

        self.SessionLocal = sessionmaker(bind=self.engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def init_schema(self) -> None:
        Base.metadata.create_all(bind=self.engine)
        logger.info("Database schema initialized at %s", self.db_path)

    @contextmanager
    def session_scope(self) -> Iterator[Session]:
        session = self.SessionLocal()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def create_backup(self) -> Path:
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        dest = self.backup_dir / f"fileguard-backup-{timestamp}.db"
        with sqlite3.connect(str(self.db_path)) as src, sqlite3.connect(str(dest)) as dst:
            src.backup(dst)
        logger.info("Created SQLite backup at %s", dest)
        return dest

    def dispose(self) -> None:
        self.engine.dispose()
