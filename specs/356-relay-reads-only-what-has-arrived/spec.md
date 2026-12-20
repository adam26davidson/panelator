# 356. The relay task reads only what has arrived, so a late segment costs no up frame, and the status line says how long a send and a read held it

Status: written 2026-12-20 for issue #875. Marks
[spec 182](../182-firmware-relay-client/spec.md) AC-15 (amended:
`relay-traffic` gains one fault, AC-4 here). Spec 182 is built (issue #433
closed), so the mark is plain and this spec's build carries it out. Its
window, its rates and [spec 276](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-4 stay as they are.
Not a correction of a landed spec (spec 200): the status fields and the new
fault are behaviour no landed criterion asks for.
Class: bug. Domain: firmware (sensitive paths: `firmware/main/relay.c` and
`tools/hil/`, named in section 4; process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board");
[design-tree](../../docs/design-tree.md) R4.Q8 (relay traffic concurrent) and
R4.Q10 (WebSocket over TLS, CBOR);
[spec 182](../182-firmware-relay-client/spec.md) AC-7 (the up frames' grid),
AC-12 (the status line; later children add fields at its end) and AC-15;
[spec 276](../276-hil-degraded-link-is-the-rigs/spec.md) (the link's figures).

## 1. Goal

`relay-traffic` failed on PR #809's head by one up frame (`tx` rose by 17, at
least 18) while `tx_skipped` rose by 9. Spec 182 AC-7 lets the board skip an
up frame only when its deadline passed while a *send* was blocked. This spec
makes that true again, and makes the board say what held it.

**What the board's own runs show** ([evidence.md](evidence.md), 316 results of
the `hil` workflow, 2026-12-08 to 2026-12-20):

- The backlog after connect is not the cause. Up frames were skipped in 9 of
  172 first windows after a connect (5%) and in 122 of 1399 later ones (9%).
  Of the 14 windows that were short of `relay-traffic`'s least, 13 came later
  than the first.
- The skips follow the link. Of the 94 runs with spec 276's figures,
  `spike-load`'s two minutes lost more than 1% of the up frames in 5 of the 86
  runs that retransmitted under 0.6% of the bytes, and in 5 of the 8 that
  retransmitted more.

**What holds the loop.** The session loop asks whether the socket is readable
and then calls a blocking TLS read. mbedTLS gives no byte of a record before
all of it has arrived. So when one segment of a record is there and the next
is late, the read waits for it, up to 10 seconds, and the up frame's deadline
passes. A model of the two loops, with real TLS over a path that delays some
segments, reproduces the failing run: with 8% of the segments late at 200 ms
round trip, the blocking loop sent 17 to 22 frames per 5 s, skipped 3 to 8,
and its reads took up to 603 ms. The same loop with a read that takes only
what has arrived sent all 25 and skipped none, for the same frames received.
No send took over 5 ms in either.

This is strong evidence and not proof: the board has not yet reported how long
a read held it. AC-1 is right whatever the cause, since AC-7 allows no skip
for a read. AC-3 gives the measurement, and section 6 says what each result
means.

After this spec:

- a record that is only partly there never holds the relay task;
- every status line gives the longest send and the longest read since the one
  before it;
- `relay-traffic` fails when a read held the loop for one up slot or more.

## 2. Out of scope

- **Moving or widening `relay-traffic`'s window, or forgiving skipped
  frames.** The runs show no special first window, so a later start would not
  have helped (section 6).
- **The rig's link**: spec 276, whose rule for degraded links is unchanged.
- **The relay stub** and everything under `backend/`.
- **A test that damages the link on purpose** (a delaying proxy between the
  board and the stub). The host tests of AC-2 cover the late record.
- **The failures with no window of `net=up`** (the dev-log of 2026-12-09,
  `peer_lost` with `after_s=0`). They are connections lost at once, a
  different fault.
- **A send that blocks.** It still skips frames, as spec 182 AC-7 says.

## 3. Acceptance criteria

Terms. An *up slot* is `1 / up_rate` seconds. The *loop* is the relay task's
session loop in `firmware/main/relay.c`. *Arrived* bytes are those of TLS
records that the board has received whole.

- AC-1. **The loop waits for data in one place only.** Given a connection is
  up, when part of a TLS record has been received and the rest has not, then
  the loop does not wait for the rest: it goes back to its checks (WiFi, the
  up frame's deadline, liveness) and takes the record's bytes in a later
  round, once the record is whole. The only wait for data is the one at the
  top of the receive step, which ends at the next up deadline, at least 10 ms
  and at most 100 ms away, as today. When the record completes, the message is
  received exactly as if it had come at once: no byte is lost, repeated or
  reordered.
  - *One exception.* ESP-IDF's WebSocket transport reads a frame's header, and
    a control frame's payload (at most 125 bytes), in one piece, and loses its
    place in the stream when such a read ends early. Given the header or
    control payload itself is split over two records and only the first has
    arrived, then that read waits for the second, for at most 10 seconds, as
    today.
  - *Liveness.* Given a message stops arriving in the middle, then spec 182
    AC-7's rule alone applies (a ping after 10 seconds of nothing, the close
    with `timeout` after 30), in place of today's end after 10 seconds.
  - *Unchanged.* Sends block as today, with their 10 second limit. The
    connect, the TLS handshake and the upgrade are as today. Every reason of a
    `state=closed` line and every `error` of a `state=retry` line is given in
    the cases spec 182 AC-6 gives it.
  - *Quiet.* Finding a record incomplete prints nothing on the console.
- AC-2. **The rule is portable and tested on the host.** The read-ahead that
  stands between the WebSocket and the TLS transport (section 6) is a portable
  unit, `pc_read_ahead`, that reaches its transport only through functions
  given to it: wait until readable, read without waiting, read with a time
  limit. Host tests with a scripted transport show:
  - a record not yet whole: the look answers "nothing yet", the read with a
    time limit is not called, and a later look gives the bytes;
  - bytes come out in order and complete for reads smaller than, equal to and
    larger than what is held;
  - with bytes held, a look answers at once and does not touch the transport;
  - a read with nothing held goes to the transport's read with the caller's
    time limit (the header exception and the upgrade);
  - an error or an end of the stream met by a look is given to the next read,
    once, and not before the bytes held;
  - a look that times out answers "nothing yet" and is no error.

  A static test in `tools/hil/test/firmware-net.test.ts` holds that
  `firmware/main/relay.c` gives `esp_transport_ws_init` the read-ahead
  transport and not the TLS transport itself.
- AC-3. **The status line says what held the loop.** The status line keeps
  every field it has, in order, and gains at its end
  `relay_send_us_max=<n> relay_read_us_max=<n>`, in microseconds, each the
  longest since the previous status line and 0 when there was none:
  - `relay_send_us_max`: one WebSocket frame handed to the transport, from the
    call to its return, whatever the frame (hello, auth, up, ping, pong,
    close);
  - `relay_read_us_max`: one receive step, from the moment the socket is
    readable (or bytes are held) until the loop has its bytes or knows there
    are none yet. The wait for the socket to become readable and the handling
    of a whole message (the CBOR check, a config push, a write to flash) are
    not in it.

  A call that is running when a status line is printed counts in the line
  after its end. A value over 4294967295 is given as 4294967295. Both are 0
  with networking off. The longest possible status line still fits
  `PC_LINE_MAX`, which is raised if it must be. The harness's parser reads
  both by name; a line of an older image parses as before, without them.
- AC-4. **`relay-traffic` fails when a read held the loop.** Given the window
  that spec 182 AC-15 and spec 276 AC-4 have the test judge, when its second
  status line's `relay_read_us_max` is at or above one up slot of
  `expected.relay.up_rate` (200000 at 5 a second), then the window has the
  fault `a read held the relay task for <n> us, less than <slot> allowed`. It
  is not a rate fault, so a degraded link does not excuse it: a read that
  takes only what has arrived is not slowed by the link. Given either field is
  missing from one of the window's lines, then the window has a fault that
  names the missing fields. The least for `rx` and `tx`, the window, and every
  other rule are unchanged. The message quotes both status lines, as today,
  so a failure by `tx` shows the longest send and read beside it.
- AC-5. **The harness's tests cover AC-3 and AC-4**: the parser with the two
  fields and without them; the fault at exactly one slot and none just below
  it; the fault with a degraded link, which fails without a cause; a window
  whose only fault is a missing field; and a failure by `tx` whose message
  holds both fields.
- AC-6. **Documented.** `firmware/README.md` gives the two fields, what each
  covers, and that the relay task takes only whole records and why.
  `tools/README.md` names the new fault of `relay-traffic` beside the rate
  faults.

## 4. Interfaces and files

Sensitive paths the implementation changes, each matched by
agents/sensitive-paths.txt:

- `firmware/main/relay.c`: the read-ahead transport between the TLS and the
  WebSocket transport (AC-1), the two measurements and their hand-over to the
  status line (AC-3).
- `tools/hil/src/lines.ts`: the two fields (AC-3).
- `tools/hil/src/suite/network.ts`: the fault (AC-4).
- `tools/hil/test/fakes.ts`: its status lines carry the two fields, with small
  values (AC-4 makes a line without them a fault).
- `tools/hil/test/network.test.ts`: the new cases of AC-5.
- `tools/hil/test/firmware-net.test.ts`: the static test of AC-2. Its
  assertion that only relay.c connects and creates the TLS and WebSocket
  transports stays true, since the ESP-IDF side of the read-ahead is in that
  file.

Other files:

- `firmware/components/panelator_core/pc_read_ahead.c` and
  `firmware/components/panelator_core/include/pc_read_ahead.h` (new, AC-2),
  with `firmware/components/panelator_core/CMakeLists.txt`.
- `firmware/components/panelator_core/panelator_core.c` and
  `firmware/components/panelator_core/include/panelator_core.h`: the two
  fields, and the line's maximum if needed (AC-3).
- `firmware/test/host/test_read_ahead.c` (new, AC-2) with
  `firmware/test/host/CMakeLists.txt`.
- `firmware/test/host/test_panelator_core.c`: it asserts the whole status line
  and the end of the longest one, which AC-3 changes.
- `firmware/README.md` and `tools/README.md` (AC-6), and `dev-logs/` (the
  implementation's log).

The host test of the network code, firmware/test/host/test_network.c, also
formats a status line, but asserts only parts before its end, so it needs no
change.

Interfaces: the two status fields, which later children may follow with their
own and never reorder. No new command, listener, outbound connection, Kconfig
value or value in tools/hil/board.json. What the board trusts, and how it checks the
server's certificate, do not change.

## 5. Verification

- CI's required `test` check: the harness's tests of AC-3, AC-4 and AC-5 and
  the static test of AC-2; and the firmware host tests of AC-2 and AC-3 under
  the sanitizers, with the image built.
- The `hil` check on the implementation PR's head passes. With AC-4 in the
  suite, that pass shows both fields on the board's line and a longest read
  under one up slot.
- The implement stage quotes in the PR's description the two status lines of
  one window with traffic from that run's result. This is a report, not a
  criterion.
- The review reads relay.c for what no host test reaches: the socket is
  non-blocking only for the one TLS read of a look and is blocking again
  before anything else uses it, on every path; errors are read from the TLS
  transport (section 6); and all of the ESP-IDF side is in that file.

## 6. Design notes *(agent's calls)*

- **Why the firmware and not the window.** The issue offers two ways: keep the
  cadence, or start the window once the backlog is gone. The second rests on
  the backlog being the cause, and the runs say it is not. It would also hide
  a real fault: spec 182 AC-7 promises the grid, and a read that stops the relay
  task also delays pings, pongs and the notice of a lost WiFi.
- **What each result means.** If frames are still skipped once AC-1 is built,
  the failing line says why:
  - `relay_read_us_max` of a slot or more: AC-1 is broken, and AC-4 fails the
    run by name.
  - `relay_send_us_max` of a slot or more: the board's send queue was full.
    AC-7 allows the board to skip then. The window still fails when the host's
    figures show a sound link, since a queue that fills on a sound link is a
    fault to find. On a degraded link, spec 276 passes the window over.
  - neither: something else kept the task from running, such as a busy core 0.
    That is a new finding, with the figures to start from.
- **Why not a shorter read time limit.** It is unsafe, as the plan stage
  suspected. In ESP-IDF v5.5.6's `transport_ws.c` a payload read that times
  out keeps its place (`bytes_remaining` is untouched), but a header read that
  times out returns an error and drops the header bytes it had. A limit on the
  TLS read would not help either: the wait is inside mbedTLS's receive, under
  the socket's own 10 second limit.
- **The read-ahead transport.** `esp_transport_ws_init` takes any transport as
  its parent, and `esp_transport_init`, `esp_transport_set_func` and
  `esp_transport_set_context_data` are public. So a small transport goes
  between the two. Its poll waits for the socket, then does one TLS read with
  the socket set non-blocking and keeps what it gets. mbedTLS keeps its place
  in a partial record itself and answers "want read", which ESP-IDF's TLS
  transport returns as 0. Its read gives the kept bytes first. Connect, write,
  poll for writing and close pass through. The alternatives are worse: a second
  task for sending needs a lock around one mbedTLS context, which the waiting
  read would hold; a socket that is always non-blocking makes sends partial,
  and turns a split header into a lost connection.
- **Three things to know when building it.**
  - A transport made with `esp_transport_init` has no error store, and the
    WebSocket transport takes its parent's. So `failed_step` and `read_failed`
    read the errors from the TLS transport, or every failure loses its reason.
  - ESP-IDF's TLS transport logs an error under the tag `transport_base` for
    each "want read". AC-1 asks for quiet, so that tag is silenced while a
    session runs, as `net.c` does for `wifi`.
  - The kept bytes need only a small buffer, allocated once with the others.
    What does not fit stays in mbedTLS, whose count of bytes left makes the
    next look answer at once.
- **Why the new fault is not a rate fault.** Spec 276 excuses what a slow path
  produces. After AC-1 a slow path does not lengthen a read. The header
  exception could in theory: the stub writes each frame whole, so it needs a
  frame cut within its first 4 bytes and the next segment a whole slot late.

## 7. Open decisions

None.
