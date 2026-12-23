# 224. Firmware: screen configs stored in flash, applied from the relay and rendered with no backend

Status: written 2026-12-11 for issue #440, the planned child
`firmware-screen-config` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks two units of
[182-firmware-relay-client](../182-firmware-relay-client/spec.md): AC-7 (by
AC-5 and AC-6) and AC-15 (by AC-18); three units of
[128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md): AC-9 (by
AC-10), AC-10 (by AC-13) and AC-12 (by AC-12); and one unit of
[191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md):
AC-8 (by AC-19). It also marks AC-11 of spec 128 (by AC-1); four units of
[111-backend-workspace-and-relay-stub](../111-backend-workspace-and-relay-stub/spec.md):
AC-9, AC-10, AC-12 and AC-14 (by AC-17); and three units of
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md):
AC-8, AC-12 and AC-13 (by AC-18). The five specs are built (issues #433,
#431, #436, #432 and #428 closed), so the marks are plain and this spec's
build carries them out.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Geometry is configuration", "Rust types are the source of
the wire format", "Firmware is tested on the board", "Checks arrive with the
layer") and its planned child `firmware-screen-config`;
[product spec](../../docs/product-spec.md) sections 3 (LittleFS for configs
and assets, two cores), 3.2 (a layer per placement, the compositor), 4 (the
hello with firmware version and panel geometry, config push, the offline
rule), 11 (the clock), 12 (milestone 2: a screen config in flash, one
built-in widget) and 13 (relay round-trips against fixtures from `schemas/`,
host-side unit tests for compositor and CBOR);
[design-tree](../../docs/design-tree.md) R2.Q8 (layout after the spike) and
R5.Q3 (hand-written decoders tested against generated fixtures);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md) (the CBOR
shape, a config as its RFC 8785 text, unknown fields refused, the limits);
[ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md)
(the config bytes a widget reads);
[ADR 0019](../../docs/decisions/0019-wasm-execution-mode.md) (the
interpreter and the 5500 µs budget);
[spec 210](../210-screen-config-and-type-sharing/spec.md) (the types, the
fixtures and their index), [spec 216](../216-first-builtin-widget/spec.md)
(the clock, its manifest and golden frames),
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-8 to AC-11 (what
the backend's relay sends and expects; not yet built, and nothing here needs
it), [spec 111](../111-backend-workspace-and-relay-stub/spec.md) (the stub),
[spec 123](../123-firmware-panel-driver/spec.md) (the panel configuration)
and [spec 106](../106-firmware-project-and-hil/spec.md) (the HIL workflow).

## 1. Goal

The board runs the screen the backend sends it, and keeps running it with no
backend:

- flash gains a LittleFS partition, and the last applied screen is one file
  in it;
- every relay connection starts with a hello carrying the firmware's
  version and the panel's geometry, written by a hand-written CBOR encoder;
- a config push is read by a hand-written decoder, checked, applied by
  building a layer and a widget instance for each placement it names, and
  then stored;
- the built-in clock ships in the image, and a placement names it as
  `panelator/clock`;
- at boot the board renders the stored screen before any network exists
  (the offline rule);
- the decoders are tested on the host against every fixture of
  `schemas/product/fixtures/`, the screen-to-scene step and the compositor
  against the suite's golden frames, and push, apply and offline boot on the
  rig.

## 2. Out of scope

- **Identity, WiFi provisioning, claiming, factory reset, what an
  unprovisioned or unconfigured board shows**: `firmware-provisioning`. The
  network configuration stays where spec 182 put it. A board with no stored
  screen shows the build's live scene as before (AC-10).
