# panelator-screens

The screen store of spec 217: boards, their screens and each board's applied screen, in Postgres
through sqlx with compile-time checked queries. It owns every SQL statement and migration of the
backend and depends on no HTTP or WebSocket crate.

## Tables

`migrations/` (embedded in the binary as `MIGRATOR`) creates:

- `boards`: `id` (UUID), `name` (unique, the name a board dials the relay under,
  `^[a-z0-9][a-z0-9-]{0,38}$`), `firmware_version`, `width` and `height` (1 to 16384) from the
  board's latest hello, `created_at`, `last_hello_at`, and the applied screen: `applied_config`
  (JSONB, null until a screen is applied), `applied_at` and `applied_screen_id` (null when that
  screen was deleted since; `ON DELETE SET NULL`).
- `screens`: `id` (UUID), `board_id` (`ON DELETE CASCADE`), `name` (1 to 64 characters, none a
  control character, unique within the board), `config` (JSONB, a screen config of spec 210),
  `revision` (1 when created, one more on every write), `created_at`, `updated_at`.

There is no account or owner column: every board belongs to the one local user until the account
and claiming children add theirs by a migration.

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
`DATABASE_URL`; `backend/check.sh` provides one.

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
