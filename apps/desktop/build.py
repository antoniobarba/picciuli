"""Build the standalone desktop app: the web app first, then PyInstaller.

Usage, from the repository root, after `pip install -e "apps/desktop[build]"`
and `npm ci` in `apps/web`:

    python apps/desktop/build.py [--onefile] [--skip-web]

The result is `apps/desktop/dist/Picciuli` (a folder, or a single executable
with `--onefile`; an application bundle on macOS).
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB_APP = HERE.parent / "web"
PACKAGE = HERE / "src" / "picciuli_desktop"
BUILT_WEB = PACKAGE / "web"

UNUSED_MODULES = ["numpy", "PIL", "uvloop", "tkinter"]
if sys.platform == "linux":
    # The window uses Qt there (`pywebview[qt]`): leave out the GTK bindings.
    UNUSED_MODULES.append("gi")


def main() -> None:
    """Build the web app, then freeze the desktop app with PyInstaller."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--onefile", action="store_true", help="build a single executable"
    )
    parser.add_argument(
        "--skip-web", action="store_true", help="reuse the web app already built"
    )
    args = parser.parse_args()

    if not args.skip_web:
        npm = shutil.which("npm")
        if npm is None:
            sys.exit("npm is needed to build the web app")
        subprocess.run([npm, "run", "build:desktop"], cwd=WEB_APP, check=True)
    if not (BUILT_WEB / "index.html").is_file():
        sys.exit(f"the web app is missing from {BUILT_WEB}")

    command = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--name",
        "Picciuli",
        "--windowed",
        "--onefile" if args.onefile else "--onedir",
        "--distpath",
        str(HERE / "dist"),
        "--workpath",
        str(HERE / "build"),
        "--specpath",
        str(HERE / "build"),
        "--add-data",
        f"{BUILT_WEB}{os.pathsep}picciuli_desktop/web",
        # uvicorn loads its protocol implementations by name.
        "--collect-submodules",
        "uvicorn",
        # Optional imports of the dependencies, unused by the app (the server
        # runs on the asyncio loop).
        *(f"--exclude-module={name}" for name in UNUSED_MODULES),
        # The packages read their version from their metadata.
        "--copy-metadata",
        "picciuli",
        "--copy-metadata",
        "picciuli-api",
    ]
    icon = BUILT_WEB / "favicon.ico"
    if icon.is_file() and sys.platform == "win32":
        command += ["--icon", str(icon)]
    command.append(str(PACKAGE / "__main__.py"))
    subprocess.run(command, check=True)
    print(f"Built {HERE / 'dist' / 'Picciuli'}")


if __name__ == "__main__":
    main()
