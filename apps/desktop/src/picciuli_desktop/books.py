"""The one book of the desktop app: a database file chosen by the user."""

from __future__ import annotations

import os
import sqlite3
import tempfile
from pathlib import Path

from sqlalchemy.exc import DBAPIError

from picciuli import Book, ConflictError, NotFoundError, SchemaVersionError
from picciuli import ValidationError as BookValidationError
from picciuli_api.auth import User
from picciuli_api.books import BookRegistry, _Entry

__all__ = ["LOCAL_USER", "LocalBookRegistry"]

_SQLITE_HEADER = b"SQLite format 3\x00"

LOCAL_USER = User(issuer="urn:picciuli:desktop", subject="local")
"""The only user of the desktop app. There is no login: the file is the account."""


class LocalBookRegistry(BookRegistry):
    """A [`BookRegistry`][picciuli_api.books.BookRegistry] serving one file.

    Every user id maps to the current file, which the user can replace with
    another one at any time. Unlike the server, deleting the data is refused:
    the file belongs to the user, who can delete it from the file manager.
    """

    def __init__(self, path: Path) -> None:
        path = _normalize(path)
        super().__init__(path.parent, max_open=1)
        self._path = path

    @classmethod
    def open(cls, path: Path, *, create: bool = True) -> LocalBookRegistry:
        """Open the book in `path`, checking that it is a Picciuli database.

        Raises:
            NotFoundError: If the file does not exist and `create` is false.
            ValidationError: If the file is not a usable Picciuli database.
        """
        registry = cls(path)
        registry.switch(path, create=create and not _normalize(path).exists())
        return registry

    @property
    def path(self) -> Path:
        """Absolute path of the current database file."""
        return self._path

    def path_for(self, user_id: str) -> Path:
        """Return the current file, whatever the user id."""
        return self._path

    def switch(self, path: Path, *, create: bool) -> Path:
        """Use the book in `path` from now on.

        The file is opened (and upgraded if needed) before the current book is
        closed, so a failure leaves the current book in use.

        Args:
            path: The database file.
            create: Create a new, empty book: `path` must not exist. Otherwise
                `path` must be an existing Picciuli database.

        Returns:
            The absolute path of the new current file.

        Raises:
            ConflictError: If `create` is set and the file exists, or if the
                current book is serving a request.
            NotFoundError: If `create` is not set and the file does not exist.
            ValidationError: If the file is not a usable Picciuli database.
        """
        path = _normalize(path)
        if create and path.exists():
            raise ConflictError(f"{path} already exists: open it instead")
        if not create:
            if not path.is_file():
                raise NotFoundError(f"file not found: {path}")
            if not _is_sqlite(path):
                raise BookValidationError(f"{path.name} is not a Picciuli book")
        try:
            if create:
                path.parent.mkdir(parents=True, exist_ok=True)
            book = Book.open(path, create=create)
        except SchemaVersionError as error:
            raise BookValidationError(f"{path.name}: {error}") from error
        except (OSError, sqlite3.Error, DBAPIError) as error:
            raise BookValidationError(f"cannot open {path.name}: {error}") from error
        with self._lock:
            if any(entry.leases for entry in self._entries.values()):
                busy = True
                stale: list[_Entry] = []
            else:
                busy = False
                stale = list(self._entries.values())
                self._entries.clear()
                self._entries[LOCAL_USER.id] = _Entry(book)
                self._path = path
                self.directory = path.parent
        if busy:
            book.close()
            raise ConflictError("the book is busy, try again in a moment")
        for entry in stale:
            entry.book.close()
        return path

    def export_to(self, destination: Path) -> Path:
        """Write a consistent copy of the current book to `destination`.

        The copy is written next to `destination` first and then moved over
        it, so an existing file is replaced only by a complete copy.

        Raises:
            ConflictError: If `destination` is the current file.
        """
        destination = _normalize(destination)
        if destination == self._path:
            raise ConflictError("choose another file than the open book")
        handle, name = tempfile.mkstemp(
            prefix=".picciuli-export-", suffix=".db", dir=destination.parent
        )
        os.close(handle)
        temporary = Path(name)
        try:
            self.export(LOCAL_USER.id, temporary)
            os.replace(temporary, destination)
        finally:
            temporary.unlink(missing_ok=True)
        return destination

    def delete(self, user_id: str) -> bool:
        """Refuse: the desktop app never deletes the user's file.

        Raises:
            ConflictError: Always.
        """
        raise ConflictError(
            "the desktop app does not delete your book: "
            "delete the file from your file manager instead"
        )


def _normalize(path: Path) -> Path:
    return path.expanduser().resolve()


def _is_sqlite(path: Path) -> bool:
    try:
        with path.open("rb") as file:
            return file.read(len(_SQLITE_HEADER)) == _SQLITE_HEADER
    except OSError:
        return False