- **The time of day.** The platform's clock stays spec 128's (the live
  scene's start time plus the time since the content loop started); no SNTP
  and no timezone setting arrive here, so the clock widget on a board does
  not yet show the real time; no planned child of the design names that
  work, which the spec stage reported as a finding. Checking a
  certificate's dates stays as spec 182 left it.
- **Assets on the board.** The partition is sized for them; storing,
  receiving and blitting them is `firmware-assets`. A pushed screen has no
  assets.
- **An acknowledgement of a push, the board telling the backend what it
  refused or holds, logs to the web app**: the wire has no such message
  (spec 210); `backend-widget-reports` and the telemetry children add them.
  A refusal is seen on the console and in the status line only.
- **Widgets that are not in the image**: `firmware-installed-widgets`. A
  placement naming one is in error (AC-8).
- **Several screens, switching, transitions, per-placement opacity, live-edit
  patches**: milestone 7. One screen is stored and shown; every placement is
  opaque.
- **OTA and its partition layout**: `firmware-ota`, which re-lays the table
  before any board is in the field (section 5).
- **The backend and the web app.** Nothing under `backend/crates/wire/`,
  `backend/crates/server/`, `schemas/`, `web/`, `widgets/` or `sdk/`
  changes. The relay stub gains one option and one event as test equipment
  (AC-17). Running the rig against the backend of spec 217 is
  `hil-provision-claim-push`.
- **Reading a frame back from the live panel.** The rig checks the clock's
  frames in the conformance run (AC-13) and the applied screen by its lines
  (AC-19); `hil-provision-claim-push` adds the frame read-back.
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  `agents/`, the sensitive-path list or the review criteria.

## 3. Acceptance criteria

Terms. *The index* is `schemas/product/fixtures/index.json`. *A kind* is one
of the decode errors of spec 210 AC-6: `malformed`, `trailing-bytes`,
`unknown-type`, `shape`, `limit`. *The board's panel* is the panel
configuration's total width (`PANEL_WIDTH` × `PANEL_CHAIN`) and height (spec
123 AC-2). *The message* is the bytes of one config push as received. *The
screen's SHA-256* is the SHA-256 of the message. *Portable* code includes no
ESP-IDF header and is built and tested by `firmware/scripts/check-host.sh`.

**Storage**

- AC-1. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-5: the `factory` app partition is 5 MB. **A LittleFS partition, mounted at boot.** The build uses its own
  partition table, `firmware/partitions.csv`: `nvs` and `phy_init` at the
  offsets and sizes of the table used until now, one `factory` app
  partition of 3 MB, and `storage` (type `data`, subtype `littlefs`) of 4 MB
  as the last 4 MB of the 16 MB flash. Both execution modes use it. LittleFS
  comes from the ESP Component Registry's `joltwallet/littlefs`, its version
  pinned by `firmware/dependencies.lock`. Given a boot, when the main task
  runs, before the render task starts, then `storage` is mounted at
  `/storage`; given it does not mount, then it is formatted and mounted
  once more. One line follows: `panelator storage state=mounted total=<bytes>
  used=<bytes>`, `state=formatted` with the same fields after a format, or
  `state=failed` with no other field when neither works. Given `failed`,
  then the board runs as with no stored screen and stores nothing (AC-9),
  and never restarts for it.

- AC-2. **The screen store.** A portable module keeps one screen as one
  file under a base directory, through the C library's file functions
  (which the device maps to LittleFS and the host tests to a temporary
  directory). `save(message)` writes the bytes to `screen.tmp`, flushes and
  closes it, and renames it over `screen.cbor`; `load` returns the bytes of
  `screen.cbor`, at most 65536, or that there is none. Given a save that
  fails at any step (a host test injects a failure at each), then
  `screen.cbor` holds what it held before and the failure is returned; given
  a `screen.tmp` left behind, then the next `load` or `save` removes it; given
  a `screen.cbor` longer than 65536 bytes or unreadable, then `load` reports
  it as invalid and leaves it. The stored bytes are the message, unchanged:
  what is read at boot goes through the same decoder and checks as a push
  (AC-10). Nothing else is written under `/storage` by this spec.

**Messages**

