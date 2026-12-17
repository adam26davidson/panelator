# 269. The relay stub completes the closing handshake, a test holds its pong, and its README tells a harness to keep reading stdout

Status: written 2026-12-14 for issue #531; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 111](../111-backend-workspace-and-relay-stub/spec.md) AC-8 and
AC-20 (both amended; spec 111 is built, issue #432 closed, so the marks are
plain and this spec's build carries out the amendments).
Not a correction of a landed spec (spec 200): completing the closing
handshake (AC-1, AC-2) is behaviour no criterion of spec 111 or of the specs
that amended the stub (217, 224, 235) asks for, and the README sentence of
AC-4 adds to what spec 111 AC-20 lists.
Class: bug. Domain: backend (sensitive paths: the files under
`backend/crates/relay/` named in section 4, matched by `backend/**/relay/**`;
process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 111](../111-backend-workspace-and-relay-stub/spec.md) AC-8
(liveness: the stub answers a ping with a pong; a peer's close is
`peer_closed`), AC-10 and AC-13 (the stub's own closes with 1009, 1003 and
1001, and the 5 second bound on a stop), AC-14 (events as JSON lines on
stdout, flushed when written), AC-17 (the tests cover AC-8) and AC-20 (the
crate's README); [spec 182](../182-firmware-relay-client/spec.md) AC-6's
close reasons (`peer_closed` with the peer's code, `peer_lost` for a TCP end
without a close frame), the board client that dials the stub on the rig;
[spec 235](../235-firmware-provisioning/spec.md) AC-18 (the stub's
`factory_reset` close with 1000 and its `auth_failed` closes);
[design-tree](../../docs/design-tree.md) R4.Q10 (WebSocket over TLS).

## 1. Goal

The relay stub of spec 111 (`panelator-relay-stub serve`, in
`backend/crates/relay/`) is the peer the board's relay client (spec 182)
talks to on the HIL rig. Three gaps found by review runs of #432 matter now
that a board connects to it:

1. **The closing handshake is not completed.** When the peer closes, the
   connection loop in `src/connection.rs` breaks with `PeerClosed`, drops the
   control channel and the writer task leaves its loop without a flush, so the
   close reply the WebSocket library queued on reading the peer's close is
   never written: the peer sees the TCP connection end with no close frame,
   which spec 182 reports as `peer_lost`, not `peer_closed`. After the stub's
   own close the socket is dropped at once except after a stop (1001) or a
   factory reset (1000), where `drain_after_shutdown` waits at most 250 ms;
   after 1003, 1008, 1009, 1011 and spec 235's bad-signature code it does not
   wait, and with unread uplink data in the kernel's receive buffer the
   dropped socket sends a reset that can reach the peer before it has read
   the close frame.
2. **No test sends the stub a ping and waits for the pong.** Spec 111 AC-8
   says the stub answers a ping with a pong, and AC-17 counts AC-8 among the
   tested criteria, but the pong holds only through the library's automatic
   reply, written when the connection loop polls the read half; no test
   would notice a change that stopped it.
3. **The README does not tell a harness to keep reading stdout.**
   `EventSink::emit` writes and flushes each event under a mutex from the
   async tasks, so a harness that stops reading fills the pipe, every
   connection task and the accept loop block in `emit`, and SIGTERM no longer
   ends the process in time.

After this spec, the stub completes the closing handshake whichever side
closes, a test holds the pong (also while the downlink keeps the writer
busy), and the README says to read or redirect stdout for the whole run.

## 2. Out of scope

- **The relay proper** of spec 217 (the other service in the same crate,
  `src/service.rs`): its read loop appears to end on a peer's close the same
  way. Whether it does, and its fix, are for their own issue (this spec's
  result records it as a finding); this spec changes the stub only.
- **Closes without a close frame.** The stub's `timeout` close (AC-8 of spec
  111) and the end of a connection whose TCP is already lost (`peer_lost`) or
  whose read failed for any reason other than a too-big frame (`error`
  without a code) send no close frame today and still send none.
- **The event interface.** Events stay JSON lines on stdout, written and
  flushed one at a time (spec 111 AC-14 and section 5); no buffering, no
  dropping of events and no other channel is added. The fix for gap 3 is the
  README sentence of AC-4.
- **The HIL harness** (`tools/hil/`): it already reads the stub's stdout
  line by line for the whole run (`tools/hil/src/relay-stub.ts`), and no
  change there is needed.
- **The firmware** and its relay client (spec 182).
- No new command-line option, event, event field or `disconnected` reason.

## 3. Acceptance criteria

Terms are those of spec 111 section 3. *The close grace* and *the close
wait* are constants of the library's `Timings` (`close_grace`, default
1 second, as today; `close_wait`, new, default 1 second) that a test may
shorten or lengthen; neither is a command-line option.

