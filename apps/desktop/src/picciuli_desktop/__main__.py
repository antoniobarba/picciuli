"""Command line: `picciuli-desktop [BOOK] [--browser]`."""

from __future__ import annotations

import argparse
import os
import secrets
import socket
import sys
import threading
import time
import webbrowser
from collections.abc import Callable, Sequence
from pathlib import Path

from picciuli import PicciuliError
from picciuli_desktop.books import LocalBookRegistry
from picciuli_desktop.preferences import Preferences, app_dir

__all__ = ["main", "open_initial_book"]


def open_initial_book(
    requested: Path | None, preferences: Preferences
) -> LocalBookRegistry:
    """Open the requested book, else the last one used, else the default one.

    A requested book is created if missing. The last book used is skipped if
    it cannot be opened any more, so the app still starts.

    Raises:
        PicciuliError: If the requested (or default) book cannot be opened.
    """
    if requested is not None:
        return LocalBookRegistry.open(requested)
    last = preferences.last_book
    if last is not None:
        try:
            return LocalBookRegistry.open(last, create=False)
        except PicciuliError:
            pass
    return LocalBookRegistry.open(preferences.default_book)


def _title(path: Path) -> str:
    return f"{path.name} \N{EM DASH} Picciuli"


def _ensure_console_streams() -> None:
    """Give windowed executables, which have no console, a log file instead."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    log = app_dir() / "desktop.log"
    try:
        log.parent.mkdir(parents=True, exist_ok=True)
        stream = log.open("a", encoding="utf-8")
    except OSError:
        stream = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115
    if sys.stdout is None:
        sys.stdout = stream
    if sys.stderr is None:
        sys.stderr = stream


def main(argv: Sequence[str] | None = None) -> None:
    """Run the desktop app until its window is closed."""
    _ensure_console_streams()
    parser = argparse.ArgumentParser(
        prog="picciuli-desktop",
        description="Picciuli on your computer: your book in a local file, offline.",
    )
    parser.add_argument(
        "book",
        nargs="?",
        type=Path,
        help="database file to open, created if missing (default: the last one)",
    )
    parser.add_argument(
        "--browser",
        action="store_true",
        help="use the default web browser instead of a window",
    )
    parser.add_argument(
        "--port", type=int, default=0, help="local port (default: any free one)"
    )
    parser.add_argument("--debug", action="store_true", help="enable developer tools")
    args = parser.parse_args(argv)

    from picciuli_desktop.server import WEB_DIR, create_desktop_app

    if not (WEB_DIR / "index.html").is_file():
        parser.exit(
            1,
            f"{parser.prog}: the web app is missing from {WEB_DIR}; "
            "build it with `npm run build:desktop` in apps/web\n",
        )
    if not args.browser:
        from picciuli_desktop.window import TOOLKIT_HINT, missing_toolkit

        problem = missing_toolkit()
        if problem is not None:
            hint = f" For a window, {TOOLKIT_HINT}." if sys.platform == "linux" else ""
            sys.stderr.write(
                f"{parser.prog}: cannot open a window: {problem}\n"
                f"Opening Picciuli in your web browser instead.{hint}\n"
            )
            sys.stderr.flush()
            args.browser = True
    preferences = Preferences.default()
    try:
        books = open_initial_book(args.book, preferences)
    except PicciuliError as error:
        parser.exit(2, f"{parser.prog}: {error}\n")
    preferences.last_book = books.path

    set_title: Callable[[str], None] | None = None

    def switched(path: Path) -> None:
        preferences.last_book = path
        if set_title is not None:
            set_title(_title(path))

    token = secrets.token_urlsafe(32)
    app = create_desktop_app(
        books,
        token=token,
        web_dir=WEB_DIR,
        native_dialogs=not args.browser,
        on_switch=switched,
    )

    import uvicorn

    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind(("127.0.0.1", args.port))
    port = listener.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            loop="asyncio",
            http="h11",
            ws="none",
            lifespan="on",
            log_level="warning",
            server_header=False,
        )
    )
    thread = threading.Thread(
        target=server.run, kwargs={"sockets": [listener]}, daemon=True
    )
    thread.start()
    while not server.started:
        if not thread.is_alive():
            parser.exit(1, f"{parser.prog}: the local server did not start\n")
        time.sleep(0.02)
    url = f"http://127.0.0.1:{port}/#token={token}"

    try:
        if args.browser:
            sys.stdout.write(f"Picciuli is running at {url}\nPress Ctrl+C to stop.\n")
            sys.stdout.flush()
            webbrowser.open(url)
            while thread.is_alive():
                thread.join(0.5)
        else:
            from picciuli_desktop import window

            bridge = window.DialogBridge()
            set_title = window.create_window(
                url, title=_title(books.path), bridge=bridge
            )
            window.start(debug=args.debug)
    except KeyboardInterrupt:
        pass
    finally:
        server.should_exit = True
        thread.join(10)
        books.close()


if __name__ == "__main__":  # pragma: no cover
    main()
