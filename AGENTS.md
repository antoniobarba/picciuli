Use dedicated patch/edit tools for source changes, not shell-generated text.
Avoid Set-Content, Out-File, redirection, and shell replace commands for edits.
Preserve each file's encoding, BOM, line endings, and final-newline behavior.
For scripted transformations, use a standalone script with explicit encoding
and newline handling; avoid nesting source code inside shell strings.
After changes, run git diff --check and relevant tests.
Avoid multiple agents writing to the same file concurrently.

## Learned

- Schema migrations must reproduce the fresh-DB table signature exactly —
  including column defaults: `_db/upload.py` validates files by comparing
  `pragma_table_xinfo` (name/type/notnull/dflt_value/pk) against the
  ORM-built schema, so `ALTER TABLE ... ADD COLUMN ... DEFAULT 0` needs a
  matching `server_default=text("0")` on the ORM column, or `import_file`
  rejects every upgraded file. SQLite also refuses `DROP COLUMN` on a column
  used by a table-level CHECK — rebuild the table to simulate an older
  schema in tests. _(2026-12-19)_