# 411. Bound the relay's per-key handshake counters

Status: written for issue #1086. This adds a lifetime and memory bound to the
relay's internal race bookkeeping; it changes no existing wire or API behaviour
and supersedes or amends no earlier criterion.
Class: bug. Domain: backend.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md) sections
3 and 4 (the backend relay and checks that arrive with their layer), and section
7 (the board's time, following [ADR 0028](../../docs/decisions/0028-board-time-from-its-relay.md)).
Preserves [spec 217](../217-backend-screen-store-and-relay/spec.md) AC-11(e),
[spec 232](../232-board-identity-and-claiming/spec.md) AC-5, AC-6 and AC-10,
and [spec 233](../233-backend-board-time/spec.md) AC-10(d).

## 1. Goal

Stop retaining a board key forever merely because an apply, release or timezone
change was announced for it. In the current relay, three maps in `Boards` gain
entries on those announcements and never remove them. Their only readers compare
snapshots taken before `BoardStore::hello` with the values at registration.

**Approach and reason *(agent's call)*.** Keep per-key race bookkeeping only while
one or more authenticated handshakes for that key can still use it. A single
constant-size record per such key holds the three generations and the number of
handshakes using them; each handshake owns a cancellation-safe lifetime guard
and its own before-snapshot. Connected boards use their existing direct push,
time and release signals, so an open connection alone need not retain counters.
The existing connection-slot limit also bounds simultaneous handshakes, and
therefore bounds this table. Dropping entries on disconnect alone would miss
handshakes and offline notifications. Process-wide generations are not chosen:
in particular, the current release comparison means reset, not just reread, so
an unrelated key's release must not invalidate another key's hello.

This is a local, reversible implementation choice, not a new product promise or
a change to authentication, release persistence, frame ordering or retention of
other relay state. It needs no maintainer decision or large-architecture ADR.
It is not the correction track: the cited criteria require race correctness,
but do not require reclaiming this historical per-key bookkeeping.

## 2. Out of scope

- Changing authentication, cryptographic operations, claim codes, database rows,
  released-key retention or the server's callers of the relay.
- Changing the connection-slot limit, store-call timeouts, admission, frame
  ordering, replacement of an earlier connection or notification return values.
- Pruning widget reports, logs, followers, asset state or any other collection.
- Wire/API/schema, firmware, web UI, metrics and a new public diagnostic API.

## 3. Acceptance criteria

- AC-1. **Only a pending hello owns counters.** Given a relay, when an
  authenticated handshake is about to snapshot generations and call the store's
  hello, then it acquires a per-key bookkeeping lifetime under the same boards
  mutex used by notifications, before that snapshot and before the store call.
  There is at most one constant-size record for a key, shared by that key's
  pending handshakes; it holds the apply, release and timezone generations and
  the active-handshake count. When the handshake makes its registration decision,
  or leaves that phase without registering, its ownership ends. Once the last
  such owner ends, the record is removed, even if a connection remains open.
  Given no pending handshake for a key, when any of `notify_applied`, `release`
  and `notify_timezone` is called for it, then the call creates no counter
  record. The three historical maps are replaced, not retained alongside the
  scoped records, and no other historical-key cache replaces their growth.

- AC-2. **No lost race or premature cleanup.** Given two or more pending
  handshakes for one key, when one finishes or is dropped, then its cleanup
  neither removes nor resets generations still needed by the others. Each
  handshake compares against its own snapshot, not one shared baseline. Given
  notifications interleave with registration, when registration succeeds, then
  its generation comparisons, installation of the connected entry and transfer
  to the existing connection signals are serialized by the boards mutex, with
  no gap in which a notification can be lost. Once a later handshake starts
  after all previous owners ended, its new baseline is independent of the
  removed record. Given a handshake exits because of a store error, a
  `Welcome::Released`, a racing release, or cancellation/drop of its future,
  then its lifetime is released exactly once, including on early returns.
  Cleanup happens before subsequent awaited reset/close writes, and cannot
  reacquire the non-reentrant boards mutex while it is already held. No boards
  lock is held across an await. This does not add a timeout or promise detection
  of a disconnected peer while the existing store call is still pending.

- AC-3. **The three existing races still work, for the right key.** Given a
  hello has read stale store state but is not registered, when an apply or
  timezone notification for that key arrives and the handshake completes, then
  the final config push or `time`, respectively, carries the current store
  state, as specs 217 AC-11(e) and 233 AC-10(d) require. Given a release for
  that key in the same interval, then the handshake sends `factory_reset` and
  closes with 1000 rather than sending `claimed` or a claim code. Given the
  notification is for another key, then it does not change this handshake's
  generations or cause a reset, extra push, extra time request or retry.
  Given the board is already connected, when these methods are called, then
  their existing direct signals and boolean results are unchanged. Apply still
  clears widget errors and release still removes reports and ends followers,
  including for offline boards; skipping counter creation skips none of these
  effects. Database-backed release handling on a later reconnect is unchanged.

- AC-4. **Bounded state, directly tested.** Given at least 4096 distinct keys
  with no pending handshakes, when the test calls all three announcement methods
  for every key, including release on disconnected keys, then no per-key race
  bookkeeping remains. Given at least 4096 distinct keys exercised in successive
  handshake-lifetime cycles, with announcements (including release) while each
  cycle is active, when each cycle ends, then the table returns to empty, and
  its allocated capacity is bounded by the maximum simultaneous active keys,
  not the total number ever visited. Unit tests inspect the actual private
  bookkeeping, not RSS, connected-key counts or only notification booleans. They
  also keep several keys active while churning unrelated keys and assert that
  only the active keys remain, that same-key owners share one record, and that
  removing the last owner removes that key. The production bound is at most
  `RelayConfig::max_boards` records, since each pending handshake holds a slot;
  retained hash-table capacity may reflect the simultaneous-key high-water
  mark but not cumulative key history.

- AC-5. **Lifecycle and interleaving regressions.** Given the changed relay,
  when its automated tests run, then private-state tests cover cleanup after
  successful registration, store error, `Welcome::Released`, racing release,
  and dropping a pending handshake future. A pending-future test must poll far
  enough to acquire its lifetime before dropping it. Exercise the real scoped
  handshake phase (a private helper may make it testable), not just an unrelated
  guard constructed in a test. Test two overlapping same-key handshakes with
  different before-snapshots and a notification between them: ending either
  owner must not erase the other owner's pending change or baseline. Explicit
  hand-offs, rather than sleeps as proof of ordering, pin these cases. Loopback
  WebSocket tests retain the existing claimed and unclaimed racing-release and
  racing-timezone assertions, add the corresponding apply-during-hello case,
  and exercise unrelated-key notifications while a hello is gated. Its first
  response and subsequent push/time behaviour must remain unaffected. The
  existing connected notification, replacement and report-side-effect tests
  remain passing, without weakening their assertions.

- AC-6. **Document the bound.** Given this change is built, when the relay
  service README describes handshake races, then it also explains that
  generations live only for pending authenticated hellos, concurrent hellos of
  one key share a record, and idle notifications retain no key. It distinguishes
  this transient memory from the unchanged persistent released-key handling.

## 4. Interfaces and files

Implementation files (all three are sensitive under the relay path rule):

- `backend/crates/relay/src/service.rs` — replace the three maps with scoped
  per-key state, the lifetime guard and any private handshake-phase helper;
  change the three writers and snapshot/registration readers (AC-1 to AC-3).
  Add a private unit-test module and test-only helpers here for bounded
  bookkeeping, multiple owners, actual handshake-phase exits and cancellation
  (AC-4 and AC-5). No production public observability interface is added.
- `backend/crates/relay/tests/relay_service.rs` — extend the existing gated
  hello store/client harness and race regressions for AC-3 and AC-5. The current
  tests `a_release_between_hello_and_registration_resets_a_claimed_board`,
  `a_release_between_hello_and_registration_gives_an_unclaimed_board_no_code`
  and `a_timezone_write_racing_a_connection_is_not_lost` retain their meaning;
  add apply-during-hello and unrelated-key cases here.
- `backend/crates/relay/README.md` — the transient-state lifetime and bound
  (AC-6).

The public signatures of `Relay`, `RelayConfig` and `BoardStore` stay as they
are. No caller change in backend/crates/server/src/api.rs or
backend/crates/server/src/accounts.rs is required. No dependency, manifest,
workflow or schema change is required.

Test searches covered source filename references, relay-service imports,
notification calls, the three old map fields and Rust test modules, as well as
repository-wide JavaScript/TypeScript test and spec files. The relevant existing
race and notification tests are in the integration file above; service.rs has
no private counter tests yet. The relay's report unit tests and the server's
report/asset integration tests use existing public interfaces, assert no
counter representation and need no changes. No earlier criterion is amended,
so no test of an earlier criterion must change its expected behaviour.

## 5. Verification

- **Implementation stage:** during development, run the focused private relay
  unit tests and relay-service integration tests, for example
  `cargo test --manifest-path backend/Cargo.toml -p panelator-relay --lib`
  and `cargo test --manifest-path backend/Cargo.toml -p panelator-relay --test relay_service`.
  Their assertions, not a memory-use observation or a command report, establish
  the bounds, cleanup and races in AC-1 to AC-5. Keep build output in this
  worktree. No database or physical board is needed for these tests.
- **CI:** the existing backend job runs backend/check.sh, including the
  workspace nextest run, formatting and clippy; its result feeds the required
  `test` check. Both the private unit module and relay-service integration
  tests above are included there. Root `pnpm test` is the Node suite, not a
  substitute for the Rust tests. No CI workflow change is needed.
- **Review stage, by reading:** trace acquisition, each early return, the
  registration critical section and the guard's drop path. Check independent
  same-key snapshots, exact-once cleanup, no await under the mutex, and that
  offline notification side effects survive. Read the bounded-state assertions
  and gated interleavings, the unchanged public interfaces, the full diff and
  the required-check conclusions. The implementation PR changes only the
  three files listed in section 4. Read the README for AC-6; do not infer a
  counter bound from a connected-board count or from a PR command report.

## 6. Open decisions

None.
