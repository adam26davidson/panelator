# 294. The board's setup access point accepts the rig's client: internal RAM with the portal up, and the join as a required test

Status: written 2026-12-18 for issue #1221, the planned child
`portal-accepts-a-client` of the v0 build design (part 2 of the split of
spec 246); a spec derived from its parent design needs no maintainer
approval (delivery-system design section 11). It marks as amended two units
of [280-hil-portal-screen](../280-hil-portal-screen/spec.md): AC-3 (by AC-1
here) and AC-9 (by AC-6 here). Spec 280 is built (issue #1220 closed), so
the marks are plain and this spec's build carries them out. It corrects the
build of [spec 235](../235-firmware-provisioning/spec.md) and changes no
sentence of it, so spec 235 gets no mark. Revised 2026-12-18 in answer to
the plan stage, after the first build of this spec (pull request #1288,
closed unmerged) met a second defect of spec 235's build: AC-2 names the
run in which the reading was made, AC-9 says which run may be written up,
by which stage run and what a review makes of its absence, and AC-11 corrects the HTTP server's open hook.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "Credentials, the board
and outside parties") and its planned child `portal-accepts-a-client`;
[the split of spec 246](../246-hil-provision-claim-push/README.md) sections 2
to 4 (the three causes, what the design does not decide, part 2), with the
spec's last text, `git show efd4c043:specs/246-hil-provision-claim-push/spec.md`
(its AC-7, the portal's pages), and its last build, the head of pull request
#1181 (commit `bda85b55`);
[product spec](../../docs/product-spec.md) sections 4.1 (the captive portal)
and 13 (the end-to-end test on the rig, of which this is the second part);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal) and
R7.Q7 (provisioning UX);
[spec 280](../280-hil-portal-screen/spec.md) (the frame dump, the portal
driver, the adapter probe, the diagnostic lines, `portal-screen`, the cause
of a failed join) and
[its dev-log](../../dev-logs/2026-12-18-hil-portal-screen.md);
[spec 235](../235-firmware-provisioning/spec.md) AC-6 and AC-7 (the access
point, DNS and HTTP) and AC-16 (cores and the picture);
[spec 182](../182-firmware-relay-client/spec.md) AC-14 (the rendering rule).

## 1. Goal

A client can join the board's setup access point on the rig and be served
its page, and a test on the rig holds that from now on.

**What `portal-screen` reported.** In `hil` run 50243855017 (the dev-log)
and again in run 50257844366 on `main` (head `49f4c99f`), the attempt's
message is `adapter=joined chan=4; join=failed step=join`, the kernel sent
the authentication three times unanswered, the board saw no client, its
WiFi driver warned `wifi:m f auth` twelve and thirteen times, and every
memory line from the window's opening on reads `internal=19 dma=19
largest=0`; `cause=board reason=driver`.

- **Cause (a), the adapter, is excluded.** The adapter joined the rig's
  network on 2.4 GHz in both runs. Nothing of the adapter changes, and no
  question is asked of the maintainer.
- **Causes (b) and (c) both remain**, by spec 280 AC-11's rule: the driver's
  lines show a shortage and no size. The frame dump and the diagnostics
  take *D* = 672 bytes of internal RAM; the largest free block is *M* = 0.
  So the first criterion here is the diagnostic that gives the size (AC-1),
  and AC-2 reads it.
- **The correction is the same for both** *(agent's call)*. With the portal
  up, internal RAM is not short by a fixed amount: it is full. The image
  sends every small allocation to internal RAM first
  (`CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=4096` in firmware/sdkconfig.defaults)
  and to PSRAM once internal RAM refuses, and the same 19 bytes are free at
  every status line. An image without the test options has at most 672
  bytes more, which the portal's own small allocations take the same way.
  And the test image is the only one a join can be tested in, since the
  harness reads the password from a frame dump. So the correction is to the
  internal RAM the firmware leaves free with the portal up (AC-3), measured
  in the test image, which is `main`'s image with *D* more taken: what holds
  there holds without the options.

**What the first build of this spec showed.** Pull request #1288 built
this spec and was closed unmerged; its `hil` runs stand.

- Run 50297465649 (head `148be1e4`, the diagnostic and `portal-join`,
  nothing of AC-3) gave the size: the heap refused requests of 128 to 336
  bytes while the client tried, with `largest=0`. AC-2 records the reading.
- Runs 50307561638, 50316619142 and 50355372925 (heads `d2006569`,
  `d007fc75`, `bdd292ce`), with one setting of AC-3's means
  (`CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=0`): the client joined and was
  given an address, every heap line read `internal=9203 dma=9203
  largest=8704`, no allocation was refused, and each of the two requests
  ended in the board's line `httpd: httpd_accept_conn: session creation
  failed`. `portal-join` failed at step `page`.
- So the page has a second cause, which is not memory. The HTTP server's
  open hook (`on_open` in firmware/main/provisioning/portal.c) serves a
  connection only when its local address is 192.168.4.1, and reads that
  address as an IPv4 socket address. The image keeps lwIP's IPv6, with
  which ESP-IDF's HTTP server listens on one IPv6 socket for both
  families, and the local address of an IPv4 client's connection is
  reported in the IPv4-mapped form (`::ffff:192.168.4.1`). The hook
  compares other bytes than the address and refuses every connection. No
  client had reached the server on the rig before, so no run showed it.
- Run 50359485657 (head `461af471`), with the hook reading both forms,
  passed: `portal-join` reported `join=ok; page=200 redirect=302;
  refused=0; lowest internal=9203 dma=9203 largest=8704`, and every
  earlier test passed.

**This spec corrects both** *(agent's call)*: the internal RAM (AC-3) and
the open hook (AC-11). The second is part of this work and not a finding,
for three reasons. The issue's cause (c) is the firmware's portal, "so that
the access point answers and serves a client, as spec 235 AC-6 and AC-7
already ask", and it asks that the page answers 200 in the implementation
PR's own `hil` run; with the hook as it is, no memory setting gives that.
The split says of this part that it makes "the join and the portal's pages
required", and that each part's `hil` check passes when it merges, "so none
waits on a defect it does not own" (README section 4): the hook is spec
235's portal, which this part owns. And a separate issue for the hook
would be a change of a few lines that nothing on the rig can judge until
this spec's test exists, while this spec's build could pass nothing until
that issue closed. The issue's rule stands for everything else: any
further defect the work meets is a finding (section 2).

Both correct the build of spec 235, whose AC-6 and AC-7 already ask that
the access point takes a client and serves it on port 80 of the access
point only. They change nothing a person setting up a board sees, and the
content rate of spec 182 AC-14 holds as before.

**The rig has no panel** (README section 2 of the split,
hardware/status.yaml). No criterion here asks for a physical check.

## 2. Out of scope

- **The form's submission and everything after it:** `POST /`, the station's
  join to the rig's network, the rig's CA, the backend, the claim, the
  screen and its frame. These are `hil-claim-push-frame`'s.
- **Any change of the adapter, of the rig's hardware or of the laptop's
  system settings.** Cause (a) is excluded.
- **Anything a person setting up a board sees or does:** the access point's
  name, its password and security, its address, its limit of 4 stations,
  the page, the setup screens and the lines of spec 235 are as they are.
- **The panel's DMA buffers, the render task's stack and the relay's
  buffers of spec 182.** The correction takes no internal RAM from them,
  and changes no criterion of specs 123, 128, 182, 191, 224, 235 or 247.
- **`portal-screen`'s own steps and message** (spec 280 AC-6 to AC-8). The
  test keeps its one attempt, which no longer needs to fail.
- **Any defect other than the two this spec corrects** (the internal RAM
  with the portal up, AC-3; the open hook's reading of the local address,
  AC-11). Whatever else the work meets, in the portal, the harness, the
  adapter or the rig, is a finding with its lines and is not corrected
  here, also when it keeps a criterion from holding: the stage then says
  which criterion and stops, and does not widen the work.
- **lwIP's IPv6.** It stays as it is. Turning it off would hide AC-11's
  defect and change the default image for a reason no spec gives.
- A physical check. Any change to `AGENTS.md`, the root `package.json`,
  `agents/`, the `hil` workflow, the sensitive-path list or the review
  criteria.

## 3. Acceptance criteria

Terms. *The test image*, *the rig file*, *a frame dump*, *the portal
interface*, *the diagnostic window* and *the heap line* (`panelator
portal-diag heap internal=<n> dma=<n> largest=<n>`) are spec 280's. *D* is
672 bytes, the internal RAM the two test options take (the dev-log of spec
280). *The dev-log* is `dev-logs/2026-12-18-hil-portal-screen.md`.

**The diagnostic that separates (b) from (c)**

- AC-1. **Refused allocations are recorded and printed** (amending spec 280
  AC-3). With the Kconfig option `PANELATOR_PORTAL_DIAG`, the image records,
  from the start of `app_main`, every allocation the heap refuses: their
  number, the smallest and the largest size asked for, and the capability
  flags asked for, or-ed together. Inside the diagnostic window, directly
  after each heap line and printed by the same task, given at least one
  refusal was recorded since the previous such line (since boot, for the
  first), then the image prints

  ```
  panelator portal-diag alloc refused=<n> min=<bytes> max=<bytes> caps=<8 hex>
  ```

  and clears the record; given none was, it prints nothing. *(agent's call)*
  The record is fed by ESP-IDF's callback for a failed allocation
  (`heap_caps_register_failed_alloc_callback`); the plan may use another
  means that gives the same four quantities, and `firmware/README.md` says
  which it uses. What records a refusal runs in whatever task asked: it
  touches a few static words only, prints nothing, allocates nothing and
  waits for nothing. Spec 280 AC-3 (d) and (e) hold for this line as for
  the other two: no task, no timer, no allocation; a portable formatter
  with a host test; numbers only. Without the option the image registers
  nothing and prints no such line, and its bytes do not depend on this
  criterion.

- AC-2. **The reading, made before the correction** *(agent's call: the
  reading is taken from a run that exists, and the implementation makes no
  push whose required check is meant to fail)*. The rule is spec 280
  AC-11's, with *M* the lowest `largest` of the window and *X* the largest
  `max` of the `alloc` lines printed while the client tried:
  - (c), the firmware's portal, when *X* > *M* + *D* (`main`'s image, with
    *D* more, would have refused the request too), or when no `alloc` line
    was printed while the client tried (the dump's memory then explains
    nothing);
  - (b), the frame dump's memory, when *X* ≤ *M* + *D*.

  The run is `hil` run 50297465649, on head
  `148be1e4ece5dcffaf989241f179415ec4d7ec5f` of pull request #1288. That
  head carried AC-1 and AC-4 to AC-8 and nothing of AC-3: its
  `firmware/sdkconfig.defaults`, firmware/main/net.c and
  firmware/main/provisioning/ were `main`'s. Its `portal-join` failed at
  step `join` with `refused=20 min=128 max=336 caps=0000080c; lowest
  internal=19 dma=19 largest=0`, no `client=joined` line, and
  `cause=board reason=driver`. Over the run's two portal boots
  (`portal-screen`'s and `portal-join`'s) the image printed fifteen
  `alloc` lines, each after a heap line `internal=19 dma=19 largest=0`:
  `refused` from 1 to 5 a line, `min` from 128 to 336, `max` 336 in every
  line but one (132), `caps=0000080c` in all. So *M* = 0, *X* = 336 and
  *D* = 672: *X* ≤ *M* + *D*, and **the reading is (b)**, the frame dump's
  memory. It does not follow that `main`'s image without the test options
  answers a client: its internal RAM is as full, by section 1's argument,
  and the correction is AC-3's whichever the reading.

  The implementation makes no diagnostic-only push and repeats no reading.
  The dev-log gains, under a heading for this spec, the run's id and head,
  the numbers above and the reading, as this criterion gives them (the
  check run `hil` of that head still holds the lines). Given the plan also
  takes less internal RAM for the dump, the dev-log gives the new *D*.

**The correction**

- AC-3. **Internal RAM with the portal up** (a correction of spec 235's
  build, by its AC-6 and AC-7). Given a test image in a boot that started
  the portal, then from the opening of the diagnostic window until the
  board leaves access point mode:
  - (a) a station that sends an 802.11 authentication to the access point
    is answered, associates, completes the WPA2 handshake with the
    portal's password and is given an address by the board's DHCP server;
  - (b) the HTTP server answers it as spec 235 AC-7 says (which also
    needs AC-11: with the open hook as it is on `main`, no connection is
    served whatever the memory);
  - (c) every heap line has `largest` of at least 2048 bytes *(agent's
    call: one more full-size frame of the WiFi driver, about 1.6 KiB, can
    be had in one block at any moment)*;
  - (d) no `alloc` line is printed between the window's opening and the
    first status line after it. (A refusal later in the window is reported
    by AC-6 and judged by (a) to (c).)

  The means are the plan's *(agent's call)*, among these and no others:
  settings of `firmware/sdkconfig.defaults` that say where allocations are
  taken from and how many buffers the WiFi driver and lwIP keep (the
  threshold below which an allocation prefers internal RAM, the internal
  RAM reserved for requests that need it, the driver's and the stack's
  buffer counts, their placement in PSRAM); and where the portal's own code
  (firmware/main/provisioning/, the portal's part of firmware/main/net.c)
  and the frame dump take their memory from, and in which order the portal
  starts its parts. The correction:
  - changes nothing of section 2's list, no line the board prints, and no
    behaviour of the default image other than where its memory comes from;
  - takes effect in every image, with or without the test options, since
    it is spec 235's portal that is corrected;
  - keeps the content rate: every test of the suite that judges rendering
    by spec 182 AC-14's rule or spec 123 AC-14's passes as before, with no
    change to `board.json`'s tolerances, and spec 235 AC-16 holds;
  - leaves WiFi able to start and the relay able to hold its connection,
    as the existing tests check.

  What is known *(agent's call)*: in the runs of section 1, the one setting
  `CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=0` met (a), (c) and (d) with
  `largest=8704`, and run 50359485657 passed every rendering test with it.
  The plan may take that setting or another within the means above.

  Any defect the work meets other than the cause this criterion corrects
  and the one AC-11 corrects is a finding with its lines, and is not
  corrected here (section 2).

**The harness**

- AC-4. **What the harness gains.**
  - (a) `lines.ts` gains a parser for AC-1's line.
  - (b) The portal driver gains the two requests of AC-5, and a join that
    stays joined until the caller leaves; leaving takes the connection
    down, deletes it and removes the password file, whatever the outcome,
    as spec 280 AC-5 says. Every rule of spec 280 AC-5 holds for the join.
  - (c) `tools/hil/board.json` gains, in `expected.provisioning`,
    `portal_largest_min`, 2048 (AC-3 (c)).
  - (d) The steps of spec 280 AC-6 (a) to (c) and (e) are a helper that
    `portal-screen` and `portal-join` share; `portal-screen` behaves as
    before.

- AC-5. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-7: the test `provision-claim-push` also submits the form, with one `POST /`. **The two requests.** Once joined, the harness reads the IPv4
  address the portal interface holds (through `nmcli`), and, given it lies
  in `192.168.4.0/24`, makes two requests with Node's own HTTP client, each
  on a new TCP connection bound to that address, to the literal address
  `192.168.4.1`, port 80, never to a name. It follows no redirect, uses no
  proxy (the environment's proxy variables are not read), waits at most
  `portal` seconds for each, and reads at most 16384 bytes of a body.
  - `GET /` answers 200, with `Content-Type: text/html; charset=utf-8`,
    `Cache-Control: no-store` and a body of at most 8192 bytes holding a
    form with the fields `ssid`, `pass` and `backend`; with the test
    image's empty default backend, `backend` is required and outside
    `<details>` (spec 235 AC-7; spec 246 AC-7's first bullet).
  - `GET /generate_204` answers 302 with `Location: http://192.168.4.1/`.

  The harness sends no `POST` and no other request. Given the address is
  missing or outside that network, the step `address` fails and no request
  is made.

**The test**

- AC-6. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-6: `provision-claim-push` follows `portal-join`, which is no longer the suite's last test. **`portal-join`, after `portal-screen`, the suite's last test**
  (amending spec 280 AC-9). It is skipped with a message, doing nothing to
  the board, when `portal-screen` did not pass or the run has no relay rig.
  Otherwise:
  - (a) It first removes a connection named as the harness names its own
    (the portal driver's and the probe's names of spec 280) that an earlier,
    interrupted run left behind, and that connection's password file;
    nothing else on the laptop is touched.
  - (b) It repeats spec 280 AC-6 (a) to (c): it waits for the `net
    config=` line of the boot after `portal-screen`'s write-back, holds
    BOOT for `hold_long_s`, sees the reset line and the boot into the
    portal, and reads `<name>` and `<p>` from the QR code of a frame dump.
  - (c) **The join is required.** Given spec 280 AC-7 (a) would not try
    (`no-device`, `in-use`, `rig-host`), the test fails naming the reason.
    Otherwise it joins `<name>` with `<p>` by spec 280 AC-5's rules, taking
    an address from the board's DHCP server, waiting at most `portal`
    seconds for the activation. Given the join fails, the harness makes
    the adapter probe of spec 280 AC-7 (b), and the test fails with spec
    280 AC-7 (c) and (d)'s text, the cause of spec 280 AC-8, and the
    refusals (below).
  - (d) Joined, it makes the two requests of AC-5, each of which must
    answer as AC-5 says, and leaves without submitting the form.
  - (e) Given the image prints heap lines (`diag=on`): at least one
    `client=joined` line was printed after the join began; every heap line
    from the window's opening to the harness's leaving has `largest` of at
    least `portal_largest_min`; and AC-3 (d) holds. Given `diag=off`, these
    three are not judged and the message says `diag=off`.
  - (f) Spec 280 AC-6 (e) holds for the lines of this test: none holds
    `<p>` or the rig file's `psk`, dump lines aside, and no driver line
    holds the rig file's `ssid`.
  - (g) The harness could remove every connection and password file it
    created.

  The test passes when (b) to (g) hold. Its message, passing or failing,
  gives: `<name>`; `join=ok` or the failure; each request's status; the
  numbers of `client=joined` and `client=left` lines; `refused=<n>` with the
  smallest `min`, the largest `max` and the or-ed `caps` of the `alloc`
  lines since `portal state=up` (`refused=0` when none); and the lowest
  `internal`, `dma` and `largest` of the heap lines. A failure names its
  step (`boot`, `hold`, `dump`, `qr`, `not-tried`, `scan`, `join`,
  `address`, `page`, `redirect`, `client`, `memory`, `secret`, `cleanup`)
  and gives the board's lines of the test, dump lines withheld. The message
  holds no password, no network name but `<name>`, no address but
  `192.168.4.1`, no MAC address, no dump data and nothing of the page's
  body but which of AC-5's checks failed. At its end, whatever the outcome
  (a skip aside), the harness writes the network configuration image as
  spec 235 AC-19 (b) does, so the board ends the run provisioned.

**Tests, the run and the documents**

- AC-7. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-11: `provision-claim-push` follows `portal-join`, which is no longer last in the suite's order. **Unit tests with the harness's fakes,** run by `pnpm test`: the
  parser of AC-1's line; the join that stays joined and its clean-up after
  each failing step; the two requests against a local server (the bound
  address, the literal host, each check of AC-5 failing in turn, a redirect
  not followed, a body over the limit, a timeout, no request when the
  address is outside the network); `portal-join`'s pass with and without
  the diagnostics, each skip, each failing step of AC-6 with its message,
  the leftover connection removed first, and the write-back after every
  outcome. A test fails if any published text of a run, passing or failing,
  holds a dump's data, the portal's password, the rig file's `psk`, a MAC
  address or the page's body. The suite's order is as before with
  `portal-join` after `portal-screen`, last. A static test of
  `tools/hil/test/firmware-net.test.ts` holds each line AC-3 adds to or
  changes in `firmware/sdkconfig.defaults`, so a later change of one fails
  a test and is not found on the rig.

- AC-8. **Host test.** `firmware/test/host/test_panelator_core.c` tests the
  formatter of AC-1's line, a buffer too short among its cases.

- AC-9. **The run, written up.** The implementation PR's `hil` run on its
  final head passes with `portal-join` passing, `diag=on`, and every
  earlier test as before. The dev-log gains, under this spec's heading and
  after AC-2's reading: the id and head of one such passing run of the pull
  request; `portal-join`'s message; what AC-3 changed, each setting with
  the internal RAM it freed where the runs show it; what AC-11 changed,
  with the board's line of section 1 that showed the hook's refusal; the
  lowest `internal` and `largest` of the window; and `free_heap` less
  `free_psram` of the `frame-rate` baseline and of `spike-load`'s lowest
  line, before (run 50257844366) and after. It holds no password, code,
  link or address. It says what `portal-screen`'s own attempt now reports.

  *(agent's call)* Who writes the run up, and which run:
  - no stage waits for the checks of its own push. A stage run on the pull
    request (implement or fix) that finds a passing run as above, of the
    head it started from or of an earlier head of the pull request, writes
    it up and pushes that, with its other changes or alone;
  - a stage run that finds none writes the rest of this criterion's
    content that it has, and says in the dev-log and in its result that
    the run is not yet written up;
  - a review of a head whose dev-log names no such run reports a defect
    under this criterion, once that head's `hil` check has passed; the fix
    this starts writes the run up;
  - the run written up need not be the final head's, which its required
    `hil` check judges and records itself. A dev-log that names an earlier
    head is not a defect. A later stage run that changes what the write-up
    says AC-3 or AC-11 changed corrects that text in the same push.

- AC-10. **Documents.** `firmware/README.md` gains AC-1's line beside the
  other diagnostic lines; in its table of memory settings, what AC-3 set
  and why; and, where it describes the portal's HTTP server, that only a
  connection to the access point's address is served, in either form the
  socket reports it (AC-11). `tools/README.md` gains `portal-join`, its
  two requests, what it never sends, how to read its message, and
  `portal_largest_min`.

**The page's server takes the client's connection**

- AC-11. **The open hook reads the local address in both forms** (a
  correction of spec 235's build, by its AC-7: an HTTP server "on TCP port
  80 of the access point only"; numbered last so that the marks on spec
  280, which name AC-1 and AC-6, stand). Given a connection the portal's
  HTTP server has accepted:
  - (a) when its local address is 192.168.4.1, reported by the socket
    either as an IPv4 address or as the IPv4-mapped IPv6 address
    `::ffff:192.168.4.1`, then the connection is served;
  - (b) when the local address is any other (another IPv4 address, the
    mapped form of another IPv4 address, an IPv6 address that is not
    IPv4-mapped, whatever its last four bytes), the address family is
    neither of the two, the address reported is shorter than its family's,
    or the local address cannot be read, then the connection is refused,
    as today.

  *(agent's call)* The decision of (a) and (b) is one portable function
  under `firmware/components/panelator_core/provisioning/`, beside the
  portal's other portable code. It takes which of the two families the
  socket reported (as a value of its own, not lwIP's constant), the
  address bytes in network order with their count, and the access point's
  address, and returns whether to serve. It includes no ESP-IDF or lwIP
  header, and its name does not begin `pc_net`. `on_open` reads the local
  address into storage large enough for either family, hands the
  function the family and the bytes, and returns its answer; it decides
  nothing else. A host test in `firmware/test/host/test_provisioning.c`
  holds (a) in both forms and each refusal of (b) the function can see:
  192.168.4.2 in both forms; `::192.168.4.1` (no `ffff`); `::1` and a
  link-local address whose last four bytes are 192.168.4.1; 3 bytes given
  as IPv4 and 15 as IPv6; a family value that is neither. A static test of
  `tools/hil/test/firmware-net.test.ts` holds that
  `firmware/main/provisioning/portal.c` calls the function and still sets
  the hook as the server's `open_fn`, so that a later change that drops
  the check or goes back to reading one form fails a test off the rig. On
  the rig the hook is judged by AC-6 (d): the two requests answer only
  when it serves the client.

  The correction changes nothing else of the portal: its handlers, its
  limits (4 sockets, the body and page sizes), its lines, its DNS server
  and what a person setting up a board sees are as they are. It takes
  effect in every image. No lwIP setting changes for it (section 2).

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each
matched by a glob of agents/sensitive-paths.txt):

- `tools/hil/`: the parser (`tools/hil/src/lines.ts`); the join that stays
  joined and the two requests (`tools/hil/src/portal.ts`); the new test
  `tools/hil/src/suite/portal-join.ts` and its place in
  `tools/hil/src/suite/index.ts`; the shared steps
  (`tools/hil/src/suite/portal-screen.ts`); `tools/hil/src/board.ts` and
  `tools/hil/src/config.ts` (the new entry of `tools/hil/board.json`); and
  every unit test, helper and fixture under `tools/hil/test/`. The existing
  tests whose assertions change: `tools/hil/test/portal.test.ts` (the
  suite's last test is `portal-join`, AC-6; the parser and the driver's new
  parts, AC-7); `tools/hil/test/panel-suite.test.ts` (the suite's names);
  `tools/hil/test/run.test.ts` (a run's outcomes);
  `tools/hil/test/runtime-suite.test.ts` (the count of skips without a
  relay rig); `tools/hil/test/network.test.ts`,
  `tools/hil/test/screens.test.ts`, `tools/hil/test/provisioning.test.ts`
  and `tools/hil/test/time.test.ts` (each test's place counted from the
  suite's end, and in the provisioning tests the number of holds and of
  network writes, which `portal-join` raises by one each);
  `tools/hil/test/portal-publication.test.ts` (what no published text
  holds, AC-7); `tools/hil/test/fakes.ts` (the board's lines of a second
  portal boot); and `tools/hil/test/firmware-net.test.ts`, which gains
  AC-7's static test.
- `firmware/main/net.c` and `firmware/main/net.h`: only where AC-3 changes
  how the portal starts WiFi or where its memory comes from.
- `firmware/main/provisioning/portal.c`: the open hook (AC-11). This file
  and any other under `firmware/main/provisioning/` also change where
  AC-3 changes where the portal's servers take their memory from or the
  order in which they start, and nowhere else.
- `firmware/components/panelator_core/provisioning/`: the portable
  function of AC-11 and its declaration, in a new pair of files or in an
  existing pair *(the plan's choice)*.

Other files:

- `firmware/sdkconfig.defaults` (AC-3).
- `firmware/main/portal_diag.c` and `firmware/main/portal_diag.h` (the
  record and the line of AC-1), `firmware/main/main.c` (the record's start,
  the line after the heap line), `firmware/main/frame_dump.c`,
  `firmware/main/tasks.c` and `firmware/main/tasks.h` (only if AC-2 or AC-3
  takes less internal RAM for the dump);
  `firmware/components/panelator_core/pc_lines.c` and
  `firmware/components/panelator_core/include/pc_lines.h` (the formatter),
  with its host test in `firmware/test/host/test_panelator_core.c`.
- `firmware/test/host/test_provisioning.c` (AC-11's host test); and, given
  the function has files of its own, their entries in
  `firmware/components/panelator_core/CMakeLists.txt` and
  `firmware/test/host/CMakeLists.txt`.
- `firmware/README.md`, `tools/README.md`,
  `dev-logs/2026-12-18-hil-portal-screen.md`.
- No existing test asserts the open hook's text or behaviour (searched:
  the tests under tools/hil/test/ and firmware/test/ for the hook, its
  file and the socket calls), so AC-11 changes no test's assertions and
  adds the two it names.
- `specs/280-hil-portal-screen/spec.md`: the two marks only, in this spec's
  PR.

Commands, outbound calls and listeners (security review's list):

- Commands: none that the harness does not run today. `nmcli` gains one
  use, the read of the portal interface's IPv4 address, through an argument
  array as spec 280 section 4 says; the interface's name is one element.
- Outbound connections that are new: two HTTP requests from the laptop's
  portal interface to 192.168.4.1, port 80, the board's own access point,
  bound to the interface's address, with no body, no redirect followed and
  no name resolved (AC-5). Nothing else leaves the laptop on that
  interface, and the rig interface is not touched.
- Listeners: none added on the laptop or the board. The unit tests' local
  HTTP server listens on the loopback address at a free port for the
  test's length.

No file under backend/, web/ or .github/ changes, nor firmware/main/relay.c,
nor any file under firmware/main/wasm/ or firmware/components/wasm/, nor the
portable network code whose names begin pc_net, nor
firmware/main/Kconfig.projbuild or firmware/scripts/build.sh (AC-1 adds no
option).

## 5. Design notes *(agent's calls)*

- **Why one correction for two causes.** Section 1 gives the reason: a
  full heap, not a missing 672 bytes. The reading of AC-2 is still
  recorded, because the parent design asks that the two be told apart
  before the correction; the first build's run made it, so it costs the
  line of AC-1 and no further run.
- **Why the reading is taken from the first build's run.** A push that
  carries the diagnostic without the correction fails its required `hil`
  check by design, and the pipeline answers a failed check with a fix
  round, of which an issue has two. The first build spent them that way.
  The run exists, its head is as `main` in everything AC-3 may change, and
  its check run holds the lines; a second such run would measure the same
  full heap.
- **Why the open hook is corrected here, and why by a portable function.**
  Section 1 gives the first reason. The hook's purpose is kept: it still
  serves only what was sent to the access point's own address. The
  decision is a comparison of bytes, which a host test can hold in every
  case, where the rig can only show the one case of a client that is
  served; so the bytes are compared in portable code and the hook is left
  with the socket call.
- **Why the dev-log may name an earlier head's run.** A dev-log cannot
  name the run of the commit that writes it, and the stages that push do
  not wait for checks (spec 245 AC-8), so the write-up is made by a later
  stage run from a run that has ended. Where no other work starts one, the
  review's finding does, at the cost of one fix round, which the same run
  shares with any other finding. Asking for the final head's run would
  cost a round again after every later change of code, and the required
  check already judges that head.
- **Why the size comes from the heap and not from the driver.** The WiFi
  driver's warning names no size and its library has no source in the
  repository. The heap knows the size of every request it refuses,
  whoever asked.
- **Why a floor on the largest block, and why 2048.** A join that passes
  with a few hundred bytes free would fail again with the next line added
  to the image, and nothing but the rig would say so. The floor makes the
  margin a test. It is the smallest that means something to the driver,
  one full frame, so it does not fail on fragmentation alone; the dev-log
  records the margin the correction really leaves, and a later child may
  raise the floor from that.
- **Why the means are bounded.** The panel's DMA buffers and the render
  task's stack are why internal RAM is tight, and they are what the picture
  needs (spec 182 section 5). The portal's servers, lwIP and the small
  allocations of everything else need not be in internal RAM. Moving them
  is invisible to a person and is checked against the content rate by the
  tests that already judge it.
- **`portal-join` makes its own reset.** `portal-screen` ends by writing
  the network back (spec 280 AC-6), so each test leaves the board as the
  next expects and either can be skipped or fail without the other. The
  second hold costs under a minute of a `hil` run.
- **The probe only after a failed join.** It answers a question only a
  failure asks, and `portal-screen` has made it once already in the run.
- **A leftover connection is removed, not fatal.** Now that the join is
  required, a harness killed in the middle of one run would otherwise fail
  every run after it with `in-use`. The names are the harness's own, so
  removing them touches nothing it did not create (spec 280 AC-5).
- **Requests by address, bound to the interface.** The laptop's other
  interface carries the scheduler and the runners. A request bound to the
  portal interface's address and aimed at a literal address cannot leave
  by `wlan0`, resolves nothing and follows nothing.

## 6. Verification

- `pnpm test` passes, with the unit tests of AC-7.
- `firmware/scripts/check-host.sh` passes, with AC-8's and AC-11's tests.
- `firmware/scripts/build.sh` with neither test variable builds; the
  default image has no symbol of AC-1's record.
- The `hil` check of the implementation PR's final head passes with
  `portal-join` passing (the join made and both requests answered) and
  the earlier tests as before. The dev-log records one passing run of the
  pull request (AC-9) and AC-2's reading from run 50297465649.
- Nothing is checked by eye: the rig has no panel.

## 7. Open decisions

None.
