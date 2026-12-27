# 551. The server's integration tests poll for background work instead of sleeping a fixed time

Status: written 2026-12-27 for issue #1699; test-only reliability fix, with no change to the backend's behaviour or to any acceptance criterion of an earlier spec.
Class: debt
Domain: backend
Parent: docs/product-spec.md
Derives from: [product specification](../../docs/product-spec.md) section 13 (per layer: cargo-nextest, run by `backend/check.sh` in CI's `backend` job, which the required `test` check waits on); issue #1061, the same pattern in `the_sweep_runs_at_start_and_deletes_what_expired`, fixed on the correction track of [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) with a bounded poll; `reports_until` in `backend/crates/server/tests/reports.rs`, the existing bounded poll of the same test tree.

## 1. Goal

Several integration tests of the server crate wait a fixed 100 to 300 ms of wall-clock time for something the backend does in the background (the relay noticing a closed socket, a deleted frames file, a database row written), then assert the result once. On the pipeline host several whole suites run at once (issue #1272), where that stretch is no bound: the tests can fail while the code is right, and a red required check costs a fix stage for nothing.

Each such wait becomes a bounded poll for the awaited state: the test checks the state every 10 ms until it holds, for at most 20 seconds, and fails with a message naming what it waited for and what it last saw when the bound passes. A test then takes as long as the backend needs and no longer, and fails only when the state never comes. The assertions the tests make stay as they are.

Two helpers in the tests' shared module carry the poll, so the ten sites use one implementation:

- `eventually(what, check)`: calls the async `check` until it returns `true`, sleeping 10 ms between calls, for at most 20 s; past that it panics with `what` in the message.
- `disconnected(relay, key)`: `eventually` on `!relay.is_connected(key)`, for the sites that need the relay to have seen a dropped socket. `Relay::is_connected` is what the boards API's `connected` field, a push's `sent` or `pushed` and a factory reset's `sent` are read from, so once it answers `false` the next request sees the board as away.

The 20 s bound and the 10 ms interval are those of `reports_until` and of #1061's fix (which uses 15 ms); a value inside the poll's bound is reached in the time the work takes, so the bound costs nothing in a passing run.

## 2. Out of scope

- Any change to the backend's code under `backend/crates/` other than the four test files and the shared test module named in section 4, including the relay's disconnect handling and its replacement of an earlier connection under the same key.
- `backend/crates/server/tests/binary.rs` line 179, which sleeps 300 ms before terminating a process and asserts no background state after it.
- The waits that already poll: `reports_until` and the stream wait in `backend/crates/server/tests/reports.rs`, and the sweep wait in `backend/crates/server/tests/accounts.rs` (#1061). They are not rewritten onto the new helpers.
- The `WAIT` and `NONE` timeouts the tests give `next_message`, `next_binary` and friends, which bound a read rather than sleep before one.
- CI's jobs, `backend/check.sh`, nextest's configuration and the suite's concurrency on the host.

## 3. Acceptance criteria

AC-1. **The shared poll.** Given `backend/crates/server/tests/common/mod.rs`, when it is read after the change, then it has a public async function `eventually` that takes a description of what is awaited and a closure returning a future of `bool`, calls the closure until it returns `true`, sleeps 10 ms between calls, and, when 20 s pass first, panics with a message that holds the description; and a public async function `disconnected(relay: &Relay, key: &BoardKey)` that waits with `eventually` until `relay.is_connected(key)` is `false`, with a description that says the relay has not seen the board's socket close.

AC-2. **A board seen as away by the boards API.** Given `boards_routes` in `backend/crates/server/tests/api.rs`, which drops the kitchen board's socket and sleeps 200 ms (line 55 on `main`), when the test then checks `connected`, then it polls `GET /api/v0/boards/{id}` with `eventually` until the body's `connected` is `false`, in place of the 200 ms sleep and the single assertion; the 404 and 400 assertions after it are unchanged.

AC-3. **A reconnect after a disconnect the relay has seen.** Given each place where a test drops a board's socket and, after a fixed sleep, reconnects it or asks for something whose answer depends on the board being away, namely `the_milestone_path` (lines 449 and 453 on `main`) and `a_config_with_u0000_is_applied_pushed_and_sent_again` (line 970) in `backend/crates/server/tests/api.rs`, `the_path_of_the_milestone` (line 115) and `factory_reset_of_a_board_that_is_away` (line 390) in `backend/crates/server/tests/boards.rs`, and `every_board_is_utc_until_set_and_a_set_is_sent_at_once` (line 70) in `backend/crates/server/tests/timezone.rs`, when the change is made, then the sleep is replaced by `disconnected(&backend.relay, &key)`, with `key` the dropped board's `player.key` taken before the drop; the reconnect, the `sent: false` of the factory reset (boards.rs) and of the timezone PUT (timezone.rs), and every other assertion after it are unchanged. A reconnect then always follows a disconnect the relay has finished, and never replaces a connection the relay still holds.

AC-4. **The old frames' file is deleted.** Given `the_whole_path_of_a_gif` in `backend/crates/server/tests/assets.rs`, after it reads the `asset_drop` of the old frames (the sleep at line 634 on `main`), when it checks the storage directory, then it polls `files_in(storage.path())` with `eventually` until it is 2, and on the bound's expiry the panic names the old frames' file and the count last seen; the 200 ms sleep is gone and the account-deletion assertions after it are unchanged.

AC-5. **The reset of a board that was away is recorded.** Given `factory_reset_of_a_board_that_is_away` in `backend/crates/server/tests/boards.rs`, when the board has been sent `factory_reset` and closed with 1000 (line 415 on `main`), then the test polls `SELECT count(*) FROM released_keys WHERE reset_sent_at IS NOT NULL` with `eventually` until it is 1, in place of the 100 ms sleep and the single assertion.

AC-6. **The boards are there before the account is deleted.** Given `delete_account_releases_its_boards` in `backend/crates/server/tests/boards.rs` (line 463 on `main`), when the test has dropped board `Two` and connected `Mine`, then it waits with `disconnected` until the relay no longer counts `Two`'s key as connected, so that `Two` is away when the account is deleted, as the test's comment "The one that was away" says, and polls `SELECT count(*) FROM boards` with `eventually` until it is 3; the 200 ms sleep is gone and every assertion after the `DELETE` is unchanged.

AC-7. **No fixed sleep is left in the four files.** Given `backend/crates/server/tests/api.rs`, `backend/crates/server/tests/assets.rs`, `backend/crates/server/tests/boards.rs` and `backend/crates/server/tests/timezone.rs` after the change, when they are read, then none of them calls `tokio::time::sleep` (on `main` these ten calls are the only ones in the four files); the one sleep the ten sites now use is the 10 ms interval inside `eventually` in `backend/crates/server/tests/common/mod.rs`. An import that the change leaves unused is removed, so `backend/check.sh`'s clippy step, which treats warnings as errors, passes.

AC-8. **The suite passes as before.** Given the change, when CI's `backend` job runs `backend/check.sh`, then every test of the server crate passes, the tests named in AC-2 to AC-6 included, with the same assertions as on `main` apart from the waits this spec replaces.

## 4. Interfaces and files

The implementation changes these files and no other:

- `backend/crates/server/tests/common/mod.rs`: adds `eventually` and `disconnected` (AC-1).
- `backend/crates/server/tests/api.rs`: AC-2, AC-3, AC-7.
- `backend/crates/server/tests/assets.rs`: AC-4, AC-7.
- `backend/crates/server/tests/boards.rs`: AC-3, AC-5, AC-6, AC-7.
- `backend/crates/server/tests/timezone.rs`: AC-3, AC-7.

None of these paths matches a sensitive path: the server's tests lie under no `relay`, `auth`, `sandbox` or `provisioning` directory. The helpers read the relay through its existing public `Relay::is_connected`, which the tests' shared module already imports; the relay crate does not change.

The files the implementation changes are themselves the tests; no other test asserts their content, a literal they hold or a criterion of an earlier spec that this spec changes, since it amends none.

No persistent data store is added, moved or reclassified.

## 5. Verification

- CI's `backend` job runs `backend/check.sh`, whose nextest step runs every server test this spec changes and whose clippy step fails on an import left unused; the required `test` check waits on that job (AC-7, AC-8).
- The review checks by reading the pull request's head and diff: that `backend/crates/server/tests/common/mod.rs` has the two helpers with the 10 ms interval, the 20 s bound and a panic that names what was awaited (AC-1); that each of the ten sites of AC-2 to AC-6 uses them as its criterion says, with the dropped board's key taken before the drop; that no assertion other than the replaced waits changed; that none of the four files of AC-7 contains `tokio::time::sleep`; and that the pull request's file list holds only the five files of section 4.
- The implement stage runs the server crate's tests through `backend/check.sh` on the host when a Postgres is available (the script starts one with Docker otherwise) and reports the output in the pull request's description; the review reads that report as a claim, and CI's run is the evidence.

## 6. Open decisions

None.
