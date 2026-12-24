# 436. The relay service completes the closing handshake: a board's close is answered, and the backend's own close waits for the board's

Status: written 2026-12-24 for issue #1228; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 217](../217-backend-screen-store-and-relay/spec.md) AC-9 and
AC-11 (both amended; spec 217 is built, issue #439 closed, so the marks are
plain and this spec's build carries out the amendments). The closes that
later specs added to the relay service (232, 233, 348, 349) are covered by
AC-2 here without a mark: their criteria say when a connection is closed and
with which status, and that stays as it is.
Not a correction of a landed spec (spec 200): no criterion of spec 217, or of
a spec that amended the relay service, asks for a reply to a board's close or
for a wait after the backend's own, so AC-1 to AC-4 here are new behaviour.
Class: bug. Domain: backend (sensitive paths: the files under
`backend/crates/relay/` named in section 4, matched by `backend/**/relay/**`;
process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-5 (a stop
closes every board's connection with 1001 and the process exits within 5
seconds), AC-9 and AC-11 (when the relay service closes a connection and
with which status) and AC-23 (the service is tested on loopback with a real
WebSocket client);
[spec 269](../269-relay-stub-completes-the-closing-handshake/spec.md)
section 2, which left the relay service out of the stub's fix and asked for
this issue, and its AC-1 and AC-2, whose rules this spec carries over;
[spec 182](../182-firmware-relay-client/spec.md) AC-6's close reasons
(`peer_closed` with the peer's code, `peer_lost` for a TCP end without a
close frame); [spec 232](../232-board-identity-and-claiming/spec.md) AC-5
(the closes of the challenge, 4003 and 4001 among them);
[design-tree](../../docs/design-tree.md) R4.Q10 (WebSocket over TLS).

## 1. Goal

The relay service of spec 217 (`panelator_relay::service`, the endpoint
`GET /relay` of `panelator-backend`) does not complete the WebSocket closing
handshake (RFC 6455 section 7.1.2). This is the gap spec 269 fixed in the
relay stub; the service has its own connection code and still has it. Read
on `main` for this spec:

1. **A board's close is not answered.** `read_loop` in
   `backend/crates/relay/src/service.rs` returns on the board's close frame
   and its read half is dropped; `finish` drops the control channel, and the
   writer task returns on the closed channel without a flush. Before the
   hello and the `auth`, `next_frame` returns `First::Gone` on a close frame
   and `run` drops the socket. The WebSocket library (tungstenite 0.29)
   queues its reply on reading the close and writes it only on a later read,
   write or flush (`do_close` and `read` in its `protocol/mod.rs`), and none
   follows. The board sees TCP end with no close frame, which spec 182
   reports as `peer_lost`, not `peer_closed`.
2. **The backend's own close does not wait.** `close_now` (every close
   before the connection is registered: 1008, 1007, 1003, 1009, 1011, 4003,
   1001, and the 1000 after `factory_reset`) sends the close frame and drops
   the socket. `finish` (every close after: 1007, 1003, 1009, 1000, 4001,
   1011, 1001) has the writer send it and return. With frames from the board
   still unread in the kernel's receive buffer (a board sends `widget_logs`
   whenever it likes), the dropped socket sends a reset, which can reach the
   board before it has read the close frame, or the `factory_reset` written
   just before it. The board then cannot tell a replaced connection (4001),
   a refused key (4003) or a stop (1001) from a lost network.

After this spec the relay service completes the closing handshake whichever
side closes, within bounds that a board which stops reading or never answers
cannot stretch, and the backend still stops within the 5 seconds of spec 217
AC-5.

## 2. Out of scope

- **The relay stub** (`panelator-relay-stub`, `src/connection.rs` and
  `src/server.rs` of the same crate): spec 269 fixed it, and nothing there
  changes.
- **Closes without a close frame.** A connection whose TCP is already lost,
  or whose read failed for a reason other than a frame over the size limit
  (invalid UTF-8 in a text frame, another protocol violation), is dropped
  without a close frame today and still is.
- **When a connection is closed and with which status.** Every close of
  spec 217 AC-9 and AC-11 and of the specs that amended them keeps its
  condition and its status, the 1000 of the idle limit included.
- **What a board's frames do on an open connection.** Decoding, the reports
  of spec 348 and the asset results of spec 349 are unchanged up to the
  moment the backend decides to close.
