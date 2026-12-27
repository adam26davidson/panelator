# 530. The relay warns once for each asset it began to send, however often the board refuses it

Status: written 2026-12-27 for issue #1605, a robustness gap in the asset
part of the v0 build design (`backend-assets`); a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[349-backend-assets](../349-backend-assets/spec.md) AC-18 (the warning for a
result that is not `stored` is written once for each `asset_begin` of that
name the connection sent; AC-1 here). Spec 349 is built (issue #912 closed).
Class: bug. Domain: backend (sensitive path: everything under
`backend/crates/relay/`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
and its child `specs/349-backend-assets/spec.md`;
[349-backend-assets](../349-backend-assets/spec.md) AC-16 (what *held*
means), AC-17 (a newer apply during a transfer) and AC-18 (results, and the
warning for a refusal); the security review of pull request #1511 (issue
#912), which read the relay's log calls against AC-18.

## 1. Goal

Spec 349 AC-18 asks that for an `asset_result` whose result is not `stored`
"a warning names the board, the asset name and the result". The relay does
this in `note_result` in `backend/crates/relay/src/service.rs` for every such
frame whose name the connection began to send. The name stays in the
connection's `sent` set, so the second and every later result for the same
name passes the same test and writes another warning, although it changes no
state. The reader loop puts no count or rate on the frames it decodes: only
the frame size and the idle timeout bound them, and every frame resets the
timeout. A client that holds a claimed board's key and has been sent one
asset can so write one warn line per frame for as long as it stays
connected.

After this spec the warning is written once for each `asset_begin` of a name
that the connection sent: the first result that is not `stored` after that
begin is logged as AC-18 asks, and a repeat before the relay begins that
name again writes nothing. So the warnings on a connection are never more
than the begins the relay sent on it, a number the relay's own sends set and
the board cannot raise. What a result does to the connection's state (the
name not held, an asset under way ended) is as AC-18 gives it today.

## 2. Out of scope

- **The state a result changes.** Which names are held, when an asset's
  chunks end and when it is sent again stay as spec 349 AC-16 to AC-18 give
  them.
- **A limit on frames.** The reader loop's handling of frames of an unknown
  type (counted and logged at debug), of reports (spec 217's and its
  successors' own limits) and of the frame size and idle timeout is
  unchanged. This spec bounds the one warn line a board's frame can cause.
- **The relay stub** of spec 376 and its `asset_result` event: test
  equipment that prints every result by design.
- **Showing a refusal in the web app**, as spec 349 section 2 leaves out.

## 3. Acceptance criteria

- AC-1. **One warning for each begin.** Given a connection whose hello had
  `assets` and that has sent the `asset_begin` of a name, when the board
  sends an `asset_result` for that name whose result is not `stored`, then
  the first such result after that begin writes the warning of spec 349
  AC-18, naming the board, the asset name and the result, at warn level.
  Every later result for that name that is not `stored`, of the same or
  another result, writes no log line at any level until the relay sends that
  name's `asset_begin` again on the connection; the first such result after
  the new begin writes the warning again. A result that is `stored`, and a
  result for a name the connection did not send, write no log line, as
  today. A chunk resumed after a newer apply (spec 349 AC-17) is no new
  begin. So on one connection the number of these warnings is at most the
  number of `asset_begin` frames the relay sent on it.

- AC-2. **The state is as before.** Given the results of AC-1, then what
  each does to the connection's state is what spec 349 AC-18 asks today: a
  result that is not `stored` for a name the connection sent leaves the name
  not held and ends the chunks of that asset when it is the one under way,
  a repeat included; the connection stays open; the asset is sent again
  with the next push that needs it, on a later apply or connection; and a
  refusal before the last chunk survives a newer apply. The tests of spec
  349 AC-22 for AC-16 to AC-18 pass unchanged.

- AC-3. **Tested where it is built.** By `cargo nextest run` in the relay
  crate, with no network beyond loopback:
  - a unit test in `backend/crates/relay/src/service.rs` (or in
    `backend/crates/relay/src/assets.rs` beside the state it reads) that
    captures the log lines of `note_result` under a subscriber of its own,
    installed for the test's thread only and recording every level, and
    holds AC-1: after one begin of a name, 100 results of `no_space`,
    `corrupt` and `failed` for it give exactly one warning, which names the
    board, the name and the first result; a result for a name never begun
    and a `stored` result give no line; after a second begin of the name, the
    next refusal gives a second warning and its repeats none; a second name
    begun on the same connection gets its own one warning;
  - a test in `backend/crates/relay/tests/relay_service.rs` that holds AC-2
    over the socket: the board refuses a sent asset 100 times, the
    connection stays open, and the next apply that names the asset sends its
    `asset_begin` again before the config push.

- AC-4. **The README says it.** The section "Sending frames (spec 349
  AC-16..18)" of `backend/crates/relay/README.md` says that the warning for
  a result that is not `stored` is written once for each `asset_begin` of
  that name the connection sent, and that a repeat writes none.

## 4. Interfaces and files

Everything under backend/crates/relay/ is sensitive (it matches
backend/**/relay/**), so the implementation pull request gets the security
review. No other path here is.

- `backend/crates/relay/src/service.rs`: `note_result` writes its warning
  only for the first refusal after a begin (AC-1); `send_asset` marks the
  begin of a name; a new `#[cfg(test)]` module, or the existing one, holds
  the unit test of AC-3.
- `backend/crates/relay/src/assets.rs`: `AssetState` gains what records,
  for each name the connection sent, whether its refusal since the last
  begin has been warned of (AC-1), and may gain a method for the begin that
  `send_asset` calls.
- `backend/crates/relay/tests/relay_service.rs`: the test of AC-2 (AC-3).
- `backend/crates/relay/README.md`: the sentence of AC-4.

No new dependency: `tracing-subscriber` is already a dependency of the relay
crate. The searches for tests that pin what this spec changes found none to
change: no test in the backend captures the relay's log lines, and the tests
of spec 349 AC-18 in `backend/crates/relay/tests/relay_service.rs`
(`a_refusal_is_not_held_and_the_asset_is_sent_again_with_the_next_push`,
`a_refusal_in_the_middle_of_an_asset_survives_a_newer_apply`,
`a_refusal_survives_a_newer_apply_that_drops_first`) assert state that AC-2
keeps.

The change adds, moves and reclassifies no persistent data store.

## 5. Design notes *(agent's calls)*

- **Once for each begin, not a count per connection.** A bound such as "at
  most N warnings per connection" would still let a board spend them on
  repeats and then hide a later, real refusal. Keyed on the begin, every
  refusal the relay could act on is logged once, and the board cannot add a
  line the relay's own sends did not allow. AC-18's first warning is kept,
  as the issue asks.
- **`sent` keeps its meaning.** Removing a name from `sent` at its first
  refusal would also stop the warning, but would make the later results
  ignored for state too. A repeat changes no state today (the name is
  already not held, and the asset under way is already flagged), but the
  rule that a name the connection sent is handled as AC-18 says is easier to
  keep with a separate mark than with a set whose meaning changes. The
  implementation may choose another shape that gives AC-1 and AC-2.
- **No line at debug for a repeat.** A repeat says nothing the first warning
  did not, and a debug line for it would leave the same unbounded output for
  anyone who runs at debug.

## 6. Verification

- `backend/check.sh` in CI's required `test` check runs the relay crate's
  tests with `cargo nextest run`, among them the tests of AC-3 and the
  existing tests of spec 349 AC-16 to AC-18 (AC-2).
- The review reads `note_result` and its callers against AC-1 and AC-2, and
  the README's section against AC-4.
- Nothing is checked on the rig: the change is in what the relay logs, and
  the tests of AC-3 hold it with a board of the test's own.

## 7. Open decisions

None.
