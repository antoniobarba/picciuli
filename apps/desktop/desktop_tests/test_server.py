from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from desktop_tests.conftest import API, ORIGIN, TOKEN, account_names, make_book
from picciuli_desktop.books import LocalBookRegistry
from picciuli_desktop.server import create_desktop_app


class TestAccess:
    def test_works_on_the_chosen_file(
        self, client: TestClient, books: LocalBookRegistry, book_path: Path
    ) -> None:
        response = client.post(
            f"{API}/accounts", json={"name": "Savings", "type": "savings"}
        )
        assert response.status_code == 201, response.text
        assert [a["name"] for a in client.get(f"{API}/accounts").json()] == [
            "Checking",
            "Savings",
        ]
        books.close()
        assert account_names(book_path) == ["Checking", "Savings"]

    @pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}])
    def test_requires_the_launch_token(
        self, anonymous: TestClient, headers: dict[str, str]
    ) -> None:
        assert anonymous.get(f"{API}/accounts", headers=headers).status_code == 401
        assert anonymous.get("/api/desktop/book", headers=headers).status_code == 401

    def test_refuses_foreign_hosts(self, app: FastAPI) -> None:
        # A web page resolving its own domain to 127.0.0.1 (DNS rebinding).
        with TestClient(
            app,
            base_url="http://evil.example:8000",
            headers={"Authorization": f"Bearer {TOKEN}"},
        ) as client:
            assert client.get(f"{API}/accounts").status_code == 400
            assert client.get("/").status_code == 400

    def test_localhost_is_accepted(self, app: FastAPI) -> None:
        with TestClient(app, base_url="http://localhost:5000") as client:
            assert client.get("/healthz").status_code == 200

    def test_no_api_documentation(self, client: TestClient) -> None:
        assert client.get("/docs").text == "<div id=root></div>"
        assert client.get("/openapi.json").status_code == 404

    def test_short_token_refused(self, books: LocalBookRegistry) -> None:
        with pytest.raises(ValueError, match="16"):
            create_desktop_app(books, token="short")

    def test_data_is_never_deleted(
        self, client: TestClient, books: LocalBookRegistry, book_path: Path
    ) -> None:
        response = client.delete(f"{API}/me")
        assert response.status_code == 409
        assert "file manager" in response.json()["detail"]
        books.close()
        assert account_names(book_path) == ["Checking"]


class TestBookFile:
    def test_current(self, client: TestClient, book_path: Path) -> None:
        assert client.get("/api/desktop/book").json() == {
            "path": str(book_path.resolve()),
            "name": "mine.db",
            "native_dialogs": False,
        }

    def test_open_another(
        self, client: TestClient, tmp_path: Path, switched: list[Path]
    ) -> None:
        other = make_book(tmp_path / "other.db", "Cash")
        response = client.put("/api/desktop/book", json={"path": str(other)})
        assert response.status_code == 200, response.text
        assert response.json()["name"] == "other.db"
        assert [a["name"] for a in client.get(f"{API}/accounts").json()] == ["Cash"]
        assert switched == [other.resolve()]

    def test_create_new(
        self, client: TestClient, tmp_path: Path, switched: list[Path]
    ) -> None:
        new = tmp_path / "new" / "fresh.db"
        response = client.put(
            "/api/desktop/book", json={"path": str(new), "create": True}
        )
        assert response.status_code == 200, response.text
        assert new.is_file()
        assert client.get(f"{API}/accounts").json() == []
        assert switched == [new.resolve()]

    def test_create_refuses_existing_file(
        self, client: TestClient, tmp_path: Path, switched: list[Path]
    ) -> None:
        other = make_book(tmp_path / "other.db", "Cash")
        response = client.put(
            "/api/desktop/book", json={"path": str(other), "create": True}
        )
        assert response.status_code == 409
        assert switched == []
        assert account_names(other) == ["Cash"]

    def test_open_missing_file(self, client: TestClient, tmp_path: Path) -> None:
        response = client.put(
            "/api/desktop/book", json={"path": str(tmp_path / "nope.db")}
        )
        assert response.status_code == 404
        assert not (tmp_path / "nope.db").exists()

    @pytest.mark.parametrize("content", [b"not a database", b""])
    def test_open_foreign_file_keeps_the_current_book(
        self, client: TestClient, tmp_path: Path, switched: list[Path], content: bytes
    ) -> None:
        foreign = tmp_path / "notes.db"
        foreign.write_bytes(content)
        response = client.put("/api/desktop/book", json={"path": str(foreign)})
        assert response.status_code == 422, response.text
        assert foreign.read_bytes() == content
        assert switched == []
        assert client.get("/api/desktop/book").json()["name"] == "mine.db"
        assert [a["name"] for a in client.get(f"{API}/accounts").json()] == ["Checking"]

    def test_open_other_sqlite_database(
        self, client: TestClient, tmp_path: Path
    ) -> None:
        other = tmp_path / "other-app.db"
        with closing(sqlite3.connect(other)) as connection, connection:
            connection.execute("CREATE TABLE notes (text TEXT)")
        before = other.read_bytes()
        response = client.put("/api/desktop/book", json={"path": str(other)})
        assert response.status_code == 422, response.text
        assert other.read_bytes() == before
        assert client.get("/api/desktop/book").json()["name"] == "mine.db"

    def test_export_a_copy(self, client: TestClient, tmp_path: Path) -> None:
        target = tmp_path / "backup.db"
        target.write_bytes(b"old content")
        response = client.post("/api/desktop/export", json={"path": str(target)})
        assert response.status_code == 200, response.text
        assert account_names(target) == ["Checking"]
        assert [p.name for p in tmp_path.glob(".picciuli-export-*")] == []

    def test_export_onto_the_open_book_refused(
        self, client: TestClient, book_path: Path
    ) -> None:
        response = client.post("/api/desktop/export", json={"path": str(book_path)})
        assert response.status_code == 409


class TestWebApp:
    def test_files_and_pages(self, anonymous: TestClient) -> None:
        index = anonymous.get("/")
        assert index.text == "<div id=root></div>"
        assert index.headers["cache-control"] == "no-cache"
        assert anonymous.get("/accounts/3").text == "<div id=root></div>"
        asset = anonymous.get("/assets/app-1234.js")
        assert asset.text == "console.log(1)"
        assert "immutable" in asset.headers["cache-control"]
        assert anonymous.get("/logo.svg").headers["cache-control"] == "no-cache"

    def test_missing_files_and_api_paths_are_404(self, anonymous: TestClient) -> None:
        for path in ("/assets/gone.js", f"{API}/nothing", "/api/desktop/x"):
            response = anonymous.get(path)
            assert response.status_code == 404, path
            assert response.json()["error"] == "not_found"

    def test_no_files_outside_the_web_app(self, anonymous: TestClient) -> None:
        response = anonymous.get("/..%2fsecret.txt")
        assert "secret" not in response.text

    def test_other_methods_are_not_pages(self, anonymous: TestClient) -> None:
        assert anonymous.post("/accounts").status_code == 404

    def test_without_web_app(self, books: LocalBookRegistry) -> None:
        app = create_desktop_app(books, token=TOKEN, web_dir=None)
        with TestClient(app, base_url=ORIGIN) as client:
            assert client.get("/").status_code == 404
