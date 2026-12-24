# 276. The HIL harness measures the rig's link, the relay tests judge only what the link carried, and a run the link spoiled is outcome `rig`, which the scheduler re-runs instead of fixing

Status: written 2026-12-15 from the delivery-system design for issue #1141 (a
finding of the fix stages for #508 and #995); a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 182](../182-firmware-relay-client/spec.md) AC-15 (amended: the
window `relay-traffic` judges and the announced close of `relay-reconnect`;
AC-4 and AC-5 here), [spec 106](../106-firmware-project-and-hil/spec.md)
AC-10 (amended: the result's `cause` and `link` and the summary line of a
test with a cause; AC-6 here), AC-12 (amended: the outcome `rig` of a booted
board; AC-7 here), AC-16 (amended: `board` also gives the link's samples;
AC-2 here) and AC-17 (amended: the runner also needs `ss`; AC-1 here) and
[spec 070](../070-test-board/spec.md) AC-2 and section 8 (amended: the
outcome `rig`, what a result may carry, and how verify reads it; AC-6 to
AC-8 here). Specs 070, 106 and 182 are built (issues #132, #428 and #433
closed), so the marks are plain and this spec's build carries them out.
Not a correction of a landed spec (spec 200): the measurement, the outcome
and the re-run are behaviour no landed criterion asks for.
Class: tooling. Domain: automation (sensitive paths: `tools/hil/`,
`tools/scheduler/` and `agents/`, named in section 4; process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware is tested on a real board
attached to the laptop, and firmware PRs wait on its check) and section 4
(every blocker that is not the maintainer's is resolved by agents);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md)
(the board gate); [spec 070](../070-test-board/spec.md) AC-2, AC-6 and
section 8 (the HIL check in verify, the chain's own re-run, the job
contract); [spec 106](../106-firmware-project-and-hil/spec.md) AC-10 and
AC-16 (the result and the suite); [spec 182](../182-firmware-relay-client/spec.md)
AC-15 and section 6 (the relay tests; the rig's network is an existing one
the board and the laptop share).

## 1. Goal

The `hil` check is the required check of every firmware PR. Its tests
`relay-traffic` and `relay-reconnect` judge the firmware by what crosses the
rig's network, and that network is an existing WiFi network the board shares
with the laptop and everything else on it (spec 182 section 6). When the
path is slow the tests fail whatever the diff is, and the failure goes to
the PR's fix stage, which cannot fix it.

The run that shows the mode is check run 151272681598 (PR #1112, head
10e28288, 2026-12-13). The stub wrote its 20 frames a second on time
(`sent` rose by 20 each second, `skipped` 0). The board's `rx` rose by 66 in
5 s and nothing was malformed (`rx_malformed` 0, `rx_bytes` exact). The
board's `tx` rose by 13 while `tx_skipped` rose by 12: the firmware counted
every send the slow path made it skip. The stub was then stopped with frames
still in flight, and the board reported `peer_lost`, which is what happened.
No protocol rule was broken; the frames were late. A harness that sees only
the two ends cannot tell a slow path from a slow board, so this spec gives
it a third reading that does not pass through the relay code under test:
the host kernel's own figures for the stub's TCP connection.

With that reading:

1. each run records the link's figures, so failures can be set against the
   rig's network state (the first thing the issue asks for);
2. the two tests judge only a span the link carried, waiting a bounded time
   for one;
3. a run whose only failures are those the link explains ends with outcome
   `rig`, never `pass`, and the scheduler re-runs it a bounded number of
   times instead of starting the fix stage.

## 2. Out of scope

- **The cause in the rig.** Whether the laptop's own traffic, the access
  point or the board's position degrades the path, and any change to the
  rig's network. The network is the maintainer's (spec 182 section 6,
  maintainer answer, question #7439584513) and changing it is a physical
  action. This spec records the figures that question needs.
- **Firmware changes.** The relay client keeps its behaviour on a slow path
  (it counts skipped sends and reports `peer_lost`). No file under
  firmware/ changes.
- **Issue #875** (one up frame short in the first window after connect, on
  a link that was not shown to be degraded). A window of that kind is
  passed over here only when the link's figures say so.
- **A link too poor to connect at all.** `wifi-join` and `relay-connect`
  are judged as today; with no connection there is nothing to sample.
- **A lasting outage.** Past the re-runs of AC-8 the check counts as failed,
  as today. Pausing firmware work on a degraded rig, as a bricked or absent
  board does (spec 070 AC-5), waits for the figures of AC-6 to show that
  such outages happen.
- **Runs on `main`.** A `rig` result of kind `main` is not re-run by the
  scheduler: the last-good image stays as it is and the next push runs the
  suite again. For promotion (spec 070 AC-10) it is, like `fail`, not a pass.
- **The relay stub.** It is not changed; the backend workspace forbids
  `unsafe`, so the socket's figures are read from outside the process.

## 3. Acceptance criteria

Terms. A *sample* is `{ at_ms, rtt_ms, bytes_sent, bytes_retrans }`: the
harness's clock (`board.now()`) and, for the stub's connection, the kernel's
smoothed round-trip time in milliseconds, the bytes it sent and the bytes
it retransmitted. A sample whose `bytes_sent` is lower than the one before
it starts a new connection. A *span* is a stretch of the harness's clock.
A span's *connection* is that of the last sample taken within the span,
whether or not it is still open at the span's end: the probe lists
established connections only (AC-1), so a connection that closes within the
span gives no later sample. The span's *samples* are those of its connection
taken within the span, together with the last one of that connection before
the span. A span is *link-degraded* when its samples number at least two and
either (a) `bytes_retrans` rose from the first to the last by more than
`expected.link.retrans_share` times the rise of `bytes_sent`, or (b) one of
them has `rtt_ms` at or above `expected.link.rtt_ms`. A span with no sample
taken within it, or with fewer than two samples, is not link-degraded.

- AC-1. **The link probe.** Given a host with iproute2's `ss`, when the
  probe is asked for the connection of a local port, then it runs `ss` for
  the established TCP connections with that local port (numeric, with the
  internal TCP information) and returns `rtt_ms` (the first number of
  `rtt:<a>/<b>`), `bytes_sent` and `bytes_retrans` (0 when `ss` leaves the
  field out, as it does for a zero) of the connection listed, or of the one
  with the most `bytes_sent` when several are. Given no such connection, a
  missing `ss`, a non-zero exit, no answer within 2 s, or output it cannot
  parse, then it returns null and neither throws nor writes to the log. A
  sample holds no address and no port. The probe lives behind one interface
  in `tools/hil/src/link.ts`; the real one spawns `ss`, the tests use a fake
  and recorded `ss` output.
- AC-2. **Sampling.** Given a run with a relay rig, then from the moment
  `relay-connect` starts the run's stub until the suite ends the harness
  asks the probe once a second for the stub's port and keeps every non-null
  answer with `at_ms`. The suite's tests reach the samples as `board.link`
  (amending spec 106 AC-16). Given a run without a relay rig, then nothing
  is sampled and `board.link` gives no samples. Sampling never delays a
  serial read by more than the probe's 2 s bound and never fails a test.
- AC-3. **The configuration.** `tools/hil/board.json` gains
  `expected.link`: `{ "retrans_share": 0.02, "rtt_ms": 500, "settle_s": 3 }`
  and `timeouts_s.link`: 120, and the harness's configuration check
  requires them (numbers; `retrans_share` above 0 and below 1, the others
  above 0).
- AC-4. **`relay-traffic` judges the first window the link carried.** Given
  a window that qualifies as spec 182 AC-15 says (both status lines
  `net=up`, `connects` unchanged, after the first status line following
  `connected`), then it is judged as today, its span being from the arrival
  of its first status line to the arrival of its second. Given it has no
  fault, the test passes. Given its faults are only rate faults (`rx` or
  `tx` rose by less than the least) and its span is link-degraded, then the
  window is passed over and the next qualifying window is judged the same
  way. Given any other fault, or a rate fault in a span that is not
  link-degraded, then the test fails as today. Given `timeouts_s.link`
  seconds have gone since the first qualifying window's second line and
  every window was passed over, then the test fails with `cause: "link"`
  and a message that starts `link degraded:`, followed by the last window's
  faults, its two lines, and that span's figures (samples, the rises of
  `bytes_sent` and `bytes_retrans`, the largest `rtt_ms`). The stub's
  `stats` rules and the rendering rule apply to the window that is judged
  in the end.
