# End-to-end on the rig, in three parts

Status: written 2026-12-15 for issue #446, when spec 246 was split. Spec 246
was built twice (pull requests #1161 and #1181, both closed unmerged) and its
test stopped each time where the laptop joins the board's setup access point:
the access point does not answer. One spec cannot hold both the test and the
correction of what the test found, so the work is three children in order.
This design adds no product decision and relaxes nothing of product spec 13:
milestone 3's proof is still the whole chain from a factory reset to the
frame, and it is done when the third child is.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](product-v0-build.md) sections 3 and 4 and its
child `hil-provision-claim-push`, which this design replaces;
[product spec](../product-spec.md) sections 4, 4.1, 5.1, 12 and 13;
[spec 235](../../specs/235-firmware-provisioning/spec.md) (the portal, AC-6
and AC-7; the setup screens, AC-11; what no line holds, AC-14);
[spec 182](../../specs/182-firmware-relay-client/spec.md) (the rig's network
file, AC-17; what the driver's log may name, AC-3).

## 1. Intent

Milestone 3 ends with one test on the rig that does what a person does: the
board starts from a factory reset, the harness reads the portal's QR code,
joins the board's access point, submits the form, claims the board with the
code it reads, pushes a screen with the clock, and the board's frame is the
reference host's frame for the same screen and time. Spec 246 said all of
that in one spec. Its text as last merged is
`git show efd4c043:specs/246-hil-provision-claim-push/spec.md`, and its last
build is the head of pull request #1181 (`git fetch origin
refs/pull/1181/head`, commit `bda85b55`). Both are the starting point of the
three children: the criteria they do not change are taken over as they
stand, and the diff is reused, not written again.

## 2. What the runs on the rig showed

- **Every step up to the join passes.** In `hil` runs 49465387546,
  49467869818 and 49569484988 the factory reset, the boot into the portal,
  the frame dump of the portal's screen, the QR code read from it, and the
  start of Postgres and the backend all passed, with spec 235's six tests
  and the rest of the suite.
- **The join fails, and the run cannot say why.** The laptop's scan lists the
  access point (signal 72, channel 1). `nmcli connection up` then fails:
  the kernel sends the 802.11 authentication three times, three times over,
  and the board never answers. With the portal up the image has 5647 bytes
  of internal RAM free (`free_heap` less `free_psram`), RTC memory counted.
- **Three causes are possible and none is ruled out.** (a) The rig's adapter
  is not heard: it is an RTL8822BU on a USB 3 link, whose driver has a
  parameter against interference in the 2.4 GHz band, and it had joined no
  network before these runs. (b) The test image: the frame dump takes about
  320 bytes of internal RAM that `main`'s image has. (c) The portal of
  `main` accepts no client on this board, for lack of internal RAM or
  otherwise: no test before this one joined it, since spec 235's six tests
  use the relay stub.
- **Why one spec could not finish.** Spec 246 AC-11 asked for a passing run
  and left every defect outside its own code to the child that owns it. A
  defect in (c) is spec 235's; its correction cannot be checked on the rig
  without the frame dump and the portal driver, which are in the pull
  request that cannot merge while the test fails. The fix stage reached its
  limit three times on this.

**The rig has no panel.** "The ESP32 development board is connected to the
computer over USB only. There is no carrier board or LED panel connected, so
scanning the physical display is not possible. Please investigate using
USB-only diagnostics or protected framebuffer inspection. Do not assume a
panel is attached until I explicitly confirm that the carrier has arrived
and been installed." (maintainer answer, question #7724535721). So nothing
in the three children asks for a physical check: a frame dump is the frame
the firmware composed, read over USB, not light from a panel; "the board's
panel" in the children is the width and height the firmware is built for
(spec 235); and whether a panel shows the frame stays unverified until the
maintainer reports one attached (hardware/status.yaml).

**The rig's portal interface.** The runner's laptop has a second WiFi
interface for this test, a USB adapter named `wlan1`, beside `wlan0`, which
carries the rig network, the scheduler and the runners: "A done: wlan1"
(maintainer answer, question #7672166739), option A being a USB WiFi adapter
kept only for the test. The harness never touches another interface.

## 3. What this design does not decide

- **The cause of the failing join.** The first child builds what tells the
  three causes apart, over USB only; the second child's spec is written from
  what that shows.
- **Any change of product behaviour.** Spec 235 AC-6 already asks that a
  client can join the access point. The second child makes the board do so
  on the rig; it may change how much internal RAM the firmware uses with
  the portal up, and nothing a person setting up a board sees.
- **A change of the rig's hardware.** If the adapter is the cause and no
  setting the harness may make corrects it, the second child asks the
  maintainer (a capability question); this design asks for nothing.

## 4. The three parts

1. **To the portal's screen, with a join that is tried and reported.** The
   frame dump, the harness's reading of it, the portal driver, and a test
   that passes today: from a factory reset to the QR code read from a dump.
   After it the harness tries the join and reports what happened and which
   side failed; the attempt's outcome does not fail the test in this child.
2. **The access point accepts the rig's client.** The correction of whatever
   part 1's report shows, and the test that makes the join and the portal's
   pages required.
3. **Claim, push, frame.** The rig's CA, the backend on the laptop, the
   form, the claim, the screen, the frame compared with the reference
   host's, and the first full run written up.

Each part's `hil` check passes when it merges, so none waits on a defect it
does not own. The siblings of the v0 build design that waited on spec 246
wait on this design, that is, on all three.

## Children

- planned: hil-portal-screen
  title: On the rig: from a factory reset to the portal's QR code read from a frame dump, with the join tried and its failure diagnosed over USB
  brief: Part 1 of section 4. From spec 246 as section 1 names it, take over unchanged: the build variable
    `PANELATOR_FRAME_DUMP` and what the default build keeps (AC-1, without the CA variable); the frame dump
    with its header's time and its memory in PSRAM (AC-3, with the platform's two files of section 4); the
    serial reader's write, the frame reader with dump lines withheld from every published text, the QR
    reader and the portal driver with `portal_if`, its scan before the join and its clean-up (AC-4 a, b, d,
    e and the `frame_dump` and `portal` timeouts of h); the wait for the boot after `reset-button`'s
    write-back, the hold, the portal's lines and the QR code (AC-6); the write-back of the network
    configuration at the end (AC-5); the unit tests of those (AC-10) and their documents (AC-12). The `hil`
    workflow's build job passes `PANELATOR_FRAME_DUMP=1`. The HIL test is `portal-screen`, after spec 235's
    six tests: it passes when a dump with `setup=portal` decodes to the printed name and an 8-symbol
    password. It then tries the join once and adds the outcome to its message without failing on it, and a
    failed attempt must say which of section 2's three causes holds, by USB-only means that this child
    builds: (i) before the portal join, the harness joins the rig file's own network on `portal_if`, 2.4 GHz
    only, bound to the interface, taking no address and no route, and leaves, which shows whether the
    adapter can authenticate to any access point; (ii) the test image prints, while the portal is up, its
    free internal RAM without RTC memory, the DMA-capable part and the largest block, a line for each client
    the access point sees associate or leave (no address), and the WiFi driver's own warnings and errors,
    which firmware/main/net.c silences today (spec 182 AC-3 still holds for any line naming a station
    network); (iii) the same attempt against an image built without the frame dump cannot be made, so the
    child states the dump's internal RAM from the two status lines instead. The implementation PR's `hil`
    run passes, and `dev-logs/<date>-hil-portal-screen.md` records the run, the attempt's outcome and the
    cause it shows (no password, code, link or address). The spec PR rewrites the two marks on spec 235
    (AC-6 and AC-14), which still name spec 246 AC-3, to name its own criterion, and lists every sensitive
    path (`tools/hil/`, `.github/workflows/hil.yml`, the two platform files, and firmware/main/net.c if the
    diagnostic lines need it). It leaves the correction of the join to `portal-accepts-a-client` and the CA,
    the backend, the text reader, the claim and the frame to `hil-claim-push-frame`.
  class: class:product
- planned: portal-accepts-a-client
  title: The board's setup access point accepts the rig's client: the cause `portal-screen` reports is corrected and the join becomes a required test
  brief: Part 2 of section 4. The spec stage first reads what `portal-screen`'s join attempt reported in the
    dev-log of `hil-portal-screen` and in the `hil` check runs on `main` since, and writes the spec for the
    cause shown; if the report still leaves two causes open, the spec adds the diagnostic that separates
    them as its first criterion. Cause (a), the adapter: a setting the harness may make on `portal_if` alone
    (band, channel width, power saving), or, where only a root or physical change helps (the driver's USB
    mode parameter, a USB 2 port, another adapter), a capability question to the maintainer naming the one
    action. Cause (b), the frame dump's own memory: less of it. Cause (c), the firmware's portal: the
    internal RAM the image has with the portal up (firmware/sdkconfig.defaults, firmware/main/net.c,
    firmware/main/provisioning/), so that the access point answers and serves a client, as spec 235 AC-6 and
    AC-7 already ask; this is a correction of spec 235's build, marked on spec 235 only where a sentence of
    it changes, and it changes nothing a person setting up a board sees, nor the content rate of spec 182
    AC-14. The child adds the HIL test `portal-join` after `portal-screen`: the join is required, and
    through `portal_if` the page answers 200 with the form of spec 246 AC-7 and `/generate_204` answers 302;
    the harness leaves without submitting the form. The implementation PR's `hil` run passes with
    `portal-join` passing, and the dev-log of part 1 gains the run. Any other defect it meets is a finding.
    It leaves the form's submission and everything after it to `hil-claim-push-frame`.
  after: hil-portal-screen
  class: class:product
- planned: hil-claim-push-frame
  title: End-to-end on the rig: submit the portal's form, claim, push a screen with the clock, and compare the board's frame with the reference host's
  brief: Part 3 of section 4, and milestone 3's proof (product spec 13). From spec 246 as section 1 names
    it, take over unchanged what the first two children did not: the build variable
    `PANELATOR_EXTRA_CA_FILE` (AC-1) and the rig's CA with its command and per-run server certificate
    (AC-2); the text reader, the backend runner, the new options of `cli.ts run` with the backend, test
    host and clock module artifact, and the remaining entries of `tools/hil/board.json` (AC-4 c, f, g, h);
    the test `provision-claim-push` (AC-5), which now starts from `portal-join`'s steps and goes on to the
    form's submission (AC-7), the claim (AC-8) and the screen and its frame (AC-9); the unit tests, with
    the rule that no published text holds a dump's data, the portal's password, a login link or the
    database password (AC-10); the first full run written up in
    `dev-logs/<date>-hil-provision-claim-push.md` (AC-11); and the documents (AC-12). The frame compared is
    the frame dump's, the firmware's composed frame; no criterion asks for a check of light from a panel
    (section 2). A step that fails because of a defect outside this child's code is a finding with its
    lines, and the spec says which earlier child or spec owns it. The spec lists every sensitive path
    (`tools/hil/`, `.github/workflows/hil.yml`).
  after: portal-accepts-a-client
  class: class:product
