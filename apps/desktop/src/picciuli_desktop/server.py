"""The API server of the desktop app: local, single-user and without login.

It reuses every endpoint of [`picciuli_api`][picciuli_api] with three changes:

- the identity provider is replaced by a random token generated at launch and
  handed to the window, so no login is needed and other programs or web
  pages cannot use the API;
- the book is the file chosen by the user (`/api/desktop/book`);
- the web app is served from the package, so nothing is downloaded.
"""

from __future__ import annotations

import secrets
from collections.abc import Callable
from pathlib import Path
from typing import Annotated

import jwt
from fastapi import APIRouter, Depends, FastAPI, Security
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

from picciuli_api.app import create_app
from picciuli_api.auth import AuthenticationError, TokenVerifier, User
from picciuli_api.config import Settings
from picciuli_api.deps import bearer_scheme, get_current_user
from picciuli_api.errors import ERROR_RESPONSES
from picciuli_desktop.books import LOCAL_USER, LocalBookRegistry

__all__ = ["WEB_DIR", "BookFileOut", "create_desktop_app"]

WEB_DIR = Path(__file__).parent / "web"
"""The web app built for the desktop (`npm run build:desktop` in `apps/web`)."""

ALLOWED_HOSTS = ("127.0.0.1", "localhost")
"""`Host` headers accepted: refusing others defeats DNS rebinding attacks."""


class BookFileOut(BaseModel):
    """The database file in use."""

    path: str
    """Absolute path of the file."""
    name: str
    """File name, for titles."""
    native_dialogs: bool
    """Whether the window offers native file dialogs."""


class BookFileIn(BaseModel):
    """A database file to use."""

    path: str = Field(min_length=1, max_length=4096)
    """Path of the file; `~` stands for the home directory."""
    create: bool = False
    """Create a new, empty book instead of opening an existing one."""


class ExportIn(BaseModel):
    """Where to write a copy of the book."""

    path: str = Field(min_length=1, max_length=4096)
    """Path of the copy; an existing file is replaced."""


class _NoKeys:
    """Signing keys of an identity provider that does not exist."""

    def get_signing_key_from_jwt(self, token: str) -> jwt.PyJWK:
        raise AuthenticationError("the desktop app does not accept access tokens")


def create_desktop_app(
    books: LocalBookRegistry,
    *,
    token: str,
    web_dir: Path | None = WEB_DIR,
    native_dialogs: bool = False,
    on_switch: Callable[[Path], None] | None = None,
) -> FastAPI:
    """Build the ASGI application of the desktop app.

    Args:
        books: The book in use.
        token: Secret that every API request must carry as a bearer token.
        web_dir: Built web app to serve, if any.
        native_dialogs: Whether the window provides native file dialogs.
        on_switch: Called with the new file after the user opens another book.
    """
    if len(token) < 16:
        raise ValueError("the token must have at least 16 characters")
    issuer = LOCAL_USER.issuer
    settings = Settings(
        oidc_issuer=issuer,
        oidc_audience="desktop",
        data_dir=books.path.parent,
        login_origin="",
        cors_origins=[],
        docs_enabled=False,
    )
    verifier = TokenVerifier(issuer=issuer, audience="desktop", keys=_NoKeys())
    app = create_app(settings, verifier=verifier, books=books)

    def local_user(
        credentials: Annotated[
            HTTPAuthorizationCredentials | None, Security(bearer_scheme)
        ],
    ) -> User:
        if credentials is None or not secrets.compare_digest(
            credentials.credentials.encode(), token.encode()
        ):
            raise AuthenticationError("invalid desktop session token")
        return LOCAL_USER

    app.dependency_overrides[get_current_user] = local_user

    def describe() -> BookFileOut:
        return BookFileOut(
            path=str(books.path), name=books.path.name, native_dialogs=native_dialogs
        )

    desktop = APIRouter(
        prefix="/api/desktop",
        tags=["desktop"],
        dependencies=[Depends(get_current_user)],
        responses=ERROR_RESPONSES,
    )

    @desktop.get("/book")
    def get_book_file() -> BookFileOut:
        """The database file in use."""
        return describe()

    @desktop.put("/book")
    def switch_book_file(body: BookFileIn) -> BookFileOut:
        """Open another database file, or create a new one."""
        path = books.switch(Path(body.path), create=body.create)
        if on_switch is not None:
            on_switch(path)
        return describe()

    @desktop.post("/export")
    def export_book_file(body: ExportIn) -> BookFileOut:
        """Write a copy of the book to a file."""
        books.export_to(Path(body.path))
        return describe()

    app.include_router(desktop)
    if web_dir is not None:
        app.router.default = _single_page_app(web_dir, app.router.default)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(ALLOWED_HOSTS))
    return app


def _single_page_app(web_dir: Path, fallback: ASGIApp) -> ASGIApp:
    """Serve the files of the web app, and its `index.html` for other pages.

    Paths under `/api/` and requests other than `GET` or `HEAD` are left to
    `fallback`, which answers 404 in JSON.
    """
    root = web_dir.resolve()

    async def app(scope: Scope, receive: Receive, send: Send) -> None:
        path: str = scope.get("path", "/")
        if (
            scope["type"] != "http"
            or scope["method"] not in {"GET", "HEAD"}
            or path.startswith("/api/")
        ):
            await fallback(scope, receive, send)
            return
        target = (root / path.lstrip("/")).resolve()
        if target.is_relative_to(root) and target.is_file():
            # Vite fingerprints the bundles: they never change.
            immutable = target.parent.name == "assets"
            cache = "public, max-age=31536000, immutable" if immutable else "no-cache"
            response = FileResponse(target, headers={"Cache-Control": cache})
        elif "." in path.rsplit("/", 1)[-1] or not (root / "index.html").is_file():
            await fallback(scope, receive, send)
            return
        else:
            response = FileResponse(
                root / "index.html", headers={"Cache-Control": "no-cache"}
            )
        await response(scope, receive, send)

    return app
