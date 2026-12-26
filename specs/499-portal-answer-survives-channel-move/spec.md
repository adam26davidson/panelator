# 499. Firmware portal: the connected page survives the access point's change of channel

Status: written 2026-12-26 for issue #1553, a bug in the v0 build design's
`firmware-provisioning` part; a spec derived from its parent design needs no
maintainer approval (delivery-system design section 11). It marks as amended
three units of
[235-firmware-provisioning](../235-firmware-provisioning/spec.md): AC-6 (by
AC-1 here), AC-7 (by AC-2 here) and AC-8 (by AC-2 and by AC-3 here). Spec 235 is built (issue #444
closed), so the marks are plain and this spec's build carries them out.
Class: bug. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "Checks arrive with the
layer") and its child `firmware-provisioning`;
[product spec](../../docs/product-spec.md) section 4.1 (the SoftAP captive
portal);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal) and
R7.Q7 (provisioning UX);
[spec 235](../235-firmware-provisioning/spec.md) AC-6, AC-7 and AC-8 (the
access point, its servers, the submission);
[spec 309](../309-hil-claim-push-frame/spec.md) AC-7 and AC-10 (the harness's
submission on the rig, and whose defect a failed `submit` is).

## 1. Goal

A person who submits the portal's form gets the answer, also when the
board's access point changes channel under them.

The board has one radio. When its station joins the home network, its access
point moves to that network's channel. Today the access point starts on
channel 1 whatever the networks around it use, and stops 3 seconds after the
connected page is sent. A client that misses the move is still looking for
the access point when it stops: the board is set up and shows the claim code,
and the person's page shows nothing. On the rig this failed the `submit` step
of `provision-claim-push` in two recorded runs (`hil` runs 50526812863 and
50564827325; one loss in seven runs that reached the step).

After this spec:

- the access point starts on the channel of the strongest network the board
  hears, so that in most homes it does not move at all;
- when it did move, the access point and its servers stay up 20 seconds
  after the answer instead of 3, long enough for a client that lost the
  access point to find it again;
- from the moment the board is set up until the servers stop, every request
  for the page is answered with the connected page, so a client that came
  back, a person who reloads and a submission sent again all get the answer.

## 2. Out of scope

- **Why the client was lost.** Whether the board failed to announce the move
  or the laptop's adapter missed it is not established (issue #1553), and
  this spec does not need to know: it holds for a client lost either way.
  How long the driver announces a move is not changed (section 5).
- **The harness.** Nothing under tools/hil/ changes. Spec 309 AC-7 stays as
  it is: one `POST /`, the connected page as its answer, then `portal
  state=done` within the `portal` timeout (45 seconds), which the longer
  wait of AC-3 fits. Given a run still gets no answer with the access point
  up, that is a finding for spec 309 AC-7 (a second request by the harness),
  not something this spec's implementation changes.
- **A new console line.** No line is added or changed. The `submit` step's
  time and the existing `portal-diag client=` lines show which wait a run
  took.
- **The answer to a refused or failed submission.** A client that loses the
  page saying the join failed finds the form again, without the message, as
  today. The portal does not stop then, so the person can submit again.
- **Continuing to the relay while the access point is still up.** The claim
  code waits for the portal's stop, as today (section 5).
- **The page's wording, the setup screens and what the panel shows.**
  Unchanged: no frame differs.
- Any change to `AGENTS.md`, `agents/`, the sensitive-path list or the review
  criteria.

## 3. Acceptance criteria

- AC-1. **The access point's channel** (amending spec 235 AC-6, which named
  none; the firmware used channel 1). A portable function takes the scan's
  records in the scan's order, each a signal strength and a channel, and
  returns a channel:
  - the channel of the record with the greatest signal strength among those
    whose channel is 1 to 11, the first of them given several are equal;
  - channel 1 given there is no such record (no network heard, a failed
    scan, or only channels outside 1 to 11).

  It reads every record the one scan of spec 235 AC-6 returned, also one
  whose name the page does not list (an empty name, a repeated name, a name
  too long). Given the portal starts, when the line `panelator portal
  state=up` is printed and the panel shows the portal screen, then the
  access point is configured with that channel, and no second scan was
  made. Given the driver refuses the configuration with that channel, then
  the board configures channel 1; given that is refused too, the portal
  fails with `step=ap` as spec 235 AC-6 has it. Nothing else of spec 235
  AC-6 changes: the name, the password, the security, the station limit,
  the address, the scan's names for the page and the lines.