- **The firmware** and its relay client (spec 182), and the HIL harness.
- No new command-line option, environment variable, route, wire message or
  close status, and no dependency added or upgraded.

## 3. Acceptance criteria

Terms are those of spec 217 section 3. *The close grace* and *the close
wait* are fields of the service's `RelayConfig` (`close_grace`, default
1 second, as today; `close_wait`, new, default 1 second) that a test may
shorten or lengthen; neither is a command-line option. *The backend decides
to close* at the moment the condition of a close holds (a timer ends, a
frame is refused, the board is replaced or released, the store fails, the
stop is signalled). A connection *ends* when its socket is dropped and its
`--max-boards` slot is free.

- AC-1. **A board's close is answered.** Given a connection at any point
  after the upgrade (before the hello, between the challenge and the `auth`,
  or after), when the board sends a close frame, then the backend writes a
  close frame in reply (RFC 6455 section 5.5.1) before it ends the TCP
  connection: carrying the board's status when the board's frame carried one
  that RFC 6455 section 7.4 allows, 1002 when it carried one that section
  does not allow, and no status when it carried none. Frames the board sent
  before its close are handled as on any open connection. The connection
  then ends, and the board stops counting as connected, as today. Given the
  reply cannot be written within the close grace of reading the board's
  close (the board stopped reading), then the connection ends without it, so
  a board cannot hold a slot by closing and then not reading.
- AC-2. **The backend's own close waits for the board's.** Given the backend
  closes a connection with a close frame, for any of its statuses (1008,
  1007, 1003, 1009, 1011, 4003, 4001, 1001, and 1000 after `factory_reset`,
  after a release and at the idle limit; a status a later spec adds
  included), before or after the connection is registered, then after
  writing the close frame it keeps reading the connection until the board's
  close frame arrives, the TCP connection ends or the close wait has passed
  since the close frame was written, whichever is first, and only then ends
  the connection.
  - **Frames read during the wait** are discarded: none is decoded, filed as
    a report, counted as an unknown frame or logged, and none restarts a
    timer.
  - **Unread uplink.** Given a board that had sent frames the backend had
    not read when it decided to close, and that answers the close, then the
    backend reads those frames and the board's close before it ends the
    connection, so the board sees the close frame and then an orderly end of
    the TCP connection (no reset).
  - **No answer.** Given a board that never answers, then the connection
    ends no later than the close grace plus the close wait after the backend
    decided to close. The close grace bounds, as one span, handing the close
    frame to the writer and writing it; given the frame is not written
    within it, or its write fails, then the connection ends without a wait.
  - **Nothing more can be read.** Given the read error that made the backend
    close leaves the library unable to read further (a frame over 65536
    bytes, status 1009), or such an error comes during the wait, then the
    backend holds the connection, without reading, until the close wait has
    passed since the close frame was written, so that the board can read the
    close frame before the socket is dropped; a reset may follow that drop.
    A read error that is the transport ending ends the wait at once.
- AC-3. **What does not wait.** Given the backend decides to close a
  registered connection, then, as today and before the close frame is
  written, the board stops counting as connected (`Relay::is_connected`) and
  its claim code stops matching. Given a connection is replaced by a newer
  one of the same key (4001), then the newer one is registered and sent its
  frames without waiting for the older one to end. A connection keeps its
  `--max-boards` slot until it ends, the wait of AC-2 included, so an
  upgrade is still refused with 503 exactly while that many sockets are
  open.
- AC-4. **A stop stays within its bound.** Given the backend stops (SIGTERM
  or SIGINT, spec 217 AC-5), then every board's connection is closed with
  1001 and waits as AC-2 says, all at the same time, and `Relay::shutdown`
  returns when every connection has ended or the close grace plus the close
  wait plus 500 ms have passed, whichever is first (today: the close grace
  plus 500 ms). The process still exits with status 0 within 5 seconds of
  the signal in every case, a board that never answers while a request in
  flight does not finish included: the 3 seconds the listener allows
  requests in flight, counted today from the return of `Relay::shutdown`,
  are counted from the signal, so that with the defaults the two waits
  together take at most 3 seconds.
- AC-5. **The README says it.** The section "The relay service" of
  `backend/crates/relay/README.md` says, in one or two sentences, that the
  service completes the closing handshake whichever side closes: it answers
  a board's close, and after its own close frame it reads for the board's
  for at most `RelayConfig::close_wait` (1 second), a slot staying held
  until then.
