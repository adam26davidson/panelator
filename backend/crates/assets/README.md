# panelator-assets

Where uploads and their transcoded frames are stored (spec 349 AC-6): one trait, `AssetStore`
(put a whole file, read a byte range, delete), with two stores.

- `FileStore` keeps files under a directory. A file is written to a temporary name, synced and
  renamed, so it is whole or absent. Staging uses the listed key with a `.partial` suffix;
  deletion removes both names, including a partial write left by cancellation or a crash.
  Board directories left empty are removed.
- `S3Store` keeps objects in an S3 bucket, or in another S3 server at an endpoint (plain `http`
  allowed). Credentials come from AWS's standard environment variables or the instance's role and
  are never logged.

A key is `boards/<board id>/<random UUID>` (`new_key`) and holds nothing a user typed.

The S3 client is `object_store` without its `aws` feature, which would bring in a second TLS
crypto provider; it signs and connects with `ring`.