- AC-5. **`relay-reconnect` closes on a settled link, and a close the link
  spoiled is not the firmware's.** Given the test is about to send the
  first SIGTERM, then it first waits until the last `expected.link.settle_s`
  seconds are not link-degraded, for at most `timeouts_s.link` seconds, and
  then sends it whether or not the link settled. Given no
  `relay state=closed reason=peer_closed code=1001` line arrives within
  10 s and the span from `settle_s` seconds before the SIGTERM to that
  deadline is link-degraded, then the test fails with `cause: "link"` and a
  message that starts `link degraded:`, followed by today's message and the
  span's figures. Given that span is not link-degraded, the test fails as
  today. Every other step and failure of the test is as today and carries
  no cause.
- AC-6. **The result records the link.** `schemas/scheduler/hil-result.json`
  gains, both optional: on a test, `cause`, whose one value is `"link"`;
  on the result, `link`: `{ samples, bytes_sent, bytes_retrans, rtt_ms_max,
  host, rssi }`, where `samples` counts the run's samples, `bytes_sent` and
  `bytes_retrans` sum the rises between consecutive samples of one
  connection, `rtt_ms_max` is the largest `rtt_ms` (null with no samples),
  `host` is `"wifi"`, `"wired"` or `"unknown"` (whether the interface that
  holds the rig network file's `host` address is a wireless one), and
  `rssi` is the dBm of the board's last `wifi state=up` line (null when
  none was seen). Given a run with a relay rig, the result carries `link`;
  given none, it does not. The summary line of a test with a cause reads
  `<name>: fail [link] (<message>)`. The `hil.result` event carries both
  fields, since its payload is the result without `log` (spec 070 AC-2).
