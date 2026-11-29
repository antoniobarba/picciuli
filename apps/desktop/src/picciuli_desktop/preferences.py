"""Where the desktop app keeps its preferences and its default book."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

__all__ = ["Preferences", "app_dir"]


def app_dir() -> Path:
    """Per-user directory of the app, following each system's convention."""
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
        return base / "Picciuli"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Picciuli"
    base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "picciuli"


class Preferences:
    """Settings of the desktop app, stored as JSON in `file`.

    A missing or damaged file gives default values: preferences are a
    convenience and never stop the app from starting.
    """

    def __init__(self, file: Path) -> None:
        self.file = file

    @classmethod
    def default(cls) -> Preferences:
        """The preferences in the per-user app directory."""
        return cls(app_dir() / "desktop.json")

    @property
    def default_book(self) -> Path:
        """The book opened when none was chosen yet."""
        return self.file.parent / "picciuli.db"

    @property
    def last_book(self) -> Path | None:
        """The book open when the app was last used, if it still exists."""
        value = self._read().get("last_book")
        if not isinstance(value, str) or not value:
            return None
        path = Path(value)
        return path if path.is_file() else None

    @last_book.setter
    def last_book(self, path: Path) -> None:
        data = self._read()
        data["last_book"] = str(path)
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.file.with_name(self.file.name + ".tmp")
            temporary.write_text(json.dumps(data, indent=2), encoding="utf-8")
            os.replace(temporary, self.file)
        except OSError:
            pass

    def _read(self) -> dict[str, object]:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}
