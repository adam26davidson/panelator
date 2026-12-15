# 280. On the rig: from a factory reset to the portal's QR code read from a frame dump, with the join tried and its failure diagnosed over USB

Status: written 2026-12-15 for issue #1220, the planned child
`hil-portal-screen` of the v0 build design and part 1 of the split of
[spec 246](../246-hil-provision-claim-push/README.md); a spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). It marks as amended two units of
[235-firmware-provisioning](../235-firmware-provisioning/spec.md): AC-6 (by
AC-2 here) and AC-14 (by AC-2 and AC-3 here). Both marks named spec 246
AC-3, which has no `spec.md` any more; this spec's PR rewrites them. Spec
235 is built (issue #444 closed), so the marks are plain and this spec's
build carries them out. The rig has no panel (maintainer answer, question
#7724535721) and its portal interface is `wlan1` (maintainer answer,
question #7672166739), both recorded in the split's README section 2.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "Credentials, the
board and outside parties") and its planned child `hil-portal-screen`;
[the split of spec 246](../246-hil-provision-claim-push/README.md) sections
1, 2 and 4 (part 1);
[product spec](../../docs/product-spec.md) sections 4 and 4.1 (the captive
portal), 12 (milestone 3) and 13 (the end-to-end test on the rig);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal) and
R7.Q7 (provisioning UX);
[spec 235](../235-firmware-provisioning/spec.md) (the portal, its screen,
the button hold, the six provisioning tests);
[spec 182](../182-firmware-relay-client/spec.md) (the rig's network file,
AC-3's rule that no line names the network, AC-14's content rate).

## 1. Goal

The first of three steps to milestone 3's test on the rig. It lands what
already works and builds what tells the failing join's causes apart:

- a test image can print the frame the firmware composed (the frame dump),
  and the harness reads it over USB;
- the HIL test `portal-screen` goes from a factory reset to the portal's QR
  code, read from a frame dump, and passes on that;
- the test then tries once to join the board's access point from the rig's
  portal interface, reports the outcome in its message without failing on
  it, and, when the attempt fails, names which of the three causes of the
  split's README section 2 the run's evidence shows: (a) the adapter, (b)
  the test image's own memory, (c) the portal of `main`.

The text taken over from spec 246 is that of
`git show efd4c043:specs/246-hil-provision-claim-push/spec.md`, and the
code is the diff of pull request #1181 (`git fetch origin
refs/pull/1181/head`, commit `bda85b55`), reused where this spec keeps the
criterion. No product behaviour changes: everything this spec adds to the
firmware is compiled only into a test image.

**No panel.** The rig is a development board on USB only
(hardware/status.yaml). A frame dump is the frame the firmware composed,
not light from a panel; "the board's panel" below is the width and height
the firmware is built for (spec 235). Nothing here asks for a physical or
optical check.

## 2. Out of scope

- **Correcting the join.** Whatever the attempt shows is corrected by
  `portal-accepts-a-client`, which also makes the join and the portal's
  pages required. This spec changes no setting of the adapter beyond its
  own two connections, no `sdkconfig.defaults` value and nothing under
  firmware/main/provisioning/.
- **The rig's CA, the backend on the laptop, the text reader, the form's
  submission, the claim, the screen and the frame comparison:**
  `hil-claim-push-frame`. `PANELATOR_EXTRA_CA_FILE` is not added here.
- **A second image in the `hil` run.** The attempt is not repeated against
  an image without the frame dump: the harness cannot read the password
  from such an image. AC-10 states the test image's internal RAM instead.
- **Reading the laptop's system journal.** The harness reports what `nmcli`
  and the board's console say.
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  `agents/`, the sensitive-path list or the review criteria.

## 3. Acceptance criteria

Terms. *The rig file* is the network file of spec 182 AC-17
(`$PANELATOR_HIL_NET`), with `ssid`, `psk`, `host` and `port`. *The test
image* is the image the `hil` workflow builds. *The option* is the Kconfig
option `PANELATOR_FRAME_DUMP`. *A frame dump* is AC-2's. *The board's
panel* is spec 235's. *`portal_if`* is the rig's portal interface (AC-4 d).

**Test equipment in the image**

- AC-1. **The build variable.** `firmware/scripts/build.sh` reads
  `PANELATOR_FRAME_DUMP`, as it reads `PANELATOR_RELAY_UP_RATE`: `1` turns
  the option on; unset or `0` leaves it off; any other value is refused
  before the build, naming it. The default build (unset) gives an image
  whose bytes do not depend on this spec: the sdkconfig it builds with
  differs from the one before this spec only by the line
  `# CONFIG_PANELATOR_FRAME_DUMP is not set`, and the generated
  `sdkconfig.h` is unchanged, since a bool that is off defines nothing. The
  `hil` workflow's build job passes `PANELATOR_FRAME_DUMP=1`. The option
  turns on the frame dump (AC-2) and the portal diagnostic (AC-3), and
  nothing else *(agent's call: one option, so the test image is one
  thing and the default build's difference stays one line)*.

- AC-2. **The frame dump** (amending spec 235 AC-6 and AC-14). With the
  option (default off), a task on core 0 reads lines from the console.
  Given the line `panelator dump-frame`, then the render task copies the
  next frame it presents into a buffer in PSRAM (a copy and the read of the
  header's time, below; it makes no other call and waits for nothing), and
  the core-0 task prints:

  ```
  panelator frame-dump id=<n> width=<w> height=<h> unix_ms=<ms> offset_s=<s> setup=<none|portal|code|claimed|reset> sha256=<64 hex> parts=<k>
  panelator frame-dump id=<n> part=<i> data=<base64>
  ```

  `width` and `height` are the board's panel; the data is the frame's raw
  bytes (RGB, rows top to bottom, as the conformance suite hashes them) in
  standard base64, at most 192 characters to a part, parts numbered from 1;
  `unix_ms` and `offset_s` are the header's time, below; `id` counts dumps
  from 1 each boot. A request while a dump is printing is answered with
  `panelator frame-dump state=busy`, a buffer that cannot be had with
  `state=no-memory`; any other console line is ignored. Without the option
  the image reads no console input and prints no such line. A dump may show
  the portal's password, the claim code and the board's name, as the panel
  does: the exception to spec 235 AC-14's rule for an image built with the
  option. The content rate holds by spec 182 AC-14's rule in every status
  window that holds no dump.

  *The header's time* *(agent's call)*. The header names the time the copied
  frame was drawn from, not the time of the copy. The platform table gives
  the widget host two functions for the wall clock and its offset (`unix_ms`
  and `utc_offset_s` of `wh_platform_t`), which only the widgets' imports
  `time_unix_ms` and `time_utc_offset_s` call, on the render task. With the
  option, each of the two records the value it returns, and the platform
  gains a reader of the record. The render task calls the reader when it
  copies a frame, in that frame, after the frame's widget calls and before
  the next frame's. Given the copied frame is a scene's (`setup=none`), then:
  - `unix_ms` is the last value the platform returned to a `time_unix_ms`
    call, of any placement, since boot;
  - `offset_s` is the last value it returned to a `time_utc_offset_s` call,
    of any placement, since boot;
  - a value no call has been given since boot is the platform's current
    one, read by the reader at the copy and not recorded.

  Given the copied frame is a setup screen's, both are 0. So a widget that
  asks for both on every call and draws from them, as the clock does, has
  in the header exactly the time its layer shows. The record is on the two
  functions of the table, whichever clock they read: spec 128's now, the
  board's clock once spec 247 is built (not yet built). Whichever of the
  two specs is built second keeps the other's work in those functions. This
  spec's test dumps only the portal's screen, so it reads 0 in both; the
  frame comparison of `hil-claim-push-frame` is what uses the time and
  checks the record on the rig.

  *The task's memory* *(agent's call)*. The console task's stack and the
  dump's buffer are allocated in PSRAM: with the stack in internal RAM the
  portal's access point did not start (pull request #1161's runs). This
  sets no limit on the option's other internal RAM (the task's control
  block, static data, what reading the console and signalling between the
  tasks take); AC-6 checks that the portal starts in an image with the
  option, and AC-10 states what the option takes.