- AC-7. **Outcome `rig`.** Given a run that would end `fail` (a test failed
  on a board that boots), when every test whose status is `fail` has
  `cause: "link"`, then the outcome is `rig`. Given any failed test without
  a cause, the outcome is `fail`. The outcome enumerations of the schema
  and of the harness gain `rig`. A `rig` run completes the check with
  conclusion `failure` and title `hil: rig`, stores no last-good image and
  flashes the last-good image back as a `fail` run does. The tests that
  start from a failed test are skipped as today.
- AC-8. Amended by [405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md) AC-1: a `rig` result past the bound sends the chain to the fix stage once, and read again as the head's latest at a later verify it is re-run. Amended by [361-refused-hil-rerun-is-tried-again](../361-refused-hil-rerun-is-tried-again/spec.md) AC-2: a later read of the same result asks for the re-run again as long as GitHub has not accepted one, and a refused call does not count against `bounds.rig_reruns`. **Verify re-runs a `rig` result instead of fixing it.** Given a
  chain at verify whose firmware PR's latest HIL check concluded `failure`
  with outcome `rig`, when the result is first read and the entries of
  `firmware/hil-read.json` for this head with outcome `rig`, this one
  counted, number at most `bounds.rig_reruns` (default 3), then the driver
  re-runs the result's workflow run (`gh.rerunWorkflowRun(result.run_id)`,
  the chain's own step as in spec 070 AC-6, logged `{ kind: "hil-rerun",
  issue, run_id, cause: "rig" }`), the check counts as neither passed nor
  failed, verify reads it as pending, and no fix stage starts. Given a
  later read of the same result, then it is pending and nothing is re-run.
  Given a refused re-run, then it is logged as `hil-rerun-error` and verify
  waits, as spec 070 AC-6 has it. Given the entries number more than
  `bounds.rig_reruns`, then the check counts as failed and the fix stage
  runs as for `fail`, with the failed-check lines of spec 070 AC-2 after one
  first line: `the rig's link was degraded in <n> runs of this head; the
  failures below are not known to be the diff's`. A `rig` result is applied
  to the board's state as a `fail` result is (the board was seen). A `rig`
  result never counts as passed. `agents/scheduler.yaml` gains
  `bounds.rig_reruns: 3`, and the schema of the `hil-read` entry admits the
  outcome.
- AC-9. **Tested where it is built.** The harness's tests cover, with the
  fake serial source, the fake relay rig and a fake probe: the parsing of
  recorded `ss` output (with and without `bytes_retrans`, no connection,
  several connections, unparsable text) and each null of AC-1; the
  link-degraded rule at its edges (one sample, a new connection inside the
  span, a connection whose last sample is before the span's end, no sample
  taken within the span, each of the two conditions alone, the share exactly
  at the bound);
  for AC-4, a rate fault passed over and a later window passing, a rate
  fault with no samples failing as today, a fault other than a rate fault
  in a degraded span failing without a cause, and the bound reached; for
  AC-5, the wait, the SIGTERM sent at the bound, and the missing close with
  and without a degraded span, the fake probe giving null from the SIGTERM
  on, as the real one does once the stub's connection is closed; for AC-6 and AC-7, the result and summary
  of a `rig` run, of a run with one caused and one uncaused failure
  (`fail`), and a result that validates against the schema. The
  scheduler's tests cover AC-8: the first, the last re-run and the read
  past the bound with its first line, a second read of one result, a
  refused re-run, and that no fix stage starts for a re-run result.
- AC-10. **Documented.** `tools/README.md`, in its HIL part, says what the
  probe reads and that the runner needs `ss`, names `expected.link` and
  `timeouts_s.link`, and says what `rig`, `cause` and `link` mean and that
  the scheduler re-runs a `rig` result `bounds.rig_reruns` times.

## 4. Interfaces and files

Sensitive paths this spec's implementation changes or adds, each matched by
agents/sensitive-paths.txt:

- `tools/hil/`: the harness and its tests. New: `tools/hil/src/link.ts`
  (the probe, the sample type, the link-degraded rule) and
  `tools/hil/test/link.test.ts`. Changed: `tools/hil/src/board.ts`,
  `tools/hil/src/run.ts`, `tools/hil/src/cli.ts`,
  `tools/hil/src/config.ts`, `tools/hil/src/result.ts`,
  `tools/hil/src/check.ts`, `tools/hil/src/lines.ts`,
  `tools/hil/src/suite/network.ts`, `tools/hil/board.json`, and the tests
  and fakes under `tools/hil/test/`.
- `tools/scheduler/src/firmware/`: the result type, the gate's reading of
  rig and the count of AC-8.
- `tools/scheduler/src/chain/`: the bound and the re-run in verify.
- `tools/scheduler/src/config.ts`: bounds.rig_reruns.
- `tools/scheduler/src/events/`: only if the hil.result payload needs it.
- `tools/scheduler/test/`: the tests of AC-8 and their fixtures.
- `agents/scheduler.yaml`: bounds.rig_reruns: 3.

Other files: `schemas/scheduler/` (the result's schema, the hil-read
entry's outcome, and the configuration's bounds where a schema holds them)
and `tools/README.md`.

Not changed: the workflow file of the hil check, the relay stub and
everything under firmware/.

Commands, outbound calls and listeners:

- **One new command.** The harness runs `ss` on the rig's host, spawned
  from `tools/hil/src/link.ts` once a second while it samples (AC-2), with a
  fixed argument array and no shell string: `-H`, `-t`, `-i`, `-n`, `state`,
  `established`, `sport`, `=`, `:<port>`, each one element. The only value
  that varies is the port, the `port` of the rig network file, which the
  harness accepts only as an integer from 1 to 65535 (spec 182 AC-17).
- **The `host` figure runs no command.** The harness finds the interface
  that holds the rig network file's `host` address with Node's
  `os.networkInterfaces()`, and takes it as wireless when the interface's
  directory under /sys/class/net/ has a wireless entry. The address is not
  written to the result or the log.
- **One new outbound call site.** The scheduler's verify calls the existing
  `gh.rerunWorkflowRun` for a `rig` result (AC-8). Neither the harness nor
  the scheduler makes any other new outbound call.
- **No new network listener.**

## 5. Verification

`pnpm test:affected`, which runs the whole `pnpm test` for this diff (it
touches agents/ and schemas/), with the tests of AC-9. The diff changes
tools/hil/, so the hil workflow runs on the pull request; its result must
carry `link` with `samples` above 0, which shows the real probe reads the
real connection on the runner. The implementer quotes that `link` object
in the pull request's description.

## 6. Design notes *(agent's calls)*

> Amended by [432-spike-load-rate-faults-by-the-link](../432-spike-load-rate-faults-by-the-link/spec.md) AC-1: a rate fault of `spike-load`'s window, in a link-degraded span, is a third kind of failure that can be the link's.

- **Why the host's TCP figures.** A reading that tells a slow path from a
  slow board must not pass through the code under test. The stub's and the
  board's counters both pass through the relay session. The kernel's
  figures for the stub's connection do not: retransmitted bytes mean
  segments or their acknowledgements were lost on the path, and the
  smoothed round-trip time is measured against acknowledgements the board's
  TCP stack sends whether or not the relay task reads. A board that only
  reads slowly closes its receive window; that raises neither figure, so a
  slow relay task is still the firmware's fault.
- **Why `ss` and not the stub.** The backend workspace forbids `unsafe`
  code, which a `TCP_INFO` read needs, and `ss` reads the same structure
  without privileges. It is on the runner (`/usr/bin/ss`).
- **Why not a control run of the last-good image.** It tells nothing about
  a burst that ends before the flash back, and the day's runs alternated
  pass and fail within minutes.
- **What it can excuse wrongly.** A firmware fault below the relay code
  that loses or delays segments (a WiFi setting, a starved network stack)
  would read as a degraded link. Such a run is never a pass: it is re-run,
  and past `bounds.rig_reruns` it counts as failed with its lines.
- **The first values.** `retrans_share` 0.02, `rtt_ms` 500, `settle_s` 3,
  `timeouts_s.link` 120 and `rig_reruns` 3 come from reasoning, not from
  measurement: no run has recorded the figures yet. They are configuration
  so that the figures of AC-6 can correct them without a new rule.
- **Only two kinds of failure can be the link's.** A rate fault in
  `relay-traffic` and a missing announced close in `relay-reconnect` are
  what a slow path produces. A malformed frame, a wrong byte count, a wrong
  `connects`, a restart or a rendering fault is never excused.

## 7. Open decisions

None.