- AC-3. Amended by [227-wire-limits-are-the-boards](../227-wire-limits-are-the-boards/spec.md) AC-1: the decoder holds at most 16 placements and returns `limit` for more. **A hand-written decoder for the config push.** A portable function
  takes bytes and fills a fixed-size screen value (the panel, the count, and
  for each of at most 64 placements `id`, the widget's `namespace`, `name`
  and `version`, `x`, `y`, `width`, `height`, `z` and `config`, each text as
  a pointer and length into the given bytes), or returns a kind. It
  allocates nothing, does not recurse without a bound, and reads no byte
  outside the buffer. It follows ADR 0027 decision 4 and spec 210 AC-6:
  - one CBOR map with text keys; members in any order; `type` must be
    `config_push`;
  - `malformed`: not one well-formed item (spec 182 AC-7's check, kept);
    `trailing-bytes`: bytes after the item; `unknown-type`: a text `type`
    other than `config_push`, with the name's place and length returned so
    the caller can count it; `shape`: `type` missing or not text, a missing,
    unknown, repeated or mistyped member at any level, an integer that does
    not fit its field's type, text that is not UTF-8, and any tag, float,
    indefinite-length item or non-text key (the backend's encoder writes
    none of them); `limit`: a value of the right type outside a limit or
    rule of `BoardScreen::validate`: the ranges and patterns of spec 210
    AC-2 and AC-4, more than 64 placements, a config over 8192 bytes, a
    repeated placement id, `x + width` over the panel's width or
    `y + height` over its height. Where spec 210 AC-6 lets an out-of-range
    integer be `shape` or `limit`, the board's kind is the one the index
    gives for a fixture, and `limit` otherwise;
  - a head need not be in its shortest form.

  The board is never more lenient than `decode_backend_message` and
  `BoardScreen::validate` together: a message the Rust side refuses is
  refused here.

- AC-4. Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-2: fixture comparisons cover every applicable entry of firmware-supported schema/type pairs through positive type dispatch, with unsupported entries handled by its AC-3. Amended by [376-firmware-assets](../376-firmware-assets/spec.md) AC-2: the host tests read the fixtures of the asset messages and of a hello with `assets` again, through the board's decoder and encoders. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-4: the host tests leave out the fixtures of the asset messages and of a hello with `assets` until `firmware-assets` builds their code. Amended by [348-backend-widget-reports](../348-backend-widget-reports/spec.md) AC-2: the host tests leave out the `widget-logs` and `widget-error` fixtures until `firmware-widget-storage-logs-and-overruns` writes their encoders. Amended by [247-firmware-board-time](../247-firmware-board-time/spec.md) AC-2: the host tests read the `time` fixtures again, through the board's decoder of `time`. Amended by [233-backend-board-time](../233-backend-board-time/spec.md) AC-2: the host tests leave out the `time` fixtures until `firmware-board-time` builds their decoder. **The decoder and the encoder are tested against the fixtures of
  `schemas/`.** A generator under `firmware/scripts/` turns the index, every
  `.cbor` file it lists and the `.json` twin of every accepted relay message
  into C tables when the host tests are built; nothing from
  `schemas/product/` is copied into `firmware/` by hand, and a fixture added
  to the index later is tested without a change to the test. Given the host
  tests, then for every index entry whose schema is
  `backend-message.schema.json`: an accepted `.cbor` fixture decodes to
  exactly the value of the file the index names (every field of every
  placement, the config's bytes included), the reordered variant too; a
  rejected one returns the kind the index names. For the entries of
  `board-message.schema.json`: the encoder of AC-5, given the values of an
  accepted fixture's twin, writes the bytes of its `.cbor` file. Given the
  generated tables hold no accepted config push, no rejected one or no
  hello, then the test fails rather than pass on nothing. Under the address
  and undefined-behaviour sanitizers: every truncation of every accepted
  config push returns `malformed`; every single-byte change of each returns
  a value or a kind; and 100,000 inputs of up to 4096 random bytes (a fixed
  seed) do too, none reading outside its buffer. These are the firmware's
  relay round-trip tests of product spec 13.

- AC-5. Amended by [376-firmware-assets](../376-firmware-assets/spec.md) AC-3: the hello gains the optional last member `assets`, the assets the board holds. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-14: the filler of a built rate above 0 is sent only given `trust=ca`. **The hello.** A portable encoder writes `BoardMessage::hello` as
  spec 210 AC-6 fixes the bytes: a map of three members in the order `type`,
  `firmware_version`, `panel` (`width`, then `height`), definite lengths,
  shortest heads. It returns 0, writing nothing, for a version that is not 1
  to 64 bytes each 0x20 to 0x7e, a side outside 1 to 16384, or a buffer too
  small. On the device `firmware_version` is `0.0.0-dev+g<sha>`, with `<sha>`
  the commit of the boot banner cut to 40 characters, until
  `firmware-release-workflow-and-signing` gives images a version; `panel` is
  the board's panel, read from the panel configuration and written nowhere
  else. Given the WebSocket of spec 182 AC-5 is up, then the first frame the
  board sends on it is one binary frame holding the hello, on every
  connection, before any filler; given it cannot be sent, the connection is
  closed and retried by spec 182 AC-6. The filler of spec 182 AC-7 stays as
  a build option for measurement, its default rate now 0: the default image
  sends nothing but messages, since the backend of spec 217 closes a
  connection on a frame that is no message.

- AC-6. Amended by [235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-5: `challenge`, `claim_code`, `claimed` and `factory_reset` are read by their own decoders and are no longer `unknown-type`, and one that fails is counted in `msg_refused`. **Frames from the backend.** After the hello, given a binary frame
  of at most `max_down` bytes (`PANELATOR_RELAY_MAX_DOWN`, 256 to 65536,
  default now 65536; the receive buffer is allocated once, before the first
  attempt, from PSRAM), then the relay task counts it as spec 182 AC-7 does
  (`rx`, `rx_bytes`, and `rx_malformed` when it is not well-formed CBOR) and
  decodes it (AC-3). Given a config push, then it goes through AC-7 to AC-9.
  Given `unknown-type`, then it is counted (`rx_unknown`) and dropped: a
  family this firmware does not know yet (ADR 0027 decision 4). Given a
  well-formed frame whose top level is not a map, as the stub's downlink
  filler is (spec 111 AC-9: one CBOR byte string), then the decoder still
  returns `shape`, but the relay task treats it as `unknown-type`: counted
  (`rx_unknown`) and drops it with no line and no `push_refused`: filler is
  not a refused screen. Given any other kind, then it is counted (`push_refused`), reported (AC-14) and
  dropped. No frame's content closes the connection, restarts the board or
  stops the picture: the backend sends the applied screen again after every
  hello (spec 217 AC-10), so closing on a refused push would loop. A frame
  over `max_down` and a text frame close the connection as spec 182 AC-7
  says. No line holds a frame's content, a config's text or a widget's
  config.

**Applying a screen**

- AC-7. Amended by [316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-5: the board also refuses overdeep configs with reason config-depth and placement diagnostics before unchanged detection or replacing the running screen. **What the board checks beyond the decoder.** Given a decoded
  screen whose panel is not the board's panel, then it is refused with
  reason `panel` (a screen is laid out for one geometry; the board neither
  clips nor scales it, and the backend of spec 217 sends none). Given more
  placements than the widget host runs (`WH_MAX_PLACEMENTS`, 16), then it is
  refused with reason `placements`. A refused screen changes nothing: the
  running screen keeps running, its widgets keep their state, and the store
  is not written.

- AC-8. Amended by [376-firmware-assets](../376-firmware-assets/spec.md) AC-16: the test image's table has one more row, the spike's image module, which no manifest names. Amended by [242-screen-scene-shared-vectors](../242-screen-scene-shared-vectors/spec.md) AC-3: the portable function (`wh_screen_build`) also meets every case of the shared screen-to-scene vectors `sdk/conformance/screen-scene/vectors.json`, which the editor's `screenScene` meets too. **The built-in widgets, and a placement's widget.** The build
  writes a table of the image's built-in widgets, one row each: namespace,
  name, version and the module, the first three read from the widget's
  `manifest.json` at build time (for this spec one row, from
  `widgets/clock/manifest.json`). A portable function turns a decoded screen
  into the widget host's scene definition: for each placement, in the
  message's order, the module of the row whose namespace, name and version
  all equal the placement's, the placement's `x`, `y`, `width`, `height` and
  `z`, opacity 255, and the config's bytes exactly as the message holds them
  (ADR 0018: the bytes `config_read` gives). Given no row matches, then that
  placement is in error with the new token `missing`, draws nothing, and the
  others run. A version must match exactly: the simulator shows the version
  the screen names, and another version drawing in its place would break
  parity unseen. The scene's order of stepping and composition is the widget
  host's (ascending `z`, ties in the message's order: spec 107 AC-5).

- AC-9. Amended by [237-screen-fallback-is-the-previous-screen](../237-screen-fallback-is-the-previous-screen/spec.md) AC-1: a screen whose scene cannot be created falls back to the screen that ran before it, from its kept bytes, else the live scene, and the store is not read. **Apply, then store.** Given a screen that passed AC-3 and AC-7,
  then the relay task hands the message to the render task through a
  one-place mailbox (a newer message replaces one still waiting; the render
  task takes it between frames and is never made to wait for the relay
  task), and the render task destroys the running scene, creates the scene
  of AC-8 with the budgets of the live scene (`PANELATOR_WIDGET_BUDGET_US`,
  `PANELATOR_WIDGET_INIT_BUDGET_US`), prints its placement lines with
  `scene=screen`, and draws it from the next frame on. The message's bytes
  stay allocated, in PSRAM, for as long as their scene runs. Then the relay
  task saves the message (AC-2) and the `applied` line of AC-14 is printed
  with `stored=1`, or `stored=0` when the save failed or storage is
  `failed`: the screen runs either way, and a later boot shows what the
  store holds. Given the scene cannot be created (no memory), then the line
  says `state=failed reason=memory`, nothing is saved, and the board applies
  the stored screen as at boot (AC-10), or the live scene when there is
  none. WAMR is called from the render task only, as before. After the
  content loop has started the render task opens no file, and every write to
  `storage` is made by the relay task on core 0. An apply may cost frames
  (the scene is rebuilt and flash is written): they are counted as `late`
  like any other, and the content rate holds again in every status window
  that begins after the `applied` line.

- AC-10. Amended by [235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-10: a setup screen of spec 235 is drawn in place of the live scene while one applies, and a valid claim code is drawn over a stored screen. **Boot: the stored screen, with no backend.** Given a boot, when
  the widget runtime starts (after the conformance run, before the content
  loop), then the board loads the store (AC-2), decodes and checks the bytes
  as a push (AC-3, AC-7), and creates their scene (AC-8) as the first one
  shown; the line is `panelator screen source=boot state=applied ...`. This
  happens before networking starts and needs no WiFi, no relay and no
  network configuration: given a board with a stored screen and
  `net config=missing`, or a backend that never answers, then the board
  renders that screen at the content rate for as long as it is powered (the
  offline rule, product spec 4). Given no stored file, then the line is
  `source=boot state=none`; given a stored file that is invalid, fails to
  decode or fails AC-7 (another firmware wrote it, or the panel
  configuration changed), then `source=boot state=refused reason=<...>`, and
  the file is left for the next accepted push to replace. In both cases, and
  with `storage state=failed`, the board draws the build's live scene
  (`PANELATOR_LIVE_SCENE`) exactly as spec 128 AC-9 and spec 191 AC-2 have
  it. `PANELATOR_CONTENT=pattern` draws the pattern and applies no screen,
  stored or pushed; a push is then refused with reason `pattern`.

- AC-11. **The same screen again changes nothing.** Given a push whose
  SHA-256 equals that of the screen now running from a push or from the
  store, then the scene is not rebuilt, no widget is restarted, nothing is
  written to flash, and the line is `panelator screen source=push
  state=unchanged sha256=<...>`. This is the push that follows every hello
  (spec 217 AC-10). Given the running screen was applied with `stored=0`,
  then the same push saves it and the line carries `stored=<0|1>`.

**The clock in the image**

- AC-12. **The built-in clock ships in the image.** `build.sh` embeds
  `target/widgets/clock.wasm` (built by `sdk/rust/build-widgets.sh`, which it
  already runs) beside the modules of spec 128 AC-12, in both execution
  modes (in `aot`, compiled like the others after the memory check). The
  module line of spec 191 AC-4 is printed for it, and after the module lines
  one line per built-in widget: `panelator widget namespace=<ns> name=<name>
  version=<version> module=<name>`. `build.sh` also passes
  `PANELATOR_RELAY_UP_RATE`, when set in its environment, to the build as it
  passes `PANELATOR_WIDGET_BUDGET_US`. The image fits the `factory`
  partition of AC-1 in both modes.

- AC-13. **The clock's frames on the device.** The conformance run of spec
  128 AC-10 also runs the clock's scenes of `sdk/conformance/scenes/`
  (`clock-default`, `clock-formats`, `clock-minimum`, `clock-zones`), and the
  host tests of the widget host run them too. Given the `golden-frames` HIL
  test, then every frame the board prints for them equals the hash in
  `sdk/conformance/golden/<scene>/frames.json`: the same module gives the
  same frames on the board, in the Rust test host and in the browser
  (product spec 13). `tools/hil/board.json` lists the four scenes and, if the
  run needs it, a longer `conformance` timeout.

**Lines, and what must not change**

- AC-14. **Lines are portable texts.** Written by portable formatters with
  host tests, like the lines of spec 182 AC-11:

  ```
  panelator storage state=<mounted|formatted> total=<bytes> used=<bytes>
  panelator storage state=failed
  panelator widget namespace=<ns> name=<name> version=<version> module=<name>
  panelator hello bytes=<n> version=<firmware_version> w=<n> h=<n>
  panelator screen source=<boot|push> state=applied placements=<n> bytes=<n> sha256=<64 hex> stored=<0|1>
  panelator screen source=push state=unchanged sha256=<64 hex> [stored=<0|1>]
  panelator screen source=boot state=none
  panelator screen source=<boot|push> state=refused reason=<malformed|trailing-bytes|shape|limit|panel|placements|pattern|invalid>
  panelator screen source=<boot|push> state=failed reason=memory
  ```

  The hello line is printed once per connection, after the frame is sent.
  A placement of a screen prints spec 128's placement line with
  `scene=screen` and `module=` the widget's name, at apply and when it goes
  into error; its `detail` may be `missing`. The calls lines of spec 191
  AC-3 are printed for the running screen's placements. The status line
  gains, at its end and in this order, `screen=<live|config|pattern>`
  (`config` while a stored or pushed screen runs), `pushes=<n>` (config
  pushes received since boot), `push_refused=<n>` and `rx_unknown=<n>`
  (filler frames and unknown families). No
  earlier field moves or changes meaning.

- AC-15. **Geometry is configuration, and rendering keeps its core.** No
  file this spec adds or changes holds 128, 64, a chain length or a driver
  as a literal for the panel: the hello and the check of AC-7 read the panel
  configuration, and a host test applies a screen on two different panel
  sizes. The tasks of core 1 stay those of spec 182 AC-8's lists; the
  mailbox of AC-9 is guarded by a critical section that holds no call. The
  decoder, the encoder, the store, the screen-to-scene function and the
  formatters are portable; `main/` gains only glue.

**Tests**

- AC-16. **Host tests of the screen and the compositor.** Run by
  `check-host.sh` under the sanitizers: (a) the store's cases of AC-2; (b) a
  screen written in the test, one `panelator/clock` placement with config
  `{}` filling a 64×32 panel, goes through the function of AC-8 and the
  widget host in the conformance profile with `clock-default`'s clock, and
  its frames at that scene's ticks have the hashes of
  `sdk/conformance/golden/clock-default/frames.json`; (c) the decoded
  `config-push-three-placements.cbor`, with a table that gives its three
  widgets modules that each fill their layer with one colour, composes so
  that every pixel shows the placement highest in `z` that covers it, the
  later of two with equal `z`, and black where none does; (d) the same
  screen with an empty table leaves three placements `missing` and a black
  frame; (e) a screen with a wrong panel and one with 17 placements are
  refused with their reasons and leave a running scene as it was; (f) the
  same message twice is `unchanged`.

- AC-17. **The stub can greet and push.** `panelator-relay-stub serve`
  gains `--push-screen <file>` (`PANELATOR_STUB_PUSH_SCREEN`): a screen
  config as JSON, read once at start, validated, converted with
  `BoardScreen::from_screen_config` and encoded with `panelator_wire::encode`
  as a config push; an unreadable or invalid file names its problems on
  stderr and exits with status 2 without listening. Given a connection's
  first binary frame, when it decodes with `decode_board_message`, then the
  stub prints the event `hello` with `conn`, `firmware_version`, `panel`
  (`width`, `height`) and `bytes`, with or without the option; with the
  option it then sends the push as one binary frame, before any filler, and
  prints the event `push` with `conn`, `bytes` and `sha256`. A first frame
  that does not decode prints nothing new and is treated as before. Every
  other option, event, limit and status code of spec 111 is unchanged, and
  the stub's tests cover both events and the exit. The stub stays test
  equipment; it stores nothing.

- AC-18. **The harness around the new image.** (a) Wherever the harness
  flashes an image (a run's image and the last-good image, `restore`
  included), it erases the `storage` partition, found in the build's
  partition table as the NVS partition is; a table without `storage` (a
  last-good image from before this spec) is flashed as before. So every run
  starts with no stored screen, and the tests of specs 106, 123, 128, 182
  and 191 see the live scene as they did. (b) `hil.yml`'s build job sets
  `PANELATOR_RELAY_UP_RATE=5`, so the rig keeps judging rendering under
  milestone 1's load, and `board.json`'s `relay.up_rate` stays 5. (c) The
  tests of spec 182 AC-15 that count what the stub received expect each
  connection's first frame to be the hello, and the filler they count never
  adds a screen line or a `push_refused` (AC-6): the stub's `received` and
  `received_bytes` are the filler's plus one hello of the `hello` event's
  `bytes` per connection.

- AC-19. **Five HIL tests,** after `spike-load`, in this order, each skipped
  with a message when the one it starts from did not succeed, and failing
  with the lines seen and the stub's events otherwise. The screens are files
  under `tools/hil/screens/`, holding the
  `placements` as the web app would save them (`ScreenConfig` JSON); a
  committed file holds no `panel`, and the harness sets `panel` from
  `expected.panel` of `board.json` (one LED narrower for `screen-refused`)
  when it writes the file the stub reads, so no committed file holds the
  panel's size (AC-15). The stubs of these five tests run with
  `--down-rate 0`, so no filler follows the push, and `screen-refused` judges
  the rise of `push_refused` from the status line before the stub restart,
  which is 1, not its value.
  - `screen-hello`: this boot printed a storage line that is not `failed`
    and `screen source=boot state=none`. The harness starts the stub with
    `--push-screen` the clock screen (one `panelator/clock` placement, the
    manifest's version and default size, config `{}`); within
    `relay_connect` the stub's `hello` event carries `0.0.0-dev+g<sha>` of
    the commit under test and the expected panel, and the board printed the
    hello line with the same `bytes`.
  - `screen-apply`: within `screen_apply` of the stub's `push` event the
    board prints `screen source=push state=applied placements=1 ...
    stored=1` with the event's `sha256` and `bytes`, and a placement line
    `scene=screen i=0 module=clock ... state=running`. Then two status
    windows that begin after the `applied` line say `screen=config` and
    `pushes=1`, hold spec 182 AC-14's rendering rule, and the clock's calls
    line rises by its 1 Hz within tolerance.
  - `screen-repush`: the harness ends the stub and starts it again with the
    same screen; within `reconnect` a new `hello` event arrives and the
    board prints `state=unchanged` with the same `sha256`, no placement
    line, and the clock's `calls` did not start again from 0.
  - `screen-refused`: the stub is restarted with a screen laid out for a
    panel one LED narrower; the board prints `state=refused reason=panel`,
    the next status line says `screen=config` and `push_refused` risen by 1, the
    relay stays `connected`, and no `applied` line follows.
  - `screen-offline`: the harness ends every stub and resets the board.
    Within the boot's timeouts it prints `screen source=boot state=applied
    placements=1 ... sha256=<that of screen-apply>` and the clock's
    placement line `state=running`; then, with relay lines showing only
    `retry`, two status windows say `screen=config` and hold the content
    rate by spec 123's rule. This is the offline rule on the rig.

  `tools/hil/board.json` gains the timeout `screen_apply` and what these
  tests expect. Unit tests with the harness's fakes cover each test's pass,
  each failure message and each skip.

- AC-20. **Documents.** `firmware/README.md` gains: the partition table and
  why `storage` sits at the end; the store; the hello and the decoder's
  kinds; what the board refuses and that a refusal never closes the
  connection; apply and boot; the built-in widget table and `missing`; the
  lines and status fields of AC-14; the new tests; and it corrects "The
  traffic", "The live scene", "Conformance at boot" and the partition
  paragraphs to what this spec builds. `backend/crates/relay/README.md`
  gains the option and the two events; `tools/README.md` the erased
  partition and the screens directory.

## 4. Interfaces and files

> Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-2: a later firmware codec extends the positive type dispatcher, while new fixtures of an already supported type need no generator change.

Sensitive paths this spec's implementation changes or adds (each listed in
`agents/sensitive-paths.txt` by a glob):

- `firmware/main/relay.c`, `firmware/main/relay.h`: the hello, the receive
  path, the mailbox's sending side, the save.
- `firmware/components/panelator_core/pc_cbor.c`,
  `firmware/components/panelator_core/include/pc_cbor.h`: the reader's
  primitives beside the well-formedness check.
- `firmware/components/panelator_core/pc_cbor_msg.c`,
  `firmware/components/panelator_core/include/pc_cbor_msg.h` (new): the hello
  encoder and the config-push decoder, named so that the list's
  `firmware/**/pc_cbor*` covers them.
- `firmware/components/panelator_core/pc_net_lines.c`,
  `firmware/components/panelator_core/include/pc_net_lines.h`,
  `firmware/components/panelator_core/pc_net.c`,
  `firmware/components/panelator_core/include/pc_net.h`: the hello line and
  the new counters, where the implementation puts them there.
- `firmware/components/wasm/`: the screen-to-scene function, the token
  `missing`, the built-in widget table's type.
- `firmware/main/wasm/`: the runtime's glue (boot load, the mailbox's
  receiving side, swapping scenes).
- `firmware/components/panelator_core/wasm/`, `firmware/scripts/wasm/`: only
  if the implementation needs them (the clock in `aot`).
- `firmware/CMakeLists.txt`, `firmware/dependencies.lock`,
  `firmware/sdkconfig.defaults`, `firmware/sdkconfig.defaults.aot`,
  `firmware/README.md`.
- `tools/hil/`: the erase at flash and restore, the stub's new option and
  events in `relay-stub.ts`, the five tests, `board.json`,
  `tools/hil/screens/`, the changed network tests and every unit test.
- `backend/crates/relay/`: the option, the two events, their tests and the
  README (AC-17).
- `.github/workflows/hil.yml`: the build job's `PANELATOR_RELAY_UP_RATE`
  (AC-18).

Other files:

- `firmware/partitions.csv` (new); `firmware/main/Kconfig.projbuild` (the
  defaults of `PANELATOR_RELAY_UP_RATE` and `PANELATOR_RELAY_MAX_DOWN`);
  `firmware/main/main.c`, `firmware/main/render.c`, `firmware/main/tasks.h`
  only as glue needs; a storage component under `firmware/components/`
  (its `idf_component.yml` names `joltwallet/littlefs`; the mount; no
  network header).
- `firmware/components/panelator_core/`: the store, the screen's value type
  and the formatters, with headers under `include/`.
- `firmware/scripts/build.sh`, `firmware/scripts/gen_tables.py` (the clock's
  scenes, the widget table) and a generator of the fixture tables beside
  them, with its test.
- `firmware/test/host/`: `CMakeLists.txt` and the new tests.
- `backend/Cargo.lock`, if the stub's new dependency on `panelator-wire`
  changes it.
- `specs/182-firmware-relay-client/spec.md`,
  `specs/128-firmware-wasm-runtime/spec.md`,
  `specs/191-runtime-spike-measurement/spec.md`: the marks only, in this
  spec's PR. `tools/README.md`.

Interfaces other work builds on: the decoder and encoder (each later message
family adds its type beside them, with its fixtures tested by AC-4's
generator unchanged); the store's directory (`firmware-assets` adds files
beside `screen.cbor`); the built-in widget table (`builtin-text-widget` and
the rest add rows; `firmware-installed-widgets` adds widgets that are not in
the image); the mailbox and apply (`firmware-screens-and-switching`,
live-edit patches); the stub's `--push-screen` (`hil-provision-claim-push`
replaces the stub with the backend); the lines and status fields of AC-14
(later children add fields at the end, never reorder or remove).

## 5. Design notes *(agent's calls)*

- **The stored form is the message.** One decoder then reads what the relay
  sends and what flash holds, the fixtures test both, and a firmware with
  other rules refuses an old file by the same code as a bad push. A second,
  on-disk format would need its own tests and its own migration.
- **Apply, then store.** The offline rule promises the *last applied*
  screen. Storing first would let a reboot show a screen that never ran;
  applying first means a failed save costs only that a reboot shows the
  screen before it.
- **The old scene is destroyed before the new one is created.** Amended by [237-screen-fallback-is-the-previous-screen](../237-screen-fallback-is-the-previous-screen/spec.md) AC-1: the fallback is the screen that ran before, from its kept bytes, else the live scene. Sixteen
  instances may hold 4 MB of the 8 MB of PSRAM between them (four pages
  each), so two scenes cannot be promised to fit side by side. A screen that
  cannot be created falls back to the stored one.
- **A refused push never closes the connection.** The backend sends the
  applied screen after every hello and learns nothing of a refusal (the
  wire has no acknowledgement yet), so closing would reconnect and be
  refused for ever. For the same reason the default `max_down` rises to the
  range's top: a screen of sixteen placements with ordinary configs is far
  below it, and one above it still closes with 1009 as spec 182 has it,
  bounded by the backoff, until a later child lets the board answer.
- **Sixteen placements.** The wire allows 64 (ADR 0027); the widget host
  runs 16 (spec 128), a number the spike's memory and time were measured
  under. The board refuses more rather than raise a limit nobody measured.
- **A missing widget is one placement's error, not the screen's.** The
  backend's applied copy and the board's then name the same screen, the rest
  of it runs, and a firmware that has the widget shows it after its boot.
- **With no stored screen the board shows the build's live scene.** It
  keeps every test of milestone 1 as it is, in the same image, and nothing
  better exists to show before `firmware-provisioning` brings the
  unprovisioned screens.
- **The partition table.** A table of its own is needed for LittleFS, and
  the image with LittleFS and the clock is close to the stock table's
  1.5 MB app. `storage` sits in the last 4 MB so that `firmware-ota` can lay
  two app slots and `otadata` in the 12 MB before it without moving what
  boards hold. Until that child no board is in the field: the rig's board is
  flashed over serial and its screen is pushed again after a hello.
- **`joltwallet/littlefs`** is the component ESP-IDF's own documentation
  points to for LittleFS; it mounts into the VFS, which is what lets the
  store be portable C tested on the host.
- **The stub, not the backend, on the rig.** Spec 217 is not built, the
  design orders this child after specs 210 and 216 only, and the backend
  needs a database the runner does not have. The stub already runs there;
  an option that pushes a screen encoded by the wire crate, and an event
  that shows the hello decoded by it, test the board's hand-written code
  against the Rust source of the format on real hardware.
- **Filler off by default, on for the rig.** A product image must not send
  frames the backend closes on; the rig keeps the load, because holding
  60 Hz under traffic is what milestone 1 proved and every later run should
  keep proving.

## 6. Verification

- `firmware/scripts/check-host.sh` passes: formatting, clang-tidy, and the
  host tests of AC-2, AC-4, AC-5, AC-14 and AC-16 under the sanitizers.
  Removing a fixture's entry from the generated table, or flipping one byte
  of an accepted fixture in a scratch copy, makes AC-4's test fail naming
  the fixture.
- `backend/check.sh` passes with the stub's new tests (AC-17).
- `pnpm test` passes, including the harness's unit tests (AC-18, AC-19) and
  the workflow test for `hil.yml`.
- `firmware/scripts/build.sh` builds both modes; each image fits `factory`.
- The `hil` check passes on the implementation PR: the earlier tests as
  before, `golden-frames` with the clock's scenes (AC-13), and the five
  tests of AC-19, `screen-offline` included. The PR's description quotes the
  storage, hello and screen lines of that run and the free heap and PSRAM of
  a status line with the clock screen applied.

## 7. Open decisions

None.
