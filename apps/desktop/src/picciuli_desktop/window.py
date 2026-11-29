"""The native window (pywebview) and its file dialogs."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import webview

__all__ = ["DialogBridge", "create_window", "start"]

FILE_TYPES = (
    "Picciuli books (*.db;*.sqlite;*.sqlite3)",
    "All files (*.*)",
)


class DialogBridge:
    """Native file dialogs, called by the web app as `window.pywebview.api`.

    The dialogs only return the chosen path: the web app then asks the local
    API to open, create or export the file, as it does without a window.
    Attributes starting with `_` are not exposed to JavaScript.
    """

    def __init__(self) -> None:
        self._window: webview.Window | None = None

    def choose_open(self) -> str | None:
        """Ask for an existing book to open."""
        return self._ask("open", "")

    def choose_new(self) -> str | None:
        """Ask where to create a new book."""
        return self._ask("save", "picciuli.db")

    def choose_export(self) -> str | None:
        """Ask where to save a copy of the book."""
        return self._ask("save", "picciuli-copy.db")

    def _ask(self, kind: str, filename: str) -> str | None:
        import webview

        if self._window is None:
            return None
        dialog = webview.FileDialog.OPEN if kind == "open" else webview.FileDialog.SAVE
        result = self._window.create_file_dialog(
            dialog, save_filename=filename, file_types=FILE_TYPES
        )
        return _first(result)


def _first(result: str | Sequence[str] | None) -> str | None:
    if not result:
        return None
    if isinstance(result, str):
        return result
    return result[0]


def create_window(
    url: str, *, title: str, bridge: DialogBridge
) -> Callable[[str], None]:
    """Create the main window; [`start`][picciuli_desktop.window.start] shows it.

    Returns:
        A function that changes the window title.
    """
    import webview

    window = webview.create_window(
        title,
        url,
        js_api=bridge,
        width=1280,
        height=860,
        min_size=(380, 560),
        text_select=True,
        background_color="#f6f7f9",
    )
    if window is None:  # pragma: no cover
        raise RuntimeError("the window could not be created")
    bridge._window = window
    return window.set_title


def start(*, debug: bool = False) -> None:
    """Show the windows until the user closes them."""
    import webview

    webview.start(debug=debug, private_mode=True)
