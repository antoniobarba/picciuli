from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from picciuli import AccountType, Book
from picciuli_desktop.books import LocalBookRegistry
from picciuli_desktop.server import create_desktop_app

TOKEN = "desktop-test-token-0123456789"
API = "/api/v1"
ORIGIN = "http://127.0.0.1"


def make_book(path: Path, *accounts: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with Book.open(path) as book:
        for name in accounts:
            book.accounts.create(name, AccountType.CHECKING)
    return path


def account_names(path: Path) -> list[str]:
    with Book.open(path, create=False) as book:
        return [account.name for account in book.accounts.list()]


@pytest.fixture
def web_dir(tmp_path: Path) -> Path:
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<div id=root></div>", encoding="utf-8")
    (web / "assets" / "app-1234.js").write_text("console.log(1)", encoding="utf-8")
    (web / "logo.svg").write_text("<svg/>", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("secret", encoding="utf-8")
    return web


@pytest.fixture
def book_path(tmp_path: Path) -> Path:
    return make_book(tmp_path / "books" / "mine.db", "Checking")


@pytest.fixture
def books(book_path: Path) -> Iterator[LocalBookRegistry]:
    registry = LocalBookRegistry.open(book_path)
    yield registry
    registry.close()


@pytest.fixture
def switched() -> list[Path]:
    return []


@pytest.fixture
def app(books: LocalBookRegistry, web_dir: Path, switched: list[Path]) -> FastAPI:
    return create_desktop_app(
        books, token=TOKEN, web_dir=web_dir, on_switch=switched.append
    )


@pytest.fixture
def anonymous(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app, base_url=ORIGIN) as client:
        yield client


@pytest.fixture
def client(anonymous: TestClient, app: FastAPI) -> TestClient:
    return TestClient(
        app, base_url=ORIGIN, headers={"Authorization": f"Bearer {TOKEN}"}
    )