- AC-2. **The connected page stays answerable** (amending spec 235 AC-8,
  and AC-7's `GET /` and `POST /` for this time only). Given a submission's
  join succeeded and its configuration is committed to NVS, then from that
  moment until the HTTP server stops:
  - `GET /` answers 200 with the connected page, the page spec 235 AC-8
    sends as the submission's answer (its message, no form), with the
    headers of spec 235 AC-7;
  - `POST /` with a body of `application/x-www-form-urlencoded` of at most
    1024 bytes answers 200 with the same page. Its body is not used: no
    network is joined, nothing is written to NVS, no line is printed, and
    the answer is never 503;
  - a larger body answers 413 and every other path or method answers 302,
    as spec 235 AC-7 has them.

  Before that moment, and after a join or a save that failed, `GET /` and
  `POST /` are as spec 235 AC-7 and AC-8 have them.

- AC-3. **When the portal stops** (amending spec 235 AC-8's "3 seconds
  later"). A portable function takes the access point's channel before the
  join and after it, 0 standing for a channel the board could not read, and
  returns the wait: 3000 ms given both are the same channel and neither is
  0, 20000 ms otherwise. Given a submission passed its checks, then the
  board reads the access point's channel from the driver before it tells
  the station to join, and again once the station has its IPv4 address.
  Given the configuration is committed, then the board sends the connected
  page as the submission's answer and waits that function's time from the
  sending, whether or not the sending succeeded; then the HTTP and DNS
  servers and the access point stop, WiFi is a station only, and `panelator
  portal state=done` is printed. During the wait the access point, the DNS
  server and the HTTP server (AC-2) stay up, and the panel shows what it
  shows today during the 3 seconds. Nothing else of spec 235 AC-8 changes:
  the form's rules, the 20 seconds of the join, the failures and their
  lines, the 503 while a join runs, the lines' order, and networking
  continuing with `config=ok` without a restart.

- AC-4. **A station lost during the wait.** Given the station is
  disconnected from its network after it got its address and before the
  access point stops, then once the portal has stopped the board treats it
  as it treats any loss of a joined network: it reports WiFi as down, prints
  the loss line it prints for any loss, and rejoins with the backoff it
  uses for any loss. It does not stay off the network until a restart, and
  it does not report WiFi as up while it is not. (As the network source
  reads today, a disconnection in this window is recorded for the portal's
  own join only and nothing rejoins; with a wait of 3 seconds it was
  unlikely, and AC-3 makes the wait longer.)

- AC-5. **Host tests,** run by `firmware/scripts/check-host.sh` under the
  sanitizers, beside spec 235 AC-17's:
  - the channel of AC-1: no record gives 1; one record on channel 6 gives
    6; of three records the strongest's channel, wherever it stands in the
    order; two equal strengths give the first's channel; a strongest record
    on channel 0, 12, 13 or 14 is passed over for the strongest on 1 to 11;
    records only on channels outside 1 to 11 give 1;
  - the wait of AC-3: 3000 for the pairs (1, 1), (6, 6) and (11, 11); 20000
    for (1, 6) and (6, 1); 20000 for (0, 6), (6, 0) and (0, 0).

- AC-6. **Documents.** The portal section of `firmware/README.md` says what
  this spec builds, in place of the sentence that has the servers stop 3
  seconds after a success: the channel the access point starts on and why;
  the connected page answered to every `GET /` and form `POST /` once the
  board is set up; and the two waits with the condition that chooses
  between them.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each matched
by a glob of the sensitive-path list):

- `firmware/main/provisioning/`: in the portal's source and header there,
  the state that says the board is set up, the handlers' answers of AC-2,
  the two channel readings and the wait of AC-3.
- `firmware/main/net.c`, `firmware/main/net.h`: the access point's channel
  from the scan (AC-1), reading the access point's channel (AC-3), and the
  loss during the wait (AC-4).
- `firmware/components/panelator_core/provisioning/`: the two portable
  functions of AC-1 and AC-3, in a source file and a header the plan names.

Other files:

- `firmware/components/panelator_core/CMakeLists.txt` and
  `firmware/test/host/CMakeLists.txt`: the new source file, since both list
  the provisioning sources by name.
- `firmware/test/host/test_provisioning.c`: the tests of AC-5.
- `firmware/README.md` (AC-6).
- `specs/235-firmware-provisioning/spec.md`: the three marks only, in this
  spec's PR.

The tests that pin what changes, as searched for this spec: the page test of
`firmware/test/host/test_provisioning.c` builds the connected page from its
message and stays true, and the file gains AC-5's tests. The static test in
tools/hil/test/firmware-net.test.ts reads the portal's source only for its
open hook and the line that installs it, which stay as they are; the
harness's tests named for spec 235 (tools/hil/test/provisioning.test.ts,
portal.test.ts and network.test.ts) assert the parsed lines and the
harness's own requests, none of which changes. No test asserts the 3
seconds or the channel, so no test under tools/hil/ changes.

