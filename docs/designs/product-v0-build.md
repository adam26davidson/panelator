# Building v0: the product spec as ordered work

Status: written 2026-11-22 for issue #422 (delivery plan #419, item 4). The
product spec had no children, so the pipeline had no product work to claim.
This design is the product spec's breakdown into spec-sized children, in the
maintainer's milestone order. It adds no product decision and changes none.
Milestones 4 to 8 and their children (section 6) were added on 2026-12-10 for
issue #447, after the maintainer set them (question #7582302710).
Section 7 and the children `backend-board-time`, `firmware-board-time` and
`web-board-timezone` were added on 2026-12-11 for issue #985: no child gave
the board the time of day or its timezone.
Parent: docs/product-spec.md
Derives from: [product spec](../product-spec.md) sections 2 to 14, section 12
above all; [design-tree](../design-tree.md) R2.Q8 (the first milestone and
the order after it), R6.Q12 (machinery crowding out product is measured);
[charter](../charter.md) (delivery speed and value to users for the product;
the ratio of system work to product work is a parameter);
[delivery-system design](../delivery-system-design.md) sections 3, 10 and 11;
[spec 031](../../specs/031-design-files-children/spec.md) (planned children
and their filing); [spec 070](../../specs/070-test-board/spec.md) section 8
and [ADR 0013](../decisions/0013-test-board-gate-before-firmware.md) (the HIL
workflow is the firmware's own);
[ADR 0016](../decisions/0016-product-breakdown-is-one-ordered-design.md) (why
one flat design);
[spec 191](../../specs/191-runtime-spike-measurement/spec.md),
[ADR 0019](../decisions/0019-wasm-execution-mode.md) and
[the spike's dev-log](../../dev-logs/2026-12-09-runtime-spike-measurement.md)
(the interpreter, the 5500 µs budget and what a frame has left, which the
children of milestones 4 to 8 build on);
[ADR 0028](../decisions/0028-board-time-from-its-relay.md) (the board's time
and timezone, section 7).

## 1. Intent

Turn `docs/product-spec.md` into issues the chain can build, starting with
milestone 1. Each child below is one spec, one issue and one chain, lies in
one domain (`firmware`, `widget`, `web-ui` or `backend`, as the plan stage
assigns them), and leaves `main` working when it merges. The scheduler files
the children when this design merges (spec 031); the ones with no `after:`
are eligible at once.

## 2. What the maintainer decided

Nothing here is new direction. The order comes from the product spec, section
12, and from the design tree, quoted as written there:

> **R2.Q8 First milestone.** Options: board-side layout; provisioning; runtime
> spike. **Decision:** runtime spike first; if WASM cannot hit 60 Hz the runtime
> decision changes and everything downstream moves. Then layout, then
> provisioning.

The milestones after provisioning were set once the spike had passed. Asked
which milestones follow milestone 3, the maintainer chose "A. Launch in the
middle: 4 text/images → 5 hosted launch → 6 feeds → 7 screens/control → 8
marketplace" (maintainer answer, question #7582302710). Product spec section
12 records them as milestones 4 to 8.

The product spec's stacks, promises and non-goals bind every child as they
stand. A child's spec that would contradict the product spec is a change to
the product spec first, and that is the maintainer's (delivery-system design
section 10).

## 3. The breakdown

| Milestone (product spec 12) | Children, in build order | Product spec sections they build |
|---|---|---|
| 1. Runtime spike | `firmware-project-and-hil`, `firmware-panel-driver`, `widget-abi-and-rust-sdk`, `firmware-wasm-runtime`, `backend-workspace-and-relay-stub`, `firmware-relay-client`, `web-app-skeleton`, `simulator-engine`, `runtime-spike-measurement` | 2 (the board), 3 (toolchain, cores), 3.1, 3.2, the drawing part of 3.3, 4 (the socket only), 7 (toolchain), 7.1 (the engine), 9.2 (the Rust SDK), 12.1, 13 (ABI conformance and golden frames, per-layer checks) |
| 2. Board-side layout | `screen-config-and-type-sharing`, `first-builtin-widget`, `backend-screen-store-and-relay`, `firmware-screen-config`, `layout-editor`, `backend-board-time`, `firmware-board-time` | 3 (LittleFS), 4 (hello, config push, the offline rule), 5 (Postgres, relay, screen configs), 6, 7.1 (the LED look), 7.2, 7.3 (draft and apply), 7.4 (generated forms), 10, 11 (the clock, and the time it shows), 13 (relay round-trips) |
| 3. Provisioning | `backend-accounts-and-login`, `board-identity-and-claiming`, `firmware-provisioning`, `web-login-and-boards`, `web-board-timezone`, `hil-provision-claim-push` | 4 (identity), 4.1, 5.1 (login, ownership), 13 (the end-to-end test) |
| 4. Text and image widgets | `abi-fonts-and-host-animations`, `abi-widget-storage-and-logs`, `firmware-fonts-and-host-animations`, `backend-widget-reports`, `firmware-widget-storage-logs-and-overruns`, `simulator-fonts-animations-storage-and-logs`, `web-widget-logs-and-errors`, `backend-assets`, `firmware-assets`, `web-assets-and-pickers`, `builtin-text-widget`, `builtin-image-widget`, `hil-text-and-image-screen` | 3.2 (host animations, the overrun rule), 3.3 (fonts, the key-value store, logs), 4 (asset push), 5.3, 7.4 (the image, font and colour pickers), 11 (text, image) |
| 5. OTA and the hosted launch | `firmware-release-workflow-and-signing`, `backend-ota-distribution`, `firmware-ota`, `backend-abi-range-enforcement`, `web-firmware-updates`, `backend-observability`, `hosted-instance-deploy`, `backend-shared-budget`, `web-budget-and-privacy-pages`, `user-documentation`, `first-release-and-launch-check` | 3 (OTA), 3.4, 4 (command), 5.4, 5.5, 5.6, 7.5 (trigger update), 14 (user docs) |
| 6. Data feeds | `backend-feed-framework`, `abi-data-feeds`, `backend-transit-nyc`, `backend-transit-munich`, `backend-calendar-ics`, `backend-integrations-and-google-calendar`, `backend-url-feeds`, `firmware-data-feeds`, `simulator-data-feeds`, `web-feed-pickers-and-integrations`, `builtin-transit-widget`, `builtin-calendar-widget`, `hil-feeds-end-to-end` | 3.3 (feeds, feed age), 4 (feed update), 5.1 (integrations), 5.2, 5.6 (encryption at rest), 7.4 (the transit and calendar pickers), 11 (transit, calendar), 13 (the normaliser tests) |
| 7. Screens and live control | `backend-screens-switching-and-rules`, `abi-events`, `firmware-screens-and-switching`, `firmware-events-and-rules`, `simulator-events-and-transitions`, `web-screens-and-rules-editor`, `backend-overrides-and-tokens`, `firmware-overrides`, `backend-live-control-and-telemetry`, `firmware-live-control-and-telemetry`, `web-live-control`, `web-live-editing`, `hil-screens-events-and-overrides` | 3.2 (inactive screens), 3.3 (events), 4 (live-edit patch, override, telemetry), 5.1 (duplicate to another board), 7.3 (the live toggle), 7.5, 8 |
| 8. Marketplace | `backend-marketplace-publishing`, `backend-marketplace-install-and-takedown`, `firmware-installed-widgets`, `backend-self-host-marketplace-fetch`, `web-marketplace-browse-and-install`, `web-marketplace-publishing`, `sdk-assemblyscript`, `sdk-templates-and-guide`, `hil-marketplace-install` | 9, 14 (the SDK guide) |

The carrier PCB's move into `hardware/` (product spec 2 and 14) depends on no
milestone and is a child of the product spec itself, beside this design.

Milestone 1 has four starting points that need nothing from one another: the
firmware project, the widget ABI and SDK, the backend workspace and the web
app's skeleton. They are filed unblocked, so product work can start in every
domain at once. Everything of milestones 2 and 3 waits for
`runtime-spike-measurement`, because the maintainer's decision says the
spike's result can move all of it.

## 4. Rules the children share *(agent's calls)*

- **Order is the `after:` line, and only siblings can be named.** A child
  that turns out to be larger than one chain does not become a nested
  sub-design: its spec PR replaces its planned bullet in this document with
  several planned bullets, each with its own `after:`, and leaves a
  `README.md` in its spec directory. A nested design's issue closes when the
  design merges, which would release every sibling waiting on it before any
  of its work exists (ADR 0016).
- **Geometry is configuration.** No child hard-codes 128×64, a chain length
  or a driver chip in the renderer, the relay messages, the simulator or the
  web app (product spec 2). Board pins and peripherals stay behind the one
  board definition `firmware-panel-driver` creates.
- **One ABI, three hosts.** `widget-abi-and-rust-sdk` owns the ABI document,
  the host-import list and the golden frames. The device runtime
  (`firmware-wasm-runtime`) and the browser engine (`simulator-engine`)
  implement that document and are tested against those frames; neither adds
  an import the document lacks. A change to the ABI is a change to that
  child's files, in the same PR as the hosts that need it.
- **Rust types are the source of the wire format** from
  `screen-config-and-type-sharing` on (product spec 6). Milestone 1's relay
  traffic is a stub and fixes no message shape.
- **Firmware is tested on the board.** `firmware-project-and-hil` brings the
  HIL workflow that spec 070 section 8 describes; every later firmware child
  adds its tests to that suite. Until the workflow is on `main`, no other
  firmware child is unblocked.
- **In milestone 2 the rig's relay peer is the stub.** The HIL suite runs
  the board against `panelator-relay-stub` (spec 111), which the HIL
  workflow already builds; the backend of `backend-screen-store-and-relay`
  needs a Postgres that the workflow does not start.
  `firmware-screen-config` adds to the stub, as test equipment, what its HIL
  tests need the peer to do, using the wire crate of
  `screen-config-and-type-sharing`, so the board's hand-written CBOR is
  checked against the Rust source of the format. It therefore does not wait
  for the backend child. Running the rig against the backend is no part of
  milestone 2; this rule says nothing of milestone 3, whose children's own
  specs choose their peers, and the brief of `hil-provision-claim-push`
  names a backend running on the laptop.
- **Checks arrive with the layer.** Each skeleton child adds its layer's
  checks from product spec 13 to CI and to `pnpm test` or a job beside it
  (the required check is `test`), and later children keep them green.
- **Credentials, the board and outside parties** are asked for by the child
  that first needs them, as a capability question with its request
  (delivery-system design section 3). A brief names the ones already known.

## 5. What is left open

- **Milestones after 3** are no longer open: the maintainer set milestones 4
  to 8 (section 2), and section 6 breaks them down. A brief of milestones 2
  and 3 that names `rest-of-v0` means the children of milestones 4 to 8.
- **A failed spike.** If neither execution mode meets the pass rule of
  product spec 12.1, `runtime-spike-measurement` returns the question to the
  maintainer and nothing waiting on it is unblocked.
- **The built-in widget of milestone 2** is the clock *(agent's call: the
  spike already runs a clock, and it needs no feed, asset or account)*. Which
  widgets are built in is the product spec's section 11, unchanged.

## 6. Milestones 4 to 8 *(agent's calls)*

The spike's result moved nothing: the interpreter held 60 Hz with eight
full-panel layers, so the runtime of product spec 3.1 stands, the backend
compiles no module, and the per-call budget is 5500 µs (ADR 0019,
`sdk/widget-budget.md`). Two of its numbers shape these children. Text is the
dear drawing (a clock call takes 2.8 to 4.2 ms), so the children that add
fonts and the text-heavy widgets measure their calls against the budget. And
eight full-panel layers are near the frame's limit, so each milestone's last
child runs the load check on a screen of the built-in widgets.

- **Milestones are built in order.** Every milestone ends with one child that
  proves it on the rig (`hil-text-and-image-screen`,
  `first-release-and-launch-check`, `hil-feeds-end-to-end`,
  `hil-screens-events-and-overrides`, `hil-marketplace-install`), named after
  every other child of its milestone. The children of the next milestone that
  stand on nothing else name that last child in their `after:`. Without it,
  much of milestones 6 to 8 would be eligible beside milestone 4 (the
  marketplace's namespaces need only accounts), and the scheduler picks any
  eligible issue, so the order the maintainer chose would not hold. The
  scheduler runs one chain at a time today (`slots` in
  `agents/scheduler.yaml`), so the gate costs no speed.
- **An ABI addition is three children.** The document, the Rust SDK, the test
  host and the golden frames come first, under the next minor version (the
  `abi-` children, domain `widget`). The device and the browser engine each
  follow in a child of their own, and each runs the conformance scenes whose
  `abi` it implements. No built-in widget uses an addition until both hosts
  have merged. This refines the rule "One ABI, three hosts" of section 4 for
  additions too large for one PR; a correction still lands with its hosts.
- **A relay family's types come with its backend child.** Each family that
  milestones 4 to 8 add (asset push, feed update, live-edit patch, override,
  command, telemetry, and the widget reports) is defined in the wire crate of
  spec 210 with its schema and fixtures by the backend child that first
  serves it; the firmware child that follows writes the decoder against those
  fixtures.
- **Rules that wait for what they act on.** The inactive-screen rule of
  product spec 3.2 is built in milestone 7, where a board first has a hidden
  screen. Auto-update applies in a fixed night window until milestone 7's
  sleep schedule exists, and then in the sleep window. The degradation ladder
  of product spec 5.5 gets its levels in milestone 5, and each later service
  (feeds, the notice on boards, publishing) obeys its level in the child that
  builds it. "Trigger update" of product spec 7.5 arrives with OTA; the rest
  of live control is milestone 7.
- **From milestone 5 on, `main` is what runs.** After `hosted-instance-deploy`
  a merge that changes the backend or the web app is deployed, and after
  `firmware-release-workflow-and-signing` a firmware merge becomes a beta
  build. Every later child keeps deployed boards working: database
  migrations run forward on deploy, and a relay message a released firmware
  sends or receives stays readable.
- **Testing contracts and documents arrive with their milestone.** The transit
  normaliser tests of product spec 13 are in the two transit children; the
  user documentation is in milestone 5 and the SDK guide in milestone 8.

## 7. The board's time *(agent's calls)*

No child gave the board the time of day or its timezone (issue #985): on the
board `time_unix_ms` was the live scene's start time plus the time since the
content loop started, and `time_utc_offset_s` the scene's constant, while the
clock of milestone 2, the OTA window of milestone 5 and the schedule by time
of day of milestone 7 assume both. [ADR 0028](../decisions/0028-board-time-from-its-relay.md)
records the decisions and the options weighed; in short:

- **The time comes from the relay**, not from a time server: the backend
  sends its UTC time after the board's hello, every hour and with every
  timezone change, over the one authenticated connection the board already
  holds. The board contacts no other party.
- **The timezone is a board setting** (design-tree R3.Q8), an IANA zone name
  kept by the backend, `UTC` until the owner sets another. It travels with
  the time as the name and the zone's POSIX TZ rule; the board stores the
  rule and computes the offset in effect itself, so daylight-saving changes
  happen with no backend.
- **Before the board knows the time** `time_unix_ms` counts from 0 at boot,
  so a clock plainly shows it has not been set. The conformance profile is
  unchanged: a scene still fixes both values.
- **The relay certificate's dates** are checked on every connection after
  the board has taken a time from the relay in this boot; the first
  connection of a boot cannot check them.

`backend-board-time` and `firmware-board-time` are milestone 2, because the
clock is its built-in widget; `web-board-timezone` is milestone 3, where the
web app first lists a board's settings. Until it merges the setting is
changed through the backend's API.

## Children

- `specs/106-firmware-project-and-hil/spec.md` (issue #428)
- `specs/123-firmware-panel-driver/spec.md` (issue #429)
- `specs/107-widget-abi-and-rust-sdk/spec.md` (issue #430)
- `specs/128-firmware-wasm-runtime/spec.md` (issue #431)
- `specs/111-backend-workspace-and-relay-stub/spec.md` (issue #432)
- `specs/182-firmware-relay-client/spec.md` (issue #433)
- `specs/112-web-app-skeleton/spec.md` (issue #434)
- `specs/115-simulator-engine/spec.md` (issue #435)
- `specs/116-widget-abi-host-rules/spec.md` (issue #522; a correction to the ABI document of spec 107 and to its two hosts, no new part of this design)
- `specs/130-widget-abi-declared-memory-maximum/spec.md` (issue #536; a correction to the ABI document of spec 107 and to its three hosts, no new part of this design)
- `specs/158-spec-128-check-host-mark-and-fps-wording/spec.md` (issue #682; a text correction to specs 106 and 128: spec 128's missing mark on spec 106 AC-6 and the wording of spec 128 AC-17, no new part of this design)
- `specs/183-flip-wait-outside-the-frame/spec.md` (issue #659; a correction to the present path of spec 123: the DMA buffer flip waits beside the content loop, no new part of this design)
- `specs/225-rig-relay-peer-in-milestone-2/spec.md` (issue #968; section 4 says that in milestone 2 the HIL rig's relay peer is the stub, so `firmware-screen-config` does not wait for the backend child; a text addition to this design, no new part of it)
- `specs/227-wire-limits-are-the-boards/spec.md` (issue #986; the wire's limits of spec 210 become the board's, 16 placements and an encoded config push of at most 65536 bytes, ADR 0029; a correction inside the part spec 210 covers, no new part of this design)
- `specs/191-runtime-spike-measurement/spec.md` (issue #436)
- `specs/210-screen-config-and-type-sharing/spec.md` (issue #437)
- `specs/216-first-builtin-widget/spec.md` (issue #438)
- `specs/217-backend-screen-store-and-relay/spec.md` (issue #439)
- `specs/224-firmware-screen-config/spec.md` (issue #440)
- planned: layout-editor
  title: Web app: the layout editor with the simulator showing the draft, and apply pushing it to the board
  brief: Milestone 2 (product spec 7.1, 7.2, 7.3, 7.4, 12.2). A screen editor with free placement at LED
    granularity, overlaps with z-order, and resize within the widget's declared sizes; a config form
    generated from the manifest's JSON Schema with a raw JSON editor as fallback; the simulator showing
    the draft with the emulated LED look (round LEDs, gaps, glow) and a raw-pixels toggle; and an explicit
    apply that saves the screen through the backend, which pushes it over the relay. A draft never
    replaces the applied screen. Parity is tested: the applied screen's frame in the simulator equals the
    Rust test host's. The live toggle, the named pickers and live control are in `rest-of-v0`.
  after: specs/216-first-builtin-widget/spec.md, specs/217-backend-screen-store-and-relay/spec.md
  class: class:product
- planned: backend-board-time
  title: Backend: the board's time and timezone sent over the relay, and the timezone as a board setting
  brief: Milestone 2 (product spec 4, 11; design-tree R3.Q8; design section 7, ADR 0028). In the wire
    crate of spec 210, with its JSON Schema and CBOR fixtures, a backend-to-board message carrying the
    backend's UTC time in milliseconds, the board's timezone as an IANA zone name, and that zone's POSIX
    TZ rule (the footer of the zone's TZif data in the tz database the backend ships; a fixture for a zone
    with daylight saving, one without, and one with a half-hour offset). The store of spec 217 gains the
    board's timezone, `UTC` for every board until set, with a migration; the API gains reading and
    setting it, refusing a name the tz database lacks, its request and response types in the wire crate
    like the rest. The relay sends the message right after a board's hello, every hour while the
    connection lasts, and at once to a connected board whose timezone is set. Tests cover the rule
    produced for the fixture zones, the three sending moments and the refused name. The board's side and
    the relay stub's part on the rig are `firmware-board-time`; the setting in the web app is
    `web-board-timezone`.
  after: specs/217-backend-screen-store-and-relay/spec.md
  class: class:product
- planned: firmware-board-time
  title: Firmware: the board's clock set from the relay, its timezone rule kept in NVS, and certificate dates checked once set
  brief: Milestone 2 (product spec 3, 4, 11; design section 7, ADR 0028). The hand-written decoder for the
    time message of `backend-board-time`, tested on the host against its fixtures. On the board the
    platform's wall clock becomes the board's clock for every scene it shows, stored screen or live
    scene: it counts from 0 at boot until a time arrives, then from the time received, on the monotonic
    timer; the scene's `start_unix_ms` and `utc_offset_s` apply only in the conformance run. A portable
    evaluator in `components/panelator_core/` gives the offset in effect of a POSIX TZ rule at a UTC time
    (standard and daylight offsets, `M`, `J` and day-of-year transition rules, transition times), tested
    on the host against offsets from the tz database for the fixture zones across their transitions; the
    rule received is kept in NVS, read at boot, and a rule that does not parse leaves the stored one in
    place and is reported on a line. `time_utc_offset_s` is the stored rule's offset at the current time.
    After the first time of a boot, every later relay connection also refuses a certificate outside its
    validity dates as the `cert` error. The widget ABI document says what a device gives before it knows
    the time, and `firmware/README.md` replaces its note on dates. The relay stub gains sending the
    message, as test equipment for the rig, whose peer in milestone 2 is the stub. HIL tests: the board
    prints the time it took, a clock placement shows it, the offset follows a rule pushed with a
    transition close ahead, and a reconnection after the time is set refuses an expired certificate. It
    builds on the decoders of `firmware-screen-config` (issue #440); its plan stage makes the issue wait
    for #440 if that is still open (spec 213). The spec names the sensitive paths it changes (the relay
    client, the stub, `tools/hil/`).
  after: backend-board-time
  class: class:product
- planned: backend-accounts-and-login
  title: Backend: accounts with email magic link, Google and GitHub login
  brief: Milestone 3 (product spec 5.1, 5.6). Accounts and sessions with the three login methods of
    product spec 5.1, the API of `backend-screen-store-and-relay` put behind a session, and delete-account
    wiping everything the account owns. Sending mail and the two OAuth clients need credentials: ask for
    each as a capability question with its request, and keep a local mode that needs none for tests and
    self-hosters' first run. Connected integrations (Google Calendar) are a separate subsystem left to
    `rest-of-v0`. Boards and claiming are `board-identity-and-claiming`.
  after: specs/217-backend-screen-store-and-relay/spec.md
  class: class:product
- planned: board-identity-and-claiming
  title: Backend: boards authenticate with their own key and are claimed into an account by a short code
  brief: Milestone 3 (product spec 4, 5.1). The relay authenticates a board by the public key it presents
    and a signature, with no secret in firmware; an unclaimed board is given a short claim code; an
    account that enters the code owns the board; an account owns several boards and screens stay with
    their board; a factory reset started from the web releases the claim. Delete-account of `backend-accounts-and-login` also removes the account's claims
    and what its boards hold, per product spec 5.6. The message types are added in
    the crate of `screen-config-and-type-sharing` with their schemas and fixtures. The one-local-user
    rule of milestone 2 ends here. The board's side is `firmware-provisioning`, the screens are
    `web-login-and-boards`.
  after: backend-accounts-and-login
  class: class:product
- planned: firmware-provisioning
  title: Firmware: first-boot identity, the SoftAP captive portal and the claim code on the panel
  brief: Milestone 3 (product spec 4, 4.1, 3). On first boot generate a keypair in NVS and authenticate
    to the relay with it. While unprovisioned, run a SoftAP captive portal and show the AP name and a QR
    code that joins it; the portal takes WiFi credentials and, in a hidden advanced field, the backend
    URL, defaulting to the hosted instance. After WiFi succeeds show the claim code until claimed, then
    the board's name and a tick. A factory reset (from the web, or a physical hold) wipes key and WiFi.
    NVS holds identity and WiFi. HIL tests cover what the rig can drive without a person.
  after: specs/224-firmware-screen-config/spec.md, board-identity-and-claiming
  class: class:product
- planned: web-login-and-boards
  title: Web app: login, claiming a board by its code, and the account's boards
  brief: Milestone 3 (product spec 5.1, 4, 12.3). Login screens for the three methods, a claim flow that
    takes the code shown on the panel, a list of the account's boards with name, firmware version and
    connection state, the editor of `layout-editor` opened per board, a factory-reset action and
    delete-account. Its UI design covers these screens at the three viewports.
  after: board-identity-and-claiming, layout-editor
  class: class:product
- planned: web-board-timezone
  title: Web app: a board's timezone setting, with the browser's own zone offered first
  brief: Milestone 3 (product spec 7, 11; design-tree R3.Q8; design section 7). In the account's board
    view of `web-login-and-boards`, a board's timezone shown and changed through the API of
    `backend-board-time`: a searchable list of the tz database's zone names with each zone's current
    offset, the browser's own zone offered first, and the board's local time shown beside the choice so
    the owner sees what the clock will show. A board still on `UTC` shows a hint offering the browser's
    zone. Saving sends the time and rule to a connected board at once (the backend's part). Its UI design
    covers the setting at the three viewports.
  after: backend-board-time, web-login-and-boards
  class: class:product
- planned: hil-provision-claim-push
  title: End-to-end on the rig: provision, claim, push a screen, see the frame
  brief: Milestone 3's proof (product spec 13). A HIL test that starts from a factory-reset board, drives
    the captive portal, claims the board into a test account on a backend running on the laptop, pushes a
    screen with the clock, and checks the board's frame against the golden frame. It adds what the
    harness needs to drive the portal and read a frame, and writes the first full run up in `dev-logs/`.
    It changes no product behaviour; a defect it finds is a finding for the child that owns it.
  after: firmware-provisioning, web-login-and-boards
  class: class:product
- planned: abi-fonts-and-host-animations
  title: Widget ABI 0.2: Unifont, truffle-shuffle and the host's scroll and fade
  brief: Milestone 4 (product spec 3.2, 3.3). Add to the ABI document, the Rust SDK, the Rust test host
    and `sdk/conformance/` the two host fonts the ABI lacks (Unifont and truffle-shuffle, each with a fixed
    id, its glyph source and its licence beside it) and the host animations: a widget asks the host to
    scroll or fade its layer's content, and the compositor moves it every frame with no widget call. The
    document fixes their exact pixels per tick, new scenes and golden frames check them, and the minor
    version rises. The spec states what a scrolled line and a Unifont line cost against the 5500 µs budget
    on the test host's counts. The device and the browser are `firmware-fonts-and-host-animations` and
    `simulator-fonts-animations-storage-and-logs`.
  after: hil-provision-claim-push
  class: class:product
- planned: abi-widget-storage-and-logs
  title: Widget ABI: the per-placement key-value store and the log import
  brief: Milestone 4 (product spec 3.3). Add to the ABI document, the Rust SDK, the test host and the
    conformance scenes a small capped key-value store per placement (get, set, delete; the caps on key,
    value and total size are part of the ABI; values survive a reboot and are removed with the placement)
    and a log import (one UTF-8 line with a level, capped in length and rate). The manifest's storage-use
    field of product spec 10 is checked against the store's cap. Scenes cover a full store, an oversized
    value and a log flood. The hosts are `firmware-widget-storage-logs-and-overruns` and
    `simulator-fonts-animations-storage-and-logs`.
  after: abi-fonts-and-host-animations
  class: class:product
- planned: firmware-fonts-and-host-animations
  title: Firmware: the three host fonts and the compositor's scroll and fade
  brief: Milestone 4 (product spec 3.2, 3.3). The device runtime implements what
    `abi-fonts-and-host-animations` added: the Unifont and truffle-shuffle glyphs in the image (in flash,
    not in heap) and the scroll and fade the compositor applies to a layer each frame. The conformance
    scenes of that ABI version pass on the board through the HIL suite. Measure a text call in each font and
    a scrolled full-panel layer under `spike-load`'s conditions, write the numbers to `dev-logs/` and add
    them to `sdk/widget-budget.md`; a call that cannot fit the budget is made faster here, the budget is not
    raised.
  after: abi-fonts-and-host-animations
  class: class:product
- planned: backend-widget-reports
  title: Backend: a board's widget log lines and widget errors reach the web app
  brief: Milestone 4 (product spec 3.2, 3.3, 5.6). Define in the wire crate the board's report messages (a
    placement's log lines, and a widget error such as disabled after repeated overruns, a trap or a failed
    load) with schemas and fixtures. The relay accepts them only from the board that owns the placement,
    keeps a short capped recent buffer per board and nothing longer (minimal retention), and offers the web
    app an API to read them and to follow them live; this is the backend's first live channel to the
    browser, and later children reuse it. A widget error stays until the next apply clears it. The board's
    side is `firmware-widget-storage-logs-and-overruns`, the screens are `web-widget-logs-and-errors`.
  after: hil-provision-claim-push
  class: class:product
- planned: firmware-widget-storage-logs-and-overruns
  title: Firmware: the key-value store, widget logs, and a widget disabled after repeated overruns
  brief: Milestone 4 (product spec 3.2, 3.3). The device runtime implements `abi-widget-storage-and-logs`:
    the store kept in flash with its caps and wear in mind, and log lines sent over the relay as the reports
    of `backend-widget-reports`, rate-limited and dropped when offline. It completes the overrun policy: a
    call over the budget already loses its frame (spec 128); here a placement that overruns repeatedly (the
    count and window are the spec's to fix) is disabled, its layer shows nothing, and the error is reported
    so the web app can show it; an apply enables it again. Traps and failed loads are reported the same way.
    Host-side tests and HIL tests cover a reboot keeping the store and a looping widget being disabled while
    the others hold 60 Hz.
  after: abi-widget-storage-and-logs, backend-widget-reports, firmware-fonts-and-host-animations
  class: class:product
- planned: simulator-fonts-animations-storage-and-logs
  title: Simulator: the browser engine implements the fonts, host animations, key-value store and logs
  brief: Milestone 4 (product spec 7.1, 13). The browser engine implements both ABI additions of this
    milestone and passes their conformance scenes in Node and in Chromium with the same golden frames as the
    test host. The store is kept per placement in the browser for the draft and never sent to the board; log
    lines are handed to the embedding page through the engine's API. The engine applies the same per-call
    budget rule as a count it can evaluate deterministically, or states that the browser does not emulate
    overruns; the spec picks one and the editor says which. Showing the lines is
    `web-widget-logs-and-errors`.
  after: abi-widget-storage-and-logs
  class: class:product
- planned: web-widget-logs-and-errors
  title: Web app: a placement's logs and a visible error when the board disabled a widget
  brief: Milestone 4 (product spec 3.2, 3.3). In the editor, a log panel for the selected placement that
    shows the simulator's lines and, when the board is connected, the board's lines from
    `backend-widget-reports`, followed live; and a visible error on the placement and on the board's entry
    in the list when the board reports a widget disabled after overruns, a trap or a failed load, with what
    the owner can do. Its UI design covers the panel and the error states at the three viewports.
  after: backend-widget-reports, simulator-fonts-animations-storage-and-logs
  class: class:product
- planned: backend-assets
  title: Backend: uploaded images and gifs transcoded to raw frames, stored, and pushed to the board
  brief: Milestone 4 (product spec 5.3, 4, 5.6). An upload API for images and gifs owned by a board; the
    workers crate decodes them with the `image` crate and transcodes to raw RGB frame sequences at the size
    of the placement that uses them (again when the placement is resized), with frame timing kept for gifs.
    A 3 MB cap per transcoded asset and a per-board asset budget, both enforced and reported through the
    API. Storage behind one interface with a filesystem store for tests and self-hosters and an S3 store for
    the hosted instance. The asset push family in the wire crate with schemas and fixtures; the relay sends
    the assets an applied screen names before its config push and again on reconnect when the board lacks
    them, and tells the board which to drop. Delete-account and a released claim remove the board's assets.
    The budget ladder's transcoding stop is `backend-shared-budget`.
  after: hil-provision-claim-push
  class: class:product
- planned: firmware-assets
  title: Firmware: assets received over the relay, kept in LittleFS and blitted by name
  brief: Milestone 4 (product spec 5.3, 3, 4). A hand-written decoder for asset push tested against the
    fixtures of `backend-assets`; assets received in chunks, checked against their declared size and hash,
    stored in LittleFS under the board's asset budget, and removed when no stored screen names them.
    `draw_image` blits a stored asset's frame; a missing asset draws nothing, as the ABI says. An asset
    larger than the free space is refused with a report and the screen still applies. After a reboot with no
    backend the image widgets still draw (the offline rule). HIL tests push an asset, reboot offline and
    compare the frame.
  after: backend-assets
  class: class:product
- planned: web-assets-and-pickers
  title: Web app: the asset library with its budget, and the image, font and colour pickers
  brief: Milestone 4 (product spec 5.3, 7.4, 7.1). A per-board asset library: upload with progress and the
    errors of the cap and the budget, a list with previews, delete, and the board's asset budget shown as
    used and free. The named pickers `image-asset`, `font` and `color` in the generated config form, chosen
    by the picker type in the manifest's JSON Schema (the raw JSON editor stays the fallback). The simulator
    draws the same transcoded frames the board gets, fetched from the backend. Its UI design covers the
    library and the three pickers at the three viewports. The transit and calendar pickers are
    `web-feed-pickers-and-integrations`.
  after: backend-assets
  class: class:product
- planned: builtin-text-widget
  title: Built-in widget: plain text
  brief: Milestone 4 (product spec 11, 10). The plain text widget in `widgets/` on the Rust SDK: the text,
    one of the three host fonts (the `font` picker), a colour (the `color` picker), alignment, and scrolling
    by the host's animation when the text is wider than the layer, so a static or scrolling line costs no
    call per frame. Manifest, config JSON Schema, size constraints, update rate on data change only, golden
    frames, and its module in the firmware image beside the clock. Its UI design covers the widget at its
    default and minimum sizes in each font. The spec gives the widget's measured call time against the
    budget.
  after: firmware-fonts-and-host-animations, simulator-fonts-animations-storage-and-logs, web-assets-and-pickers
  class: class:product
- planned: builtin-image-widget
  title: Built-in widget: image or gif
  brief: Milestone 4 (product spec 11, 10, 5.3). The image widget in `widgets/` on the Rust SDK: it shows
    an asset chosen with the `image-asset` picker, a still image on data change only and a gif at the gif's
    frame rate up to 30 Hz, with fit choices that need no scaling on the board (the backend transcodes at
    the placement's size). Manifest, config JSON Schema, size constraints, golden frames, and its module in
    the firmware image. The spike's image module stays a test module. Its UI design covers the widget with a
    still and with a gif at its default and minimum sizes.
  after: firmware-assets, web-assets-and-pickers, simulator-fonts-animations-storage-and-logs
  class: class:product
- planned: hil-text-and-image-screen
  title: End-to-end on the rig: a screen of clock, text and gif, and the load check on built-in widgets
  brief: Milestone 4's proof (product spec 13, 12.1). A HIL test that uploads a gif to a backend on the
    laptop, applies a screen with the clock, a scrolling text and the gif, and checks the board's frames
    against the golden frames; then the load check of spec 191 on a scene of the built-in widgets plus five
    more layers, in the interpreter at the published budget. It writes the run up in `dev-logs/` and updates
    `sdk/widget-budget.md` with what the built-in widgets cost. It changes no product behaviour; a defect it
    finds is a finding for the child that owns it.
  after: builtin-text-widget, builtin-image-widget, firmware-widget-storage-logs-and-overruns, web-widget-logs-and-errors
  class: class:product
- planned: firmware-release-workflow-and-signing
  title: Firmware: the release workflow builds signed images for the beta and stable channels
  brief: Milestone 5 (product spec 3; spec 070 section 8). A release workflow beside `hil.yml`: a firmware
    commit on `main` whose `hil` check passed is built in the pinned container, given a version, signed, and
    published as spec 070 section 8 fixes: a GitHub Release with tag `<release_tag_prefix><version>`
    pointing at the merged commit, marked prerelease (beta), carrying the image and a manifest (version,
    size, hash, signature, the ABI range it supports). The workflow sets no channel after publishing and
    promotes nothing: a beta becomes stable only when the scheduler clears the prerelease flag under spec
    070 AC-10 (or the maintainer's commands of AC-12), so the channel is the release's flag and the
    manifest does not carry it. The signing key never enters the repository or a pull-request job: ask for
    it as a capability question with a credential request, and state who can sign. The image's public key
    and the two-slot partition table are in the firmware project so `firmware-ota` can verify. The workflow
    files are sensitive paths; name them.
  after: hil-text-and-image-screen
  class: class:product
- planned: backend-ota-distribution
  title: Backend: firmware builds per channel, the update and reboot commands, and a board's update settings
  brief: Milestone 5 (product spec 3, 4, 5). A registry of firmware builds per channel fed by the GitHub
    Releases of `firmware-release-workflow-and-signing` (their images and manifests), with the image served
    to boards from the backend's store. A build's channel is the release's prerelease flag (beta while set,
    stable once cleared, spec 070 section 8), read again on a schedule so a promotion or demotion by the
    scheduler moves the build between channels; the backend never sets the flag. Per board: the channel
    (stable by default), auto-update (on by default) and the update window, a fixed night window in the
    board's timezone until the sleep schedule of `firmware-live-control-and-telemetry` replaces it. The
    command family in the wire crate (reboot, update with the build's manifest) with schemas and fixtures,
    and hello extended with the channel and the ABI range the firmware supports. The relay offers a newer
    build of the board's channel when the board connects or a build appears, and sends an update at once
    when the owner asks. An API for the web app: current version, available build, settings, update now. A
    self-hosted backend takes its builds from the hosted instance's registry by a configurable URL.
  after: hil-text-and-image-screen
  class: class:product
- planned: firmware-ota
  title: Firmware: OTA with two slots, a verified signature, rollback, and auto-update in the window
  brief: Milestone 5 (product spec 3, 4). Two app slots; an update command downloads the build to the
    other slot over TLS, verifies its hash and signature against the key in the image before the swap, and
    boots it; the new image marks itself good only after it has rendered and reached the relay, otherwise
    the bootloader rolls back and the board reports the failed version. Auto-update applies an offered build
    only inside the board's update window; update now applies at once. The reboot command, and hello
    carrying the channel and the supported ABI range, with a test that holds the declared range equal to
    the ABI versions the widget runtime loads (one source for both, or a test that fails when they
    differ). Rendering holds 60 Hz while a download runs on the
    network core. HIL tests update to a newer build, refuse a build with a bad signature, and roll back a
    build that cannot reach the relay; the harness can still recover the board over USB.
  after: firmware-release-workflow-and-signing, backend-ota-distribution
  class: class:product
- planned: backend-abi-range-enforcement
  title: Backend: a screen is refused when the board's firmware cannot run one of its widgets
  brief: Milestone 5 (product spec 3.4). The backend compares each widget's ABI version (from its
    manifest) with the range the board's hello reports, when a screen is applied and when a widget is
    placed: outside the range, the apply is refused with a problem that names the widget, the versions, and
    whether a firmware update would fix it. The ABI document gains the range rule and the promise that the
    previous major stays supported for at least one firmware release cycle, with what a release cycle is in
    terms of the stable channel. The test that holds the firmware's declared range equal to what its
    runtime loads is the firmware's, in `firmware-ota`; this child tests the comparison against the range
    as hello carries it in the wire crate's fixtures. The marketplace's install uses this check in `backend-marketplace-install-and-takedown`.
  after: backend-ota-distribution
  class: class:product
- planned: web-firmware-updates
  title: Web app: a board's firmware version, channel, auto-update and update now
  brief: Milestone 5 (product spec 3, 3.4, 7.5). On the board's page: the running version, the channel
    choice with what beta means, the auto-update switch and the update window, an available build with
    update now and its progress, a failed or rolled-back update shown with its reason, and the refusal of
    `backend-abi-range-enforcement` shown in the editor as an instruction to update the firmware. Its UI
    design covers these states at the three viewports. Reboot and the rest of live control are
    `web-live-control`.
  after: backend-abi-range-enforcement
  class: class:product
- planned: backend-observability
  title: Backend: structured logs, metrics, an uptime endpoint, error alerts, and bounded retention
  brief: Milestone 5 (product spec 5.4, 5.6). `tracing` structured logs with request and board ids and no
    user content (no config values, calendar data, tokens or addresses); a handful of Prometheus-style
    metrics at an endpoint that is not public (connected boards, relay messages, request errors and latency,
    worker runs); a health endpoint for the uptime check; and error alerts to the maintainer through a
    configurable webhook, with repeats collapsed. The retention of logs and of every table that holds
    per-user history is bounded and written down in one place that the privacy page quotes, and a test shows
    delete-account leaves no row and no stored object of the account. No third-party APM. The instance, the
    uptime check and the alert's destination are set up by `hosted-instance-deploy`.
  after: hil-text-and-image-screen
  class: class:product
- planned: hosted-instance-deploy
  title: The hosted instance: one Graviton EC2 running the Docker Compose, with backups, S3, SES and deploys from main
  brief: Milestone 5 (product spec 5.4, 1). Infrastructure as code for one Graviton EC2 instance that runs
    the same Docker Compose file self-hosters get, Postgres included, with scheduled database snapshots to
    S3 and a restore that is tested, S3 for assets and firmware builds, SES for the login mail, a domain
    with TLS, CloudFront only if the spec shows a need, and nothing else AWS-specific. A deploy workflow
    puts every merge to `main` that changes the backend or the web app on the instance, runs the migrations
    forward, and rolls back when the health endpoint fails; an external uptime check and the error alerts
    reach the maintainer. The firmware's default backend URL points here. For firmware builds, the
    instance's registry of `backend-ota-distribution` is configured to read this repository's GitHub
    Releases and its store is the S3 bucket; the release workflow is not changed here and holds no
    instance credential. The domain, the AWS access, the SES sending identity and the monthly cost against the charter's
    AWS cap are capability questions with their requests (credential, funds). The instance serves the web
    app as it is on `main`; its public pages are `web-budget-and-privacy-pages`.
  after: backend-observability, backend-ota-distribution, firmware-release-workflow-and-signing
  class: class:product
- planned: backend-shared-budget
  title: Backend: the shared budget read from Cost Explorer daily, with the degradation ladder's levels
  brief: Milestone 5 (product spec 5.5). A daily worker reads AWS Cost Explorer once (about one cent a
    call) and stores the day's spend; contributions are entered as records (how money is taken is not in v0;
    contributions carry no entitlements). From them the backend computes balance, burn rate and projected
    runway, and the ladder's current level by published thresholds: notice, non-essential services stopped,
    data feeds stopped, relay stopped. The level is one value any service can read; this child makes
    transcoding and the relay obey it and shows the notice in the web app's API, and the children that build
    feeds, the board notice and publishing make those obey it. A self-hosted backend has no budget and is
    never degraded. A public API serves the page of `web-budget-and-privacy-pages`. The Cost Explorer
    permission is a capability question with its credential request.
  after: hosted-instance-deploy
  class: class:product
- planned: web-budget-and-privacy-pages
  title: Web app: the public home page, the budget page, the privacy page, and the degradation notice
  brief: Milestone 5 (product spec 1, 5.5, 5.6). A public home page that says what panelator is and
    links to login and to the budget and privacy pages (with the privacy page, what Google's verification
    in `backend-integrations-and-google-calendar` points at); a public budget page showing balance, burn
    rate, projected runway and the degradation ladder with the current level marked; a short privacy page that says what is
    stored, for how long (quoting the retention list of `backend-observability`), where, how to delete an
    account, and who to write to, in terms that hold for EU users; and a notice across the web app when the
    ladder is at any level above normal. Both pages are linked from the home page and the login screen and
    hidden on a self-hosted instance that sets no budget. Its UI design covers the three pages and the
    notice at the three viewports.
  after: backend-shared-budget
  class: class:product
- planned: user-documentation
  title: User documentation: getting started, self-hosting, and the architecture overview
  brief: Milestone 5 (product spec 14, 4.1, 5.4). Under `docs/`, written for users and checked by a link
    and command test: getting started (the parts, flashing a released image over USB, the captive portal,
    claiming, the first screen, updates and channels); self-hosting (the Docker Compose file, its settings,
    backups, the portal's backend URL field, what a self-hosted instance lacks: publishing and the budget);
    and an architecture overview of board, relay, backend and web app that matches `main`. The web app links
    to them. The SDK guide is `sdk-templates-and-guide`.
  after: web-firmware-updates, hosted-instance-deploy, firmware-ota
  class: class:product
- planned: first-release-and-launch-check
  title: Launch check: the first stable release, and the rig's board updating itself from the hosted instance
  brief: Milestone 5's proof (product spec 3, 5.4, 13). The first stable release is not cut by this child
    or by the release workflow: it is a beta build of `firmware-release-workflow-and-signing` that the
    scheduler promoted under spec 070 AC-10 (or the maintainer promoted with `firmware promote`, AC-12),
    and nothing in this child clears or sets a prerelease flag. The check requires one to exist: its first
    step reads the repository's releases and, when no release is stable, stops before touching the rig and
    reports the criteria the newest beta still waits on (`panelator-scheduler firmware`), and the spec says
    the stage then asks the maintainer, as a question, to promote a build or wait for the scheduler. With a
    stable release present, a HIL test flashes it and provisions the rig's board against the hosted instance, claims it into a
    test account, applies a screen of clock, text and image, switches the board to the beta channel and
    takes a newer beta build over the air, and shows a rollback, with the uptime check and the alert path shown working. It records the run, the instance's
    cost per day and the board's numbers in `dev-logs/`, and lists anything that keeps the instance from
    being announced as findings. It changes no product behaviour.
  after: firmware-ota, web-firmware-updates, web-budget-and-privacy-pages, user-documentation
  class: class:product
- planned: backend-feed-framework
  title: Backend: shared data feeds polled by workers and pushed to subscribed boards
  brief: Milestone 6 (product spec 5.2, 4, 5.5). The feed framework in the workers crate: a feed has a
    kind, a key and a normalised value (Rust types in the wire crate, emitted as JSON Schema); a feed is
    polled once per key however many boards use it, on a schedule with backoff and a last-refreshed time; a
    board is subscribed to the feeds its applied screens' placements declare. The feed update family with
    schemas and fixtures; the relay pushes a changed value, and the current value with its age when a board
    connects. A feed's value goes only to boards allowed to see it (shared kinds to every subscriber,
    private kinds to the owner's boards). For the editor's simulator: an API and a live channel (beside
    that of `backend-widget-reports`) that give the owner's session the current value and age of each feed
    a draft's placements declare and push its changes, under the same owner check, and a draft's feeds
    are polled while a session watches them even when no applied screen uses them. The source model is a plugin interface the transit, calendar and
    URL children implement. When the budget ladder stops data feeds, polling stops and boards keep their
    last values.
  after: first-release-and-launch-check
  class: class:product
- planned: abi-data-feeds
  title: Widget ABI: reading declared data feeds and their age
  brief: Milestone 6 (product spec 3.3, 10). Add to the ABI document, the Rust SDK, the test host and the
    conformance scenes: reading a declared feed's current value as normalised JSON bytes, the time since it
    last refreshed, and what a widget gets for a feed with no value yet; a widget is run when a feed it
    declares changes (update on data change). A feed the manifest does not declare cannot be read. The SDK
    gives typed readers for the normalised shapes of `backend-feed-framework`'s schemas without a JSON
    parser larger than the module limits allow; scenes carry feed values and ages as fixtures. The hosts are
    `firmware-data-feeds` and `simulator-data-feeds`.
  after: backend-feed-framework
  class: class:product
- planned: backend-transit-nyc
  title: Backend: the NYC transit plugin (MTA GTFS-realtime) with its stop importer and normaliser
  brief: Milestone 6 (product spec 5.2, 13). The first city plugin and the plugin interface for cities: a
    stop importer that loads the MTA's GTFS static data on a schedule and indexes stops by name and
    coordinates, a stop search API for the picker, and a normaliser from GTFS-realtime to the
    next-departures-at-stop shape (line, destination, time, realtime or scheduled), one upstream poll per
    feed however many stops it serves. The normaliser test runs against recorded upstream responses kept in
    the repository. If the MTA's feeds need a key or terms accepted, that is a capability question with its
    request.
  after: backend-feed-framework
  class: class:product
- planned: backend-transit-munich
  title: Backend: the Munich transit plugin (MVG) with its stop importer and normaliser
  brief: Milestone 6 (product spec 5.2, 13). The second city on the plugin interface of
    `backend-transit-nyc`: a stop importer for Munich, stop search, and a normaliser to the same
    next-departures shape, with its test against recorded upstream responses. Which MVG or MVV data source
    is used, under which terms and at what polling rate, is the spec's to establish from the operator's
    published terms; a source that needs an agreement or a key is a capability question (first contact or
    credential) and the child does not scrape against the terms.
  after: backend-transit-nyc
  class: class:product
- planned: backend-calendar-ics
  title: Backend: calendar feeds from an ICS URL, with recurrence and timezones
  brief: Milestone 6 (product spec 5.2, 5.6). A calendar source model with ICS URL as its first source:
    the owner's URL is stored encrypted at rest and never sent to a board; the worker fetches it under the
    fetch limits of `backend-url-feeds`' rules (the spec states them here if this child is built first),
    expands RRULE, EXDATE and overrides, handles floating, zoned and all-day times correctly, and normalises
    to an upcoming-events shape (title, start, end, all-day, calendar) for a window ahead. The feed is
    private to the owner's boards. Tests use recorded calendars across a daylight-saving change. Google
    Calendar is `backend-integrations-and-google-calendar`.
  after: backend-feed-framework
  class: class:product
- planned: backend-integrations-and-google-calendar
  title: Backend: connected integrations, with Google Calendar as the first
  brief: Milestone 6 (product spec 5.1, 5.2, 5.6). A subsystem separate from login: per-integration
    consent, tokens encrypted at rest, refresh, revoke by the user and on delete-account, and an API for the
    web app to connect, list and revoke. Google Calendar is the first consumer, as a second source of the
    calendar model of `backend-calendar-ics` with read-only scope. Google's scope verification is started
    here: the OAuth client, the consent screen and the submission are capability questions with their
    requests, pointing at the hosted instance's home and privacy pages. The child is done when the
    integration works with Google's test users; it does not wait for Google's verdict, and it records the
    submission's state in `dev-logs/`.
  after: backend-calendar-ics
  class: class:product
- planned: backend-url-feeds
  title: Backend: arbitrary URL feeds entered by the board owner, fetched under limits
  brief: Milestone 6 (product spec 5.2). A feed kind for a URL the owner enters in a widget's config
    (weather, RSS, JSON), never one baked into a widget: the fetcher enforces a response size cap, a rate
    limit per URL and per account, timeouts, and a block on private, loopback and link-local addresses
    checked after DNS resolution and on every redirect; the body, JSON or text as received, is delivered
    only to that owner's boards and stored no longer than the next fetch. Tests cover each limit and a DNS
    rebinding attempt. The fetcher is the one outbound path for user-supplied URLs and is under a sensitive
    path the spec names.
  after: backend-feed-framework
  class: class:product
- planned: firmware-data-feeds
  title: Firmware: feed updates received, kept across reboots, and read by widgets with their age
  brief: Milestone 6 (product spec 3.3, 4). The decoder for feed update against the fixtures; a feed store
    that keeps each subscribed feed's last value in flash with its refresh time, bounded in size; the
    imports of `abi-data-feeds` in the device runtime, and a widget run when its feed changes. With no
    backend the widgets keep the last values and the age grows, so they can show staleness (the offline
    rule). The conformance scenes of that ABI version pass on the board. HIL tests push a feed, read it in a
    test widget, and reboot offline.
  after: abi-data-feeds
  class: class:product
- planned: simulator-data-feeds
  title: Simulator: the browser engine reads the same normalised feeds from the backend
  brief: Milestone 6 (product spec 7.1). The browser engine implements the feed imports and passes their
    conformance scenes; in the editor the simulator is given the current values and ages of the feeds the
    draft's placements declare, from the API and live channel of `backend-feed-framework`, and follows
    their changes, so the draft shows what the
    board would. A feed with no value yet and a stale feed can be previewed. The pickers are
    `web-feed-pickers-and-integrations`.
  after: abi-data-feeds
  class: class:product
- planned: web-feed-pickers-and-integrations
  title: Web app: the transit-stop and calendar-source pickers, and the integrations page
  brief: Milestone 6 (product spec 7.4, 5.1). The named pickers `transit-stop` (city, then search by name
    or near a location) and `calendar-source` (an ICS URL the owner pastes, or a calendar of a connected
    Google account) in the generated config form; an integrations page to connect, see and revoke Google
    Calendar; a URL field with the limits of `backend-url-feeds` explained where a widget's config asks for
    a URL. Its UI design covers the two pickers and the integrations page at the three viewports.
  after: backend-transit-munich, backend-integrations-and-google-calendar, backend-url-feeds
  class: class:product
- planned: builtin-transit-widget
  title: Built-in widget: transit departures for a stop in NYC or Munich
  brief: Milestone 6 (product spec 11, 10). The transit widget in `widgets/` on the Rust SDK: a stop
    chosen with the `transit-stop` picker, the next departures with line, destination and minutes, optional
    filters by line or direction, and a visible stale state from the feed's age. Manifest with its declared
    feed, config JSON Schema, size constraints, golden frames from feed fixtures, its module in the firmware
    image. Its UI design covers both cities at the default and minimum sizes, and the stale and empty
    states. The spec gives its measured call time against the budget.
  after: firmware-data-feeds, simulator-data-feeds, backend-transit-munich
  class: class:product
- planned: builtin-calendar-widget
  title: Built-in widget: upcoming events from a calendar source
  brief: Milestone 6 (product spec 11, 10). The calendar widget in `widgets/` on the Rust SDK: a source
    chosen with the `calendar-source` picker, the upcoming events with day, time and title in the board's
    timezone, all-day events, and stale and empty states. Manifest with its declared feed, config JSON
    Schema, size constraints, golden frames from feed fixtures, its module in the firmware image. Non-Latin
    titles draw in Unifont. Its UI design covers the default and minimum sizes and the states. The spec
    gives its measured call time against the budget.
  after: firmware-data-feeds, simulator-data-feeds, backend-calendar-ics
  class: class:product
- planned: hil-feeds-end-to-end
  title: End-to-end on the rig: transit and calendar on the board, fresh and stale
  brief: Milestone 6's proof (product spec 13, 4). A HIL test with a backend on the laptop whose upstreams
    are served from the recorded responses: a screen with the transit and calendar widgets shows the
    expected frames, a changed upstream reaches the panel, and with the backend stopped the widgets show
    staleness while the board keeps rendering. The load check runs on a screen of all five built-in widgets.
    The run is written up in `dev-logs/` and `sdk/widget-budget.md` is updated. It changes no product
    behaviour.
  after: builtin-transit-widget, builtin-calendar-widget, web-feed-pickers-and-integrations
  class: class:product
- planned: backend-screens-switching-and-rules
  title: Backend: several screens per board with switching, rules and transitions in the config
  brief: Milestone 7 (product spec 8.1, 8.2, 8.4, 5.1). Extend the wire crate's types and the store from
    one applied screen to a board's set of screens: which is shown by default, rotation with a dwell per
    screen, a schedule by time of day, rules (when placement X emits event E, show screen Y for N seconds,
    with a cooldown), and the transition into each screen (cut or fade). The config push carries the set,
    with schemas, fixtures and a migration of boards that have one screen. The API gains create, rename,
    delete and reorder of screens, duplicate, and duplicate to another board of the same account (assets
    copied, config values kept). The backend validates rules against the events the placements' manifests
    declare and evaluates none of them.
  after: hil-feeds-end-to-end
  class: class:product
- planned: abi-events
  title: Widget ABI: emitting named events, and the background tick of a hidden screen
  brief: Milestone 7 (product spec 3.2, 3.3, 8.2, 10). Add to the ABI document, the Rust SDK, the test
    host and the conformance scenes: an import that emits one of the events the manifest declares (an
    undeclared name is refused), with a cap on the rate; and the inactive-screen rule: a placement on a
    hidden screen whose manifest declares events gets a tick at about 1 Hz with no layer to draw on, and any
    other placement on a hidden screen does not run. Scenes cover an emit, an undeclared emit and a hidden
    emitter. The hosts are `firmware-events-and-rules` and `simulator-events-and-transitions`.
  after: hil-feeds-end-to-end
  class: class:product
- planned: firmware-screens-and-switching
  title: Firmware: a board's screens in flash, with rotation, schedule, cut and fade
  brief: Milestone 7 (product spec 8.1, 8.4, 3.2, 4). The decoders for the extended config push; every
    screen of the set stored, one shown; one switching mechanism that the default screen, rotation with
    each screen's dwell, and the schedule by time of day in the board's timezone use, all working with no
    backend, and that the rules, overrides and the manual switch of later children reuse (the switch-screen
    message and its handling are `backend-live-control-and-telemetry` and
    `firmware-live-control-and-telemetry`). The transition into a screen is a cut
    or a fade done by the compositor between two composed frames, at 60 Hz within the frame budget (measure
    it). Placements of a hidden screen are stopped and their memory freed, except those the inactive-screen
    rule keeps, which `firmware-events-and-rules` adds. A board that held one screen keeps showing it after
    the update. HIL tests cover rotation, the schedule and an offline reboot.
  after: backend-screens-switching-and-rules
  class: class:product
- planned: firmware-events-and-rules
  title: Firmware: widget events, rules evaluated on the board, and the background tick
  brief: Milestone 7 (product spec 8.2, 3.2). The device runtime implements `abi-events`: the emit import,
    the 1 Hz tick with no drawing for event-emitting placements of hidden screens, within a budget that
    leaves the shown screen at 60 Hz. A rule engine on the board: when placement X emits E, show screen Y
    for N seconds and then return to what the switching would show, with the rule's cooldown; rules work
    offline and survive a reboot with the config. The temporary screen is a priority level above rotation
    and schedule that `firmware-overrides` reuses. HIL tests fire a rule from a test widget on a hidden
    screen.
  after: abi-events, firmware-screens-and-switching
  class: class:product
- planned: simulator-events-and-transitions
  title: Simulator: events, rules, screen switching and transitions in the browser engine
  brief: Milestone 7 (product spec 7.1, 8). The browser engine implements the emit import and the
    hidden-screen tick and passes their conformance scenes, and gains the same screen model as the board: a
    set of screens, the rule engine, rotation and schedule driven by the engine's clock, and the cut and
    fade, with golden frames for a fade shared with the test host. The embedding page can ask which screen
    is shown and why, and can advance time. The editor's use of it is `web-screens-and-rules-editor`.
  after: abi-events, backend-screens-switching-and-rules
  class: class:product
- planned: web-screens-and-rules-editor
  title: Web app: a board's screens, their switching, and the rule editor
  brief: Milestone 7 (product spec 8.1, 8.2, 8.4, 5.1, 7.3). A screen list per board with create, rename,
    reorder, delete, duplicate and duplicate to another board; each screen edited as a draft in the layout
    editor, with apply pushing the whole set; rotation and dwell, the schedule by time of day, the
    transition per screen, and a rule editor that offers only the events the placed widgets declare. The
    simulator previews rotation, a schedule at a chosen time and a rule firing. Its UI design covers the
    list, the switching settings and the rule editor at the three viewports.
  after: simulator-events-and-transitions
  class: class:product
- planned: backend-overrides-and-tokens
  title: Backend: overrides pushed by the owner or through a per-board token endpoint
  brief: Milestone 7 (product spec 8.3, 4, 5.5). The override family in the wire crate with schemas and
    fixtures: a message or a gif shown for N seconds, replace and not queue, newest wins, and a clear. A gif
    is transcoded at the panel's size through the pipeline of `backend-assets` under a cap. An API for the
    owner, and a token-authenticated HTTP endpoint with per-board tokens the owner creates, names, lists and
    revokes (stored hashed, shown once, rate-limited, able to push and clear overrides on that one board and
    nothing else), documented for scripts, Home Assistant and phone shortcuts. The budget ladder's notice on
    boards is sent as a backend override at its first level. An override for an offline board is dropped,
    not queued. The token check is under a sensitive path the spec names.
  after: backend-screens-switching-and-rules
  class: class:product
- planned: firmware-overrides
  title: Firmware: overrides shown at top priority, replaced by the newest
  brief: Milestone 7 (product spec 8.3). The decoder for the override family; a message drawn by the host
    in a host font (wrapped or scrolled to fit) or a gif blitted from the frames received, shown above every
    screen for its seconds through the priority mechanism of `firmware-events-and-rules`, replaced at once
    by a newer override, removed by a clear, and never stored: after a reboot the board shows its screens.
    Rendering holds 60 Hz while an override's frames arrive. HIL tests push a message, replace it, and let
    one expire.
  after: backend-overrides-and-tokens, firmware-events-and-rules
  class: class:product
- planned: backend-live-control-and-telemetry
  title: Backend: live control, live-edit patches and board telemetry over the relay
  brief: Milestone 7 (product spec 7.5, 7.3, 4). In the wire crate with schemas and fixtures: the board
    settings (brightness, on or off, the sleep schedule), the control messages (switch screen, pause and
    resume), the live-edit patch family (a change to a placement of a draft that the board shows without
    storing), and the telemetry family (heap, PSRAM, fps, uptime, signal). Settings are stored per board and
    sent on connect; the update window of `backend-ota-distribution` becomes the sleep window when a
    schedule is set. An API and the live channel of `backend-widget-reports` give the web app a board's
    state and recent telemetry, kept for a short bounded time. Patches are relayed only from the owner's
    session, rate-limited, and never change the applied config.
  after: backend-overrides-and-tokens
  class: class:product
- planned: firmware-live-control-and-telemetry
  title: Firmware: brightness, on and off, the sleep schedule, pause, live-edit patches and telemetry
  brief: Milestone 7 (product spec 7.5, 7.3, 3, 4). The decoders and behaviour for the settings and
    controls of `backend-live-control-and-telemetry`: brightness within the USB-safe limit at boot, panel on
    and off, a sleep schedule kept in NVS that works offline and gives OTA its window, pause and resume of
    widget updates, switch screen. Live-edit patches change a working copy the board shows; they are never
    written to flash, and the board returns to its applied screen when the session ends, the relay drops or
    a timeout passes, so an unfinished screen never replaces a working one. Telemetry is sent at a low rate
    from the network core. HIL tests cover a patch session that is abandoned and a sleep window.
  after: backend-live-control-and-telemetry, firmware-overrides
  class: class:product
- planned: web-live-control
  title: Web app: the live control panel, per-board tokens, and the board's telemetry
  brief: Milestone 7 (product spec 7.5, 8.3). A control panel per board: switch screen, brightness, on and
    off, the sleep schedule, pause and resume, push an override (a message, or a gif from the asset library,
    for N seconds) and clear it, and reboot; the board's telemetry (fps, heap, connection) shown live; and
    the override tokens: create, name, copy once, list and revoke, with a copyable example request. Controls
    show the board's confirmed state, not the last click. Its UI design covers the panel and the tokens at
    the three viewports, the phone first.
  after: backend-live-control-and-telemetry, web-screens-and-rules-editor
  class: class:product
- planned: web-live-editing
  title: Web app: the live toggle streams the draft to the board, and apply finalises
  brief: Milestone 7 (product spec 7.3). A live toggle in the layout editor: while on, changes to the
    draft are sent to the board as debounced patches (a few hundred milliseconds), with the board's
    acknowledgement shown; the draft stays a draft, apply finalises it, and leaving the editor, turning the
    toggle off or losing the connection returns the board to its applied screen, which the editor says. A
    second session editing the same board is told. Tests cover the debounce and the return to the applied
    screen. Its UI design covers the toggle's states at the three viewports.
  after: web-live-control
  class: class:product
- planned: hil-screens-events-and-overrides
  title: End-to-end on the rig: rotation, a rule firing, an override by token, and a live edit
  brief: Milestone 7's proof (product spec 13, 8). A HIL test with a backend on the laptop: a board with
    three screens rotates, a test widget's event fires a rule, an override pushed through the token endpoint
    replaces the screen and expires, a live-edit session changes the panel and is abandoned, and the sleep
    window turns the panel off, each checked on the board's frames and status. The load check runs during a
    fade. The run is written up in `dev-logs/`. It changes no product behaviour.
  after: firmware-live-control-and-telemetry, web-live-editing
  class: class:product
- planned: backend-marketplace-publishing
  title: Backend: namespaces, and publishing a widget version with validation
  brief: Milestone 8 (product spec 9.1, 10, 5.5). An account claims a namespace (the owner part of
    `owner/widget`; the rules for names and for reserved ones are the spec's) and publishes versions of a
    widget under it. Each upload is validated before it is stored: valid WebAssembly, only the ABI's
    imports, the module's size and declared memory within the ABI's caps, the four exports present, a
    manifest that validates against the schema with a version not yet published, and an OSI-approved licence
    from a list in the repository. The validator parses the module and never runs it; it is under the
    sandbox sensitive path, which the spec names. Published versions are immutable; there is no review
    before publish. Publishing exists only when the instance is configured as the marketplace's home, and
    stops at the budget ladder's second level. Report and takedown are
    `backend-marketplace-install-and-takedown`.
  after: hil-screens-events-and-overrides
  class: class:product
- planned: backend-marketplace-install-and-takedown
  title: Backend: the catalogue, installing a pinned version on a board, updates, report and takedown
  brief: Milestone 8 (product spec 9.1, 3.4, 4). A catalogue API (search, a widget's page data, its
    versions and manifest); installing a widget on a board pins a version, after the ABI range check of
    `backend-abi-range-enforcement`; per installed widget the owner chooses auto-update or manual, and a new
    version whose declared feeds, update rate or storage use grew is never applied without the owner. The
    module reaches the board over the asset push family with its hash, and the built-in widgets stay in the
    image. Report by any account with a reason; takedown by the maintainer's admin action removes a version
    or a widget from the catalogue and tells owners who have it installed, whose boards keep running the
    copy they hold unless the takedown says it must stop. The admin action is under a sensitive path the
    spec names.
  after: backend-marketplace-publishing
  class: class:product
- planned: firmware-installed-widgets
  title: Firmware: marketplace modules received, verified, stored and run beside the built-in ones
  brief: Milestone 8 (product spec 9.1, 3.1, 3.4). The board accepts a module over asset push, checks its
    hash and the ABI version against its range, stores it in LittleFS within a budget for modules, and loads
    it for the placements that name it, under the same memory caps, per-call budget and
    disable-after-overruns rule as a built-in widget; a module no stored screen names is removed. The
    interpreter loads the bytes the browser runs (ADR 0019). A module that fails to load is reported as a
    widget error and the rest of the screen applies. HIL tests install a test module, run it offline after a
    reboot, and refuse one with a wrong hash.
  after: backend-marketplace-install-and-takedown
  class: class:product
- planned: backend-self-host-marketplace-fetch
  title: Backend: a self-hosted instance fetches widgets from the maintainer's marketplace
  brief: Milestone 8 (product spec 9.3). A self-hosted backend reads the catalogue and fetches modules
    from the hosted marketplace over its public API, at a configurable URL that defaults to the hosted
    instance, checks each module's hash and runs the same validation before it installs one on a board, and
    caches what its boards use so they keep working when the marketplace is unreachable. Publishing,
    namespaces and reports stay on the hosted instance, so there is one trust root; a takedown reaches a
    self-hosted instance at its next fetch. One source only; federation is not v0.
  after: backend-marketplace-install-and-takedown
  class: class:product
- planned: web-marketplace-browse-and-install
  title: Web app: browsing the marketplace, the permission sheet, and a board's installed widgets
  brief: Milestone 8 (product spec 9.1, 7.1). A marketplace section: search and browse, a widget's page
    with its simulator preview, versions, licence and author; an install screen that is a permission sheet
    (declared feeds, update rate, storage use, events) before anything reaches the board; a board's
    installed widgets with the pinned version, the auto-update or manual choice, an update that needs
    consent because its permissions grew, remove, and report. Installed widgets appear in the layout
    editor's palette beside the built-in ones. Its UI design covers browse, the widget page, the permission
    sheet and the installed list at the three viewports.
  after: backend-marketplace-install-and-takedown
  class: class:product
- planned: web-marketplace-publishing
  title: Web app: claiming a namespace and publishing a widget version
  brief: Milestone 8 (product spec 9.1). Screens for an account to claim its namespace, upload a module
    with its manifest, see each validation failure in terms an author can act on, preview the widget in the
    simulator before publishing, publish, and see its versions, installs and reports; and the maintainer's
    takedown screen. Hidden on an instance that is not the marketplace's home. Its UI design covers these
    screens at the three viewports.
  after: web-marketplace-browse-and-install
  class: class:product
- planned: sdk-assemblyscript
  title: The AssemblyScript SDK, held to the same golden frames
  brief: Milestone 8 (product spec 9.2, 13). An SDK in `sdk/assemblyscript/` that covers the whole ABI as
    it stands after milestone 7 (drawing, fonts, host animations, config, time, feeds, events, the store,
    logs), with a build that yields a module within the ABI's limits and no import outside it. A sample
    widget written with it reproduces one of the conformance scenes' golden frames on the test host, in the
    browser and on the board, and CI builds and checks it. Where AssemblyScript's runtime cannot meet a
    limit, the SDK says which runtime options it requires. The template and the guide are
    `sdk-templates-and-guide`.
  after: hil-screens-events-and-overrides
  class: class:product
- planned: sdk-templates-and-guide
  title: A widget template per SDK, the published ABI specification, and the SDK guide
  brief: Milestone 8 (product spec 9.2, 14). A template for each SDK (Rust and AssemblyScript) that builds
    a publishable widget with its manifest, a test against the test host and a local simulator run, kept
    building by CI; and the SDK guide under `docs/`: writing a first widget, the ABI specification and its
    versions, the published widget budget, the manifest, feeds, events and storage, testing with golden
    frames, and publishing. Product spec 9.2 asks for a template repository per SDK: the templates live in
    `sdk/` (product spec 14), and creating the two public repositories that mirror them is a capability
    question to the maintainer, since the App reaches only this repository.
  after: sdk-assemblyscript, web-marketplace-publishing
  class: class:product
- planned: hil-marketplace-install
  title: End-to-end on the rig: publish a widget, install it, and see its frame
  brief: Milestone 8's proof (product spec 13, 9). A HIL test with a backend on the laptop acting as the
    marketplace's home: the AssemblyScript sample is published under a test namespace, an upload with a
    forbidden import is refused, the widget is installed on the rig's board through the permission sheet's
    API, its frame equals the golden frame, a new version waits for consent, and a takedown is shown to the
    owner; a second backend configured as self-hosted fetches and installs the same widget. The run is
    written up in `dev-logs/`, with what remains before v0 can be called complete listed as findings. It
    changes no product behaviour.
  after: firmware-installed-widgets, backend-self-host-marketplace-fetch, sdk-templates-and-guide
  class: class:product
