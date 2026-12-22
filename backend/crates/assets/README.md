# panelator-assets

The storage of asset files behind one interface (spec 349 AC-5, AC-6).

- `AssetStore` stores a file under a key, reads a byte range of it, and deletes it; deleting a
  missing file succeeds. A file is there whole or not at all.
- `FileStore` keeps files under a directory (tests and self-hosters). A write goes to
  `<key>.partial` beside the final path and is renamed when whole, so a write cut short leaves only
  a file the same key's `delete` removes, and a read never returns it.
- `S3Store` keeps objects in a bucket through a small client of the crate's own (AWS Signature Version 4, rustls, no OpenSSL, ADR 0040). The
  credentials come from AWS's standard environment variables or the instance's role; they and the
  S3 error messages are never logged. Each call is bounded in time.
- `MemoryStore` is for tests: a call of each kind can be made to fail or hang, and one key's delete
  can be made to hang.

A key is `boards/<board id>/<random UUID>` (`key`) and holds nothing a user typed.
