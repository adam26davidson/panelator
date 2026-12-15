# 246. End-to-end on the rig: provision, claim, push a screen, see the frame (split)

Issue #446 asked for one test on the rig from a factory reset to the frame.
Spec 246 was written, revised and built twice (pull requests #1161 and
#1181, closed unmerged). Each build stopped where the laptop joins the
board's setup access point, which does not answer, and the spec gave its
build neither the means to say why nor the right to correct it. The work is
therefore three planned children of
[the v0 build design](../../docs/designs/product-v0-build.md), in order
(its section 4 rule: a larger child becomes several planned bullets, not a
nested design): `hil-portal-screen`, `portal-accepts-a-client`,
`hil-claim-push-frame`. This directory holds no `spec.md`; its number is
not reused. Their briefs refer to the sections below by number.

- The spec's last text is `git show efd4c043:specs/246-hil-provision-claim-push/spec.md`;
  the children take over its criteria and the diff of pull request #1181.
- The two marks on [spec 235](../235-firmware-provisioning/spec.md) AC-6 and
  AC-14 still name spec 246 AC-3 (the frame dump). The spec PR of
  `hil-portal-screen`, which carries the frame dump, rewrites them to name
  its own criterion.
- Parent design: [docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md);
  this split adds no product decision and relaxes nothing of product spec 13:
  milestone 3's proof is done when the third child is. The siblings that
  waited on spec 246 wait on `hil-claim-push-frame`.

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
wait on all three.
