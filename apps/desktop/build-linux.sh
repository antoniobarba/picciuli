#!/usr/bin/env bash
# Build the standalone Linux desktop app with one command, from a clean checkout.
#
#   apps/desktop/build-linux.sh             folder build + tarball
#   apps/desktop/build-linux.sh --onefile   single executable + tarball
#
# Any option is passed to build.py (--onefile, --skip-web). Needs Python 3.11+
# and Node 20.19+ or 22 (with npm). The result is apps/desktop/dist/Picciuli
# and apps/desktop/dist/Picciuli-<version>-linux-<arch>.tar.gz.
#
#   PYTHON     interpreter that creates the build environment (default python3)
#   BUILD_VENV build environment, reused between runs
#              (default apps/desktop/.build-venv)
set -euo pipefail

desktop_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$desktop_dir/../.." && pwd)
python=${PYTHON:-python3}
venv=${BUILD_VENV:-$desktop_dir/.build-venv}

die() {
    echo "error: $*" >&2
    exit 1
}

[[ $(uname -s) == Linux ]] || die "this script builds the Linux app; PyInstaller does not cross-compile"
command -v "$python" >/dev/null || die "$python not found (set PYTHON)"
"$python" -c 'import sys; sys.exit(sys.version_info < (3, 11))' ||
    die "Python 3.11 or later is needed ($("$python" --version))"
command -v npm >/dev/null || die "npm not found: install Node.js 20.19+ or 22"
"$python" -c 'import venv, ensurepip' 2>/dev/null ||
    die "$python cannot create virtual environments (on Debian/Ubuntu: apt install python3-venv)"

echo "==> Python build environment: $venv"
[[ -x $venv/bin/python ]] || "$python" -m venv "$venv"
"$venv/bin/python" -m pip install --quiet --upgrade pip
# The three packages are installed together so that pip takes picciuli and
# picciuli-api from the checkout rather than looking for them on PyPI.
"$venv/bin/python" -m pip install --quiet \
    "$repo_root/packages/picciuli" \
    "$repo_root/apps/api" \
    "$repo_root/apps/desktop[build]"

if [[ " $* " != *" --skip-web "* ]]; then
    echo "==> Web app dependencies"
    (cd "$repo_root/apps/web" && npm ci --no-audit --no-fund)
fi

echo "==> Building"
(cd "$repo_root" && "$venv/bin/python" apps/desktop/build.py "$@")

version=$("$venv/bin/python" -c 'from importlib.metadata import version; print(version("picciuli-desktop"))')
archive="$desktop_dir/dist/Picciuli-$version-linux-$(uname -m).tar.gz"
echo "==> Packing $archive"
tar -C "$desktop_dir/dist" -czf "$archive" Picciuli

echo
echo "Done: $desktop_dir/dist/Picciuli"
echo "      $archive"
echo "The window uses Qt WebEngine: on a minimal system it may need libxcb-cursor0,"
echo "libnss3 and libxkbcommon-x11-0 (or run the app with --browser)."