- AC-3. **The portal diagnostic** (amending spec 235 AC-14). With the
  option, and only while the diagnostic is on:
  - (a) **Memory.** The image prints, once when the diagnostic turns on and
    then every 2 seconds, the portable text

    ```
    panelator portal-mem internal=<n> dma=<n> dma_block=<n>
    ```

    where `internal` is the free bytes of the heap's internal regions that
    are not RTC memory, `dma` the free bytes of its DMA-capable regions,
    and `dma_block` the largest free block of the DMA-capable regions, all
    read when the line is written.
  - (b) **Clients.** For each station the access point reports as
    connected or disconnected (the driver's two access-point station
    events), the image prints the portable text

    ```
    panelator portal-client state=joined aid=<n>
    panelator portal-client state=left aid=<n> reason=<n>
    ```

    with the event's association id and, for `left`, the event's reason
    code (0 where the pinned ESP-IDF's event carries none). No line holds
    a station's address.
  - (c) **The driver's warnings and errors.** The log level of the WiFi
    driver's tag (`wifi`), which firmware/main/net.c sets to none at start
    (spec 182 AC-3), is warning, so the driver's own lines of level warning
    and error reach the console as ESP-IDF writes them.

  *When the diagnostic is on* *(agent's call)*. It turns on when the
  portal's one scan for networks has returned (spec 235 AC-6; the end of
  `net_portal_scan`), so before `panelator portal state=up`. It turns off,
  and the `wifi` tag returns to none, before the station is first given a
  network's name (the start of `net_portal_join`), and stays off for the
  rest of the boot. So no driver line is written while the driver holds a
  station network's name or passphrase, and spec 182 AC-3's rule holds as
  written: no line names a station network. In a boot with a stored
  network configuration the diagnostic is never on.

  *Its memory* *(agent's call)*. The diagnostic creates no task and no
  timer and allocates nothing from the heap: the memory line is written by
  a task that exists already on core 0 (the dump's console task between
  reads, or the status task), the client lines by the handler net.c already
  registers for WiFi events, each into a static buffer. What it measures is
  the memory the portal has, so it must not take any that it can avoid.
  The three line texts have portable formatters with host tests, like spec
  235 AC-14's. Without the option none of (a) to (c) exists and the `wifi`
  tag is none for the whole boot, as now.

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
  - (c) A QR reader: it decodes the QR code of a `portal` frame (a decoder
    from npm, pinned in `tools/hil/package.json`).
  - (d) A portal driver: it joins the board's access point on `portal_if`,
    can make HTTP requests to `192.168.4.1` through that interface only
    (the next two children make them; no test of this spec does on the
    rig), and always leaves the access point and removes what it created,
    whatever the outcome.

    *The rig's portal interface.* `tools/hil/board.json`'s `portal_if`
    names it, `wlan1` (the split's README section 2). The harness never
    touches another interface, and disconnects nothing it did not create.
    It joins `<name>` with `<p>` on `portal_if` only, through `nmcli`, with
    a connection of its own bound to that interface
    (`connection.interface-name`), not autoconnecting, setting no default
    route (`ipv4.never-default`), no DNS (`ipv4.ignore-auto-dns`) and no
    IPv6; it gives the password through a password file of mode 0600, never
    on a command line; and it deletes the connection and the file when it
    leaves, whatever the outcome. Before it joins, it asks `portal_if` for
    a new scan and waits until the scan lists `<name>`, asking again until
    `portal` seconds have passed: the access point is seconds old, and a
    join to a network NetworkManager has not yet seen fails. A failure of
    the scan or of the join names its step (`scan` or `join`), the `nmcli`
    subcommand, its exit code and its error text; neither can hold the
    password, which is on no command line.
  - (e) **The adapter probe.** On `portal_if` only, with a second
    connection of its own made as (d)'s is (bound to the interface, not
    autoconnecting, the passphrase in a file of mode 0600, deleted with
    the connection whatever the outcome), the harness joins the rig file's
    own network (`ssid`, `psk`), restricted to the 2.4 GHz band
    (`802-11-wireless.band bg`), with IPv4 and IPv6 both disabled
    (`ipv4.method disabled`, `ipv6.method disabled`), so it takes no
    address and no route; it scans first as (d) does; and once the
    connection is active, or has failed, it leaves. Its result is
    `authenticated` when the activation succeeded (with no address to wait
    for, NetworkManager activates once the access point has accepted the
    station and the keys are set), else `failed` with the step, the `nmcli`
    subcommand, its exit code and its error text. The board joins the same
    network, so that network has a 2.4 GHz access point. No output of the
    probe holds the rig network's name or passphrase: its failure text
    passes through the harness's existing rule for the rig file's values.
  - (f) `tools/hil/board.json` gains the timeouts `frame_dump` (20) and
    `portal` (45), `portal_if` (`wlan1`), and for AC-8 `test_image_ram`
    (bytes; 320 until AC-10's measurement replaces it) and `frame_bytes`
    (1600).
  - (g) **Published text.** Beside (b): in every published output and every
    failure message, the portal's password, once the harness has decoded
    it, is replaced by `(withheld)`, and every token of six colon-separated
    hex pairs in a board line by `(address)` *(agent's call: the driver's
    lines of AC-3 c are not this repository's texts, and the check run is
    public)*.

**The test**

- AC-5. **`portal-screen`, after spec 235's six tests.** It starts from
  `reset-button` and is skipped with a message when that test did not pass
  or when the run has no relay rig. It fails with the step that failed and
  the board's lines of the test (dump lines withheld), and passes once AC-6
  holds; AC-7 and AC-8 then add to its message and cannot fail it. At its
  end, whatever the outcome, the harness writes the network configuration
  image as spec 235 AC-19 (b) does, so the board ends the run provisioned
  for the next.

- AC-6. **From a factory reset to the portal's QR code.** The harness first
  waits for the `net config=` line of the boot that follows
  `reset-button`'s write-back (spec 235 AC-19 (b)), so the hold meets a
  board that has booted and reads its button. It then holds BOOT for
  `hold_long_s` (spec 235 AC-13); the board prints `reset source=button
  nvs=ok storage=ok`, then a boot with `identity state=created`, `screen
  source=boot state=none`, `net config=missing` and `portal state=up
  ssid=<name>`. A frame dump then has `setup=portal`; its QR code decodes to
  `WIFI:T:WPA;S:<name>;P:<p>;;` with `<name>` the printed one and `<p>` 8
  symbols of the Crockford alphabet. Within `portal` seconds of `portal
  state=up` the console also holds a `portal-mem` line of that boot; else
  the test fails at the step `diagnostic` *(agent's call: a run that passes
  then shows that the image carries AC-3, whether or not the join fails)*.

- AC-7. **The join, tried once and reported.** After AC-6 holds:
  - Given NetworkManager lists no WiFi device named `portal_if`, or
    `portal_if` holds an active connection, or the rig file's `host` lies
    in `192.168.4.0/24`, then nothing is tried and the message ends
    `join=not-tried reason=<no-interface|interface-busy|rig-host>`.
  - Otherwise the harness runs the adapter probe (AC-4 e), then joins the
    portal's access point once (AC-4 d: the scan, then one `nmcli
    connection up`), waits 4 seconds for the board's lines, and leaves.
  - Given the join succeeded, then the message ends `join=ok
    adapter=<authenticated|failed>`.
  - Given it failed, then the message ends

    ```
    join=failed step=<scan|join> cause=<adapter|test-image|portal> adapter=<authenticated|failed> client=<seen|none> internal=<n> dma=<n> dma_block=<n> test_image_ram=<n> driver_lines=<k>
    ```

    followed by the failed step's `nmcli` text and, when the probe failed,
    the probe's. `client` is `seen` when the board printed a
    `portal-client state=joined` line since the join began; `internal`,
    `dma` and `dma_block` are each the least value among the `portal-mem`
    lines from `portal state=up` to the end of the wait; `driver_lines`
    counts the console lines of that span that ESP-IDF wrote for the `wifi`
    tag at warning or error (`W (<ms>) wifi:` or `E (<ms>) wifi:`).
  - An error of the harness's own inside the attempt (a command that
    cannot be run, a file that cannot be written) is reported as
    `join=failed step=<step>` with its text and no cause, and the harness
    still leaves and removes what it created. The test's outcome is AC-6's
    in every case.

- AC-8. **Which cause a failed attempt shows** *(agent's call)*. With `D`
  `board.json`'s `test_image_ram` and `F` its `frame_bytes`:
  1. Given `client=none` and `adapter=failed`, then `cause=adapter`
     (README cause a): the adapter authenticated to neither access point at
     2.4 GHz, so the run shows nothing against the board.
  2. Otherwise the board is the side that failed: either the adapter
     authenticated to another access point in the same band minutes
     before, or the board itself reported the station. Then:
     - given `dma_block` < `F` and `dma_block` + `D` ≥ `F`, `cause=test-image`
       (README cause b): the test image cannot hold one WiFi frame in
       DMA-capable memory where `main`'s image, which has `D` bytes more,
       could;
     - else `cause=portal` (README cause c): `main`'s image would be as
       short (`dma_block` + `D` < `F`), or memory for a frame was there
       and the portal failed otherwise (`dma_block` ≥ `F`).

  `F` is 1600: ESP-IDF's WiFi buffers are about 1.6 KB each, one whole
  frame, and an access point that cannot hold one in DMA-capable memory can
  neither answer nor serve a client. `D` bounds from above what the frame
  dump takes, since it also counts the diagnostic's static data. The rule
  is a reading of the run's evidence, not a proof: the message carries
  every number it used, the console log the lines, and
  `portal-accepts-a-client` writes its spec from both and may add a
  diagnostic where it finds the reading too coarse (its brief).

**Tests and the write-up**

- AC-9. **Unit tests,** run by `pnpm test` with the harness's fakes: the
  serial reader's write; the dump's reassembly and each of its errors; the
  QR reader on a committed `portal` frame; the portal driver's commands
  (the scan before the join, a network first listed by the second scan,
  one never listed), its clean-up after each failing step and the `nmcli`
  error text in the failure; the adapter probe's commands (the band, both
  methods disabled, the interface, the passphrase file), its two results
  and its clean-up; `portal-screen`'s pass with each ending of AC-7, each
  failure message of AC-6, each skip, and the write-back after each; every
  branch of AC-8, with the two boundaries (`dma_block` = `F`, `dma_block` +
  `D` = `F`); and the suite's order. A test fails if any published text of
  a run holds a dump's data, the portal's password, a station address, or
  the rig network's name or passphrase. A test of the workflow file checks
  the build job's `PANELATOR_FRAME_DUMP: "1"`. The firmware's host tests
  (`firmware/scripts/check-host.sh`) check the formatters of the dump's two
  lines and of AC-3's three texts.

- AC-10. **The run, written up.** The implementation PR's `hil` run passes
  with `portal-screen` passing, and the PR adds
  `dev-logs/<date>-hil-portal-screen.md`: the run's id and head; the lines
  of AC-6 quoted; the attempt's message; the `portal-mem`, `portal-client`
  and driver lines of the attempt; the cause AC-8 names and whether the
  lines bear it out; and the test image's internal RAM, stated from two
  status lines: `free_heap` less `free_psram` of a status line before WiFi
  starts in a `hil` run of `main` (an image without the option) and of the
  line at the same point of this run, each quoted with its run's id, and
  their difference, which is the value the PR gives
  `board.json`'s `test_image_ram`. The dev-log holds no password, code,
  link or address. A failed attempt is the expected content of the dev-log,
  not a defect of this PR; a defect the run finds elsewhere is a finding,
  and the PR does not change that code.

- AC-11. **Documents.** `tools/README.md` gains the rig's portal interface
  (the adapter, `portal_if` in `board.json`, the two connections the
  harness makes on it and that it touches no other interface), the test and
  how to read its message; `firmware/README.md` gains the build variable,
  the frame dump and the diagnostic's lines.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each matched
by a glob of agents/sensitive-paths.txt):

- `tools/hil/`: the serial reader's write (`tools/hil/src/reader.py`,
  `tools/hil/src/serial.ts`, `tools/hil/src/docker.ts`), the frame reader,
  the QR reader, the portal driver and the adapter probe (new files under
  `tools/hil/src/`), the test (a new file under `tools/hil/src/suite/`,
  listed in `tools/hil/src/suite/index.ts`), `tools/hil/board.json` and
  its reader `tools/hil/src/config.ts`, `tools/hil/package.json` (the QR
  decoder), the publication rule of AC-4 g, and every unit test and
  fixture under `tools/hil/test/`. The existing tests that change:
  `tools/hil/test/network.test.ts`, `tools/hil/test/screens.test.ts`,
  `tools/hil/test/provisioning.test.ts` and
  `tools/hil/test/panel-suite.test.ts` (each asserts the suite's names by
  position from the end, or its last names; AC-5 adds one at the end),
  `tools/hil/test/runtime-suite.test.ts` (the count of tests skipped
  without a relay rig, AC-5), `tools/hil/test/run.test.ts` (the list of
  outcomes, AC-5) and `tools/hil/test/workflows.test.ts` (the build job's
  variable, AC-1 and AC-9).
- `.github/workflows/hil.yml`: the build job's `PANELATOR_FRAME_DUMP`
  (AC-1).
- `firmware/main/wasm/pn_platform.c` and `firmware/main/wasm/pn_platform.h`:
  compiled only with the option, the record of the last value each of the
  platform's two clock functions returned, and the reader the render task
  calls at the copy (AC-2). Without the option the two files compile to
  what they do now.
- `firmware/main/net.c` and `firmware/main/net.h`: compiled only with the
  option, the diagnostic's on and off, the `wifi` tag's level while it is
  on, and the two client lines from the WiFi event handler (AC-3). Without
  the option the two files compile to what they do now.

Other files:

- `firmware/main/Kconfig.projbuild` (the option),
  `firmware/main/frame_dump.c` and `firmware/main/frame_dump.h` (new: the
  console reader and the printing task), `firmware/main/render.c` and
  `firmware/main/render.h` (the copy and the call of the platform's reader),
  `firmware/main/main.c` (only if the status task writes the memory line),
  `firmware/main/CMakeLists.txt`, `firmware/main/tasks.c` and
  `firmware/main/tasks.h` (the task's entry); the formatters in
  `firmware/components/panelator_core/pc_lines.c` and
  `firmware/components/panelator_core/include/pc_lines.h`, with their host
  tests in `firmware/test/host/test_panelator_core.c`.
- `firmware/scripts/build.sh`; `firmware/README.md`.
- `pnpm-lock.yaml` (the QR decoder).
- `dev-logs/<date>-hil-portal-screen.md` (new), `tools/README.md`.
- `specs/235-firmware-provisioning/spec.md`: the two marks only, in this
  spec's PR.
- `docs/designs/product-v0-build.md`: its `## Children` section, in this
  spec's PR.

No file under backend/, web/ or firmware/main/provisioning/ changes, nor
firmware/main/relay.c or firmware/sdkconfig.defaults, nor any file under
firmware/main/wasm/ but the two named above, nor the widget host under
firmware/components/wasm/. The searches for tests that pin a changed file
(the names of the files above, across tools/, web/ and the firmware's host
tests) found, beside the seven test files listed, only tests whose
assertions stay true: tools/hil/test/firmware-net.test.ts refuses a
Kconfig symbol whose name holds WIFI, SSID, PASS, URL or CA_, which
`PANELATOR_FRAME_DUMP` does not; the hits under tools/scheduler/test/ read
none of the changed lines.

## 5. Design notes *(agent's calls)*

- **Why the test passes on the QR code and not on the join.** Every step up
  to the join passed in three `hil` runs (README section 2), and the join's
  failure may lie in the adapter, the test image or `main`'s portal. A test
  that required the join could not merge, and without the frame dump and
  the portal driver on `main` nobody can check a correction on the rig.
- **The adapter probe uses the rig's own network.** It is the one other
  access point the harness has a passphrase for, it is on 2.4 GHz because
  the board joins it, and with both address methods disabled the probe
  changes no route and no address of the laptop, whose own traffic stays on
  `wlan0`. It answers the one question cause (a) turns on: can this adapter
  authenticate to any access point in this band.
- **The board's side is read from its own console.** The memory line gives
  the three numbers the status line cannot: internal RAM without the RTC
  memory the image adds to the heap, which the WiFi driver's buffers cannot
  use; the DMA-capable part; and the largest block. The client lines say
  whether the access point ever saw the station. The driver's warnings and
  errors are the only place a failed allocation inside the driver is
  written.
- **The driver's lines only while no station network is held.** The tag is
  silenced because the driver names the network it joins. During the
  portal, before the form is submitted, the driver has no station network;
  the access point's own name is already in `portal state=up`. The harness
  still withholds the password and any address from published text, since
  the driver's lines are not this repository's to vouch for.
- **One number stands for the test image's memory.** A second image in the
  run would need a second flash and a way to learn the password without a
  dump. The status lines of two runs give what the option takes before
  WiFi starts; AC-8 uses it as the most `main`'s image could have more.
- **The diagnostic stays in the test image after this child.** The next
  child needs it to check its correction; it is behind the option, so it
  never reaches a default build.

## 6. Verification

- `pnpm test` passes, with the unit tests of AC-9.
- `firmware/scripts/check-host.sh` passes, with the formatters tested.
- `firmware/scripts/build.sh` with the variable unset builds an sdkconfig
  that differs from the one before this spec only by the line
  `# CONFIG_PANELATOR_FRAME_DUMP is not set`; `PANELATOR_FRAME_DUMP=2` is
  refused. Without the option, the object files of
  firmware/main/wasm/pn_platform.c and firmware/main/net.c have no symbol
  of the record, its reader or the diagnostic.
- The `hil` check passes on the implementation PR with `portal-screen`
  passing, and the dev-log of AC-10 records that run, the attempt's
  outcome and the cause it shows.
- No physical check: the rig has no panel, and whether a panel shows the
  frame stays unverified.

## 7. Open decisions

None.
