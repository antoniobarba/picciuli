# picciuli-desktop

[Picciuli](../../README.md) on your computer: the web app in a native window,
working offline on a database file of your choice, without login.

```bash
pip install -e "apps/desktop[dev]"     # Python 3.11+
cd apps/web && npm ci && npm run build:desktop && cd ../..
picciuli-desktop path/to/finance.db    # this book, created if missing

pip install -e "apps/desktop[build]"
python apps/desktop/build.py           # standalone executable in apps/desktop/dist
```

See the [user and developer guide](../../docs/desktop.md).
