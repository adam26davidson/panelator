# 280. On the rig: from a factory reset to the portal's QR code, with the join tried and its failure diagnosed

Status: written 2026-12-17 for issue #1220, the planned child
`hil-portal-screen` of the v0 build design (part 1 of the split of spec 246);
a spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks as amended two units of
[235-firmware-provisioning](../235-firmware-provisioning/spec.md): AC-6 and
AC-14 (both by AC-2 here). The two marks were written for spec 246 AC-3, the
frame dump, which was never built; this spec carries the frame dump, so its
PR rewrites them to name AC-2 here, their clauses unchanged. Spec 235 is
built (issue #444 closed), so the marks are plain and this spec's build
carries them out.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "Credentials, the board
and outside parties") and its planned child `hil-portal-screen`;
[the split of spec 246](../246-hil-provision-claim-push/README.md) sections 1
to 4 (what the runs on the rig showed, the three causes, part 1), with the
spec's last text, `git show efd4c043:specs/246-hil-provision-claim-push/spec.md`,
and its last build, the head of pull request #1181 (commit `bda85b55`);
[product spec](../../docs/product-spec.md) sections 4.1 (the captive portal)
and 13 (the end-to-end test on the rig, of which this is the first part);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal) and
R7.Q7 (provisioning UX);
[spec 235](../235-firmware-provisioning/spec.md) (the portal, the setup
screens, the button hold, the six provisioning tests, the lines);
[spec 182](../182-firmware-relay-client/spec.md) (the rig's network file, the
net line and what no line may hold, the rendering rule).

## 1. Goal

One test on the rig, `portal-screen`, that passes today: the board starts
from a factory reset, comes up in its captive portal, and the harness reads
the portal's QR code from a frame dump, over USB. The frame dump, the
harness's reading of it and the portal driver are taken over from spec 246
as it last stood, so they reach `main` with a passing `hil` check.

