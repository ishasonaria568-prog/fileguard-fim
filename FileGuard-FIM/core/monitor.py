"""Watchdog-based real-time filesystem monitoring adapter."""

from __future__ import annotations

import logging
import queue
import threading
from pathlib import Path
from typing import Callable, Iterable, List, Optional

from core.exclusions import ExclusionMatcher

logger = logging.getLogger("fileguard.monitor")

try:
    from watchdog.events import FileSystemEvent, FileSystemEventHandler
    from watchdog.observers import Observer

    WATCHDOG_AVAILABLE = True
except ImportError:
    WATCHDOG_AVAILABLE = False
    FileSystemEvent = object  # type: ignore[assignment,misc]
    FileSystemEventHandler = object  # type: ignore[assignment,misc]
    Observer = None  # type: ignore[assignment]


class RawFilesystemEvent:
    """Normalized representation of a Watchdog notification."""

    def __init__(
        self,
        action: str,
        src_path: str,
        dest_path: Optional[str] = None,
        is_directory: bool = False,
    ) -> None:
        self.action = action
        self.src_path = src_path
        self.dest_path = dest_path
        self.is_directory = is_directory


class _FileGuardWatchdogHandler(FileSystemEventHandler):  # type: ignore[misc]
    def __init__(self, exclusions: ExclusionMatcher, out_queue: "queue.Queue[RawFilesystemEvent]") -> None:
        super().__init__()
        self.exclusions = exclusions
        self.out_queue = out_queue

    def _enqueue(
        self,
        action: str,
        src_path: str,
        dest_path: Optional[str] = None,
        is_directory: bool = False,
    ) -> None:
        if self.exclusions.is_excluded(src_path) and (dest_path is None or self.exclusions.is_excluded(dest_path)):
            return
        try:
            self.out_queue.put_nowait(
                RawFilesystemEvent(
                    action=action,
                    src_path=str(Path(src_path).resolve(strict=False)),
                    dest_path=str(Path(dest_path).resolve(strict=False)) if dest_path else None,
                    is_directory=is_directory,
                )
            )
        except queue.Full:
            logger.error("Filesystem event queue is full; event dropped for %s (reconciliation will recover).", src_path)

    def on_created(self, event: FileSystemEvent) -> None:
        self._enqueue("created", str(event.src_path), is_directory=bool(event.is_directory))

    def on_modified(self, event: FileSystemEvent) -> None:
        if not bool(event.is_directory):
            self._enqueue("modified", str(event.src_path), is_directory=False)

    def on_deleted(self, event: FileSystemEvent) -> None:
        self._enqueue("deleted", str(event.src_path), is_directory=bool(event.is_directory))

    def on_moved(self, event: FileSystemEvent) -> None:
        self._enqueue(
            "moved",
            str(event.src_path),
            dest_path=str(getattr(event, "dest_path", "")),
            is_directory=bool(event.is_directory),
        )


class RealtimeFileMonitor:
    """Manages Watchdog Observer lifecycle safely across Windows and Linux."""

    def __init__(
        self,
        exclusions: ExclusionMatcher,
        event_callback: Callable[[RawFilesystemEvent], None],
        max_queue_size: int = 10000,
    ) -> None:
        self.exclusions = exclusions
        self.event_callback = event_callback
        self._queue: "queue.Queue[RawFilesystemEvent]" = queue.Queue(maxsize=max_queue_size)
        self._observer: Optional[object] = None
        self._worker_thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._active_paths: List[str] = []
        self._failed_paths: List[str] = []
        self._lock = threading.Lock()
        self._last_error: Optional[str] = None

    @property
    def is_running(self) -> bool:
        with self._lock:
            observer_alive = bool(self._observer is not None and getattr(self._observer, "is_alive", lambda: False)())
            worker_alive = bool(self._worker_thread is not None and self._worker_thread.is_alive())
            return observer_alive and worker_alive and not self._stop_event.is_set()

    @property
    def last_error(self) -> Optional[str]:
        return self._last_error

    @property
    def active_paths(self) -> List[str]:
        with self._lock:
            return list(self._active_paths)

    @property
    def failed_paths(self) -> List[str]:
        with self._lock:
            return list(self._failed_paths)

    def start(self, paths: Iterable[str]) -> bool:
        if not WATCHDOG_AVAILABLE:
            self._last_error = "Watchdog library is not installed; install requirements.txt to enable real-time monitoring."
            logger.error(self._last_error)
            return False

        self.stop()
        with self._lock:
            self._stop_event.clear()
            self._active_paths = []
            self._failed_paths = []
            self._last_error = None
            observer = Observer()
            handler = _FileGuardWatchdogHandler(self.exclusions, self._queue)

            for raw in paths:
                target = Path(raw).resolve(strict=False)
                if not target.exists():
                    msg = f"Cannot watch non-existent path: {target}"
                    logger.warning(msg)
                    self._failed_paths.append(str(target))
                    continue
                watch_dir = target if target.is_dir() else target.parent
                try:
                    observer.schedule(handler, str(watch_dir), recursive=target.is_dir())
                    self._active_paths.append(str(target))
                except OSError as exc:
                    logger.error("Failed to schedule Watchdog for %s: %s", target, exc)
                    self._failed_paths.append(str(target))
                    self._last_error = str(exc)

            try:
                observer.start()
            except Exception as exc:
                self._last_error = f"Failed to start Watchdog observer: {exc}"
                logger.exception(self._last_error)
                return False

            self._observer = observer
            self._worker_thread = threading.Thread(
                target=self._dispatch_loop,
                name="FileGuard-EventWorker",
                daemon=True,
            )
            self._worker_thread.start()
            logger.info("Real-time Watchdog monitor started for %d path(s).", len(self._active_paths))
            return True

    def stop(self) -> None:
        with self._lock:
            self._stop_event.set()
            observer = self._observer
            worker = self._worker_thread
            self._observer = None
            self._worker_thread = None

        if observer is not None:
            try:
                observer.stop()  # type: ignore[attr-defined]
                observer.join(timeout=3.0)  # type: ignore[attr-defined]
            except Exception as exc:
                logger.warning("Error stopping Watchdog observer: %s", exc)

        if worker is not None and worker.is_alive():
            worker.join(timeout=3.0)

    def _dispatch_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                event = self._queue.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                self.event_callback(event)
            except Exception as exc:
                self._last_error = str(exc)
                logger.exception("Error processing raw filesystem event %s %s: %s", event.action, event.src_path, exc)
            finally:
                self._queue.task_done()
