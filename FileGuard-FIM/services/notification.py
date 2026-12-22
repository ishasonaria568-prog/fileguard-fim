"""Cross-platform optional desktop and sound notification dispatcher."""

from __future__ import annotations

import logging
import platform
import shutil
import subprocess
import sys

from core.alert_engine import GeneratedAlert
from core.alert_rules import SEVERITY_ORDER

logger = logging.getLogger("fileguard.notifications")


class NotificationService:
    """
    Sends optional desktop and sound notifications on Windows and Linux.
    Never fails the monitoring engine if OS notification tooling is absent.
    """

    def __init__(
        self,
        dashboard_enabled: bool = True,
        desktop_enabled: bool = False,
        sound_enabled: bool = False,
        min_severity: str = "MEDIUM",
    ) -> None:
        self.dashboard_enabled = dashboard_enabled
        self.desktop_enabled = desktop_enabled
        self.sound_enabled = sound_enabled
        self.min_severity = min_severity.upper() if min_severity.upper() in SEVERITY_ORDER else "MEDIUM"

    def update(
        self,
        dashboard_enabled: bool | None = None,
        desktop_enabled: bool | None = None,
        sound_enabled: bool | None = None,
        min_severity: str | None = None,
    ) -> None:
        if dashboard_enabled is not None:
            self.dashboard_enabled = bool(dashboard_enabled)
        if desktop_enabled is not None:
            self.desktop_enabled = bool(desktop_enabled)
        if sound_enabled is not None:
            self.sound_enabled = bool(sound_enabled)
        if min_severity is not None and min_severity.upper() in SEVERITY_ORDER:
            self.min_severity = min_severity.upper()

    def dispatch(self, alert: GeneratedAlert) -> bool:
        if alert.notification_suppressed:
            return False
        if SEVERITY_ORDER.get(alert.severity, 0) < SEVERITY_ORDER.get(self.min_severity, 2):
            return False

        sent = False
        if self.desktop_enabled:
            sent = self._send_desktop(alert) or sent
        if self.sound_enabled:
            self._play_sound()
        return sent

    def _send_desktop(self, alert: GeneratedAlert) -> bool:
        system = platform.system().lower()
        title = f"FileGuard FIM [{alert.severity}]"
        body = alert.title[:200]

        try:
            if system == "linux" and shutil.which("notify-send"):
                subprocess.run(
                    ["notify-send", "--app-name=FileGuard FIM", title, body],
                    check=False,
                    timeout=5,
                )
                return True

            if system == "windows":
                # Use PowerShell ToastNotification API without interpolating untrusted strings
                ps_script = (
                    "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; "
                    "$t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); "
                    "$t.GetElementsByTagName('text')[0].AppendChild($t.CreateTextNode($env:FG_TITLE)) > $null; "
                    "$t.GetElementsByTagName('text')[1].AppendChild($t.CreateTextNode($env:FG_BODY)) > $null; "
                    "$toast = [Windows.UI.Notifications.ToastNotification]::new($t); "
                    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('FileGuard FIM').Show($toast);"
                )
                import os

                env = dict(os.environ)
                env["FG_TITLE"] = title
                env["FG_BODY"] = body
                subprocess.run(
                    ["powershell", "-NoProfile", "-Command", ps_script],
                    env=env,
                    check=False,
                    timeout=8,
                )
                return True
        except Exception as exc:
            logger.warning("Desktop notification unavailable (%s): %s", system, exc)
        return False

    def _play_sound(self) -> None:
        try:
            if platform.system().lower() == "windows":
                import winsound  # type: ignore[import-not-found]

                winsound.MessageBeep(winsound.MB_ICONEXCLAMATION)
            else:
                sys.stdout.write("\a")
                sys.stdout.flush()
        except Exception as exc:
            logger.debug("Sound notification skipped: %s", exc)