After the QR code the harness tries, once, what spec 246 could not get past:
joining the board's access point with the rig's second WiFi interface. The
attempt's outcome does not fail the test. A failed attempt is reported with
which side failed, by means this spec builds and that need nothing but USB
and the laptop's own radio: a probe that shows whether the adapter can join
any access point on 2.4 GHz, and lines the test image prints while the
portal is up (its internal RAM, the clients its access point sees, the WiFi
driver's own warnings). The run is written up in `dev-logs/`, with the cause
it shows. The next child, `portal-accepts-a-client`, writes its spec from
that.

The test changes no product behaviour. Everything it adds to the firmware is
in a test image only, behind two build options that are off by default.

**The rig has no panel** (README section 2 of the split, hardware/status.yaml).
No criterion here asks for a physical check. A frame dump is the frame the
firmware composed, read over USB, not light from a panel; "the board's
panel" is the width and height the firmware is built for (spec 235).

## 2. Out of scope

- **Correcting the join.** Whatever the attempt shows (the adapter, the
  frame dump's memory, the firmware's portal) is corrected by
  `portal-accepts-a-client`, which also makes the join and the portal's
  pages a required test. This spec changes no setting of the adapter beyond
  its own two connections, and no memory setting of the firmware.
- **Everything after the join:** the portal's pages and its form, the rig's
  CA and `PANELATOR_EXTRA_CA_FILE`, the backend on the laptop, the text
  reader for the setup screens, the claim, the screen and the frame
  compared with the reference host's. These are `hil-claim-push-frame`'s,
  with the options of `cli.ts run` and the entries of `tools/hil/board.json`
  they need.
- **A second attempt against an image without the frame dump.** It cannot be
  made: without the dump the harness cannot read the password. The dump's
  share of the internal RAM is stated from status lines instead (AC-11).
- **A physical check, or any change of the rig's hardware.**
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  `agents/`, the sensitive-path list or the review criteria.

## 3. Acceptance criteria

Terms. *The rig file* is the network file of spec 182 AC-17
(`$PANELATOR_HIL_NET`), with `ssid`, `psk`, `host` and `port`. *The test
image* is the image the `hil` workflow builds. *A frame dump* is AC-2's.
*The board's panel* is spec 235's. *The portal interface* is AC-5's.
*Taken over* means the criterion is spec 246's as it last stood, with only
the parts named left out; where this spec is silent on a detail, that text
and the diff of pull request #1181 are the reference, and the diff is
reused, not written again.

**Test equipment in the image**

- AC-1. **Two test options of `build.sh`** (taken over from spec 246 AC-1,
  without `PANELATOR_EXTRA_CA_FILE`; the second variable is new).
  `firmware/scripts/build.sh` reads two more variables, as it reads
  `PANELATOR_RELAY_UP_RATE`, and refuses a bad value before the build,
  naming it:
  - `PANELATOR_FRAME_DUMP`: `1` turns on the Kconfig option of AC-2;
  - `PANELATOR_PORTAL_DIAG`: `1` turns on the Kconfig option of AC-3.

  For each, unset or `0` leaves the option off, and any other value is
  refused. The default build (both unset) gives an image whose bytes do not
  depend on this spec: the sdkconfig it builds with differs from the one
  before this spec only by the two lines `# CONFIG_PANELATOR_FRAME_DUMP is
  not set` and `# CONFIG_PANELATOR_PORTAL_DIAG is not set`, and the generated
  `sdkconfig.h` is unchanged, since a bool that is off defines nothing.

- AC-2. **The frame dump** (taken over from spec 246 AC-3 whole; amending
  spec 235 AC-6 and AC-14). With the Kconfig option `PANELATOR_FRAME_DUMP`
  (default off), a task on core 0 reads lines from the console. Given the
  line `panelator dump-frame`, then the render task copies the next frame it
  presents into a buffer in PSRAM (a copy and the read of the header's time,
  below; it makes no other call and waits for nothing), and the core-0 task
  prints:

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

  *The header's time* *(agent's call, spec 246's)*. The header names the
  time the copied frame was drawn from, not the time of the copy. The
  platform table gives the widget host two functions for the wall clock and
  its offset (`unix_ms` and `utc_offset_s` of `wh_platform_t`), which only
  the widgets' imports `time_unix_ms` and `time_utc_offset_s` call, on the
  render task. With the option, each of the two records the value it
  returns, and the platform gains a reader of the record. The render task
  calls the reader when it copies a frame, in that frame, after the frame's
  widget calls and before the next frame's. Given the copied frame is a
  scene's (`setup=none`), then `unix_ms` is the last value the platform
  returned to a `time_unix_ms` call, of any placement, since boot;
  `offset_s` is the last value it returned to a `time_utc_offset_s` call, of
  any placement, since boot; and a value no call has been given since boot
  is the platform's current one, read by the reader at the copy and not
  recorded. Given the copied frame is a setup screen's, both are 0. The
  record is on the two functions of the table, whichever clock they read:
  spec 128's now, the board's clock once spec 247 is built. Whichever of
  this spec and spec 247 is built second keeps the other's work in those
  functions. No test of this spec reads the header's time of a scene (the
  one dump it asks for has `setup=portal`); `hil-claim-push-frame` does.

  *The task's memory* *(agent's call, spec 246's)*. The console task's
  stack and the dump's buffer are allocated in PSRAM: with the stack in
  internal RAM the portal's access point did not start (pull request
  #1161's first run). This sets no limit on the option's other internal RAM
  (the task's control block, static data, what reading the console and
  signalling between the tasks take); that the portal starts in an image
  with the option is checked by AC-6, and what the option takes is stated
  by AC-11.

