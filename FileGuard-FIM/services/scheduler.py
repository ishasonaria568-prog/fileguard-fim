"""Non-overlapping periodic scheduler for reconciliation and rename-window flushing."""

from __future__ import annotations

import logging
import threading
from typing import Callable

logger = logging.getLogger("fileguard.scheduler")


class PeriodicScheduler:
    def __init__(
        self,
        reconcile_callback: Callable[[], None],
        flush_callback: Callable[[], None],
        interval_seconds: int = 60,
    ) -> None:
        self.reconcile_callback = reconcile_callback
        self.flush_callback = flush_callback
        self.interval_seconds = max(10, int(interval_seconds))
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_error: str | None = None

    @property
    def is_running(self) -> bool:
        return bool(self._thread is not None and self._thread.is_alive() and not self._stop_event.is_set())

    @property
    def last_error(self) -> str | None:
        return self._last_error

    def set_interval(self, interval_seconds: int) -> None:
        self.interval_seconds = max(10, int(interval_seconds))

    def start(self) -> None:
        self.stop()
        self._stop_event.clear()
        self._last_error = None
        self._thread = threading.Thread(
            target=self._loop,
            name="FileGuard-ReconcilerScheduler",
            daemon=True,
        )
        self._thread.start()
        logger.info("Periodic reconciliation scheduler started (interval=%ss).", self.interval_seconds)

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=3.0)
        self._thread = None

    def _loop(self) -> None:
        elapsed = 0.0
        tick = 1.0
        while not self._stop_event.wait(tick):
            elapsed += tick
            try:
                self.flush_callback()
            except Exception as exc:
                self._last_error = str(exc)
                logger.exception("Error flushing expired pending deletes: %s", exc)

            if elapsed >= self.interval_seconds:
                elapsed = 0.0
                try:
                    self.reconcile_callback()
                except Exception as exc:
                    self._last_error = str(exc)
                    logger.exception("Error during scheduled reconciliation: %s", exc)
