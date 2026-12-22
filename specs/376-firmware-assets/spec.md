# 376. Firmware: assets received over the relay, kept in LittleFS and blitted by name

Status: written 2026-12-22 for issue #913, the planned child `firmware-assets`
of the v0 build design; a spec derived from its parent design needs no
maintainer approval (delivery-system design section 11). It marks as amended
[spec 224](../224-firmware-screen-config/spec.md) AC-4 (the host tests read
the asset fixtures again; AC-2 here), AC-5 (the hello gains `assets`; AC-3
here) and AC-8 (the test image's table has one more row; AC-16 here), and
[spec 349](../349-backend-assets/spec.md) AC-4 (the generator's rule for the
asset fixtures goes; AC-2 here). Both specs are built (issues #440 and #912
closed).
Class: product. Domain: firmware (sensitive paths: the relay client, the
message decoder, the widget host, the relay stub and the HIL harness;
section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 6 ("A relay family's types come with its backend child") and its
planned child `firmware-assets`; [product spec](../../docs/product-spec.md)
sections 3 (LittleFS for configs and assets), 3.3 (the image import), 4
(asset push, the offline rule) and 5.3 (the board only blits);
[design-tree](../../docs/design-tree.md) R3.Q10;
[ADR 0036](../../docs/decisions/0036-image-assets-on-the-wire.md);
[spec 349](../349-backend-assets/spec.md) AC-1 to AC-4 and AC-16 to AC-18,
the contract this spec builds the board's side of.

## 1. Goal

The board tells the backend which image assets it holds. It takes the ones
it lacks in chunks, checks each against its declared size and hash, keeps it
in LittleFS within its budget and says what became of it. `draw_image` then
blits a stored asset by name. A reboot with no backend draws the same
picture. An asset that does not fit is refused with a result, and the screen
that names it still runs.

## 2. Out of scope

- **The image widget** (`builtin-image-widget`). The test image draws assets
  with the spike's image module (AC-16). Nothing under `widgets/` or `sdk/`
  changes, and neither does the ABI.
- **The backend's side** (spec 349, built) and **the web app**
  (`web-assets-and-pickers`).
- **The whole path with the real backend on the rig**
  (`hil-text-and-image-screen`). The rig's tests here use the relay stub.
- **Removing assets by the board's own judgement.** The board removes what a
  drop names (AC-9), as the parent design's entry says. The backend drops
  what the applied screen does not name on every connection (spec 349 AC-16),
  which is how what no stored screen names goes.
- **Fonts, widget modules and gif overrides over the asset family**:
  milestones 4 (fonts), 7 and 8.
- **Compressed frames, and scaling on the board.**
- **An optical check.** The rig has no panel (hardware/status.yaml, reported
  2026-12-15), so the frame dump is the evidence (AC-18).

## 3. Acceptance criteria

*Held* means stored whole under AC-4 and listed in the board's table (AC-12).
*The budget* is `PC_ASSET_BUDGET_BYTES`. An asset's *bytes* are its frames'
bytes, `width * height * 3 * frames`.

**The wire**

- AC-1. **The limits.** A portable header of the asset store has these
  constants, and the decoder, the store and the relay task use them:

  | Constant | Value | The wire's (spec 349 AC-1) |
  |---|---|---|
  | `PC_ASSET_MAX_BYTES` | 3000000 | `MAX_ASSET_BYTES` |
  | `PC_ASSET_BUDGET_BYTES` | 3500000 | `BOARD_ASSET_BYTES` |
  | `PC_ASSET_MAX_FRAMES` | 512 | `MAX_ASSET_FRAMES` |
  | `PC_ASSET_MAX_HELD` | 64 | `MAX_HELD_ASSETS` |
  | `PC_ASSET_CHUNK_BYTES` | 16384 | `ASSET_CHUNK_BYTES` |
  | `PC_ASSET_NAME_MAX` | 64 | the length of a name |

  A test of `backend/crates/wire/tests/board_limits.rs` reads the header and
  fails unless each of the first five equals the wire crate's constant.

- AC-2. **The decoder.** `pc_msg_decode_backend` reads `asset_begin`,
  `asset_chunk` and `asset_drop` by its existing rules (members in any order;
  a missing, unknown, repeated or mistyped member is `shape`; a value of the
  right type outside its bound is `limit`). It allocates nothing: a name and
  a chunk's data are pointers into the message.
  - `asset_begin`: `name` is 1 to 64 bytes matching
    `^[a-z0-9][a-z0-9-]{0,63}$`; `width` and `height` 1 to 4096; `frames` 1
    to 512; `bytes` equals `width * height * 3 * frames` and is at most
    3000000; `sha256` is 43 characters of canonical base64url, given as 32
    bytes.
  - `asset_chunk`: `offset` 0 to 2999999; `data` a byte string of 1 to 16384
    bytes. Text in its place is `shape`.
  - `asset_drop`: `names`, 1 to 64 names, distinct.

  `firmware/scripts/gen_fixture_tables.py` loses its rule for the `asset-`
  and `hello-assets` prefixes. Given the host tests, then every accepted
  fixture of the three messages decodes to the value of its `.json` twin, and
  every rejected one gives the kind the index names. The sanitizer tests of
  the config push (every truncation, every single-byte change, random input)
  run on these fixtures too.

- AC-3. **The encoders.** `BoardMessage::hello` gains the optional last
  member `assets`: entries `{ "name", "bytes" }` in the order given. Given no
  list, then the bytes are today's. An empty list is a member. Given more
  than 64 entries, a name or `bytes` outside AC-2's bounds, or a buffer too
  small, then nothing is written. A second encoder writes `asset_result`:
  `type`, `name`, `result`, one of `stored`, `no_space`, `corrupt` and
  `failed`. Given the host tests, then the encoders write exactly the bytes
  of `hello.cbor`, `hello-assets.cbor`, `hello-assets-empty.cbor` and
  `asset-result.cbor` from their `.json` twins.

**The store**

- AC-4. **One file an asset.** A portable module keeps each asset as one file
  `assets/<name>` under the store's base directory, through the C library's
  file functions with the injectable functions of the screen store. The file
  holds the width, the height, the frame count and then the frames. It is
  written under a temporary name outside `assets/`, flushed, closed and
  renamed. Given a failure at any step (a host test injects one at each),
  then no file of that name is under `assets/` and the temporary file is
  removed. A name of 64 bytes is stored and read back, on the device too
  (AC-18).

- AC-5. **Boot.** Before the stored screen's scene is created, the board
  removes a leftover temporary file and every entry of `assets/` that is not
  a whole asset: a name outside AC-2's pattern, a header outside AC-2's
  bounds, or a length that is not the header's. It then takes the rest in
  byte order of their names while they are at most 64 and within the budget,
  and removes any beyond. It prints
  `panelator assets source=boot count=<n> bytes=<n> removed=<n>`. Given
  storage `state=failed`, then there are no assets and the line is
  `panelator assets source=boot state=off`.

- AC-6. **A begin.** Given an `asset_begin`, then an incomplete asset is
  discarded (AC-8), and an asset held under the same name is removed, from
  the table and from flash. Given the others held together with `bytes` are
  over the budget, or 64 others are held, or the memory for it cannot be had,
  then the board sends `asset_result` `no_space` at once and stores nothing.
  A begin that follows a drop finds the dropped assets' room free, in flash
  and in memory.

- AC-7. **Chunks, and the end.** Given a chunk whose `offset` is the count of
  bytes received and whose data does not pass `bytes`, then it is taken.
  Given any other chunk while an asset is open, then the asset is discarded
  and the result is `corrupt`. Given `bytes` have arrived, then the SHA-256
  of all of them is compared with the begin's: unequal is `corrupt`; equal,
  the asset is stored (AC-4) and joins the table (AC-12), and the result is
  `stored`, or `failed` when a file step fails. Given a chunk while no asset
  is open (after a refusal, or with no begin), then it is ignored and
  counted. Between two messages the relay task does no more file work than
  one chunk's, so pings are answered while an asset arrives.

- AC-8. **What discards an incomplete asset.** A new begin, a drop that names
  it, and the end of the connection. Its temporary file and memory go, and no
  result is sent for it.

- AC-9. **A drop.** Given an `asset_drop`, then each name the board holds is
  removed from the table and from flash, and a name it does not hold is
  skipped. The line is `panelator asset-drop names=<n> removed=<n>`. A
  running screen that names a dropped asset draws nothing for it from the
  next frame (AC-13).

- AC-10. **Results and lines.** The board sends exactly one `asset_result`
  for each begin it refuses and for each asset it completes or finds corrupt,
  and prints `panelator asset name=<name> result=<result> bytes=<n>`. Given
  the result cannot be sent, then the connection ends as for any failed send.
  No asset message closes the connection, restarts the board or stops the
  picture. A begin, chunk or drop that does not decode is counted and printed
  as a refused message is today (`msg_refused`), with no result.

- AC-11. **The hello.** Given storage is mounted, the content is widgets and
  `PANELATOR_RELAY_MAX_DOWN` is at least 16448 (a chunk and its envelope),
  then every hello has `assets`: the held assets by byte order of name, each
  with its bytes. It is empty when none is held. Otherwise the hello has no
  `assets` member, so the backend sends no asset message (spec 349 AC-18).
  The hello line is as today.

**Drawing**

- AC-12. **The table.** The scene of a screen, from a push or from the store,
  draws from the board's table: every held asset, its frames in PSRAM. The
  live scene and the conformance scenes keep the suite's assets. Given an
  asset is stored or removed while a screen runs, then the render task takes
  the new table between two frames, and the scene is not created again:
  `draw_image` of a name returns 0, -1 or -2 by the ABI document's "Assets"
  for the table of that frame. Memory that a removed asset held is freed only
  after the render task has let go of it. After the content loop has started
  the render task opens no file and waits for no flash work, as today. The
  memory held for asset frames, the one arriving included, is at most the
  budget, beside what a removed asset holds until the next frame.

- AC-13. **A screen whose asset is missing still applies.** Given a config
  push that names an asset the board does not hold (refused, corrupt or never
  sent), then the push is decided, applied and stored as today, the widget's
  `draw_image` returns -1 and draws nothing, and the other placements run.
  Given the asset is stored later, the same screen running, then it is drawn
  from the next frame, also when the push that follows is `unchanged`.

- AC-14. **Offline.** Given a board that holds a screen and its assets is
  reset with no network, then AC-5's load ends before the stored screen's
  scene is created, and the frames it draws are those it drew before the
  reset.

- AC-15. **A factory reset removes the assets.** Given a reset from the relay
  or the button (spec 235), then `assets/` and the temporary file go with the
  rest of the storage, as the wipe already removes directories to a depth of
  4, and the board restarts holding none. The wipe's code is unchanged.

**The equipment**

- AC-16. **A module to draw with.** In an image built with
  `CONFIG_PANELATOR_FRAME_DUMP` (the test image of spec 280), and in no
  other, the built-in table has the row `panelator-test` / `spike-image` /
  `0.1.0`, its module the `spike-image` the image already embeds. Its config
  `{"asset":"<name>"}` names the asset it blits.

- AC-17. **The stub sends assets.** `panelator-relay-stub serve` gains:

  | Option | Meaning |
  |---|---|
  | `--push-asset <name>:<width>x<height>x<frames>:<file>` | up to 32 times: an asset of raw frames |
  | `--drop-asset <name>` | up to 64 times: a name to drop |

  A name outside AC-2's pattern, a size outside AC-2's bounds, a file whose
  length is not the product, or a name given twice exits 2, naming the
  option. Given a hello with `assets`, then, before the frames the stub sends
  after a hello: one `asset_drop` of the `--drop-asset` names the hello
  lists, if any; then, for each `--push-asset` the hello does not list, in
  the order given, a begin and its chunks of at most 16384 bytes, encoded by
  the wire crate. Given a result other than `stored` for the asset being
  sent, then its remaining chunks are not sent. Given a hello without
  `assets`, then no asset message is sent. The `hello` event gains `assets`
  (the names and bytes listed, absent when the hello had none), and there are
  the events `drop` (`conn`, `names`), `asset` (`conn`, `name`, `bytes`,
  after the last chunk sent) and `asset_result` (`conn`, `name`, `result`,
  for each the board sends).

- AC-18. **On the rig.** The harness's suite gains four tests, run in a
  flashing run after `screen-offline`, with the stub and the frame dump. `A`
  is an asset of the panel's size with one frame whose columns all differ,
  under a name of 64 bytes; the screen is one placement of AC-16's widget
  over the whole panel, naming `A`.
  - `asset-store`: the stub pushes `A` and the screen. The stub gets
    `asset_result` `stored`, the board prints the screen's `applied` line,
    and a dumped frame equals `A` rotated left by a whole number of columns
    (the module shifts it). After a reconnect the hello lists `A` with its
    bytes and the stub sends no asset.
  - `asset-offline`: the stub stopped, the board is reset. It prints AC-5's
    line with `count=1` and the screen's boot line, and a dumped frame passes
    the same comparison, with the relay never connected.
  - `asset-no-space`: the stub pushes `B` (at least 500001 bytes), then `C`
    (at most 3000000 bytes, `B` and `C` together over 3500000), and a screen
    naming `B`. The stub gets `stored` for `B` and `no_space` for `C`, the
    screen is applied, and the next hello lists `B` and not `C`.
  - `asset-drop`: the stub drops every name the hello lists. The board prints
    AC-9's line and the next hello's `assets` is empty.

- AC-19. **Tested where it is built.** The firmware's host tests, under the
  sanitizers, hold: AC-2 and AC-3 against the fixtures; AC-4 with a failure
  injected at each step and a 64-byte name; AC-5 with a temporary file, a
  short file, a bad header, a 65th asset and one past the budget; AC-6 to
  AC-10 through the portable receiver, with a store in a temporary directory:
  an asset in three chunks stored and read back, each `no_space` case, a gap,
  an overlap, a chunk past `bytes`, a wrong hash, a begin in the middle of
  another, a drop of the incomplete one, a chunk with none open, a replaced
  name; AC-12 and AC-13 with a screen scene whose module blits by name:
  missing, then stored and drawn with no new scene, a second frame of an
  asset of two frames, then dropped. The stub's tests hold each case of
  AC-17. The generator's test shows that the asset fixtures are rows.

- AC-20. **Documents.** `firmware/README.md` describes the files under
  `/storage`, the receive rules, the results, the lines and the tests;
  `tools/README.md` the four tests; `backend/crates/relay/README.md` the two
  options and the events.

## 4. Interfaces and files

The sensitive paths the implementation changes are the first five bullets;
the implementation PR gets the security review. The partition table, the
wipe and everything under firmware/main/provisioning/ stay as they are, and
so does .github/.

- `firmware/components/panelator_core/pc_cbor_msg.c` and
  `firmware/components/panelator_core/include/pc_cbor_msg.h` (AC-2, AC-3);
  `firmware/components/panelator_core/pc_cbor.c` and
  `firmware/components/panelator_core/include/pc_cbor.h` if reading a byte
  string or writing a list needs a helper there.
- `firmware/main/relay.c` and `firmware/main/relay.h`: the hello's list, the
  three messages, the results and lines (AC-6 to AC-11).
- `firmware/components/wasm/`: the scene takes a new asset table between
  frames (`firmware/components/wasm/wh_scene.c`,
  `firmware/components/wasm/wh_internal.h`,
  `firmware/components/wasm/include/wh_host.h`,
  `firmware/components/wasm/include/pn_tables.h`). `firmware/main/wasm/`:
  the boot load, the table's hand-over and the test row
  (`firmware/main/wasm/pn_screen.c`, `firmware/main/wasm/pn_screen.h`,
  `firmware/main/wasm/pn_runtime.c`, `firmware/main/wasm/pn_runtime.h`).
  `firmware/components/panelator_core/wasm/` only if `pc_asset_find` needs a
  change.
- `backend/crates/relay/`: the stub's options, sending and events
  (`backend/crates/relay/src/cli.rs`, `backend/crates/relay/src/push.rs`,
  `backend/crates/relay/src/events.rs`,
  `backend/crates/relay/src/connection.rs`), its tests under
  `backend/crates/relay/tests/` and `backend/crates/relay/README.md`. The
  service is not changed.
- `tools/hil/`: a new `tools/hil/src/suite/assets.ts`,
  `tools/hil/src/suite/index.ts`, `tools/hil/src/relay-stub.ts` (the options
  and events), `tools/hil/src/lines.ts` (the new lines), the build's and the
  suite's expectations where they list tests, and tests under
  `tools/hil/test/` for the frame comparison and the new tests against the
  fakes.
- New, portable: `firmware/components/panelator_core/pc_asset_store.c` with
  `firmware/components/panelator_core/include/pc_asset_store.h` (AC-1, AC-4,
  AC-5), and a receiver beside it (AC-6 to AC-9), listed in
  `firmware/components/panelator_core/CMakeLists.txt`; their lines in
  `firmware/components/panelator_core/pc_screen_lines.c` or a file beside it.
- `firmware/main/main.c` (the boot line's place),
  `firmware/main/CMakeLists.txt` and `firmware/scripts/gen_tables.py` with
  `firmware/scripts/test_gen_tables.py` (AC-16's row),
  `firmware/main/Kconfig.projbuild` and `firmware/sdkconfig.defaults` only if
  LittleFS's name length needs setting for AC-4.
- `firmware/scripts/gen_fixture_tables.py` and
  `firmware/scripts/test_gen_fixture_tables.py` (AC-2): the case
  `test_asset_fixtures_give_no_row_and_plain_ones_still_do` asserts the rule
  that goes, and `test_the_real_index_still_gives_one_hello` counts the
  hellos, which are now more than one.
- `firmware/test/host/`: `firmware/test/host/fixture_tables.h`,
  `firmware/test/host/test_messages.c` and
  `firmware/test/host/test_codec.c` (the hello's new argument, the new
  messages), `firmware/test/host/test_screen_scene.c`, new tests for the
  store and the receiver, and `firmware/test/host/CMakeLists.txt`.
- `backend/crates/wire/tests/board_limits.rs` (AC-1).
- `firmware/README.md`, `tools/README.md` (AC-20).

The tests of tools/hil/test/ that read firmware sources (firmware-net,
firmware-wasm, docker) assert nothing this spec makes false: the connection
is still opened in the relay client alone and the partition table is
unchanged.

## 5. Design notes *(agent's calls)*

- **Frames are drawn from PSRAM, not from flash.** The render task opens no
  file once it draws (spec 224), and a blit must cost what the ABI document
  measured. The budget is 3.5 MB of the 6.7 MB of PSRAM the board has free
  with the spike scene (dev-logs/2026-12-09-runtime-spike-measurement.md).
  So the board loads what it holds, and refuses with `no_space` what memory
  cannot take.
- **A chunk goes to memory and to the temporary file as it arrives.** Writing
  3 MB at the end would keep the relay task from the socket for many seconds,
  and reading it back would do the same.
- **The table is handed over like a screen.** The relay task builds the new
  table; the render task swaps it between frames through a one-place mailbox
  and gives back what it no longer reads. Any mechanism that meets AC-12 is
  fine.
- **The file is named by the asset alone**, with no extension, because
  LittleFS's default name length in ESP-IDF's component is 64 and a name may
  be 64 bytes.
- **No hash check at boot.** The file was checked when it was stored and
  renamed whole; a boot checks its length and header, as the screen's file is
  trusted. A wrong pixel from a worn block harms nothing else.
- **The issue says "removed when no stored screen names them"; the parent's
  entry says "removed when the backend's drop names them".** They agree in
  effect: the board holds one screen, and the backend drops what it does not
  name. The board does not judge by itself, because assets arrive before the
  config that names them and would look unused.
- **`no_space` covers the budget, the count and memory**: each means the
  board has no room now. `failed` is a file step that failed.
- **The test row is in the test image only**, so no shipped board offers a
  widget without a manifest. `builtin-image-widget` brings the real one.

## 6. Verification

- `firmware/scripts/check-host.sh` passes: it builds the firmware's host
  tests and runs them with the generator's tests under ctest (AC-2 to AC-10,
  AC-12, AC-13, AC-19). CI runs it in the `firmware-host` job, part of the
  required `test` check. `pnpm test` runs none of these.
- `pnpm test` passes, with the harness's own tests (AC-18's comparison and
  the tests against the fakes).
- `backend/check.sh` in CI's required `test` check runs the stub's tests
  (AC-17) and the wire crate's limit test (AC-1).
- The `hil` workflow runs on the implementation PR, since it touches
  `firmware/`: its `board` job runs AC-18's four tests, which also show
  AC-11, AC-14 and the 64-byte name on the device. The implement stage
  reports the run's outcome in the PR's description; the tests against the
  fakes hold the same checks for the review.
- The review reads the constants against AC-1's table, the READMEs against
  AC-20, the relay client against AC-10 and AC-11, and the render task's
  code against AC-12's rule that it opens no file.
- AC-15 needs no new code: the review reads that the list of changed files
  holds nothing under firmware/main/provisioning/ and that the store's files
  are at most one directory deep.

## 7. Open decisions

None.
