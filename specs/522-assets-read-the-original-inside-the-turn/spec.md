# 522. A frames request and an apply read an upload only once they have their turn at the workers' gate

Status: written 2026-12-27 for issue #1591, a robustness gap in the asset
part of the v0 build design (`backend-assets`); a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[349-backend-assets](../349-backend-assets/spec.md) AC-13 (a frames request
and an apply read the original only inside their turn, and that read is
bounded; AC-1 and AC-2 here) and its section 5 note "AC-13 bounds decoding,
not the memory of requests that wait" (what the note called better is now
required; AC-1 here). Spec 349 is built (issue #912 closed).
Class: bug. Domain: backend (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
and its child `specs/349-backend-assets/spec.md`;
[349-backend-assets](../349-backend-assets/spec.md) AC-12 (the frames
route), AC-13 (the one entry to the work, two at once, one per account,
`busy` after 30 seconds) and AC-15 (the apply transcodes the frames a board
lacks); the review of pull request #1433 (issue #912), which found the
order.

## 1. Goal

Today the frames route (spec 349 AC-12) and the apply (AC-15) read an
asset's original file, up to 10485760 bytes, from storage and only then ask
the workers' pool for a turn. A request may wait up to 30 seconds for that
turn (AC-13), and nothing bounds how many wait, so 100 frames requests for
one 10 MiB gif hold about 1 GB while they wait. The cause is the shape of
the pool's entry: `Pool::run` takes a synchronous job, so the asynchronous
read was put before it.

After this spec the pool hands out a turn first, the route reads the
original while it holds that turn, and the job then runs in the same turn.
A request that waits holds no upload bytes, and at most as many originals
are in memory for these routes at once as the pool runs jobs at once (two).
The read inside a turn is bounded in time, so a storage read that hangs
cannot hold the pool. AC-13's limits and its `busy` 503 after 30 seconds of
waiting stay as they are.

There is no per-account limit on requests in front of these routes: the
router's only layers are the API guard and the session check, neither of
which counts requests, so the order inside the routes is the place to fix
it.

## 2. Out of scope

- **The upload route** (spec 349 AC-8). It must receive the body before it
  can inspect it, so it holds at most 10485760 bytes while it waits for its
  turn, as spec 349's section 5 note accepts. Taking its turn before the body
  would let a slow client hold a turn of the pool while it sends, which is
  worse. It keeps calling `Pool::run`.
- **Applied frames read by the frames route** (AC-12's first branch). They
  are read from storage and returned without any decode, never wait at the
  gate, and stay outside it.
- **A limit on how many requests an account may have open**, on any route.
- **The pool's limits** (two at once, one per account, 30 seconds) and the
  `busy` and `unavailable` bodies, which stay as spec 349 gives them.
- **The relay's reads of applied frames** (AC-16), which do not use the pool.

## 3. Acceptance criteria

- AC-1. **The original is read inside the turn.** Given a frames request
  (spec 349 AC-12) that must make its frames, or an apply (AC-15) that must
  make frames a board lacks, then the route first takes a turn at the
  workers' pool for the account, waiting as AC-13 says, and only once it
  holds the turn reads the asset's original file from storage; the
  transcode then runs in that same turn. While a request waits for its turn
  it has made no read of the original and holds none of its bytes. A
  request that has waited 30 seconds for its turn is answered `busy` 503
  and changes nothing, as before, and has read nothing. So the originals
  held by these two routes at once are at most the pool's jobs at once.
  Everything a request checks before it transcodes today (the board, the
  asset, the size and cap checks, the lookup of applied frames, AC-15's
  problems) still comes before the turn, so a request refused by one of
  those checks takes no turn.

- AC-2. **A read inside the turn is bounded.** Given the read of the
  original inside a turn has not finished after 10 seconds, or fails, then
  the turn is given back, the request is answered `unavailable` 503 with
  the message "the asset storage failed" (the answer of a failed read
  today), an apply first deletes the frames it had stored for this apply
  (as on a failed read today), and nothing else changes. The next request
  of the account then gets its turn without waiting for the read that hung.

- AC-3. **A turn is always given back.** A turn taken and then not used for a
  job (the read failed or timed out, or the request was dropped before its
  job started) gives its permits back when it is dropped. A turn whose job
  has started keeps its permits until the job ends, also when the request
  is dropped, as `Pool::run` does today (spec 349 AC-13). `Pool::run` keeps
  its signature and behaviour: it is a turn taken and its job run, and the
  upload route still uses it.

- AC-4. **Tested where it is built.** By `cargo nextest run`, with no network
  beyond loopback:
  - workers (`backend/crates/workers/tests/workers.rs`): a turn taken by one
    account makes a second turn of that account, and a turn beyond the
    pool's total, wait and end in `Busy` after the wait; a turn dropped
    without a job gives its permits back at once, so a turn taken after it
    is granted without waiting; a turn whose job runs and whose caller is
    dropped keeps its permits until the job ends;
  - server (`backend/crates/server/tests/assets.rs`), with `MemoryStore`,
    the pool's limits of the test's own (one at once, a wait of about one
    second) and two uploads X and Y of one account: a frames request on X
    whose read of X's original the test holds open keeps the account's
    turn; meanwhile a frames request on Y and an apply of a screen that
    needs frames of Y are each answered `busy` 503, and the store has had no
    read of Y's key; once the test releases the read, the frames request on
    X is answered 200, and a frames request on Y is answered 200 with Y's
    original read once;
  - server, AC-2: with the read of X's original held and never released, a
    frames request on X
    is answered `unavailable` 503 within 15 seconds, an apply that needs
    frames of X is answered the same and leaves no frames it stored, and a
    frames request on Y then is answered 200.

## 4. Interfaces and files

No path here is sensitive: none of them is under backend/crates/relay/ or
another listed directory.

- `backend/crates/workers/src/pool.rs`: `Pool` gains
  `async fn turn(&self, account: &str) -> Result<Turn, Error>`, which waits
  for the account's permit and the pool's permit up to the pool's wait and
  is `Error::Busy` after it, and the type `Turn`, which holds both permits
  and has `async fn run<T: Send + 'static>(self, job: impl FnOnce() ->
  Result<T, Error> + Send + 'static) -> Result<T, Error>`, which moves the
  permits into the blocking task as `Pool::run` does today. Dropping a
  `Turn` gives the permits back. `Pool::run` becomes a turn and its run,
  unchanged to its callers. The module's documentation says that a route
  that must read before its job takes the turn first (AC-1).
- `backend/crates/workers/src/lib.rs`: exports `Turn` beside `Pool` and
  `PoolLimits`.
- `backend/crates/server/src/assets.rs`: the frames route and the apply take
  the turn (`st.workers.turn(..)`) before `files.read_range` of the original,
  read it under a time limit of 10 seconds (a constant beside
  `ONE_DELETE`), and run the transcode with `Turn::run` (AC-1, AC-2). The
  upload route is unchanged.
- `backend/crates/assets/src/memory.rs`: `MemoryStore` gains a count of the
  reads of each key and a hold on the reads of one key that a test
  releases, beside `hang_delete_of` (AC-4). The faults it has keep working
  as they do.
- `backend/crates/workers/tests/workers.rs`: the tests of AC-4's first
  bullet. Its existing pool tests, `the_pool_runs_two_at_once_and_one_per_account`
  and `a_dropped_caller_keeps_its_permits_until_the_job_ends`, stay true and
  are kept.
- `backend/crates/server/tests/assets.rs`: the tests of AC-4's server
  bullets. No existing test there asserts the order of the read and the
  turn, so none changes.
- `backend/crates/server/README.md`: where it gives the limits, one sentence
  that a frames request and an apply read the upload only once they have
  their turn.

The searches for tests that pin what this spec changes (`spec 349` and
`AC-13` in the backend's tests, `Pool`, `run(` and `read_range` in
`backend/crates/`) found only the two pool tests named above, which stay
true, and no test that asserts the read before the turn.

## 5. Verification

- `backend/check.sh` in CI's required `test` check runs AC-4's tests, with
  the backend's lints.
- The review reads `backend/crates/server/src/assets.rs` at the pull
  request's head: in the frames route and in the apply no `read_range` of an
  original (`row.key`, `n.upload.key`) comes before the `turn` it is read
  in, and the transcode runs through that turn (AC-1); the read is wrapped
  in the 10-second limit with the answers of AC-2.
- The review reads that the upload route still calls `Pool::run` and that
  `PoolLimits::default()` is unchanged (AC-3, section 2).
- The implement stage reports in the pull request's description that AC-4's
  server test of AC-1 fails on `main` (Y's original is read while it
  waits); the review takes that as a claim, and the test itself holds
  AC-1.
- Nothing is checked on the rig: no board is involved.

## 6. Open decisions

None.
