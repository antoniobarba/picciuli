from __future__ import annotations

import importlib
import json
import logging
import urllib.error
import urllib.request
from pathlib import Path

import pytest
import webview

import picciuli_desktop.preferences as preferences_module
import picciuli_desktop.server as server_module
import picciuli_desktop.window as window_module
from desktop_tests.conftest import make_book
from picciuli_desktop.__main__ import main
from picciuli_desktop.window import DialogBridge, missing_toolkit

# `webview.guilib` is shadowed by a variable of the same name in `webview`.
GUILIB = importlib.import_module("webview.guilib")

# Local requests must not go through a proxy configured on the machine.
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def get(url: str, *, token: str = "", host: str = "") -> tuple[int, str]:
    request = urllib.request.Request(url)
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    if host:
        request.add_header("Host", host)
    try:
        with _OPENER.open(request, timeout=10) as response:
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        with error:
            return error.code, error.read().decode()


@pytest.fixture
def app_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    home = tmp_path / "app"
    monkeypatch.setattr(preferences_module, "app_dir", lambda: home)
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<div id=root></div>", encoding="utf-8")
    monkeypatch.setattr(server_module, "WEB_DIR", web)
    # Tests never open a window, nor load a GUI toolkit.
    monkeypatch.setattr(window_module, "missing_toolkit", lambda: None)
    return home


class TestMain:
    def test_browser_mode(
        self, app_home: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        book = make_book(tmp_path / "mine.db", "Checking")
        seen: dict[str, object] = {}

        def open_browser(url: str) -> bool:
            base, _, token = url.partition("/#token=")
            seen["page"] = get(f"{base}/accounts")
            status, body = get(f"{base}/api/desktop/book", token=token)
            seen["book"] = (status, json.loads(body)["path"])
            seen["anonymous"] = get(f"{base}/api/v1/accounts")[0]
            seen["rebinding"] = get(f"{base}/", host="evil.example")[0]
            raise KeyboardInterrupt  # The user stops the app.

        monkeypatch.setattr("webbrowser.open", open_browser)
        main([str(book), "--browser"])

        assert seen == {
            "page": (200, "<div id=root></div>"),
            "book": (200, str(book.resolve())),
            "anonymous": 401,
            "rebinding": 400,
        }
        preferences = json.loads((app_home / "desktop.json").read_text("utf-8"))
        assert preferences["last_book"] == str(book.resolve())
        book.unlink()  # Fails on Windows if the app left the book open.

    def test_no_window_toolkit_falls_back_to_the_browser(
        self,
        app_home: Path,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        seen: dict[str, object] = {}

        def open_browser(url: str) -> bool:
            base, _, token = url.partition("/#token=")
            seen["book"] = json.loads(get(f"{base}/api/desktop/book", token=token)[1])
            raise KeyboardInterrupt

        monkeypatch.setattr(window_module, "missing_toolkit", lambda: "no GTK or Qt")
        monkeypatch.setattr("webbrowser.open", open_browser)
        main([str(tmp_path / "mine.db")])

        # Without a window there are no native dialogs: paths are typed.
        assert seen["book"]["native_dialogs"] is False  # type: ignore[index]
        error = capsys.readouterr().err
        assert "cannot open a window: no GTK or Qt" in error
        assert "web browser instead" in error

    def test_missing_web_app(
        self, app_home: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(server_module, "WEB_DIR", tmp_path / "nothing")
        with pytest.raises(SystemExit) as exit_info:
            main([str(tmp_path / "mine.db")])
        assert exit_info.value.code == 1
        assert not (tmp_path / "mine.db").exists()

    def test_unusable_book(
        self, app_home: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        (tmp_path / "notes.db").write_text("hello", encoding="utf-8")
        with pytest.raises(SystemExit) as exit_info:
            main([str(tmp_path / "notes.db")])
        assert exit_info.value.code == 2
        assert "not a Picciuli book" in capsys.readouterr().err


class FakeWindow:
    def __init__(self, result: object) -> None:
        self.result = result
        self.calls: list[tuple[object, dict[str, object]]] = []

    def create_file_dialog(self, dialog: object, **options: object) -> object:
        self.calls.append((dialog, options))
        return self.result


class TestDialogBridge:
    def test_no_window_yet(self) -> None:
        assert DialogBridge().choose_open() is None

    def test_open(self) -> None:
        bridge = DialogBridge()
        window = FakeWindow(("C:\\books\\a.db",))
        bridge._window = window  # type: ignore[assignment]
        assert bridge.choose_open() == "C:\\books\\a.db"
        assert window.calls[0][0] == webview.FileDialog.OPEN

    @pytest.mark.parametrize("result", ["/books/b.db", ["/books/b.db"]])
    def test_save(self, result: object) -> None:
        bridge = DialogBridge()
        window = FakeWindow(result)
        bridge._window = window  # type: ignore[assignment]
        assert bridge.choose_new() == "/books/b.db"
        assert bridge.choose_export() == "/books/b.db"
        assert [call[0] for call in window.calls] == [webview.FileDialog.SAVE] * 2
        assert [call[1]["save_filename"] for call in window.calls] == [
            "picciuli.db",
            "picciuli-copy.db",
        ]

    @pytest.mark.parametrize("result", [None, (), ""])
    def test_cancelled(self, result: object) -> None:
        bridge = DialogBridge()
        bridge._window = FakeWindow(result)  # type: ignore[assignment]
        assert bridge.choose_open() is None


class TestMissingToolkit:
    def test_toolkit_found(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(GUILIB, "initialize", lambda: None)
        assert missing_toolkit() is None

    def test_toolkit_missing(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def fail() -> None:
            assert logging.getLogger("pywebview").disabled
            raise webview.WebViewException("no GTK or Qt")

        monkeypatch.setattr(GUILIB, "initialize", fail)
        assert missing_toolkit() == "no GTK or Qt"
        assert not logging.getLogger("pywebview").disabled
