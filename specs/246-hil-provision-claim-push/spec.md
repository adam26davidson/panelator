# 246. End-to-end on the rig: provision, claim, push a screen, see the frame

Status: written 2026-12-13 for issue #446, the planned child
`hil-provision-claim-push` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended two units of
[235-firmware-provisioning](../235-firmware-provisioning/spec.md): AC-6 and
AC-14 (both by AC-3 here). Spec 235 is built (issue #444 closed), so the mark is plain and
this spec's build carries it out. The rig's portal interface is the
maintainer's answer to question #7672166739 (AC-6).
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "In milestone 2 the
rig's relay peer is the stub", which leaves milestone 3's peer to this
child, "Credentials, the board and outside parties") and its planned child
`hil-provision-claim-push`;
[product spec](../../docs/product-spec.md) sections 4 and 4.1 (identity,
the captive portal, the claim code), 5.1 (login, ownership), 12
(milestone 3) and 13 (end-to-end "provision, claim, push a screen, see the
frame" on the rig, the maintainer's laptop);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal) and
R7.Q7 (provisioning UX);
[spec 235](../235-firmware-provisioning/spec.md) (the portal, the setup
screens, trust by the CA bundle, the button hold, the six provisioning
tests); [spec 232](../232-board-identity-and-claiming/spec.md) (the
challenge, the claim, `ClaimRequest`);
[spec 231](../231-backend-accounts-and-login/spec.md) (local mail mode, the
email login); [spec 217](../217-backend-screen-store-and-relay/spec.md) (the
backend's `serve` options, TLS, the screen API and apply);
[spec 241](../241-web-login-and-boards/spec.md) (the web app's claim, which
calls the same endpoint); [spec 242](../242-screen-scene-shared-vectors/spec.md)
(the screen-to-scene vectors); [spec 182](../182-firmware-relay-client/spec.md)
(the rig's network file, the per-run TLS material);
[spec 224](../224-firmware-screen-config/spec.md) section 2 (the frame
read-back left to this child).

## 1. Goal

Milestone 3 ends with one test on the rig that does what a person does, with
no step skipped: the board starts from a factory reset; the harness reads the
QR code off the panel, joins the board's access point, submits the portal's
form with the rig's WiFi and the address of a backend running on the laptop;
the board joins and connects; the harness reads the claim code off the
panel, signs in to a test account and claims the board with it; it pushes
and applies a screen with the clock; and the frame the board shows is the
frame the reference host gives for the same screen and the same time. The
first full run is written up in `dev-logs/`.

The test changes no product behaviour. What it adds is test equipment: the
harness's portal driver, backend runner and frame reader, and a frame dump
that only a test image carries. A defect the test finds in another child's
work is a finding for that child, not a fix here.

## 2. Out of scope

- **Fixing what the test finds** in the firmware, the backend or the web
  app: findings, with the run's lines.
- **Driving the web app's pages.** The test claims and pushes through the
  backend's API, which the web app calls (spec 241); the web app's own tests
  cover its pages, and the laptop does not install a browser (the workflow
  installs the harness's dependencies only).
- **A publicly trusted certificate for the rig's backend** (a domain, an
  ACME account): the test image trusts the rig's own CA in addition to the
  common bundle (AC-2).
- **The board's real time of day** (`firmware-board-time`): the frame check
  uses whatever time the board gave the widget (AC-9), so it holds before and
  after that child.
- **Running the test on every backend change.** The workflow's paths are
  unchanged; the scheduled run every six hours runs the test against `main`.
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  `agents/`, the sensitive-path list or the review criteria.

## 3. Acceptance criteria

Terms. *The rig file* is the network file of spec 182 AC-17
(`$PANELATOR_HIL_NET`), with `ssid`, `psk`, `host` and `port`. *The test
image* is the image the `hil` workflow builds. *A frame dump* is AC-3's.
*The board's panel* is spec 235's.

**Test equipment in the image**

- AC-1. **Test options of `build.sh`.** `firmware/scripts/build.sh` reads
  two more variables, as it reads `PANELATOR_RELAY_UP_RATE`, and refuses a
  bad value before the build, naming it:
  - `PANELATOR_EXTRA_CA_FILE`: a path to one PEM certificate (a CA:
    `basicConstraints` CA true) of at most 2048 bytes; given it, the image's
    certificate bundle holds ESP-IDF's common list and that certificate
    (ESP-IDF's custom bundle option); unset, the bundle is the common list
    alone, as spec 235 AC-15 has it;
  - `PANELATOR_FRAME_DUMP`: `1` turns on the Kconfig option of AC-3;
    unset or `0` leaves it off; any other value is refused.

  The default build (both unset) gives an image whose bytes do not depend on
  this spec: the sdkconfig it builds with differs from the one before this
  spec only by the line `# CONFIG_PANELATOR_FRAME_DUMP is not set`, and the
  generated `sdkconfig.h` is unchanged, since a bool that is off defines nothing.

- AC-2. **The rig's CA.** `tools/hil/rig-ca.pem` is the public certificate of
  a CA kept on the runner's host: `pnpm -F @panelator/hil run rig-ca` creates,
  when it is absent, `~/.config/panelator-hil/rig-ca/ca.key` (a P-256 key,
  mode 0600, in a directory of mode 0700) and `ca.pem` (self-signed, CA true,
  `keyCertSign`, ten years), and prints `ca.pem`; it never prints or copies
  the key. The `hil` workflow's build job passes
  `PANELATOR_EXTRA_CA_FILE=tools/hil/rig-ca.pem` and `PANELATOR_FRAME_DUMP=1`.
  At the start of the test of AC-5 the harness checks that the key's public
  point is the committed certificate's; else the test fails naming the
  command. Each run the harness issues the backend's server certificate from
  that CA (P-256, `subjectAltName` the IP address `host`, valid for one day),
  in the run's temporary directory, mode 0600.

- AC-3. **The frame dump** (amending spec 235 AC-14). With the Kconfig option
  `PANELATOR_FRAME_DUMP` (default off), a task on core 0 reads lines from the
  console. Given the line `panelator dump-frame`, then the render task copies
  the next frame it presents into a buffer in PSRAM (a copy only; it makes no
  other call and waits for nothing), and the core-0 task prints:

  ```
  panelator frame-dump id=<n> width=<w> height=<h> unix_ms=<ms> offset_s=<s> setup=<none|portal|code|claimed|reset> sha256=<64 hex> parts=<k>
  panelator frame-dump id=<n> part=<i> data=<base64>
  ```

  `width` and `height` are the board's panel; the data is the frame's raw
  bytes (RGB, rows top to bottom, as the conformance suite hashes them) in
  standard base64, at most 192 characters to a part, parts numbered from 1;
  `unix_ms` and `offset_s` are what the platform gave the widgets for that
  frame (spec 128's clock; 0 and 0 under a setup screen); `id` counts dumps
  from 1 each boot. A request while a dump is printing is answered with
  `panelator frame-dump state=busy`, a buffer that cannot be had with
  `state=no-memory`; any other console line is ignored. Without the option
  the image reads no console input and prints no such line. A dump may show
  the portal's password, the claim code and the board's name, as the panel
  does: the exception to spec 235 AC-14's rule for an image built with the
  option. The content rate holds by spec 182 AC-14's rule in every status
  window that holds no dump.

**The harness**

- AC-4. **What the harness gains.**
  - (a) The serial reader writes a line to the board on request, beside its
    reading and the button hold of spec 235 AC-19.
  - (b) A frame reader: it asks for a dump, reassembles the parts, checks the
    length (`width × height × 3`) and the `sha256`, and returns the frame
    and its header; a missing part, a bad hash or no dump within
    `frame_dump` seconds is an error naming which. Dump lines are kept out
    of every published output (the check run's text, `hil-result.json` and
    the console log it carries) and out of every failure message: they are
    replaced by `panelator frame-dump id=<n> (withheld)`.
  - (c) A text reader for the setup screens: given a frame and a text length,
    it reads the text spec 235 AC-11 draws centred in Spleen 8x16 by
    matching each cell against the glyphs of
    `sdk/conformance/fonts/spleen-8x16.bdf`, and fails unless every cell
    matches exactly one glyph and every pixel outside the text is unlit.
  - (d) A QR reader: it decodes the QR code of a `portal` frame (a decoder
    from npm, pinned in `tools/hil/package.json`).
  - (e) A portal driver: it joins the board's access point on the rig's
    portal interface (AC-6), makes the HTTP requests of AC-7 to
    `192.168.4.1` through that interface only, and always leaves the access
    point and removes what it created, whatever the outcome.
  - (f) A backend runner: it starts Postgres in Docker from the image
    `backend/compose.yaml` names, on a free port of `127.0.0.1`, with a
    random password and its data in a `tmpfs`; then `panelator-backend serve`
    with `--database-url` to it, `--listen <host>:<port>` (the rig file's),
    the certificate of AC-2, `--public-url https://<host>:<port>` and no
    SMTP URL (local mail mode, spec 231 AC-6); it waits for the
    `listening` event, keeps the backend's stderr, and on every outcome
    stops the backend and removes the container. The database password and
    the login link appear in no published output.
  - (g) `node tools/hil/src/cli.ts run` gains `--backend <path>`,
    `--test-host <path>` and `--modules <dir>`; the workflow's build job
    builds `panelator-backend` (release, `SQLX_OFFLINE=true`) and
    `panelator-test-host`, and uploads them with `target/widgets/clock.wasm`
    as one artifact, which the board job downloads and passes. Given none
    of them, the test of AC-5 is skipped with a message.
  - (h) `tools/hil/board.json` gains the timeouts `frame_dump`, `portal`,
    `backend` and `claim`, the test account's address (`hil@example.com`),
    the board's name for the claim (`HIL board`) and the rig's portal
    interface, `portal_if`, `wlan1` (AC-6).

**The test**

- AC-5. **`provision-claim-push`, after spec 235's six tests.** It starts
  from `reset-button` and is skipped with a message when that test did not
  pass, when the run has no relay rig, or when NetworkManager lists no WiFi
  device named `portal_if` (AC-6). It fails with the step that failed, the board's lines of
  the test (dump lines withheld) and the backend's log lines that hold
  neither a token nor an address, and otherwise passes once AC-6 to AC-9
  hold, in that order. At its end, whatever the outcome, the harness writes
  the network configuration image as spec 235 AC-19 (b) does, so the board
  ends the run provisioned for the next.

- AC-6. **From a factory reset to the portal.** The harness holds BOOT for
  `hold_long_s` (spec 235 AC-13); the board prints `reset source=button
  nvs=ok storage=ok`, then a boot with `identity state=created`, `screen
  source=boot state=none`, `net config=missing` and `portal state=up
  ssid=<name>`. A frame dump then has `setup=portal`; its QR code decodes to
  `WIFI:T:WPA;S:<name>;P:<p>;;` with `<name>` the printed one and `<p>` 8
  symbols of the Crockford alphabet.

  *The rig's portal interface.* The runner's laptop has a second WiFi
  interface for this test, a USB adapter named `wlan1`, beside `wlan0`, which
  carries the rig network, the scheduler and the runners: "A done: wlan1"
  (maintainer answer, question #7672166739), option A being a USB WiFi
  adapter kept only for the test. `board.json`'s `portal_if` names it. The
  harness never touches another interface. Given `portal_if` holds an active
  connection when the test starts, the test fails naming it, and the harness
  disconnects nothing it did not create. It joins `<name>` with `<p>` on
  `portal_if` only, through `nmcli`, with a connection of its own bound to
  that interface (`connection.interface-name`), not autoconnecting, setting
  no default route (`ipv4.never-default`), no DNS (`ipv4.ignore-auto-dns`)
  and no IPv6; it gives the password through a password file of mode 0600,
  never on a command line; and it deletes the connection and the file when
  it leaves, whatever the outcome. The harness refuses a rig whose `host`
  lies in `192.168.4.0/24`.

- AC-7. **The portal.** Through the portal interface:
  - `GET http://192.168.4.1/` answers 200 with a page holding a form with
    `ssid`, `pass` and `backend`; with the test image's empty default
    backend, `backend` is required and outside `<details>` (spec 235 AC-7);
  - `GET http://192.168.4.1/generate_204` answers 302 to
    `http://192.168.4.1/`;
  - `POST /` with `ssid` and `pass` the rig file's and `backend`
    `https://<host>:<port>` answers 200 with the connected page; the board
    prints `portal state=done` and a net line `config=ok` ending
    `trust=bundle`, and the access point goes away (the harness leaves it).

- AC-8. **The claim.** The board connects to the backend: it prints `auth
  key=<k>`, with `<k>` the key of AC-6's boot, then `claim state=code` and
  `setup screen=code`, within `backend` seconds of `portal state=done`. A
  frame dump has `setup=code`; the text reader reads `XXXX-XXXX` from it, and
  the dumped frame is the frame the harness draws for that text by spec 235
  AC-11 (white Spleen 8x16, centred, on black). The harness asks for a login
  link for the test account (`POST /api/v0/auth/email`), reads the link from
  the backend's log, signs in with it (`POST /api/v0/auth/email/verify`), and
  claims with `ClaimRequest { code, name }`; the answer is the claimed board.
  The board prints `claim state=claimed` and `setup screen=claimed`, and
  `GET /api/v0/boards` holds one board with that name.

- AC-9. **The screen and its frame.** The harness creates a screen on the
  board with the placements of `tools/hil/screens/clock.json` and the
  board's panel (`POST /api/v0/boards/{board}/screens`), and applies it with
  its revision; the board prints `screen source=push state=applied` and
  `setup screen=none`, and a status line says `setup=none` and
  `screen=config`. Two seconds later a frame dump has `setup=none`. The
  harness writes the scene the screen maps to (the mapping of spec 242's
  vectors, which a unit test checks against the vectors' cases), with the
  board's panel, `start_unix_ms` and `utc_offset_s` the dump's `unix_ms`
  and `offset_s`, and the one tick 0, and runs `panelator-test-host run` on
  it with the clock module; the dumped frame equals that tick's frame byte
  for byte. On a difference the failure names the first differing pixel
  with both colours, and the harness keeps both frames as PNG in the run's
  directory (not published).

**Tests and the write-up**

- AC-10. **Unit tests with the harness's fakes,** run by `pnpm test`: the
  dump's reassembly and each of its errors; the text reader on frames drawn
  from the font (every Crockford symbol, a wrong glyph, a lit pixel outside);
  the QR reader on a committed `portal` frame; the portal driver's commands
  and its clean-up after each failing step; the backend runner's arguments,
  its wait and its clean-up; the scene written for the clock screen; and
  `provision-claim-push`'s pass, each failure message and each skip. A test
  fails if any published text of a failing run holds a dump's data, the
  portal's password, a login link or the database password.

- AC-11. **The first full run, written up.** The implementation PR's `hil`
  run passes with `provision-claim-push` passing, and the PR adds
  `dev-logs/<date>-hil-provision-claim-push.md`: the run's id, the time of
  each step, the lines quoted (no password, code, link or address), the
  frame compared, and every defect the run found with the finding filed for
  it. A step that cannot pass because of another child's defect is reported
  as a finding with its lines; the PR does not change that child's code.

- AC-12. **Documents.** `tools/README.md` gains the rig's portal interface
  (the adapter, `portal_if` in `board.json`, what the harness does with it),
  the rig CA and its command, the
  new options of `cli.ts run`, and the test; `firmware/README.md` the two
  build variables and the frame dump.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each matched
by a glob of `agents/sensitive-paths.txt`):

- `tools/hil/`: the serial reader's write, the frame reader, the text and QR
  readers, the portal driver, the backend runner, the rig CA command and
  `tools/hil/rig-ca.pem`, the test in `tools/hil/src/suite/`,
  `tools/hil/src/cli.ts`, `tools/hil/board.json`, `tools/hil/package.json`
  (the QR decoder), and every unit test and fixture under `tools/hil/test/`.
- `.github/workflows/hil.yml`: the build job's two variables, the backend,
  test host and module artifact, and the board job's new arguments.

Other files:

- `firmware/main/Kconfig.projbuild` (`PANELATOR_FRAME_DUMP`),
  `firmware/main/frame_dump.c` and `firmware/main/frame_dump.h` (new: the
  console reader and the printing task), `firmware/main/render.c` and
  `firmware/main/render.h` (the copy), `firmware/main/CMakeLists.txt`,
  `firmware/main/tasks.c` and `firmware/main/tasks.h` (the task's entry),
  `firmware/main/wasm/pn_platform.c` and `firmware/main/wasm/pn_platform.h`
  (remembering the last time and offset given to a widget, for the dump's
  `unix_ms` and `offset_s`);
  the dump lines' formatter in `firmware/components/panelator_core/pc_lines.c`
  and `firmware/components/panelator_core/include/pc_lines.h`, with its host
  test in `firmware/test/host/test_panelator_core.c`.
- `firmware/scripts/build.sh`; `firmware/README.md`.
- `pnpm-lock.yaml` (the QR decoder).
- `dev-logs/<date>-hil-provision-claim-push.md` (new), `tools/README.md`.
- `specs/235-firmware-provisioning/spec.md`: the mark only, in this spec's
  PR.

No file under backend/, web/ or firmware/main/provisioning/ changes, nor
firmware/main/net.c or firmware/main/relay.c.

## 5. Design notes *(agent's calls)*

- **The backend runs on the laptop, from the commit under test.** The build
  job already builds the stub on GitHub's runner; it builds the backend and
  the test host the same way, so the laptop needs nothing but Docker for
  Postgres, which the harness already uses for ESP-IDF.
- **The rig's CA in the test image's bundle.** A board set up through the
  portal trusts only the bundle (spec 235 AC-8 erases `ca`). The laptop's
  backend has no public certificate, and getting one needs a domain and an
  ACME account, which is an outside party. A CA of the rig's own added to
  the test image's bundle keeps the board's path the product's (`trust=bundle`,
  the host checked against the certificate's names) while only the test
  image trusts it. Its key stays on the runner's host, as the rig file does;
  only its public certificate is committed.
- **The frame dump is requested and test-only.** The password and the code
  are on the panel only (spec 235 AC-14), so the harness must read the
  panel, as a person does. A dump on request prints nothing in the other
  tests; the render task only copies the frame, so it keeps its rate; and
  the default image does not have it at all.
- **The golden frame is the reference host's at the board's time.** The
  board's clock is spec 128's (or `firmware-board-time`'s once built), not a
  scene's fixed start, so no committed golden frame matches it. The clock
  redraws its whole layer from the time it is given (spec 216), so the test
  host's tick 0 at the dumped `unix_ms` is the frame the board must show.
- **The portal interface is named in `board.json`.** The adapter is rig
  equipment, like the serial ports `board.json` already names, and holds no
  secret, so the rig file (the WiFi passphrase) stays as spec 182 made it.
  Refusing to use an interface that is already connected keeps the harness
  from taking the laptop's own network down by mistake.
- **The API, not the web pages.** The claim and the push go through the
  endpoints the web app calls; the laptop's workflow keeps to the harness's
  own dependencies.

## 6. Verification

- `pnpm test` passes, with the unit tests of AC-10.
- `firmware/scripts/check-host.sh` passes, with the dump line's formatter
  tested.
- `firmware/scripts/build.sh` with neither variable builds an sdkconfig that
  differs from the one before this spec only by the line `#
  CONFIG_PANELATOR_FRAME_DUMP is not set`; with both it builds an image whose bundle holds the
  rig CA; `PANELATOR_FRAME_DUMP=2` and an `PANELATOR_EXTRA_CA_FILE` that is
  not a CA certificate are refused.
- The `hil` check passes on the implementation PR with
  `provision-claim-push` passing, and the dev-log of AC-11 records that run.

## 7. Open decisions

None.