- AC-3. Amended by [294-portal-accepts-a-client](../294-portal-accepts-a-client/spec.md) AC-1: the option also records the allocations the heap refuses and prints a fourth line, `panelator portal-diag alloc`, after a heap line. **The portal's diagnostic lines.** With the Kconfig option
  `PANELATOR_PORTAL_DIAG` (default off), and only while the board's access
  point is up in a boot that started the portal (spec 235 AC-6), the image
  prints the following. *The diagnostic window* opens when the portal's one
  scan for networks has returned (spec 235 AC-6) and closes when the board
  leaves access point mode.
  - (a) **Memory.** One line when the window opens, and one directly after
    every status line while it is open, printed by the task that prints the
    status line:

    ```
    panelator portal-diag heap internal=<n> dma=<n> largest=<n>
    ```

    `internal` is the free bytes of internal RAM with RTC memory not
    counted; `dma` the free bytes that are DMA-capable; `largest` the
    largest free DMA-capable block. *(agent's call)* In ESP-IDF's terms:
    the free size of `MALLOC_CAP_INTERNAL` less that of `MALLOC_CAP_RTCRAM`,
    the free size of `MALLOC_CAP_DMA`, and the largest free block of
    `MALLOC_CAP_DMA`; the plan may use other calls that give the same three
    quantities, and `firmware/README.md` says which it uses.
  - (b) **Clients.** One line for each station the access point sees
    associate or leave (ESP-IDF's `WIFI_EVENT_AP_STACONNECTED` and
    `WIFI_EVENT_AP_STADISCONNECTED`):

    ```
    panelator portal-diag client=<joined|left> aid=<n> stations=<n>
    ```

    `aid` is the association id of the event and `stations` the number
    associated after it. The line holds no address of the station.
  - (c) **The driver's warnings and errors.** The log level of the WiFi
    driver's tag `wifi`, which firmware/main/net.c sets to none for every
    boot, is warning from the opening of the window until the first time
    the station is given a network to try (the portal's form is submitted),
    and none from then on for the rest of the boot, whatever
    the outcome of that try. So the driver's own warning and error lines
    (`W (<ms>) wifi:…`, `E (<ms>) wifi:…`) reach the console while a client
    tries to join an access point that has been given no station network,
    and spec 182 AC-3 holds as it stands: the level is never raised in a
    boot whose net line is `config=ok`, nor after the station has a network
    name. The driver's informational lines, which name stations' addresses,
    stay off.
  - (d) **What the diagnostics take.** They create no task and no timer and
    allocate nothing from the heap: the client lines come through the event
    handler firmware/main/net.c already registers, and the memory line is
    printed where the status line is. The two lines are portable texts
    written by portable formatters with host tests, like spec 235 AC-14's.
    Without the option the image prints none of the three, the `wifi` tag
    stays at none, and `firmware/main/net.c` compiles to what it does now.
  - (e) The lines of (a) and (b) hold numbers and the two words of
    `client=` only: no password, no network name, no station's address and
    no frame's content. The content rate holds by
    spec 182 AC-14's rule in every status window.

**The harness**

- AC-4. **What the harness gains** (a to d taken over from spec 246 AC-4 a,
  b, d and e; the HTTP requests of e are left to the next children).
  - (a) The serial reader writes a line to the board on request, beside its
    reading and the button hold of spec 235 AC-19.
  - (b) A frame reader: it asks for a dump, reassembles the parts, checks
    the length (`width × height × 3`) and the `sha256`, and returns the
    frame and its header; a missing part, a bad hash or no dump within
    `frame_dump` seconds is an error naming which. Dump lines are kept out
    of every published output (the check run's text, `hil-result.json` and
    the console log it carries) and out of every failure message: they are
    replaced by `panelator frame-dump id=<n> (withheld)`.
  - (c) A QR reader: it decodes the QR code of a `portal` frame (a decoder
    from npm, pinned in `tools/hil/package.json`).
  - (d) A portal driver: it joins the board's access point on the portal
    interface by AC-5's rules and always leaves the access point and
    removes what it created, whatever the outcome.
  - (e) An adapter probe (AC-7): it joins the rig file's own network on the
    portal interface by AC-5's rules, and leaves.
  - (f) `lines.ts` gains parsers for the two lines of AC-3 and a recogniser
    of the driver's warning and error lines; a pure function gives the
    cause of AC-8 from the probe's outcome, the join's outcome and the
    board's lines.
  - (g) `tools/hil/board.json` gains the timeouts `frame_dump` (20 s) and
    `portal` (45 s) and, in `expected.provisioning`, the portal interface,
    `portal_if`, `wlan1`.

- AC-5. **The rig's portal interface** (taken over from spec 246 AC-6's
  paragraph of that name). The runner's laptop has a second WiFi interface
  for this test, a USB adapter named `wlan1`, beside `wlan0`, which carries
  the rig network, the scheduler and the runners: "A done: wlan1"
  (maintainer answer, question #7672166739), option A being a USB WiFi
  adapter kept only for the test. `board.json`'s `portal_if` names it. The
  harness never touches another interface, and disconnects nothing it did
  not create. Every connection it makes (the portal driver's and the
  probe's) is made through `nmcli`, is a connection of its own with a name
  of its own, bound to the portal interface (`connection.interface-name`),
  not autoconnecting, setting no default route (`ipv4.never-default`), no
  DNS (`ipv4.ignore-auto-dns`) and no IPv6; a password is given through a
  password file of mode 0600 in a directory of mode 0700, never on a
  command line, and is not saved in the connection; and the harness takes
  the connection down, deletes it and removes the file when it leaves,
  whatever the outcome. Before a join it asks the portal interface for a
  new scan and waits until the scan lists the network, asking again until
  `portal` seconds have passed: the board's access point is seconds old,
  and a join to a network NetworkManager has not yet seen fails. A failure
  of a scan or of a join names its step (`scan` or `join`), the `nmcli`
  subcommand, its exit code and its error text; neither can hold a
  password, which is on no command line.

**The test**

- AC-6. Amended by [438-button-wipe-stack](../438-button-wipe-stack/spec.md) AC-4: the test also fails when the reset line's stack_min is absent or under 1024. **`portal-screen`, after spec 235's six tests.** It starts from
  `reset-button` and is skipped with a message, doing nothing to the board,
  when that test did not pass or when the run has no relay rig. Otherwise:
  - (a) The harness first waits for the `net config=` line of the boot that
    follows `reset-button`'s write-back (spec 235 AC-19 (b)), so the hold
    meets a board that has booted and reads its button.
  - (b) It holds BOOT for `hold_long_s` (spec 235 AC-13); the board prints
    `reset source=button nvs=ok storage=ok`, then a boot with `identity
    state=created`, `screen source=boot state=none`, `net config=missing`
    and `portal state=up ssid=<name>`.
  - (c) A frame dump then has `setup=portal` and the board's panel as its
    width and height; its QR code decodes to `WIFI:T:WPA;S:<name>;P:<p>;;`
    with `<name>` the printed one and `<p>` 8 symbols of the Crockford
    alphabet.
  - (d) Given the test image was built with `PANELATOR_PORTAL_DIAG`, a
    `portal-diag heap` line follows `portal state=up` within `status`
    seconds. Given none comes, the test goes on and its message says
    `diag=off`: the image under test may be built without the option.
  - (e) No line the board printed during the test, dump lines aside, holds
    `<p>` or the rig file's `psk`, and no driver line of AC-3 (c) holds the
    rig file's `ssid`.

  The test passes when (a) to (c) and (e) hold, fails with the step that
  failed and the board's lines of the test (dump lines withheld) otherwise,
  and a failure of (e) says which kind of secret a line held, never the
  value. Once (c) holds it makes the attempt of AC-7, whose outcome changes
  the message and not the status, with one exception: given the harness
  could not remove a connection or a password file it created, the test
  fails naming what is left. At its end, whatever the outcome (a skip
  aside), the harness writes the network configuration image as spec 235
  AC-19 (b) does, so the board ends the run provisioned for the next;
  `reset-button` keeps its own write-back.

- AC-7. **The join, tried once and reported.** After AC-6 (c):
  - (a) **When it is not tried.** Given NetworkManager lists no WiFi device
    named `portal_if`, or that device holds an active connection, or the
    rig file's `host` lies in `192.168.4.0/24` (the access point's
    network), then the harness makes no connection, and the message says
    `join=not-tried` with the reason (`no-device`, `in-use`, `rig-host`).
  - (b) **The adapter probe**, before the portal join. The harness scans as
    AC-5 says for the rig file's `ssid` on a frequency below 2500 MHz.
    Given it is listed, the harness joins it with a connection that, beyond
    AC-5's rules, is limited to the 2.4 GHz band and takes no address (IPv4
    and IPv6 both off), with the rig file's `psk` (no security setting when
    it is empty), waits for the activation, and leaves. The outcome is
    `adapter=joined chan=<n>` (the adapter authenticated to an access point
    on 2.4 GHz, associated and, with a `psk`, completed the key handshake),
    `adapter=failed` with AC-5's failure text, or `adapter=unlisted` (the
    rig's network is not seen on 2.4 GHz within `portal` seconds, which
    says nothing of the adapter). The message names the rig's network as
    "the rig's network", never by its name.
  - (c) **The portal join.** The harness then joins `<name>` with `<p>` by
    AC-5's rules, taking an address from the board's DHCP server, once,
    waiting at most `portal` seconds for the activation. The outcome is
    `join=ok` or `join=failed step=<scan|join>` with AC-5's failure text
    and, where the harness can read them without privilege, the access
    point's signal and channel as the scan listed them and the kernel's
    last lines about the portal interface's authentication and association
    since the join began, every MAC address replaced by `<mac>`. Given
    `join=ok`, the harness makes no request to the portal and leaves.
  - (d) **The board's side.** The message gives, from the board's lines
    between the start of (c) and the first status line after its end: the
    number of `client=joined` and of `client=left` lines; the number of
    driver warning and error lines and the first three of them, every MAC
    address replaced by `<mac>`; and the lowest `internal`, `dma` and
    `largest` of the `portal-diag heap` lines since `portal state=up`.
    Given `diag=off`, it says so in their place.
  - (e) The message holds no password, no network name but `<name>`, no
    address and no dump data.