Interfaces others build on: the wait's two values are named constants beside
the portable function, for a later spec to change on evidence from the rig
or from phones.

## 5. Design notes *(agent's calls)*

- **Keep the answer, not only the announcement.** The reports gave three
  directions: put the access point on the network's channel beforehand,
  announce the move for longer, keep the access point up until the client
  has its answer. Nobody has established whether the board's announcement
  or the laptop's adapter failed, and no change to the announcement can be
  proved without the rig and several clients. Keeping the access point up
  and the answer available holds whichever side failed, and for a client
  that cannot follow any announcement.
- **The channel from the scan at the start.** At the submission the client
  is already joined, so moving the access point then, by hand or by the
  join, is the same move under the same client. The only moment with no
  client is the start, and there the board does not yet know which network
  the person will pick. The strongest network it hears is the best guess: a
  board being set up usually stands in the home whose network it will join.
  A wrong guess costs nothing over today, since AC-3 covers the move.
  Channels 1 to 11 only, because an access point is allowed there under
  every regulatory domain and the choice must never keep the portal from
  starting.
- **Two waits, chosen by what the board saw.** The board can read whether
  its access point moved. When it did not, no client was at risk and the
  3 seconds stay, so the claim code appears as soon as it does today. When
  it did, 20 seconds: in run 50526812863 the laptop reported lost beacons
  for about 4 seconds, disconnected and then saw the access point on the
  new channel, so a client is back roughly 5 to 10 seconds after the move,
  part of which the join itself takes; the board's TCP then repeats the
  answer on the open connection several times within 20 seconds, and a
  person whose page failed has time to reload. An unread channel counts as
  moved, the safe side.
- **Set aside: stopping early once the answer is delivered.** The socket
  interface does not say that a client acknowledged the page, and a closed
  connection does not tell a client that read the page from one that reset
  a dead connection. A rule built on either would stop early in exactly the
  case this spec is for.
- **Set aside: connecting to the relay while the access point is still
  up.** It would show the claim code without any wait. It would also run
  the TLS handshake with access point mode, the HTTP server and the DNS
  task still holding memory, where internal RAM is already short (the HTTP
  server's stack is in PSRAM for that reason; spec 444), and it would move
  the portal's stop to another task. The cost here is a claim code up to 17
  seconds later, only when the access point moved.
- **Set aside: a longer announcement.** Not ruled out: once a rig run shows
  which side missed the move, a later spec can add it. It would not replace
  this spec, since some clients ignore the announcement.
- **`portal state=done` stays where it is,** after the access point stops.
  Spec 309 AC-7 and AC-8 time the net line and the authentication from it,
  and the harness leaves the access point after it.
- **A repeated submission is answered, not joined.** After the save the
  board is set up, and joining again while the station is up would move
  the access point a second time. Before this spec such a request, arriving
  in the last 3 seconds, was handed to a worker that had already left its
  loop and got no answer.

## 6. Verification

- The tests of AC-5 run in CI: the step of `.github/workflows/ci.yml` that
  runs `firmware/scripts/check-host.sh` builds and runs
  `firmware/test/host/test_provisioning.c`. The review reads that check's
  conclusion and reads the tests against AC-5's cases. The implement stage
  also runs `firmware/scripts/check-host.sh` and gives its output in the
  pull request's description, which the review takes as a claim.
- The implement stage runs `pnpm test:affected` as `AGENTS.md` asks; the
  diff lies outside tools/, so it runs the whole suite, which must pass
  unchanged: this spec adds no test there and changes none.
- The review judges AC-1 to AC-4 by reading the portal's source and
  `firmware/main/net.c` at the pull request's head: the channel given to
  the access point comes from the portable function and the one scan; the
  two handlers answer the connected page once the configuration is
  committed and start no join; the wait is the portable function's value
  of the two channel readings; the stop, the mode change and the `done`
  line follow the wait in spec 235 AC-8's order; and a disconnection
  during the wait leads to the rejoin of AC-4. It judges AC-6 by reading
  `firmware/README.md`.
- The `hil` check runs on the implementation pull request, which changes
  `firmware/`. The review reads its conclusion: `provision-claim-push` and
  the earlier tests say `pass`. The pull request's description quotes the
  `submit` step's time and the board's lines of that step, as a claim. A
  `submit` that fails in that run with `answer=none` is evidence against
  this spec's build: it is reported with the run's id and is not retried
  to pass.
- Not verified here: a phone at the portal, and a run in which the rig's
  access point is known to have moved, since the rig cannot be told which
  network is strongest at the board. No on-panel or optical check is asked
  for; nothing the panel shows changes.

## 7. Open decisions

None.