- AC-1. **A peer's close is answered.** Given an open connection, when the
  peer sends a close frame, then the stub writes a close frame in reply
  (RFC 6455 section 5.5.1) before it ends the TCP connection: carrying the
  peer's status code when the peer's frame carried one that RFC 6455 section
  7.4 allows, 1002 when it carried one that section does not allow, and no
  status when it carried none. The stub then ends the TCP connection and
  emits `disconnected` with reason `peer_closed`, as spec 111 AC-8 says.
  Given the reply cannot be written within the close grace (the peer stopped
  reading), then the stub drops the connection without it and still emits
  `disconnected` with reason `peer_closed`, so a peer cannot hold a
  connection's slot open by closing and then not reading.
- AC-2. **The stub's own close waits for the peer's.** Given the stub closes a
  connection with a close frame, for any of its reasons (`too_big` 1009,
  `text_frame` 1003, `shutdown` 1001, spec 235's `factory_reset` 1000 and
  `auth_failed` 1008 or its bad-signature code, and `error` 1011), then after
  writing the close frame it keeps reading the connection, discarding every
  frame it reads (counted nowhere), until the peer's close frame arrives, the
  TCP connection ends or the close wait has passed since the close frame was
  written, whichever is first, and only then ends the TCP connection and
  emits `disconnected`. Given a peer that has sent uplink frames the stub
  had not read when it closed, and that echoes the close, then the stub
  reads those frames and the echo before it ends the connection, so the
  peer sees the close frame and then an orderly end of the TCP connection
  (no reset). Given a peer that never echoes, then the connection ends no
  later than the close grace plus the close wait after the stub decided to
  close.
- AC-3. **The pong is tested.** Given an open connection, when the peer
  sends a ping carrying a payload, then the stub sends a pong carrying the
  same payload (RFC 6455 section 5.5.3) while the connection stays open.
  This holds with no downlink (`--down-rate 0`) and while the downlink keeps
  the writer busy (frames of at least 65536 content bytes at a rate of at
  least 100 per second, read by the peer); and the tests of AC-5 fail if
  the stub stops answering in either case.
- AC-4. **The README tells a harness to keep reading stdout.** The section
  "Events on stdout" of `backend/crates/relay/README.md` says that a harness
  must read the stub's stdout, or redirect it to a file, for the whole run,
  because the stub writes and flushes each event before it goes on: a pipe
  nobody reads fills (about 150 bytes a second per open connection at the
  default `--stats-interval 1`), after which every connection and the accept
  loop wait on the write and SIGTERM no longer stops the stub within AC-13's
  5 seconds. The same section says, in one sentence, that the stub completes
  the closing handshake whichever side closes (AC-1, AC-2).