- AC-8. **The cause of a failed join** *(agent's call)*. Given
  `join=failed`, the message ends with `cause=<adapter|board|open>` and one
  sentence of reason, by this rule, which a pure function applies. The rows
  apply in the order written, the first that matches giving the cause, so
  a join that failed at its `scan` step is `open` whatever the probe said
  (no client ever tried the board's access point, so neither `adapter` nor
  `board` can be judged):
  - `open` (first): the join failed at its `scan` step, or the probe's
    outcome is `adapter=unlisted`. The reason names what stays possible and
    why (the rig's network has no 2.4 GHz side to probe; the access point
    was not listed).
  - `adapter` (README cause (a)): the join failed at its `join` step and
    the probe's outcome is `adapter=failed`.
    The adapter authenticated to no access point on 2.4 GHz, so the board
    is not yet judged.
  - `board` (README causes (b) and (c)): the join failed at its `join`
    step and the probe's outcome is `adapter=joined`. The adapter is heard on 2.4 GHz, on the channel the
    message names, and the board's access point did not take it. The
    reason then says which of these the board's lines show:
    `saw-client` (a `client=joined` line: the access point associated the
    client and a later step failed), `driver` (no such line, and at least
    one driver warning or error), `silent` (neither: the access point
    printed nothing while the client tried), or `no-diag` (`diag=off`).

  Given `join=ok` or `join=not-tried`, the message has no `cause`. Which of
  (b) and (c) a `board` cause is, is AC-11's to say.

**Tests and the write-up**

- AC-9. Amended by [294-portal-accepts-a-client](../294-portal-accepts-a-client/spec.md) AC-6: `portal-join` follows `portal-screen`, which is no longer the suite's last test. **Unit tests with the harness's fakes,** run by `pnpm test`
  (spec 246 AC-10's, for what this spec builds): the dump's reassembly and
  each of its errors; the QR reader on a committed `portal` frame; the
  portal driver's commands (the scan before the join, a network first
  listed by the second scan, one never listed), its clean-up after each
  failing step and the `nmcli` error text in the failure; the probe's
  commands (the band, no address, the password file), each of its three
  outcomes and its clean-up; the parsers of AC-3's lines; AC-8's function
  on every row of its rule; and `portal-screen`'s pass with `join=ok`, with
  each `cause` and each reason of `board`, with each `not-tried` reason and
  with `diag=off`, each failure message (AC-6's steps, a secret in a line,
  a connection left behind) and each skip. A test fails if any published
  text of a run, passing or failing, holds a dump's data, the portal's
  password, the rig file's `psk` or a MAC address. The suite's order is
  spec 235's six tests, then `portal-screen`, last.

- AC-10. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-5: the build job also passes the rig's CA file and uploads the end-to-end artifact, which the board job downloads and passes to the harness. **The workflow.** The `hil` workflow's build job runs
  `firmware/scripts/build.sh` with `PANELATOR_FRAME_DUMP=1` and
  `PANELATOR_PORTAL_DIAG=1`, and passes neither a CA file nor any new
  artifact; the board job is unchanged. A test of
  `tools/hil/test/workflows.test.ts` holds the two variables.

- AC-11. **The run, written up.** The implementation PR's `hil` run passes
  with `portal-screen` passing and its attempt made (`join=ok` or
  `join=failed`, not `not-tried`), and the PR adds
  `dev-logs/<date>-hil-portal-screen.md`: the run's id and head; each step
  of AC-6 with its lines quoted; the attempt's message; and the cause, in
  README section 2's terms, with what shows it. The dev-log holds no
  password, code, link or address. It also states:
  - **the internal RAM the test options take**, *D*: `free_heap` less
    `free_psram` of the first status line of a boot before WiFi starts, in
    a `hil` run on `main` from before this spec's merge (named by its id)
    less the same of this run. *D* counts both options, since the image
    that tries the join carries both;
  - **for `cause=board`, whether it is (b) or (c)** *(agent's call)*, with
    *M* the lowest `largest` of the run. (c), the firmware's portal, when
    no driver line reports a request for memory it could not serve (the
    dump's memory then explains nothing), or when such a line gives the
    request's size and it is more than *M* + *D* (`main`'s image, with *D*
    more, could not serve it either). (b), the frame dump's memory, when
    such a line gives a size of at most *M* + *D*. When the lines show a
    shortage and no size, the dev-log says that (b) and (c) both remain,
    with *D*, *M* and the lines, and that `portal-accepts-a-client`
    separates them first, as its brief provides;
  - **for `cause=open`**, which causes remain and what would close them;
    for `cause=adapter`, the probe's failure text and the adapter's driver
    and USB link as the laptop reports them without privilege.

  A defect the run finds outside this spec's code (the join among them) is
  a finding with its lines; the PR does not correct it.

- AC-12. **Documents** (spec 246 AC-12's, for what this spec builds).
  `tools/README.md` gains the rig's portal interface (the adapter,
  `portal_if` in `board.json`, what the harness does with it and never
  does), the frame reader and what it withholds, the probe, the test and
  how to read its message; `firmware/README.md` the two build variables,
  the frame dump and the diagnostic lines with their window.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each
matched by a glob of agents/sensitive-paths.txt):

- `tools/hil/`: the serial reader's write (`tools/hil/src/reader.py`,
  `tools/hil/src/serial.ts`), the frame reader, the QR reader, the portal
  driver, the adapter probe, the parsers and the cause function
  (`tools/hil/src/lines.ts`), the test in `tools/hil/src/suite/` and its
  place in `tools/hil/src/suite/index.ts`, the helpers
  `tools/hil/src/suite/provisioning.ts` exports for it,
  `tools/hil/src/board.ts`, `tools/hil/src/config.ts`,
  `tools/hil/src/run.ts`, `tools/hil/board.json`, `tools/hil/package.json`
  (the QR decoder), and every unit test, helper and fixture under
  `tools/hil/test/`, the committed `portal` frame among them. The existing
  tests whose assertions change, each because the suite gains a test after
  `reset-button` (AC-9): `tools/hil/test/panel-suite.test.ts` (the suite's
  names), `tools/hil/test/run.test.ts` (a run's outcomes),
  `tools/hil/test/runtime-suite.test.ts` (the count of skips without a
  relay rig), `tools/hil/test/network.test.ts`,
  `tools/hil/test/screens.test.ts` and `tools/hil/test/provisioning.test.ts`
  (each test's place counted from the suite's end); and
  `tools/hil/test/workflows.test.ts`, which gains AC-10's assertion.
- `.github/workflows/hil.yml`: the build job's two variables (AC-10).
- `firmware/main/wasm/pn_platform.c` and `firmware/main/wasm/pn_platform.h`:
  compiled only with `CONFIG_PANELATOR_FRAME_DUMP`, the record of the last
  value each of the platform's two clock functions returned, and the reader
  the render task calls at the copy (AC-2, the header's time). Without the
  option the two files compile to what they do now.
- `firmware/main/net.c` and `firmware/main/net.h`: compiled only with
  `CONFIG_PANELATOR_PORTAL_DIAG`, the opening and closing of the diagnostic
  window, the client events passed on from the handler the file already
  registers, and the driver's log level inside the window (AC-3). Without
  the option the object file is what it is now.

Other files:

- `firmware/main/Kconfig.projbuild` (the two options),
  `firmware/main/frame_dump.c` and `firmware/main/frame_dump.h` (new: the
  console reader and the printing task), `firmware/main/portal_diag.c` and
  `firmware/main/portal_diag.h` (new: the diagnostic lines),
  `firmware/main/render.c` and `firmware/main/render.h` (the copy and the
  call of the platform's reader), `firmware/main/main.c` (the memory line
  after the status line), `firmware/main/CMakeLists.txt`,
  `firmware/main/tasks.c` and `firmware/main/tasks.h` (the dump task's
  entry); the formatters of the dump lines and of the two diagnostic lines
  in `firmware/components/panelator_core/pc_lines.c` and
  `firmware/components/panelator_core/include/pc_lines.h`, with their host
  tests in `firmware/test/host/test_panelator_core.c`.
- `firmware/scripts/build.sh`; `firmware/README.md`.
- `pnpm-lock.yaml` (the QR decoder).
- A new dev-log under `dev-logs/` (AC-11); `tools/README.md`.
- `specs/235-firmware-provisioning/spec.md`: the two marks only, in this
  spec's PR.

Commands, outbound calls and listeners (security review's list):

- Commands the harness runs that it does not run today, all on the laptop
  and all through an argument array handed to the process (`execFile` or
  `spawn` without a shell), never a shell string: `nmcli` (device and
  connection listing, a rescan on the portal interface, the scan list,
  connection add, up, down and delete; AC-5, AC-7) and one read of the
  kernel's recent lines about the portal interface (`dmesg` or
  `journalctl -k` as the laptop allows, without privilege, its output
  filtered to the interface's name and its MAC addresses replaced; AC-7
  (c)). The network names (the board's `<name>`, read from its line, and
  the rig file's `ssid`), the connection names and the password file's
  path are each one array element, never joined into a string a shell
  reads; the board's `<name>` is checked against the printed alphabet and
  length before it is used, and a value that fails the check fails the
  test and makes no command. The passwords are never an element: they are
  in a 0600 file inside a 0700 directory the harness creates and removes
  (AC-5).
- Outbound connections that are new: the laptop's portal interface joins
  the rig file's own network, with no address (AC-7 (b)), and the board's
  access point, with an address from the board's DHCP server and no route
  (AC-7 (c)). Neither sends a request beyond the association, the key
  handshake and the DHCP exchange. Nothing else leaves the laptop on that
  interface, and the rig interface is not touched.
- Listeners: none added, on the laptop or on the board. The frame dump is
  printed on the board's console and read from the serial port the harness
  already opens.

No file under backend/, web/ or firmware/main/provisioning/ changes, nor
firmware/main/relay.c, nor any file under firmware/main/wasm/ but the two
named above, nor the widget host under firmware/components/wasm/, nor the
portable network code under firmware/components/panelator_core/ whose names
begin pc_net. The diagnostic lines' formatters are therefore in
pc_lines.c, beside the dump's.

## 5. Design notes *(agent's calls)*

- **Why the test passes without the join.** Every step up to the join
  passed in three runs of spec 246's build; the join failed for a cause no
  run could name, and a spec that requires it cannot merge the tools that
  would name it (README section 2). So the pass is the QR code, and the
  join is evidence.
- **The test runs without the portal interface.** Spec 246 skipped its
  whole test when NetworkManager listed no `portal_if`. Here the pass needs
  no radio on the laptop, so only the attempt is left out, and AC-11 asks
  that the recorded run made it.
- **The probe uses the rig's own network.** It is the one access point the
  harness already has the right and the passphrase to join (spec 182
  AC-17). Limited to 2.4 GHz, it asks the question the first cause turns
  on, whether this adapter is heard in that band at all, in the same room
  and with the same USB link. It takes no address and sets no route, so the
  laptop's traffic stays on `wlan0`. It answers for the channel of the
  rig's access point, which the message names; the board's access point is
  on channel 1. Where the rig's network has no 2.4 GHz side, the probe says
  `unlisted` and the cause stays `open`, which is a true report.
- **What tells the board's causes apart.** A client that the access point
  associates shows as a client line; a driver that cannot answer for lack
  of memory warns, and the memory line says how little is left, without the
  RTC memory that `free_heap` counts and the driver's buffers cannot use;
  an access point that prints nothing while the kernel sends three
  authentications did not hear them or could not start to answer. The
  frame dump's own share cannot be tested by taking it away, so it is
  measured (*D*) and set against what the driver asked for. That rule can
  end undecided, and says so, instead of guessing between (b) and (c): the
  next child's brief already provides for it.
- **Two options, not one.** The diagnostics are needed until the join
  works; the frame dump is needed by every later test on the rig. A child
  that no longer wants the driver's warnings turns one variable off.
- **The diagnostics take no memory of their own.** They measure an image
  that is a few kilobytes from failing, so they add no task, timer or
  allocation: the handler is net.c's, and the memory line rides on the
  status line's task.
- **The driver's level is raised only where no station network exists.**
  net.c silences the driver because its lines name the network (spec 182
  AC-3). In the window the station has none: the portal's scan is over and
  the form has not been submitted. The level drops for good at the first
  submission, since after a refused try the station still holds the name.
  AC-6 (e) checks on the rig, each run, that no such line held a secret
  the harness knows.
- **A connection left behind fails the test.** The next run would find the
  portal interface in use and try nothing; that is the harness's own
  defect and is not hidden in a passing message.
- **From spec 246, unchanged:** the dump is requested and test-only; its
  stack is in PSRAM; the header's time is the last one a widget was given,
  kept by the platform; the portal interface is named in `board.json`; the
  hold waits for the boot after `reset-button`'s write-back. Their reasons
  are in that spec's section 5.

## 6. Verification

- `pnpm test` passes, with the unit tests of AC-9 and AC-10.
- `firmware/scripts/check-host.sh` passes, with the formatters of the dump
  lines and the two diagnostic lines tested.
- `firmware/scripts/build.sh` with neither variable builds an sdkconfig
  that differs from the one before this spec only by the two `is not set`
  lines of AC-1; `PANELATOR_FRAME_DUMP=2` and `PANELATOR_PORTAL_DIAG=x` are
  refused. With neither, the platform's object file has no symbol of the
  record or its reader, and net.c's object file is unchanged.
- The `hil` check passes on the implementation PR with `portal-screen`
  passing and the earlier tests as before, and the dev-log of AC-11 records
  that run, the attempt's outcome and the cause.
- Nothing is checked by eye: the rig has no panel.

## 7. Open decisions

None.
