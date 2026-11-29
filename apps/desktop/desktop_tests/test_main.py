from __future__ import annotations

import sys
from pathlib import Path

import pytest

import picciuli_desktop.__main__ as main_module
from desktop_tests.conftest import account_names, make_book
from picciuli import ConflictError, ValidationError
from picciuli_desktop.__main__ import open_initial_book
from picciuli_desktop.books import LocalBookRegistry
from picciuli_desktop.preferences import Preferences, app_dir


@pytest.fixture
def preferences(tmp_path: Path) -> Preferences:
    return Preferences(tmp_path / "app" / "desktop.json")


class TestOpenInitialBook:
    def test_requested_book_is_created(
        self, tmp_path: Path, preferences: Preferences
    ) -> None:
        books = open_initial_book(tmp_path / "chosen.db", preferences)
        books.close()
        assert books.path == (tmp_path / "chosen.db").resolve()
        assert books.path.is_file()

    def test_requested_book_must_be_picciuli(
        self, tmp_path: Path, preferences: Preferences
    ) -> None:
        (tmp_path / "text.db").write_text("hello", encoding="utf-8")
        with pytest.raises(ValidationError):
            open_initial_book(tmp_path / "text.db", preferences)

    def test_last_book(self, tmp_path: Path, preferences: Preferences) -> None:
        preferences.last_book = make_book(tmp_path / "last.db", "Cash")
        books = open_initial_book(None, preferences)
        books.close()
        assert books.path == (tmp_path / "last.db").resolve()

    def test_unusable_last_book_falls_back_to_default(
        self, tmp_path: Path, preferences: Preferences
    ) -> None:
        (tmp_path / "broken.db").write_text("hello", encoding="utf-8")
        preferences.last_book = tmp_path / "broken.db"
        books = open_initial_book(None, preferences)
        books.close()
        assert books.path == preferences.default_book.resolve()
        assert (tmp_path / "broken.db").read_text(encoding="utf-8") == "hello"


class TestPreferences:
    def test_round_trip(self, tmp_path: Path, preferences: Preferences) -> None:
        assert preferences.last_book is None
        book = make_book(tmp_path / "a.db")
        preferences.last_book = book
        assert Preferences(preferences.file).last_book == book

    def test_moved_book_is_forgotten(
        self, tmp_path: Path, preferences: Preferences
    ) -> None:
        preferences.last_book = tmp_path / "gone.db"
        assert preferences.last_book is None

    @pytest.mark.parametrize("content", ["{not json", "[1, 2]", '{"last_book": 3}'])
    def test_damaged_file_is_ignored(
        self, preferences: Preferences, content: str
    ) -> None:
        preferences.file.parent.mkdir(parents=True)
        preferences.file.write_text(content, encoding="utf-8")
        assert preferences.last_book is None

    def test_default_location_is_per_user(self) -> None:
        assert Preferences.default().file.parent == app_dir()
        assert app_dir().name.lower() == "picciuli"


def test_windowed_executable_logs_to_a_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Executables built with --windowed have no console streams.
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)
    monkeypatch.setattr(main_module, "app_dir", lambda: tmp_path / "app")
    main_module._ensure_console_streams()
    assert sys.stderr is sys.stdout
    sys.stderr.write("logged\n")
    sys.stderr.close()
    assert (tmp_path / "app" / "desktop.log").read_text(encoding="utf-8") == "logged\n"


class TestRegistry:
    def test_switch_while_busy_is_refused(self, tmp_path: Path) -> None:
        first = make_book(tmp_path / "first.db", "One")
        second = make_book(tmp_path / "second.db", "Two")
        books = LocalBookRegistry.open(first)
        with books.lease("any") as book:
            with pytest.raises(ConflictError, match="busy"):
                books.switch(second, create=False)
            assert [a.name for a in book.accounts.list()] == ["One"]
        assert books.switch(second, create=False) == second.resolve()
        books.close()
        assert account_names(second) == ["Two"]
