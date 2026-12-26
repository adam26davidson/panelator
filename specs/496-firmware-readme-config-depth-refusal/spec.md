# 496. Firmware README: the refusal reason `config-depth` and the line that names the placement

Status: written 2026-12-26 for issue #1530, a gap in the document of the
v0 build design's `firmware-screen-config` part; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks no unit of another spec: it changes what no criterion asks,
and adds to `firmware/README.md` the account of what
[316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-5 built.
Class: bug. Domain: firmware (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 3 (milestone 2, `firmware-screen-config`) and section 4 ("One ABI,
three hosts");
[ADR 0032](../../docs/decisions/0032-config-nesting-depth.md) (the bound of
64 and how it is counted);
[316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-5 (the
refusal and the line);
[224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-20
(the README's account of what the board refuses).

## 1. Goal

`firmware/README.md` says what the board prints. Its section "Screens (spec
224)" gives, in the bullet "What the board refuses", the line of a refused
push with the list `reason=<malformed|trailing-bytes|shape|limit|panel|placements|pattern>`
and the cause of each reason. Since spec 316 the board refuses one more kind
of screen, and prints one more line for it, and the README names neither:

- `wh_screen_reason` (`firmware/components/wasm/wh_screen.c`) returns the
  reason token `config-depth` for a screen with a placement whose config
  nests past the bound, so the board prints
  `panelator screen source=<push|boot> state=refused reason=config-depth`;
- `pc_format_config_depth` (`firmware/components/panelator_core/pc_screen_lines.c`)
  formats `panelator config scene=<scene> i=<index> error=config-depth max=64`,
  which the relay task (`firmware/main/relay.c`, a push) and the boot load
  (`firmware/main/wasm/pn_screen.c`, the stored screen) print after the
  screen line, with `scene=screen` and the index of the first placement
  whose config is too deep.

Somebody who reads a board's console and sees either text finds no word of
it in the README. This spec has the README say both, in the section that
already describes refused screens. It is documentation only: the firmware,
its tests and every other document stay as they are.

Why this is a new spec and not a correction of spec 316 or spec 224: no
criterion of a landed spec asks the firmware README for this text. Spec
316's criteria and files section name `docs/widget-abi.md` and
`sdk/conformance/README.md` as its documents, and spec 224 AC-20 asks for
the account of what spec 224 built, which the README holds.

## 2. Out of scope

- Any change to what the board does or prints, to a firmware source, a
  test, a fixture, a script or a schema.
- Any other document: `docs/widget-abi.md` and `sdk/conformance/README.md`
  already give the bound and its counting (spec 316 AC-1), and
  `tools/README.md` is unchanged.
- The same line for a scene compiled into the image. The runtime
  (`firmware/main/wasm/pn_runtime.c`) and the conformance run
  (`firmware/components/wasm/wh_conformance.c`) print it with the scene's own
  name when a compiled-in scene's config is too deep, but
  `firmware/scripts/gen_tables.py` refuses such a scene when the image is
  built (spec 316 AC-4), so no image the build produces prints it for one.
  The issue asks for the account of refused screens; the sections "The live
  scene", "Conformance at boot" and "The runtime's lines and status fields
  (spec 128)" stay as they are.
- A rewrite of the section "Screens (spec 224)", a list of reasons for the
  boot line (its bullet gives none today), or a correction of any other
  statement in the README.
- A test that reads the README. The texts it must give are already held, as
  the firmware prints them, by the host tests named in section 5.

## 3. Acceptance criteria

All three criteria concern the section "Screens (spec 224)" of
`firmware/README.md`. Where a criterion gives a line or a list in a code
span, the README holds it letter for letter; the words around it are the
implementation's, in the README's own style.

- AC-1. **The reason and its cause.** Given the bullet "What the board
  refuses", when it is read, then the list of the push line's reasons is
  `reason=<malformed|trailing-bytes|shape|limit|panel|placements|config-depth|pattern>`,
  the new token standing after `placements` as the firmware checks it
  (`wh_screen_decide`: the panel, the number of placements, then the
  configs), and the causes that follow the list gain, in the same place,
  the cause of `config-depth`: a placement whose config nests more than 64
  objects and arrays deep, the config's root object counted as the first
  (the Config section of `docs/widget-abi.md`, which the cause names). The
  other reasons and their causes, and the bullet's sentences on
  `push_refused`, on a refusal never closing the connection and on
  `rx_unknown`, are unchanged.

- AC-2. **The line that names the placement.** Given the same bullet, when
  it is read, then it says that a refusal with `config-depth` prints, after
  its screen line, one more line, and gives it as
  `panelator config scene=<scene> i=<index> error=config-depth max=64`. It
  says of the line's fields: that `scene` is `screen` for a pushed or a
  stored screen, as in the placement lines of an applied screen; that `i`
  is the index, from 0, of the first placement whose config is too deep;
  and that `max` is the bound. It says that the line holds nothing of the
  config's content, and that the refusal is counted once in `push_refused`,
  as every other. Given the bullet "The lines" of the same section, then
  its list of the section's lines ("the storage, screen and widget lines
  above") names the config line too.

- AC-3. **The stored screen.** Given the bullet "Boot", when it is read,
  then it says that a stored screen whose config is too deep is refused as
  a push is, with the line
  `panelator screen source=boot state=refused reason=config-depth` followed
  by the same config line, and that the board then draws the live scene, as
  with every other stored screen it refuses. The bullet's line
  `panelator screen source=boot state=<applied|none|refused>` and its other
  sentences are unchanged.

## 4. Interfaces and files

The implementation changes one file:

- `firmware/README.md`: the bullets "What the board refuses", "Boot" and
  "The lines" of the section "Screens (spec 224)", as AC-1 to AC-3 say, and
  nothing else in the file.

It is not a sensitive path, and the implementation changes or adds no
sensitive path: the firmware sources that print the two texts, some of them
under the sensitive directories of the widget host and the relay, are read
and left as they are.

Test search. The searches for the file's name and for the texts this spec
has the README gain (the reason token, the config line, the heading of the
bullet, the counter's name) over the test files and test directories of
every part of the repository found no test that reads this section of the
README: the two tests that name the file assert the text of an error
message that points to it, not its content. The host tests that hold the
two texts as the firmware prints them (section 5) are unchanged. So no test
changes and none is added.

The spec PR itself adds this spec and its bullet in the parent design's
Children section, and changes nothing else.

## 5. Verification

- The review, by reading the README at the pull request's head: the bullet
  "What the board refuses" holds the list of AC-1 and the cause of
  `config-depth`, and the line and the statements of AC-2; the bullet "The
  lines" names the config line; the bullet "Boot" holds what AC-3 asks.
- The review, by reading the sources at the head, which the pull request
  does not change: the README's texts agree with what the firmware prints.
  The token is the one `wh_screen_reason` returns
  (`firmware/components/wasm/wh_screen.c`); the config line is the format
  of `pc_format_config_depth`
  (`firmware/components/panelator_core/pc_screen_lines.c`) with
  `PC_CONFIG_MAX_DEPTH` at 64; and the host tests assert both as texts:
  `firmware/test/host/test_screen_store.c` (`test_lines`: the refused line
  with `reason=config-depth`, and
  `panelator config scene=screen i=15 error=config-depth max=64`) and
  `firmware/test/host/test_widget_host.c` (the same line for a scene named
  `deep` with `i=1`).
- The review, on the list of changed files and the diff it is handed: the
  implementation pull request changes `firmware/README.md` and no other
  file, and inside it only the three bullets named in section 4.
- The implement stage runs the repository's prescribed test command once
  the edit is made and reports its output in the pull request's
  description. `firmware/README.md` is outside the documentation-only set of
  AGENTS.md, so that command is the whole suite's; no test reads the
  changed bullets, so the report shows that nothing else moved and is no
  evidence for AC-1 to AC-3, which the review judges by reading. CI's
  required `test` check runs the whole suite on the pull request.
- No board, serial access, flash or optical check is needed: the spec
  changes no image, and what the board prints is held by the host tests
  above.

## 6. Open decisions

None.
