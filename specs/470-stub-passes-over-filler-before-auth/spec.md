# 470. Relay stub: the test image's filler is passed over while the answer to a challenge is awaited

Status: written 2026-12-25 for issue #1337, a bug in the test equipment of
the v0 build design's `firmware-provisioning` part; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended one unit of
[235-firmware-provisioning](../235-firmware-provisioning/spec.md): AC-18 (by
AC-1 here). Spec 235 is built (issue #444 closed), so the mark is plain and
this spec's build carries it out.
Class: bug. Domain: backend (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board");
[spec 235](../235-firmware-provisioning/spec.md) AC-18 (the stub's
`--challenge`) and AC-20 (the rig tests `identity-created` and
`identity-kept`);
[spec 309](../309-hil-claim-push-frame/spec.md) AC-14 (the test image sends
its filler on every `trust=ca` connection, which is every connection to the
stub);
[spec 182](../182-firmware-relay-client/spec.md) AC-7 and
[spec 224](../224-firmware-screen-config/spec.md) AC-5 (the filler: one CBOR
byte string, on a grid counted from the hello);
[ADR 0031](../../docs/decisions/0031-board-key-proved-by-signed-challenge.md)
(the signed challenge).

## 1. Goal

With `--challenge`, the relay stub takes the first binary frame after its
challenge as the board's answer. The HIL test image is built with a filler
rate of 5, so it sends a filler frame 200 ms after its hello, whether or not
a challenge is open. When the challenge's round trip and the board's signing
take longer than that, the filler arrives first, the stub closes with 1008
and reports `auth_failed`, and `identity-created` or `identity-kept` fails
although the board did nothing wrong (issue #1220's hil run 50098746358 and
its re-run: `hello`, then `disconnected reason=auth_failed received=2
received_bytes=172`, which is a 106-byte hello and a 66-byte filler frame).

After this spec the stub passes over a filler frame that arrives while it
waits for the answer, and judges the frame after it. The 10 seconds the
board has, and every other close of the challenge mode, stay as they are.

## 2. Out of scope

- The firmware. The test image sends its filler as specs 182, 224 and 309
  say, also while a challenge is open.
- The relay service of spec 232 (`panelator_relay::service`). It closes a
  connection on a frame that is not an `auth` as spec 232 AC-5 says; the
  board sends it no filler (spec 309 AC-14).
- The harness under tools/hil/, its tests, `board.json` and the `hil`
  workflow. The rig tests of spec 235 AC-20 are unchanged; they stop failing
  for this reason.
- The stub's events and counters. No event and no field is added.
- The stub without `--challenge`.

## 3. Acceptance criteria

In these criteria a **filler frame** is a binary frame whose whole content
is one definite-length CBOR byte string: its first byte has major type 2
with an additional-information value of 0 to 27, the head is complete, and
the length the head gives equals the number of bytes that follow the head,
with nothing after them. The head need not be the shortest one. The test
image's filler (`58 40` and 64 bytes) and the stub's own
(`panelator_relay::cbor::filler_frame`) are filler frames. An
indefinite-length byte string (first byte `5f`), a byte string cut short or
followed by another byte, and an item of any other type are not.

- AC-1. **A filler frame is passed over while the answer is awaited**
  (amending spec 235 AC-18). Given the stub runs with `--challenge`, a
  connection's hello was read and the challenge sent, and no frame has yet
  been judged as its answer, when a binary frame arrives that is a filler
  frame, then the stub:
  - counts it as any received binary frame (`received`, `received_bytes`,
    and `malformed` not raised);
  - sends nothing, prints no event for it and does not close;
  - keeps the challenge open with the same nonce and the same moment at
    which the answer is due, 10 seconds after the challenge; a filler frame
    does not move that moment;
  - judges the next binary frame by this criterion again, so any number of
    filler frames is passed over.

  The frame that is judged as the answer is the first binary frame after
  the challenge that is not a filler frame.

- AC-2. **The answer after filler is judged as before.** Given one or more
  filler frames were passed over (AC-1), when the next binary frame that is
  not a filler frame arrives before the answer is due, then it is judged
  exactly as spec 235 AC-18 says of the frame after the challenge: a valid
  `auth` prints the `auth` event with `valid` true, and the message of
  `--claim-code`, `--claimed-name` or `--factory-reset`, the push, the
  `time`, the assets and the downlink filler follow as they do today; an
  `auth` whose signature does not verify prints the event with `valid`
  false and is closed with 4003; a frame that does not decode as an `auth`
  is closed with 1008 and prints no `auth` event.

- AC-3. **The time the board has is unchanged.** Given only filler frames
  arrive after the challenge, however many and however often, when the
  moment the answer is due comes, then the stub closes with 1008, prints no
  `auth` event, and its `disconnected` event has the reason `auth_failed`,
  as when no frame arrives at all.

- AC-4. **Nothing else changes.** Given a frame after the challenge that is
  not a filler frame and does not decode as an `auth` (another board
  message such as a second hello, a map of an unknown type, bytes that are
  not well-formed CBOR, an indefinite-length byte string, a byte string
  followed by another byte, an item of another type such as a text
  string), then the stub closes with 1008 at once, as today. Without
  `--challenge` the stub is as it was. The relay service, the wire crate,
  the firmware and the harness are not changed.

- AC-5. **The stub's tests pin it.** The tests of the challenge mode gain,
  each over a real connection to the stub as the existing ones are:
  - (a) hello, challenge, then two filler frames, one of them
    `filler_frame(64)` (the test image's frame), then a valid `auth`: the
    `auth` event is `valid` with the board's `key_sha256`, and with
    `--claim-code` the `claim_code` message follows and the `sent` event is
    printed;
  - (b) hello, challenge, two filler frames, then an `auth` with a bad
    signature: the `auth` event has `valid` false, the close is 4003, and
    the `disconnected` event's `received` is 4;
  - (c) with a limit of 500 ms: the time is taken before the hello is
    sent; after the challenge the client sends a filler frame at once and
    then one every 100 ms until it reads the close; the close is 1008, it
    is read no sooner than 500 ms after the time taken and within 5
    seconds, the `disconnected` event's reason is `auth_failed` and its
    `received` is at least 2, and no `auth` event was printed;
  - (d) each of these, sent as the frame after the challenge, is closed
    with 1008 with no `auth` event: `5f 41 00 ff` (an indefinite-length
    byte string), `41 00 00` (a byte string and one more byte), `61 61` (a
    text string).

  The function that says whether a frame is a filler frame has unit tests
  beside it: true for `filler_frame(0)`, `filler_frame(64)` and
  `filler_frame(300)` and for `58 01 00` (a head longer than the shortest);
  false for the empty frame, `5f 41 00 ff`, `41 00 00`, `42 00` (cut
  short), `58` (a head cut short), `61 61`, `a0` and an encoded hello.

  The existing tests of the challenge mode stay as they are and pass,
  among them `another_message_instead_of_auth_closes_with_1008_and_prints_no_auth`
  (its frame is a hello, a map) and `no_auth_in_time_closes_with_1008`.

- AC-6. **The stub's description says it.** The paragraph on `--challenge`
  in the stub's README says that, while the stub waits for the `auth`, it
  passes over a frame that is one definite-length CBOR byte string (the
  test image's filler), that such frames do not extend the 10 seconds, and
  that any other frame that is not an `auth` closes the connection. The
  doc comments in the stub's source that state the rule of the frame after
  the challenge say the same.

## 4. Interfaces and files

The stub's crate lies under a sensitive path (backend/crates/relay/ matches
the list's glob for relay code). The implementation changes or adds only:

- `backend/crates/relay/src/cbor.rs`: a public function
  `is_filler_frame(data: &[u8]) -> bool`, true exactly for a filler frame as
  section 3 defines it, with its unit tests (AC-5).
- `backend/crates/relay/src/connection.rs`: AC-1 to AC-3, the frame after
  the challenge; the doc comment of the function that checks it (AC-6).
- `backend/crates/relay/src/challenge.rs`: its module comment, where it
  states the rule (AC-6); no behaviour.
- `backend/crates/relay/tests/challenge.rs`: AC-5's tests (a) to (d).
- `backend/crates/relay/tests/common/mod.rs`: a helper for those tests,
  when one is needed.
- `backend/crates/relay/README.md`: AC-6.

Not changed: the relay service (service.rs in the same crate), the wire
crate, firmware/main/relay.c, everything under tools/hil/ and the
workflows.

The tests that pin what changes. The searches for spec 235's number and
AC-18, for the changed files and for the close codes and the reason
`auth_failed` found the stub's challenge tests, which gain AC-5's tests and
hold no assertion this spec makes false, and the harness's test of the
stub's options (tools/hil/test/provisioning.test.ts, "the stub's options
(spec 235 AC-18, AC-19 d)"), which asserts only the arguments passed and
needs no change. No other test asserts the rule of the frame after the
challenge.

## 5. Design notes *(agent's calls)*

- **The stub, not the firmware.** The board cannot know whether a challenge
  will come, or when: holding its filler back for a time after the hello is
  a guess about the peer's timing, and it would change the load every other
  stub test judges under. The stub is test equipment, and spec 309 AC-14
  already settled that the filler goes to the stub only; the stub is the
  one peer that has to live with it.
- **One byte string, nothing wider.** The rule passes over what the test
  image sends and what the stub itself sends as filler, and nothing else. A
  stub that passed over every frame that is not an `auth` would no longer
  catch a board that answers a challenge with the wrong message, which
  spec 235 AC-18's close with 1008 is there to show.
- **The limit is not extended.** The filler comes five times a second; a
  limit that restarted with each frame would never end for a board that
  does not answer.
- **No new event or count.** A passed-over frame is already in `received`
  and `received_bytes` of the `stats` and `disconnected` events, which is
  how issue #1337 read the failure. The harness's reading of the stub's
  events is unchanged.

## 6. Verification

- Tests: AC-5's tests and the stub's existing tests are run by
  `backend/check.sh` (its `cargo nextest run --workspace` step) in CI's
  `backend` job, which the required `test` check needs. They carry AC-1 to
  AC-5.
- The implement stage, once, before its change to connection.rs: it runs
  AC-5's tests (a), (b) and (c) against the unchanged connection code and
  reports in the pull request's description that each fails (on `main` the
  first filler frame is closed with 1008 at once: no `auth` event in (a)
  and (b), and in (c) the close is read sooner than 500 ms). The tests of
  (d) pass before and after. The report is a claim; the criteria rest on
  the tests.
- The review, by reading: the list of changed files holds only paths
  section 4 names; the stub's README and doc comments say what AC-6 asks;
  the tests of AC-5 assert what it lists.
- On the rig nothing is run for this spec: the failure depends on the
  timing of one connection and cannot be asked for. The `hil` workflow's
  `identity-created` and `identity-kept` keep their assertions.

## 7. Open decisions

None.
