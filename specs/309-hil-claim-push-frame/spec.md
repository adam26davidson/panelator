# 309. End-to-end on the rig: submit the portal's form, claim, push the clock, compare the frame

Status: written and revised 2026-12-19 for issue #1222, the planned child
`hil-claim-push-frame` of the v0 build design (part 3 of the split of spec
246); a spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks as amended
[235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-15 (by
AC-1 here), [280-hil-portal-screen](../280-hil-portal-screen/spec.md) AC-10
(by AC-5 here),
[294-portal-accepts-a-client](../294-portal-accepts-a-client/spec.md) AC-5
(by AC-7 here), AC-6 (by AC-6 here) and AC-7 (by AC-11 here),
[224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-5 (by
AC-14 here) and
[182-firmware-relay-client](../182-firmware-relay-client/spec.md) AC-3 and
AC-7's paragraph "Up" (by AC-14 here). The five specs are built (issues #444,
#1220, #1221, #440 and #433 closed), so the marks are plain and this spec's
build carries them out.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "In milestone 2 the
rig's relay peer is the stub", which leaves milestone 3's peer to this child,
"Credentials, the board and outside parties") and its planned child
`hil-claim-push-frame`;
[the split of spec 246](../246-hil-provision-claim-push/README.md) sections 1
to 4 (part 3), with the spec's last text,
`git show efd4c043:specs/246-hil-provision-claim-push/spec.md`, and its last
build, the head of pull request #1181 (commit `bda85b55`);
[product spec](../../docs/product-spec.md) sections 4 and 4.1 (identity, the
captive portal, the claim code), 5.1 (login, ownership), 12 (milestone 3) and
13 (the end-to-end test on the rig);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal) and
R7.Q7 (provisioning UX);
[spec 294](../294-portal-accepts-a-client/spec.md) (`portal-join` and its
steps) and [spec 280](../280-hil-portal-screen/spec.md) (the frame dump, the
portal interface);
[spec 235](../235-firmware-provisioning/spec.md) (the submission, the setup
screens, trust by the bundle);
[spec 232](../232-board-identity-and-claiming/spec.md) (the challenge, the
claim); [spec 231](../231-backend-accounts-and-login/spec.md) (local mail
mode, the email login);
[spec 217](../217-backend-screen-store-and-relay/spec.md) (the backend's
`serve`, the catalogue, the screen API and apply);
[spec 242](../242-screen-scene-shared-vectors/spec.md) (the screen-to-scene
vectors); [spec 247](../247-firmware-board-time/spec.md) (the board's clock,
certificate dates); [spec 182](../182-firmware-relay-client/spec.md) (the
rig's network file, the uplink filler);
[spec 224](../224-firmware-screen-config/spec.md) (the hello, the filler as a
build option, the rig's load).

## 1. Goal

Milestone 3 ends with one test on the rig that does what a person does. Parts
1 and 2 reach the portal: from a factory reset the harness reads the QR code,
joins the board's access point and is served its page. This part goes on from
there, in one test, `provision-claim-push`: the harness submits the form with
the rig's WiFi and the address of a backend running on the laptop; the board
joins and connects; the harness reads the claim code from the board's frame,
signs in to a test account and claims the board; it pushes and applies a
screen with the clock; and the board's frame is the reference host's frame
for the same screen and time. The first full run is written up in
`dev-logs/`. When this is built, milestone 3's proof is done.

The test changes no product behaviour: what this spec adds is test equipment.
Its one change of firmware source (AC-14) concerns the measurement filler,
which the default image never sends.

**No panel is attached** (README section 2 of the split,
hardware/status.yaml). "The board's frame" is the frame the firmware
composed, read over USB by the frame dump of spec 280; no criterion asks for
a check of light from a panel.

**What differs from spec 246's text.** The criteria it last had for this part
are taken over, with these changes, each an *(agent's call)* explained in
section 5:

- the test starts from `portal-join`'s steps (the issue), as a test of its
  own after it;
- the backend is given the widget manifests, without which it knows no clock
  and refuses the screen (AC-4);
- an answer of 200 to the form is not enough: the page must be the connected
  one (AC-7);
- the backend starts before the board is reset (AC-6), and the database
  password is on no command line (AC-4);
- the six-hourly run is not said to run this test: it flashes nothing
  (section 2);
- the test image sends its measurement filler only where the stub is the
  peer: the backend closes a connection on the first such frame, and the
  claim code goes with the connection (AC-14).

## 2. Out of scope

- **Fixing what the test finds** in the firmware, the backend or anything
  else outside this spec's code (AC-10). The filler of AC-14 is this spec's.
- **What the backend does with a frame that is no message.** It closes with
  1007 (spec 217 AC-11), and a claim code lives as long as its connection
  (spec 232 AC-7). Both stay: AC-14 changes what the test image sends.
- **`portal-screen` and `portal-join`.** Their steps, messages and outcomes
  are as they are; `portal-join`'s steps become helpers the new test shares.
- **Driving the web app's pages.** The test claims and pushes through the
  API the web app calls (spec 241); the laptop installs no browser.
- **A publicly trusted certificate for the rig's backend.** The test image
  trusts the rig's own CA in addition to the common bundle (AC-1, AC-2).
- **The board's timezone, and its clock against the laptop's.** A new board
  is on `UTC` (spec 233); spec 247's tests judge the clock and the rule.
  Here the reference host is given whatever time the board's widget had.
- **Running the test more often.** It runs where the `hil` workflow flashes
  an image: pull requests and pushes to `main` that touch the workflow's
  paths, and a dispatched flashing run. The scheduled run is a soak run: it
  builds and flashes nothing, so it does not run this test. The paths stay as
  they are.
- **A physical check, or any change of the rig's hardware.**
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  `agents/`, the sensitive-path list or the review criteria.

## 3. Acceptance criteria

Terms. *The rig file* (`ssid`, `psk`, `host`, `port`), *the test image*, *a
frame dump* and *the portal interface* are spec 280's. *The board's panel* is
the width and height the firmware is built for (spec 235). *The run* is one
run of `cli.ts run`. *Registered* means given to the run's publication
redactor (`registerSecret`), which replaces the value in every text the run
publishes, earlier lines included. *Taken over* means the criterion is spec
246's as it last stood; where this spec is silent on a detail, that text and
the diff of pull request #1181 are the reference, and the diff is reused, not
written again. Reuse means porting the relevant changes onto the current
source, not restoring an earlier version of a file. In particular,
[spec 326](../326-firmware-build-fresh-sdkconfig/spec.md)'s unconditional
removal of generated sdkconfig files, defaults ordering and cache
preservation stay in force when AC-1 is added.

**The test image trusts the rig's CA**

- AC-1. **`PANELATOR_EXTRA_CA_FILE`** (taken over from spec 246 AC-1;
  amending spec 235 AC-15). `firmware/scripts/build.sh` reads one more
  variable, a path to one PEM certificate (a CA: `basicConstraints` CA true)
  of at most 2048 bytes. Given it, the image's certificate bundle holds
  ESP-IDF's common list and that certificate (ESP-IDF's custom bundle
  option). Given a value that names no file, a file over 2048 bytes, not
  exactly one certificate, or one that is not a CA, then the script refuses
  it before the build, naming the variable. Unset or empty, the bundle is the
  common list alone, and the sdkconfig is what it is without this spec; no
  Kconfig option of this firmware's is added. The CA decision reads the
  certificate's actual `basicConstraints` extension: `CA:TRUE` in a subject
  or any other text is not evidence that the certificate is a CA. Given
  successive builds with the variable set, changed, empty and unset, in
  either build mode, only the current invocation's extra certificate is
  configured; no generated sdkconfig retains the earlier trust.

- AC-2. **The rig's CA** (taken over from spec 246 AC-2).
  - `pnpm -F @panelator/hil run rig-ca` creates, when it is absent,
    `~/.config/panelator-hil/rig-ca/ca.key` (a P-256 key, mode 0600, in a
    directory of mode 0700) and `ca.pem` (self-signed, CA true,
    `keyCertSign`, ten years), and prints `ca.pem`. It never prints or copies
    the key, and never replaces a key that exists.
  - `tools/hil/rig-ca.pem` is that public certificate, committed. The CA
    exists on the runner's host since 2026-12-14; its certificate is the one
    at the head of pull request #1181 (SHA-256 fingerprint
    `11:2D:F0:2C:88:C5:7C:34:6D:AF:33:88:CB:ED:42:49:40:B9:9D:6D:C5:30:FD:BB:96:00:12:22:D7:7F:BC:88`),
    so the implementation commits that file and makes no new CA.
  - At the test's start the harness checks that the key's public point is the
    committed certificate's; otherwise the test fails at step `rig-ca`,
    naming the command.
  - Each run the harness issues the backend's server certificate from that CA
    (P-256, `subjectAltName` the IP address `host`, valid from now for one
    day), with its key, in a temporary directory of mode 0700, each file of
    mode 0600 from creation, including auxiliary CSR, extension and serial
    files that the certificate command creates. This holds also with the
    caller's umask 0022. It removes the directory at the test's end whatever
    the outcome.

**The harness**

- AC-3. **The text reader** (taken over from spec 246 AC-4 c). Given a frame
  and a text length, it reads the text that spec 235 AC-11 draws centred in
  Spleen 8x16 by matching each cell against the glyphs of
  `sdk/conformance/fonts/spleen-8x16.bdf`. It fails unless every cell matches
  exactly one glyph and every pixel outside the text is unlit. Its inverse
  draws a text as spec 235 AC-11 does, on a panel of a given size. A failure
  says what did not match and never the text read.

- AC-4. **The backend runner** (taken over from spec 246 AC-4 f, with the
  manifests and the password's path new).
  - It starts Postgres in Docker from the image `backend/compose.yaml` names,
    on a free port of `127.0.0.1`, with a random password, its data in a
    `tmpfs` and a label of the harness's own. It first removes any container
    with that label that an interrupted run left, and no other container.
  - When Postgres accepts connections it starts `panelator-backend serve`
    with `--listen <host>:<port>` (the rig file's), AC-2's certificate and
    key, `--public-url https://<host>:<port>`, `--manifests` the `widgets/`
    directory of the commit under test, and no SMTP URL (local mail mode,
    spec 231 AC-6). It waits for the `listening` event. From the start of
    Postgres to that event it waits at most `backend` seconds.
  - The database password reaches both processes through their environment
    (`POSTGRES_PASSWORD`, `DATABASE_URL`) and is on no command line.
  - It keeps the backend's stderr in memory. It gives a test the token of the
    login link logged for an address, and the log lines that hold no token,
    address, link or database URL.
  - On every outcome it stops the backend (a signal to end, then a kill after
    5 seconds) and removes the container; one it could not remove is named
    by its container ID. This includes a labelled container left by an
    interrupted run whose removal failed before this run created a container;
    that ID is retained in the failure and is not lost during clean-up.
  - It is the API's client too: requests to `https://<host>:<port>` that
    trust the rig's CA and nothing else, each bounded by 20 seconds.

- AC-5. **The options, the artifact and the configuration** (taken over from
  spec 246 AC-2's workflow sentence and AC-4 g and h; amending spec 280
  AC-10).
  - `cli.ts run` gains `--backend <path>`, `--test-host <path>` and
    `--modules <dir>`. Given none, the test of AC-6 is skipped with a
    message. Given some and not all, the command exits 2 naming what is
    missing and touches no board.
  - The `hil` workflow's build job passes
    `PANELATOR_EXTRA_CA_FILE=tools/hil/rig-ca.pem` to
    `firmware/scripts/build.sh` beside the two variables of spec 280. After
    the firmware it builds `panelator-backend` (release, `--locked`,
    `SQLX_OFFLINE=true`) and `panelator-test-host` (release, `--locked`), and
    uploads them with the `clock.wasm` the firmware build embedded as one
    artifact, `e2e-<sha>`. The board job downloads it when the build
    succeeded and passes the three options.
  - The board job's permissions, its runner, the fork rule, its time limit,
    the workflow's triggers and paths, and the `firmware-<sha>` and
    `relay-stub-<sha>` artifacts are unchanged. The workflow names no secret
    and not the rig file.
  - `tools/hil/board.json` gains the timeouts `backend` (120 s) and `claim`
    (20 s) and, in `expected.provisioning`, the test account's address,
    `account` (`hil@example.com`). The board's name for the claim is the
    entry `claimed_name` that is there (`HIL board`).

**The test**

- AC-6. Amended by [444-internal-ram-margin](../444-internal-ram-margin/spec.md) AC-6: `internal-ram` follows `provision-claim-push`, which is no longer the suite's last test. **`provision-claim-push`, after `portal-join`, the suite's last test**
  (spec 246 AC-5 and AC-6; amending spec 294 AC-6). It is skipped with a
  message, doing nothing to the board, when `portal-join` did not pass, when
  the run has no relay rig, or when AC-5's options were not given. Otherwise
  its steps are these, in this order, and it stops at the first that fails:
  1. `rig-ca`: AC-2's check;
  2. `backend`: every stub of the run is stopped (the backend listens where
     they did) and AC-4's runner starts;
  3. `boot`, `hold`, `dump`, `qr`, `not-tried`, `scan`, `join`, `address`,
     `page`, `redirect`: `portal-join`'s steps, through helpers the two tests
     share, by spec 294 AC-6 (a) to (d)'s rules: the leftovers removed, the
     wait for the boot after the last write-back, the hold, the boot into the
     portal, `<name>` and `<p>` from the QR code, the join that is required
     and stays up, and the two requests;
  4. `submit` (AC-7), after which the harness leaves the access point;
  5. `connect`, `code`, `login`, `claim` (AC-8);
  6. `screen`, `frame` (AC-9);
  7. `secret`: no line the board printed during the test, dump lines aside,
     holds `<p>`, the rig file's `psk` or the claim code, and no driver line
     holds the rig file's `ssid`;
  8. `cleanup`: the harness could remove every connection, password file,
     container and certificate directory it created.

  For this test, sharing helpers must not merge step boundaries. `scan`
  ends before activation begins at `join`; `page` ends after its answer is
  validated, before `redirect` starts. Given `page` fails, no redirect
  request is made and no redirect timeout is waited out. This is the new
  test's stop-on-first-failure rule, not a change to `portal-join`'s existing
  two-request behaviour. Every entered step, the failed one included, has
  its own elapsed time; an unentered step is not reported as having run.

  Before `secret`, after the reference host returns, the harness drains
  pending serial lines into the board evidence. Given any earlier step
  throws, it also attempts that drain before collecting failure evidence
  and before clean-up or write-back can close the serial session. A drain
  failure is reported without replacing the original failure or preventing
  any clean-up. Lines queued while an API call or the reference host ran
  are thus included, not only lines consumed by waits for board output.

  Whatever the outcome (a skip aside) the harness leaves the access point,
  stops what AC-4 started, removes AC-2's directory, and then writes the
  network configuration image as spec 235 AC-19 (b) does, so the board ends
  the run provisioned. Each of these is attempted also when one before it
  failed. Write-back belongs to `cleanup`, whose timing includes it.

  The message gives `<name>` (or says it was not learned), the time each
  entered step took, and, passing, the frame's size, `sha256`, `unix_ms` and
  `offset_s` with `frame=equal`. Every failure names its step and gives what
  failed, the board's last lines of the test (dump lines withheld) and the
  backend's last log lines that AC-4 gives, or explicitly says there are no
  such lines. This same format applies when only clean-up or write-back
  fails after otherwise passing. A write-back failure makes the result
  fail at `cleanup` if no step failed earlier; otherwise it is appended to
  the earlier failure. Neither case drops the name, timings, lines or any
  completed frame comparison's metadata. A `secret` failure quotes only
  lines safe to publish, never the disclosed value.

  For AC-12 the message also retains a bounded selection of the board
  lines used as evidence for each board-observing step, selected as the
  steps run, including the button-held and button-reset lines of `hold`.
  Steps with no board output say so. This selection is independent of the
  truncated console log, uses the existing test message in `hil-result.json`
  (no result-schema change), and remains available when the console tail
  no longer contains those lines. It holds no dump payload or page body.

  `<p>`, the claim code, the login token and link, the session cookie's value
  and the database password are registered as soon as the harness knows
  them. No message holds any of them, the test account's address, a network
  name but `<name>`, an address but `192.168.4.1`, a MAC address or a dump's
  data. Retained step evidence passes through the same publication redactor
  as the rest of the message, including for secrets learned after a line
  was selected.

- AC-7. **The submission** (spec 246 AC-7's last bullet; its first two are
  `portal-join`'s; amending spec 294 AC-5, whose rules for a request hold).
  On the connection that is still up, the harness sends one `POST /` to
  `192.168.4.1`, port 80, `application/x-www-form-urlencoded`, with `ssid`
  and `pass` the rig file's and `backend` `https://<host>:<port>`, and waits
  at most `portal` seconds for its answer. Then:
  - (a) the answer is 200 and its page is the connected page of spec 235
    AC-8: it says the board is connected and holds no form (a refused
    submission is answered 200 with the form again);
  - (b) within `portal` seconds the board prints `portal state=done`, then a
    net line `config=ok` with `up_rate=0` (AC-14), ending `trust=bundle`.

  A failure says `answer=<status|none>`, whether the page held a form, and
  the portal's state lines since the request, a `join-failed` reason
  included. Given no answer came, it also says whether the board printed
  `portal state=done` and how many `client=left` lines it printed between
  the request and that line (or the end of the wait), which tells a lost
  client from a board that did not answer. It quotes nothing of the page and
  nothing of what was sent.

- AC-8. **The claim** (taken over from spec 246 AC-8).
  - `connect`: within `backend` seconds of `portal state=done` the board
    prints `auth key=<k>`, with `<k>` the key of this test's `identity
    state=created` line, then both `claim state=code` and `setup screen=code`.
    Both lines must follow the matching authentication line, but may occur
    in either order: they are printed by different tasks. The harness
    searches for each from immediately after that authentication line,
    within the same deadline, not from after whichever code line it found
    first. Lines preceding the matching authentication do not count.
  - `code`: a frame dump has `setup=code` (given the first does not, the
    harness asks at most twice more). The text reader reads `XXXX-XXXX` from
    it, each `X` a symbol of the Crockford alphabet, and the dumped frame is,
    byte for byte, the frame the harness draws for that text (AC-3).
  - `login`: the harness asks for a login link for the test account (`POST
    /api/v0/auth/email`), reads the link's token from the backend's log
    within `claim` seconds, and signs in with it (`POST
    /api/v0/auth/email/verify`), which sets the session cookie.
  - `claim`: it claims with `ClaimRequest { code, name }` (`POST
    /api/v0/boards/claim`); the answer is the claimed board with that name.
    Within `claim` seconds the board prints `claim state=claimed` and `setup
    screen=claimed`, and `GET /api/v0/boards` holds exactly one board, with
    that name.

- AC-9. **The screen and its frame** (taken over from spec 246 AC-9).
  - `screen`: the harness creates a screen on the board with the placements
    of `tools/hil/screens/clock.json` and the board's panel (`POST
    /api/v0/boards/{board}/screens`) and applies it with its revision (`POST
    /api/v0/boards/{board}/screens/{screen}/apply`). Within `screen_apply`
    seconds the board prints `screen source=push state=applied` and `setup
    screen=none` (in either order), and a status line after both accepted
    lines says `setup=none`, `screen=config` and `tx=0`: since its boot into
    the portal the board has sent no filler (AC-14). A qualifying status
    before either of those two lines does not count.
  - `frame`: two seconds later a frame dump has `setup=none` and the board's
    panel as its size. The harness writes the scene the screen maps to (the
    mapping of spec 242's vectors), with the board's panel, `start_unix_ms`
    and `utc_offset_s` the dump's `unix_ms` and `offset_s`, and the one tick
    0, and runs `panelator-test-host run` on it with the clock module. The
    dumped frame equals that tick's frame byte for byte.

  On a difference the failure names the first differing pixel with both
  colours, the number of pixels that differ, and the dump's `unix_ms` and
  `offset_s`. The harness keeps both frames as PNG in a directory of its own
  (mode 0700) under its cache directory, replacing the ones kept before, and
  publishes neither.

- AC-10. **Whose defect a failed step is.** Given a step fails because of
  this spec's code (AC-1 to AC-9, AC-14, the workflow), it is corrected here;
  a connection the backend closes on a filler frame is such a failure. Given
  it fails because of a defect elsewhere, the implementation reports a
  finding with the step, the run's id and its lines, naming the owner below.
  It does not correct that code, does not relax, skip or retry the step to
  pass, and says in its result which criterion is not met. A correction is
  then an issue against the owner's spec, and the `hil` check of this spec's
  pull request passes once that is on `main`.

  | Step | Owner of a defect outside this spec |
  | --- | --- |
  | `backend` | spec 217 (AC-5, AC-6, AC-15) for `serve`'s start, its database and migrations, TLS, the listener and the catalogue, spec 231 (AC-4) for the login options; for a manifest under `widgets/` that does not load, that widget's spec |
  | `boot`, `hold` | spec 235 (AC-12, AC-13) |
  | `dump`, `qr` | spec 280 (AC-2) for the dump, spec 235 (AC-11) for the picture |
  | `scan`, `join`, `address`, `page`, `redirect` | spec 294 |
  | `submit` | spec 235 (AC-8) |
  | `connect` | spec 235 (AC-15) for trust by the bundle, spec 247 (AC-9) for certificate dates, spec 182 for the connection, spec 232 for the challenge and the code |
  | `code` | spec 235 (AC-10, AC-11) |
  | `login` | spec 231 |
  | `claim` | spec 232, and spec 235 (AC-10) for the board's side |
  | `screen` | spec 217 for the API and the push, spec 224 for the board's side |
  | `frame` | spec 280 (AC-2) for the header's time, spec 224 (AC-8) for the mapping, spec 216 for the clock |
  | `secret` | the spec that owns the line |

  The steps the table leaves out, `rig-ca`, `not-tried` and `cleanup`, are
  this spec's own code or the rig's state. Given `backend` fails because the
  host's Docker cannot start Postgres (section 5), or a step fails because of
  the rig's state, no spec owns it and no code is changed for it: the finding
  names the runner's host or the rig, and a later run of the unchanged check,
  once the state is mended, is the one that counts.

**Tests, the run and the documents**

- AC-11. Amended by [444-internal-ram-margin](../444-internal-ram-margin/spec.md) AC-7: the suite's order ends with `internal-ram` after `provision-claim-push`, which is no longer last. **Unit tests with the harness's fakes,** run by `pnpm test` (taken
  over from spec 246 AC-10, for what this spec builds; amending spec 294
  AC-7's last place in the suite):
  - `build.sh`'s refusal of each bad `PANELATOR_EXTRA_CA_FILE` of AC-1,
    before any build, including a leaf certificate with `basicConstraints`
    CA false and misleading `CA:TRUE` text in its subject. Tests exercise
    the real script in the temporary-checkout fixture of spec 326, keeping
    its existing assertions. In both modes they cover extra CA set, changed,
    empty and unset on successive invocations with stale generated
    sdkconfigs seeded, checking that the current CA settings alone reach
    the container boundary;
  - the rig CA: a key that exists is never made again, a missing key and
    another key each fail naming the command, and the server certificate
    verifies against the CA for the address `host` and for no other. A test
    uses real certificate generation under umask 0022 and checks the mode
    of every file in the per-run directory, auxiliary serial files included,
    as well as removal after passing and failing outcomes;
  - the text reader on frames drawn from the font: every Crockford symbol and
    the hyphen, a wrong glyph, a lit pixel outside the text;
  - the backend runner: the arguments of both processes, with the manifests
    and without the password; its wait; a container an interrupted run left,
    including failed removal before any new container exists and publication
    of that stale container's ID; its clean-up when Postgres does not start,
    when `listening` never comes and after a pass; the token and the lines
    it gives;
  - the scene writer against the cases of spec 242's vectors, and for the
    clock screen at a dump's time;
  - the `POST` against a local server: the fields, the bound address, a page
    with the form again, a timeout;
  - `provision-claim-push`: its pass, each failing step of AC-6 with its
    message, each skip, and the clean-up and the write-back after every
    outcome. Regressions specifically cover:
    - separate timings for every entered step, including `scan` and
      `redirect`, on a pass and when either is the failing step;
    - a page answered 500 or with no form: only `GET /` is sent, with no
      redirect step entered, while `portal-join` retains its existing two
      requests; these request-sequence tests use a local server;
    - both orders of the two code lines after authentication pass; code
      lines only before the matching authentication do not pass;
    - both orders of the application/setup lines pass with a status after
      both; a qualifying status only before one of them does not pass;
    - a password, claim code or driver disclosure of the rig's SSID queued
      while the reference host runs is drained and fails `secret`, with
      no disclosure in any published output;
    - a board line queued during an API request that then fails appears
      sanitized in the failure's evidence before write-back; a failed drain
      still allows every clean-up action;
    - clean-up-only failure and write-back failure after a pass retain
      `cleanup`, the name, every entered step's timing, both sets of last
      lines and the completed frame comparison's metadata; write-back
      failure after an earlier failed step appends without replacing it;
    - a console long enough to cut out `hold`'s lines still leaves those
      selected lines, the other step evidence and the frame metadata in
      the published test message, within the existing result/output limits;
      late secret registration also scrubs the selected lines.
    `portal-join`'s tests pass with its assertions unchanged but for its
    place;
  - the options of AC-5 (all, none, some), and the workflow's facts of AC-5;
  - the filler's rate (AC-14): the firmware's host tests (run by
    `firmware/scripts/check-host.sh`, not by `pnpm test`), for each trust and
    the built rates 0, 5 and 100; and, in `pnpm test`, a static test that the
    firmware's sources read `CONFIG_PANELATOR_RELAY_UP_RATE` in one place, in
    `relay.c`, and that the value read there is used only as the argument of
    AC-14's function. The assertions that the workflow sets the
    rate to 5 and that `board.json` expects 5 stay as they are.

  A test fails if any published text of a run, passing or failing (the check
  run's text, `hil-result.json`, the console log it carries), holds a dump's
  data, the portal's password, the claim code, a login link or its token, the
  session cookie's value, the database password, the rig file's `psk` or a
  MAC address. The suite's order is as before with `provision-claim-push`
  after `portal-join`, last.

- AC-12. **The first full run, written up** (spec 246 AC-11). The
  implementation PR's `hil` run on its final head passes with
  `provision-claim-push` passing (not skipped) and every earlier test as
  before. The PR adds `dev-logs/<date>-hil-provision-claim-push.md`, `<date>`
  the run's: the id and head of one such passing run of the pull request; the
  time of each step; the board's lines of each step quoted; the frame
  compared (its size, `unix_ms`, `offset_s` and `sha256`); that the rig has
  no panel, so the frame is the composed one; and every defect a run of the
  pull request found, with its finding. It holds no password, code, link,
  token or address. Who writes it up, and from which run, is as spec 294 AC-9
  has it: no stage waits for the checks of its own push; a stage run on the
  pull request that finds a passing run of its starting head or an earlier
  head writes it up; one that finds none says so in the dev-log and in its
  result; and a review of a head whose dev-log names no such run reports that
  under this criterion once that head's `hil` check has passed.

  An eligible run belongs to this implementation pull request, and the
  write-up names that PR number as well as the run ID and tested head. A
  run of a closed or different PR is historical evidence only, even when
  its commits were cherry-picked or its content is identical; it cannot
  replace this PR's proof. A successful `hil` conclusion alone does not
  establish that `provision-claim-push` ran: the selected run's test result
  must say `pass`, not `skip`. The write-up uses AC-6's retained step
  evidence, including both hold/reset lines, rather than inventing lines
  absent from a cut console tail. It quotes the selected board evidence for
  every step that produces it and says which steps produce none. If no
  eligible run with the required evidence exists, it records the omission,
  which remains unmet, rather than treating history as a pass. Before
  publishing, the writer withholds every address, including loopback and
  the portal's literal address; a listener can be called loopback without
  its numeric address. These are evidence-selection and publication rules,
  not permission to relax the passing run or to wait for one's own push.

- AC-13. **Documents** (spec 246 AC-12). `tools/README.md` gains the rig CA
  and its command, the new options of `cli.ts run`, the backend runner, the
  test with its steps, how to read its message, and where the two frames are
  kept; and it no longer calls `portal-join` the suite's last test.
  `firmware/README.md` gains `PANELATOR_EXTRA_CA_FILE` beside the other
  variables of `build.sh`, with what a test image then trusts. Where either
  file describes the filler or the rig's rate of 5, it gains AC-14's rule:
  sent only to a backend verified against a written `ca`, and `up_rate` in
  the net line is the rate in force.

**The filler goes to the stub only**

- AC-14. **No filler on a connection trusted by the bundle** (amending spec
  182 AC-3 and AC-7 and spec 224 AC-5) *(agent's call)*. The rate in force is
  a portable function of the configuration's trust and the built
  `PANELATOR_RELAY_UP_RATE`: the built rate given `trust=ca`, 0 given
  `trust=bundle`. The relay task takes it from the configuration it last
  loaded, so a configuration the portal has just saved counts without a
  restart. Then:
  - given `trust=bundle`, whatever rate was built, the board sends no filler
    on any connection: after the hello it sends only messages and control
    frames, `tx`, `tx_bytes` and `tx_skipped` do not rise, and its wait for
    incoming data is the one a built rate of 0 gives;
  - given `trust=ca`, the filler is what spec 182 AC-7 and spec 224 AC-5 say,
    at the built rate;
  - the net line's `up_rate` is the rate in force.

  The `hil` workflow still builds with `PANELATOR_RELAY_UP_RATE=5` and
  `board.json`'s `relay.up_rate` is still 5 (spec 224 AC-18 (b), unchanged).
  The harness's network configuration always holds the stub's `ca`, so every
  earlier test that has a stub as its peer keeps its load and its limits. An
  image built with rate 0, the default, behaves as before under either trust.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each matched
by a glob of agents/sensitive-paths.txt):

- `tools/hil/`: the rig CA's module and `tools/hil/rig-ca.pem` (new); the
  text reader, the backend runner, the scene writer and PNG reading and
  writing (new modules under `tools/hil/src/`, including
  `tools/hil/src/rig-ca.ts` and `tools/hil/src/backend-runner.ts`); the `POST`
  and separately observable scan, join, page and redirect boundaries, with
  stop-on-page-failure for the new test only (`tools/hil/src/portal.ts`);
  the new test
  `tools/hil/src/suite/provision-claim-push.ts` and its place in
  `tools/hil/src/suite/index.ts`; the steps shared with it
  (`tools/hil/src/suite/portal-join.ts`,
  `tools/hil/src/suite/portal-screen.ts`); `tools/hil/src/cli.ts`,
  `tools/hil/src/run.ts`, `tools/hil/src/board.ts` and
  `tools/hil/src/config.ts` (the options, the new entries and what a test
  reaches); `tools/hil/board.json`; `tools/hil/package.json` (the `rig-ca`
  script; no new dependency); and every unit test, helper and fixture under
  `tools/hil/test/`.
- The existing tests whose assertions change: `tools/hil/test/workflows.test.ts`
  (it asserts that the workflow names no CA file, and gains AC-5's facts and
  AC-1's refusals); `tools/hil/test/firmware-build.test.ts` (AC-1 and AC-11's
  real-script CA validation and successive-build cases, preserving spec
  326's assertions); `tools/hil/test/portal-requests.test.ts` (AC-6 and
  AC-11's request boundaries and new-test short circuit, preserving the
  existing two-request behaviour); `tools/hil/test/panel-suite.test.ts`
  (the suite's names);
  `tools/hil/test/run.test.ts` (a run's outcomes);
  `tools/hil/test/runtime-suite.test.ts` (the count of skips without a relay
  rig); `tools/hil/test/network.test.ts`, `tools/hil/test/screens.test.ts`,
  `tools/hil/test/provisioning.test.ts`, `tools/hil/test/time.test.ts`,
  `tools/hil/test/portal.test.ts` and `tools/hil/test/portal-join.test.ts`
  (each test's place counted from the suite's end; `portal-join` also keeps
  its existing request behaviour under the shared helpers);
  `tools/hil/test/portal-publication.test.ts` (AC-11's list of what no
  published text holds, late disclosures and retained step evidence under
  console truncation); `tools/hil/test/cli.test.ts` (the options);
  `tools/hil/test/firmware-net.test.ts` (it gains AC-11's static test of the
  filler's rate);
  and `tools/hil/test/fakes.ts` (the board's lines of the new test).
- New tests: `tools/hil/test/provision-claim-push.test.ts` (AC-6, AC-8,
  AC-9 and AC-11's ordering, timing, drain and failure-report regressions);
  `tools/hil/test/backend-runner.test.ts` (AC-4 and AC-11's lifecycle and
  stale-container failure); `tools/hil/test/rig-ca.test.ts` (AC-2 and AC-11's
  certificate files and permissions); other new helper tests under
  `tools/hil/test/` for the text reader and scene/frame comparison.
- `.github/workflows/hil.yml`: AC-5.
- `firmware/main/relay.c`: AC-14, the rate in force in place of the built one
  in the session's loop and in the net line; nothing else of it changes.
- `firmware/components/panelator_core/pc_net.c` and
  `firmware/components/panelator_core/include/pc_net.h`: AC-14's function,
  beside the one that gives the trust.

Other files:

- `firmware/test/host/test_provisioning.c`: AC-14's host tests, beside those
  of the trust. No assertion of the host tests becomes false: they give the
  net line's formatter its rate.
- `firmware/main/Kconfig.projbuild`: a help text for
  PANELATOR_RELAY_UP_RATE with AC-14's rule; its default and range stay.
- `firmware/scripts/build.sh` (AC-1); `firmware/README.md`,
  `tools/README.md` (AC-13); a new dev-log under `dev-logs/` (AC-12).
- `specs/182-firmware-relay-client/spec.md`,
  `specs/224-firmware-screen-config/spec.md`,
  `specs/235-firmware-provisioning/spec.md`,
  `specs/280-hil-portal-screen/spec.md` and
  `specs/294-portal-accepts-a-client/spec.md`: the marks only, in this spec's
  PR.

Commands, outbound calls and listeners (security review's list):

- Commands the harness runs that it does not run today, each through an
  argument array and never a shell string: `openssl` (the CA's key and
  certificate, the server's, and reading a public key); `docker` for Postgres
  (run, the readiness check, the mapped port, the list of labelled
  containers, removal); `panelator-backend serve`; `panelator-test-host run`.
  No password, token or key is an element of any of them.
- Outbound connections that are new: the one `POST` of AC-7, from the portal
  interface to the board's own access point. It carries the rig's WiFi
  passphrase over the access point's WPA2 link, as a person's phone does, and
  is sent only after the join with the password read from that board's frame.
  The API requests stay on the laptop. Docker pulls the Postgres image when
  the host does not have it.
- Listeners: for the length of the test, the backend on the rig file's
  `host` and `port`, over TLS, where the relay stub listens today; Postgres
  on a loopback port. Anyone on the rig's network could ask the backend for a
  login link, which is only written to the harness's memory; its data goes
  with the container.
- Keys: the CA's key stays on the runner's host and is read by `openssl`
  only. The test image and the last-good image of the rig trust that CA; no
  release is built with the variable.

No file under backend/, web/, widgets/, sdk/ or schemas/ changes. In
firmware/ only the files named above do: the build script, the README, and
for AC-14 the relay client, the portable function with its header and host
test, and the option's help text. Any other change of firmware source is a
defect elsewhere and falls under AC-10.

## 5. Design notes *(agent's calls)*

- **A test of its own after `portal-join`, with its own reset.** Going on
  inside `portal-join` would put milestone 3's whole proof and the join in one
  result. Apart, a failed claim leaves the join's evidence standing, and each
  test starts from a board written back by the one before, as spec 294 chose
  for `portal-join`. The second hold and boot cost under a minute.
- **The manifests.** `panelator-backend serve` without `--manifests` has an
  empty catalogue and refuses a screen with any widget (spec 217 AC-15; the
  Docker image sets the variable, the bare binary does not). Spec 246 and its
  builds did not give it and never ran far enough to show it. The board job
  has the commit checked out, so the directory is at hand.
- **The connected page, not only 200.** The firmware answers a refused
  submission 200 with the form and a message, so the status alone would pass
  a join that failed and leave the next step to say so.
- **The submission moves the access point's channel.** The board has one
  radio: when its station joins the rig's network on channel 4 the access
  point moves there from channel 1 and announces it, and a client that
  follows the announcement keeps its connection (ESP-IDF's WiFi guide, "Home
  Channel"). The laptop is joined at that moment, waiting for the answer, as
  a person's phone is. No run has been there yet. So AC-7's failure says
  which of the two happened, a client that was lost or a board that did not
  answer, and the defect, if there is one, is spec 235's.
- **The backend first, then the board.** Starting a container is the one step
  that depends on the laptop's disk: in `hil` run 50171268628 four docker
  commands got no container in 60 seconds each, while the kernel reported
  dockerd waiting over 130 seconds for writeback. A host that cannot start
  Postgres is then known before the board is wiped, and the failure's step
  says `backend`. `backend` is 120 seconds for the same reason. Until the
  hold, the board is still set up for the stub, with the stub's CA, so its
  attempts to connect to the backend end at the certificate.
- **The rig's CA in the test image's bundle.** A board set up through the
  portal trusts only the bundle (spec 235 AC-8 erases `ca`). The laptop's
  backend has no public certificate, and getting one needs a domain and an
  outside party. With the rig's CA added, the board takes the product's path
  (`trust=bundle`, the host checked against the certificate's names), and
  only the test image trusts it.
- **The filler stops where the trust is the bundle.** The test image is built
  with a filler rate of 5 (spec 224 AC-18), so 200 ms after its hello the
  board would send the backend a CBOR byte string. The backend refuses it as
  `shape` and closes with 1007, and the claim code is void, while a dump of
  the code's screen alone takes about 2.8 seconds at the console's 115200
  baud. The claim could never succeed. The trust is what tells the two peers
  apart without a new setting: the harness writes the stub's `ca`, and the
  portal's save erases it. Set aside: a rate of 0 for the whole image, which
  takes away the load the stub's tests and `spike-load` judge under; a second
  image flashed for this test, which costs a build and a flash and proves a
  different image from the one the other tests ran; and a backend that
  ignores such frames, which changes the product's protocol for the sake of
  the test equipment. An image someone builds with a rate above 0 and points
  at a backend by a written `ca` still has its connection closed, as today.
- **The certificate's day.** The board has no clock on its first connection
  and checks no dates (spec 247 AC-9); the backend then sends it the laptop's
  time, so a reconnection checks a certificate that the same clock dated
  minutes before.
- **The reference host at the board's time.** No committed golden frame can
  match a clock that shows now. The clock redraws its whole layer from the
  time it is given (spec 216), and the dump's header carries the time the
  widget last had (spec 280 AC-2), so the host's tick 0 at that time is the
  frame the board must show, whichever second the dump fell in.
- **The job's time limit stays at 20 minutes.** The board job takes 12 to 13
  minutes today (12 min 40 s on `main` at `addc613a`), and this test adds two
  to three. It stops at its first failed step, whose wait is at most 120
  seconds.
- **A mistake in options is refused.** A workflow that passed two of the
  three would otherwise skip the proof quietly.
- **Revision after the attempted builds.** The regressions in AC-11 make
  the earlier review failures explicit without changing the product or
  weakening the proof. Shared helpers must expose actual step boundaries,
  not label a group of operations after it has finished. The two tasks'
  code-screen lines have no order relative to each other; both follow the
  matching authentication. Buffered serial evidence must be read before
  checking secrets or reporting an error, and restoration errors must not
  replace the evidence explaining the run. Selected, redacted step lines in
  the test message keep the first full run writable after console truncation
  without publishing frames or adding a schema. Historical PR runs cannot
  settle the new PR's criterion. Porting the old diff must also preserve
  the independent sdkconfig fix now on main (spec 326); restoring an old
  build script would reintroduce that defect.

## 6. Verification

- CI's required `test` check runs AC-11's unit tests, including the real
  build-script fixture and the ordering, short-circuit, timing, late-evidence,
  permissions and clean-up regressions. The firmware's host tests, AC-14's
  among them, pass in CI's job `firmware-host`, which the required `test`
  check needs. The implementation stage runs the repository-prescribed local
  tests and reports their output; review reads that report as a claim.
- CI's `hil` workflow builds the image with `tools/hil/rig-ca.pem` and runs
  the suite. AC-7 (b)'s `up_rate=0` and AC-9's `tx=0` judge the backend
  connection; the earlier relay tests and `spike-load`, which require `tx`
  to rise at 5 a second, judge the stub connection. No review-stage command
  or manual board access is required.
- The build-script unit tests cover refusal before any build, actual
  basicConstraints validation and both modes' successive CA settings while
  retaining spec 326's fresh-sdkconfig assertions. The workflow build and
  board's connection with `trust=bundle` check the custom bundle in use;
  unset and empty settings retain the existing default configuration path.
- The implementation or a later fix stage selects an eligible passing run
  already available at that stage's start and writes AC-12's dev-log; it
  does not wait for its own push. Review reads the dev-log and the retained
  evidence supplied in the PR description, checking the same-PR run/head,
  non-skipped result, every step's timing and selected lines (hold/reset
  included), frame metadata and redaction. Required check conclusions still
  must include a passing `hil` on the implementation PR's final head. Once
  that check has passed, absent eligible evidence is an AC-12 finding, not
  a waived proof or an instruction for review to run a command.
- Nothing is checked by eye: the rig has no panel.

## 7. Open decisions

None.
