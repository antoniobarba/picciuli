# Desktop app

The web app as a desktop application: one window, your book in a database
file of your choice, no login and no internet connection needed.

`picciuli-desktop` runs the endpoints of the [API server](api-server.md) on
`127.0.0.1`, for you alone, and shows the [web app](web.md), built into the
package, in a native window ([pywebview](https://pywebview.flowrl.com/):
WebView2 on Windows, WebKit on macOS and Linux). Every screen of the web app
is there; only the sign-in, sign-out and account deletion are not.

## Running it

From the sources (Python 3.11+, Node 20.19+ or 22 to build the web app):

```bash
pip install -e "apps/desktop[dev]"
cd apps/web && npm ci && npm run build:desktop && cd ../..
picciuli-desktop                       # the last book used, or a new default one
picciuli-desktop path/to/finance.db    # this file, created if missing
```

| Option | Effect |
| --- | --- |
| `--browser` | Use the default web browser instead of a window; file paths are then typed instead of chosen in dialogs. |
| `--port N` | Listen on this port instead of a free one. |
| `--debug` | Enable the developer tools of the window. |

On Linux, where Python has no built-in web view, the package installs Qt
(`pywebview[qt]`: PyQt6 and Qt WebEngine wheels, no compiler needed). To use
the GTK and WebKit2GTK bindings of your distribution instead, create the
virtual environment with `--system-site-packages`; pywebview prefers GTK
except in KDE sessions (`PYWEBVIEW_GUI=gtk` or `qt` forces a choice). If no
toolkit can be loaded, the app says so and opens in your web browser.

## Your book

The book is an ordinary Picciuli database: the same file works with the
[Python library](getting-started.md), the web app's export opens here, and a
desktop book can be imported into the web app. In *Settings* (section *Your
book*), from the book menu at the top right or from the command palette
(`ctrl+k`) you can:

- **open** another book, or create a **new** one (a new workspace starts:
  nothing of the previous book stays on screen);
- **save a copy** of the open book, for example as a backup;
- **import** another book, merging it with the open one or replacing its data.

Changes are written to the file as you make them. The app remembers the last
book opened; without one it uses `picciuli.db` in the app directory:
`%APPDATA%\Picciuli` on Windows, `~/Library/Application Support/Picciuli` on
macOS and `~/.config/picciuli` elsewhere (`$XDG_CONFIG_HOME` if set). The
desktop app never deletes a book: delete the file yourself.

Files that are not Picciuli books are refused without being changed. Books
from an older version are upgraded when opened, after a backup copy named
`<file>.schema-v<N>.bak` is written next to them.

## Offline

Everything is local: the web app is served from the package, there is no
service worker and no login, and the data stays in your file. Recurring
transactions and monthly periods catch up when the app starts, as in the web
app. Only the optional price and exchange-rate refreshes of investments go
online; without a connection they fail with a message and the stored prices
are kept.

## Security

There is no login, but the local API is not open to other programs or to web
pages:

- it listens on `127.0.0.1` only;
- it refuses requests whose `Host` header is not `127.0.0.1` or `localhost`,
  which defeats DNS rebinding;
- every API request must carry a random token generated at each launch and
  handed to the window in the address fragment (`/#token=…`), which the app
  moves to the window's session storage.

The book itself is not encrypted: protect it like any other personal file.

## Standalone executable

One command builds it from a clean checkout, in a reusable build environment
(`apps/desktop/.build-venv`), and packs it in an archive:

```bash
apps/desktop/build-linux.sh                   # Linux: dist/Picciuli-<version>-linux-<arch>.tar.gz
```

```powershell
.\apps\desktop\build-windows.ps1              # Windows: dist\Picciuli-<version>-windows-<arch>.zip
```

Both need Python 3.11+ and Node 20.19+ or 22; pass `--onefile` / `-OneFile`
or `--skip-web` / `-SkipWeb` through to `build.py`. By hand:

```bash
pip install -e "apps/desktop[build]"   # adds PyInstaller
python apps/desktop/build.py           # builds the web app, then the executable
```

Every push to `master` that passes CI publishes a GitHub release with both
archives (tag `desktop-v<version>-build.<run number>`).

The result, `apps/desktop/dist/Picciuli`, needs no Python: copy the folder
anywhere and start `Picciuli` (`Picciuli.exe` on Windows). Use `--onefile`
for a single executable, which starts more slowly, and `--skip-web` to reuse
the web app already built. PyInstaller does not cross-compile: build on the
system you target. On Windows the window uses the WebView2 runtime, included
in Windows 10 and 11.

A windowed executable has no console: its messages go to `desktop.log` in the
app directory.

## Development

The package is `apps/desktop/src/picciuli_desktop`:

- `server.py` builds the application with `picciuli_api.create_app`, replaces
  the token verification with the launch token (a FastAPI dependency
  override), adds the `/api/desktop` endpoints (current book, open or create a
  book, save a copy) and serves the web app;
- `books.py` is the book registry of the API reduced to one file, which can be
  switched while the app runs;
- `window.py` creates the pywebview window; its JavaScript API only shows the
  native file dialogs, then the web app calls the local API;
- `__main__.py` starts the server on a free port in a thread and opens the
  window.

On the web side, `npm run build:desktop` builds the app in the `desktop`
mode into `picciuli_desktop/web` (not committed): `src/main.tsx` then starts
`src/desktop/DesktopApp.tsx` instead of the sign-in flow, and the screens
read the desktop session with `useDesktop()`.

```bash
pytest apps/desktop    # tests of the desktop server, without a window
```