- AC-6. **Tested where it is built.** The relay crate's tests, run by
  `cargo nextest run` on loopback with a real WebSocket client and a store
  of the test's own, as spec 217 AC-23's second bullet asks, cover the cases
  below. *Ends cleanly* means the client's stream ends with no error other
  than its library's report of a normal close; a reset or any other error
  fails the test. *Still open* is observed through the slot: with
  `max_boards` 1, another upgrade gets 503.
  - AC-1, after the handshake: a client sends a close with status 1000 and
    then reads; it gets a close frame with status 1000 and its stream then
    ends cleanly. The same with a close that has no status, answered with no
    status. `Relay::is_connected` is false afterwards.
  - AC-1, before the hello: a client whose first frame is a close with
    status 1000 gets a close frame with status 1000 and its stream ends
    cleanly.
  - AC-2, after the handshake, with a close wait of at least 10 seconds: a
    client sends a text frame followed at once, without reading, by at least
    32 binary frames of 1024 bytes each, then reads and gets a close frame
    with status 1003. Before the client writes its answer the connection is
    still open. The client then writes its answer and reads on: its stream
    ends cleanly, and another upgrade is accepted within a bound far below
    the close wait.
  - AC-2, before the hello: the same, the text frame being the connection's
    first frame.
  - AC-2, no answer, with a short close grace and close wait: a client
    reads the backend's close and never answers it; another upgrade is
    accepted within the close grace plus the close wait plus a margin no
    stalled machine breaks (an upper bound only).
  - AC-2, nothing more can be read, with a close wait of some seconds: a
    client sends a binary frame of more than 65536 bytes, writing beside its
    reading since the write may stall; it gets a close frame with status
    1009 before the close wait has passed, and the connection is still open
    until the close wait has passed since the client began (a lower bound;
    how the stream then ends is not asserted).
  - AC-3, with a close wait of at least 10 seconds: a second connection of
    the same key completes its handshake and gets its first frame while the
    first connection, which read its 4001 and did not answer, is still
    within its wait, within a bound far below the close wait.
  - AC-4: with a close wait of at least 10 seconds, a client reads the 1001
    of `Relay::shutdown`, answers it and reads on; its stream ends cleanly
    and `shutdown` returns within a bound far below the close wait. With a
    close grace shorter than the close wait less 500 ms and a client that
    never answers, `shutdown` returns no earlier than the close wait after
    it was called and no later than the close grace plus the close wait plus
    500 ms plus a margin.
  The existing tests of both crates still pass without a change to what
  they assert; their shared configurations may set a short close wait.

## 4. Interfaces and files