- AC-5. **Tested where it is built.** The crate's tests, run by `cargo
  nextest run` with real sockets on loopback, certificates from the
  `gen-cert` code and a WebSocket client that trusts only that CA, as spec
  111 AC-17 asks, cover the cases below. For AC-1 and AC-2, an end of file
  includes the client's `UnexpectedEof` when TLS ends without `close_notify`;
  that is not a reset. Resets and all other errors fail the tests.
  - AC-1: a client sends a close with status 1000 and then reads, and gets a
    close frame with status 1000 before the stream ends at EOF with no reset; a
    client sends a close with no status and gets a close with no status; in
    both, `disconnected` has reason `peer_closed`.
  - AC-2: a client sends a text frame followed at once, without reading, by
    at least 32 binary frames of 1024 bytes each, then reads: it gets a close
    frame with status 1003, its library echoes it, and its stream then ends
    at EOF with no reset; the same with an oversized binary frame
    (1009) in place of the text frame. A client that reads the stub's close
    and never echoes it sees the connection end, and `disconnected` is
    emitted, within a bound of the close grace plus the close wait plus a
    margin no stalled machine breaks (the test sets short constants, so it
    asserts only an upper bound). The existing tests of a stop (1001, AC-13)
    still pass with their timings.
  - AC-3: a client sends a ping with a payload it chose and reads until it
    gets a pong with that payload, once with `--down-rate 0` and once with
    downlink of 65536-byte frames at 100 per second that the client reads
    as it goes, each under a deadline that only a stalled machine could
    reach.

## 4. Interfaces and files

Changed (sensitive path: everything under backend/crates/relay/ matches
the pattern backend/**/relay/** of the sensitive-path list):

- `backend/crates/relay/src/connection.rs`: after the connection loop ends,
  the stub's side of the closing handshake: the reply to a peer's close is
  written (AC-1), and after the stub's own close frame the read half is
  drained until the peer's close, the end of TCP or the close wait (AC-2),
  for every reason that sends a close frame, replacing the 250 ms wait
  `drain_after_shutdown` keeps for `shutdown` and `factory_reset` only.
- `backend/crates/relay/src/server.rs`: `Timings` gains `close_wait`
  (default 1 second) beside `close_grace`.
- `backend/crates/relay/tests/`: the tests of AC-5, in the existing
  `backend/crates/relay/tests/service.rs` beside the other AC-8 tests or in a new file there, and any
  change to the helpers in `backend/crates/relay/tests/common/` they need (for example a `Timings`
  value with a short close wait).
- `backend/crates/relay/README.md`: AC-4's sentences.

Nothing else changes: no command-line option, event or reason; the relay
proper of spec 217 in the same crate is not touched; no dependency is added
or upgraded (`backend/Cargo.toml` and `backend/Cargo.lock` stay as they
are).

The spec PR also writes the marks on spec 111 AC-8 and AC-20.

## 5. Verification

- `backend/check.sh` passes, with the tests of AC-5 among those `cargo
  nextest run` runs (CI's `backend` job runs it).
- The tests of AC-5 fail on `main` before the change for AC-1 and AC-2 (the
  client gets no close frame after its own close, and a reset or no clean
  end after the stub's 1003 and 1009 with unread uplink), and pass after it.
  The AC-3 tests pass before and after: they hold behaviour that already
  exists.
- Reading: the README's "Events on stdout" section has AC-4's two sentences.
- `pnpm test` (through `pnpm test:affected`, which runs the whole suite for
  a diff under `backend/`) passes.

## 6. Design notes *(agent's calls)*

- **A reply, then the server ends TCP.** RFC 6455 section 7.1.1 asks the
  server to close the TCP connection first once the handshake is done, and
  section 5.5.1 asks an endpoint that receives a close it did not initiate
  to answer with one, echoing the status it received. The WebSocket library
  (tungstenite) already builds the reply on reading the peer's close, with
  the echo and the 1002 substitution of AC-1; it writes it on the next read,
  write or flush. So the fix is to make that next flush happen (flush or
  close the sink, or poll the read half once more) before the socket is
  dropped; how is the plan's.
- **A separate close wait rather than the close grace.** The close grace
  bounds writing the close frame to a peer that may have stopped reading;
  the close wait bounds waiting for an echo that may never come. One test of
  a stop already lengthens the close grace to 600 seconds so that a stall
  cannot lose the close frame; tying the echo wait to it would hold that
  test's connection until the shutdown deadline aborted it. Two constants
  keep each bound meaning one thing.
- **One second, not 250 ms.** The board echoes from its relay task over
  WiFi while it renders at 60 Hz; 250 ms leaves little margin for a busy
  board, and a missed echo is exactly the reset this spec removes. With the
  defaults a stop takes at most the close grace plus the close wait, 2
  seconds, inside the shutdown deadline of 3 seconds and spec 111 AC-13's 5.
- **Frames read during the wait are discarded and not counted.** The
  counters describe traffic while the connection was open; the `stats`
  and `disconnected` counters a harness already compares should not change
  meaning because the stub now reads a little longer.
- **A test of existing behaviour.** The pong works today; the test of AC-3
  exists so that a change to how the loop polls the read half cannot stop it
  unnoticed. The busy-writer case is the one such a change would break.
- **A README sentence, not a buffered sink.** Spec 111 chose JSON lines on
  stdout, flushed when written, so a harness sees each event at once; a
  bounded buffer that drops events would make the counters a harness reads
  unreliable. The HIL harness already reads stdout for the whole run.

## 7. Open decisions

None.
