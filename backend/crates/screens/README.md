# panelator-screens

The screen store of spec 217: boards, their screens and each board's applied screen, in Postgres
through sqlx with compile-time checked queries. It owns every SQL statement and migration of the
backend and depends on no HTTP or WebSocket crate.

## Tables

`migrations/` (embedded in the binary as `MIGRATOR`) creates:

- `boards`: `id` (UUID), `public_key` (the board's 65-byte P-256 key, unique; spec 232),
  `account_id` (null while unclaimed; `ON DELETE CASCADE`), `name` and `claimed_at` (null exactly
  when `account_id` is; a board name is 1 to 32 bytes of 0x20 to 0x7e, not starting or ending in a
  space, unique within the account), `firmware_version`, `width` and `height` (1 to 16384) from the
  board's latest hello, `created_at`, `last_hello_at`, and the applied screen: `applied_config`
  (`json`, null until a screen is applied), `applied_at` and `applied_screen_id` (null when that
  screen was deleted since; `ON DELETE SET NULL`).
- `screens`: `id` (UUID), `board_id` (`ON DELETE CASCADE`), `name` (1 to 64 characters, none a
  control character, unique within the board), `config` (`json`, a screen config of spec 210),
  `revision` (1 when created, one more on every write), `created_at`, `updated_at`.

- `released_keys` (spec 232): `public_key` (primary key), `released_at`, `reset_sent_at` (null
  until the board was sent `factory_reset`). It holds no account id and nothing else.

## Identity and claiming (spec 232)

The migration `20261213000000_board_identity.sql` deleted every board of milestone 2. A hello is
recorded under the key and makes an unclaimed board when the key is new, unless the key is in
`released_keys` (`HelloOutcome::Released`). `claim` is one conditional `UPDATE` that holds only
while the board has no account. `release` and `delete_account` put the keys in `released_keys` and
delete the board rows, with their screens and applied screens, in one transaction. Every board read
of the API takes an account id: a board the account does not own is `NotFound`.

`sweep` also deletes unclaimed boards that are not connected (the caller passes the keys of the
connected ones) and whose last hello is over 30 days old, and `released_keys` rows whose
`reset_sent_at` is over 30 days old. A released key never sent its reset stays.

## The board's timezone (spec 233)

The migration `20261214000000_board_timezone.sql` gave `boards` the column `timezone` (`TEXT NOT NULL
DEFAULT 'UTC'`, 1 to 64 bytes), so every board present and every board created later is `UTC`
until set. `board_timezone` reads it and `set_board_timezone` writes it, both scoped to the owning
account; `hello` also returns it. The store does not know which names are zones: the server checks
the name against its tz database first.

## The applied screen

A screen is a draft. Saving it never changes what a board runs. Applying it copies its config, the
time and its id into the board's row in one transaction, locking the screen against concurrent
edits, and only when it is still at the revision that was checked and the board still has the
panel it was checked against. A board is
always sent that copy: editing the screen afterwards changes nothing on the board, and deleting it
keeps the copy and clears `applied_screen_id`.

Writes are guarded by the revision: `replace_screen` is one conditional `UPDATE`, so of two writers
who read the same revision exactly one wins. A board holds at most 32 screens, counted with the
board's row locked.

## Tests

`tests/store.rs` runs each test in a database of its own (`#[sqlx::test]`), so it needs
`DATABASE_URL`; `backend/check.sh` provides one. `tests/config_migration.rs` upgrades a database
seeded under the earlier schema through the migration below.

## Config storage (spec 392)

The migration `20261223000000_screen_config_json.sql` converted `screens.config`,
`boards.applied_config` and `boards.applied_resolved` from JSONB to `json` with a cast, so a config
may hold U+0000, which JSONB refuses. The store binds a config through a parameter declared `json`.

## Accounts (spec 231)

The migration `20261212000000_accounts.sql` adds `accounts` (a unique lower-cased `email`),
`login_identities` (`google` or `github`, the provider's `subject`, unique per provider and
subject), `sessions`, `login_links` and `oauth_attempts`. Sessions, links and attempts hold the
SHA-256 digest of their secret token (32 bytes), never the token; no table holds a provider's
access or refresh token or a password. The statements are in the `accounts` module of `Store`;
every time is a parameter, so a test controls the clock.

**Delete-account's rule for later tables (AC-14).** `Store::delete_account` deletes the account in
one transaction; its sessions and identities go by `ON DELETE CASCADE`, and every login link for its
address is deleted beside it. A later table that gives an account something to own names the column
`account_id` (or ends it in `_account_id`) and declares a foreign key to `accounts` with `ON DELETE
CASCADE`: `tests/accounts.rs` reads the catalogue and fails on any such column without one. A child
that cannot cascade adds its own deletion to `delete_account`'s transaction and a test of it.

`Store::sweep` (hourly, and at start) deletes sessions past `expires_at`, login links made over an
hour ago and attempts past `expires_at` (AC-15).

## Assets (spec 349)

`assets` holds a board's uploads, `applied_frames` the frames its applied screen names (by name, in
the screen's order, with size, frame count, hash and storage key), `boards.applied_resolved` (`json`) the
applied config with each image reference replaced by its frames, and `asset_trash` the storage
keys to delete, each with the time it may be deleted. A key is listed an hour ahead before its file
is written and taken off in the transaction that records it. An `AFTER DELETE` trigger on `assets`
and on `applied_frames` lists a deleted row's key, due at once, so a release, a delete-account, the
sweep's delete of boards and any later statement are covered. The crate records keys; the server
deletes the files. Every transaction that writes a board's applied screen (an apply, a release, the
delete of a screen) takes the board's row before any screen's row.