Changed (sensitive path: everything under backend/crates/relay/ matches the
pattern backend/**/relay/** of the sensitive-path list):

- `backend/crates/relay/src/service.rs`: `RelayConfig` gains `close_wait`
  (default 1 second) beside `close_grace`. The reply to a board's close is
  written on every path that reads one (AC-1); after the backend's own close
  frame the connection is read, or held, as AC-2 says, both before the
  connection is registered (today's `close_now` and `send_reset`) and after
  (today's `finish`); the close grace covers handing over and writing the
  close frame as one span; `Relay::shutdown` waits as AC-4 says.
- `backend/crates/relay/tests/`: the tests of AC-6, in the existing
  `backend/crates/relay/tests/relay_service.rs` or in a new file there, and
  a short `close_wait` in that file's shared configuration if the plan
  wants one.
- `backend/crates/relay/README.md`: AC-5's sentences.
- `backend/crates/server/src/listener.rs` (not a sensitive path): the wait
  for requests in flight is bounded from the signal (AC-4).
- `backend/crates/server/tests/common/mod.rs` (not a sensitive path): may
  set a short `close_wait` beside the short `close_grace` it already sets.

Tests that pin what changes. The searches for spec 217's AC-9 and AC-11 and
for the changed files (the tests under backend/crates/relay/tests/ and
backend/crates/server/tests/, and the test modules inside the relay crate's
sources) found no existing test whose assertion the change makes false:
every test that reads a close status still gets that close frame, the test
of the idle limit and the tests of a replaced connection read the registry,
which AC-3 keeps as it is, and the process test of a stop
(backend/crates/server/tests/binary.rs) asserts an exit in under 5 seconds,
which AC-4 keeps. A test that waits for `Relay::shutdown` or for the process
to exit, with a client that does not answer the 1001, takes up to the close
wait longer; none asserts a time that this breaks.

Nothing else changes: no command-line option, route, wire message or close
status; the stub's sources (src/connection.rs and src/server.rs of the relay
crate) are not touched; `RelayConfig` is built everywhere from its default
with some fields set, so no other caller needs the new field; no dependency
is added or upgraded (backend/Cargo.toml and backend/Cargo.lock stay as they
are).

The spec PR also writes the marks on spec 217 AC-9 and AC-11.

## 5. Verification

- `backend/check.sh` passes, with the tests of AC-6 among those `cargo
  nextest run` runs (CI's `backend` job runs it).
- The implement stage runs the new tests against `main`'s sources before the
  change and reports the outcome in the pull request's description. Reading
  `main` gives the expected outcome: the AC-1 tests fail (no close frame
  answers the client's), the two AC-2 tests with unread uplink fail (the
  connection has ended, so the other upgrade is accepted, before the client
  answers), the test of a frame over the limit fails (the connection ends
  before the close wait has passed), and the second AC-4 case fails
  (`shutdown` returns before the close wait has passed). The AC-3 test also
  fails before the change: the older connection ends after sending 4001,
  rather than staying held while the replacement gets its first frame.
  The replacement's latency bound alone passes before and after, but does
  not check that the older connection remains in its close wait. The AC-2
  test of no answer passes before and after: it holds an upper bound the
  change must keep. No criterion rests on this report; the tests in CI hold
  the behaviour.
- Reading, by the review: the README's section "The relay service" has
  AC-5's sentences; in the listener, the deadline for requests in flight is
  taken before `Relay::shutdown` is awaited, or the two waits run at the
  same time (AC-4); the stub's two source files are not in the list of
  changed files.
- `pnpm test` (through `pnpm test:affected`, which runs the whole suite for
  a diff under `backend/`) passes.

## 6. Design notes *(agent's calls)*

- **The stub's rules, carried over.** Spec 269 settled for the stub what a
  reply carries, that the server ends TCP once the handshake is done
  (RFC 6455 section 7.1.1), and that a second constant bounds the wait for
  an answer that may never come. The board's client is the same, so the
  service takes the same rules and the same default of 1 second, which
  leaves a board that renders at 60 Hz time to answer over WiFi.
- **How the reply gets written is the plan's.** The library already builds
  the reply, with the echo and the 1002 substitution of AC-1; it needs one
  more flush, close or read of the socket before the socket is dropped. The
  writer task owns the write half after the split, so every way it leaves
  its loop has to count.
- **Frames read during the wait are discarded, reports included.** Once the
  backend has decided to close, the connection is no longer the board's in
  the registry, and spec 348 AC-3 already drops a report that does not come
  from the board's current connection. The library itself passes on no data
  frame after its own close frame is written. The wait exists so that the
  close frame and what was written before it reach the board, not to gain a
  second of uplink.
- **The slot is held through the wait.** `--max-boards` bounds open sockets,
  and a waiting connection is one. A peer could already hold a slot for the
  10 seconds of the hello timeout, so a second more gives it nothing new.
- **A frame over the limit is held, not drained.** The service's size limit
  is the library's (spec 217 AC-11 b: never buffered beyond 65536 bytes), so
  the read that refuses the frame is the last the library makes. Holding the
  socket for the close wait lets the board read the 1009; the reset that may
  follow the drop then comes after it. The stub can go on reading in this
  case only because its own limit lies below the library's; lowering the
  service's limit for that would change spec 217 AC-11 for no gain to a
  board, which sends no such frame unless it is broken.
- **The stop.** With the defaults a stop now waits up to 2.5 seconds for
  boards instead of 1.5. Followed by the listener's 3 seconds for requests
  in flight that would be 5.5 seconds, over spec 217 AC-5's 5; the two waits
  have no reason to run one after the other, so AC-4 counts both from the
  signal.
- **One span for the close grace.** Today `finish` allows the close grace
  once to hand the close to the writer and once more for the writer to end,
  while `Relay::shutdown` allows for one. One span, as in the stub, gives
  AC-2 and AC-4 a bound that holds.

## 7. Open decisions

None.
