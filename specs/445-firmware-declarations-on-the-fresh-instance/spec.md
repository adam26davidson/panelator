# 445. Firmware: the fresh instance after an overrun gets the four declarations before its `pn_init`

Status: written 2026-12-25 for issue #1250; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 128](../128-firmware-wasm-runtime/spec.md) AC-8 and AC-14
(amended; spec 128 is built, issue #431 closed).
Not a correction of a landed spec (spec 200): spec 128's criteria ask only
for the fresh instance's `pn_init`, so AC-1 to AC-3 add behaviour that no
landed spec's criteria describe.
Class: bug. Domain: firmware (sensitive path: the widget host's
`firmware/components/wasm/wh_scene.c`, under `firmware/**/wasm/**`).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": the firmware implements the ABI document
and is tested against it);
[product spec](../../docs/product-spec.md) sections 3.2 (a call over budget
has that frame skipped) and 13 (the same module produces identical frames on
the board, in the Rust test host and in the browser);
[design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance and golden
pixel tests);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) decision 1 (the
declarations are exported functions, which a host calls at load);
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-8 (the fresh instance
after an overrun, which this spec amends);
[spec 271](../271-engine-declarations-on-each-placement-instance/spec.md)
(the same difference in the browser engine, and its AC-3, the comparison of
the answers);
[spec 286](../286-declarations-called-in-table-order/spec.md) AC-1 (the
order of the four calls, on every instance a host calls them on) and AC-4
(the witness fixture of the firmware's host).

## 1. Goal

`docs/widget-abi.md` ("Exports") says of the four declarations
(`pn_abi_version`, `pn_update_hz`, `pn_width`, `pn_height`): "A host calls
them once, after instantiation and before `pn_init`, in the order of the
table", and of `pn_init`: "called once, after the declarations and before
any update". Specs 271 and 286 read both sentences for an instance: every
instance that gets `pn_init` has had the four declarations called on it
first.

The firmware's widget host does this for the instance it makes when a scene
is created (`load` and `declarations` in
`firmware/components/wasm/wh_scene.c`). It does not for the instance that
replaces one an overrun ended (spec 128 AC-8): `update` makes the fresh
instance and calls `pn_init` on it at once. A declaration may write the
module's own memory and globals, which no host checks. Such a module starts
`pn_init` on its first instance in one state and on every replaced instance
in another, so after an overrun it may draw frames that it draws in no other
host and did not draw before the overrun.

After this spec the fresh instance is treated as the first was: the four
declarations are called on it, in the table's order, before its `pn_init`.
The answers must equal the first instance's; a placement whose fresh
instance answers otherwise ends in error. The ABI document is not changed.

## 2. Out of scope

- **Any change to `docs/widget-abi.md`, the ABI version, the conformance
  suite or the golden frames.** The document's two sentences already give
  the rule for an instance (section 4). Its "Overrun" paragraph leaves what
  a board does on an overrun to a later part of the ABI; that an instance is
  replaced at all is the firmware's behaviour by spec 128 AC-8 until that
  part is written, and so is AC-1 here.
- **The reference host and the browser engine.** Neither replaces an
  instance: the reference host ends the placement's run on an overrun, and
  the engine has no overrun rule (spec 271 section 2).
- **The conformance run and the budget check on the board.** In the
  conformance run an overrun ends the placement (spec 128 AC-10), and the
  budget check calls one update and destroys its scene, so neither makes a
  fresh instance.
- **What an import does when a declaration calls it.** Amended by [579-firmware-refuses-imports-during-declarations](../579-firmware-refuses-imports-during-declarations/spec.md) AC-1: every import now refuses before serving a declaration call. The document has the
  declarations call no import. The firmware's host serves an import that a
  declaration calls as in any call, at load and on the fresh instance alike;
  this spec does not change that. The second fixture of AC-4 uses it.
- **A tighter time limit for the fresh instance, and a widget disabled after
  repeated overruns.** Each declaration on the fresh instance has the limit
  it has at load (AC-2). What bounds a module that overruns again and again
  is the planned child `firmware-widget-storage-logs-and-overruns` of the
  parent design.
- **What the fresh instance's `pn_init` starts with on the layer.** Spec 128
  AC-8 and spec 375 AC-9 say it; neither changes. This spec holds whether
  spec 375 (not yet built, issue #907) is built before or after it.
- **The order of the four calls.** Spec 286 settled it; AC-1 uses it.
- The sensitive-path list, the security review and what routes a diff to it
  are unchanged.

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`. *The host* is the
firmware's widget host, `firmware/components/wasm/`, as the board builds it
and as `firmware/test/host/` builds it for Linux. *The four declarations*
are the exports `pn_abi_version`, `pn_update_hz`, `pn_width` and
`pn_height`; *the table's order* is that order (spec 286 AC-1). *The first
instance* of a placement is the one the host makes when the scene is
created. *A fresh instance* is one the host makes for a placement whose
instance an overrun of `pn_update` ended (spec 128 AC-8), when the
placement's next update is due. *The first answers* are the four values the
declarations returned on the first instance, which passed the load checks of
spec 128 AC-4.

- AC-1. **The declarations run on the fresh instance.** Given a placement of
  a scene that is not the conformance run, whose instance an overrun ended,
  when its next update is due and the host has made the fresh instance, then
  the host calls the four declarations on that instance, each exactly once
  and in the table's order, before any other export of it. When all four
  have returned the first answers, the host calls the instance's `pn_init`
  and then the due `pn_update` with the tick, as spec 128 AC-8 has it. This
  holds for every fresh instance of the placement, not only the first
  replacement. The module itself is not loaded or checked again: the checks
  of its imports, exports, start function and memory are of the module, and
  the fresh instance is of the same module. This amends spec 128 AC-8, whose
  words "whose `pn_init` is called before its next due update" now read:
  whose four declarations and then `pn_init` are called before its next due
  update.
- AC-2. **A declaration that fails ends the placement.** Each declaration
  called on a fresh instance has the time limit a declaration has at load
  (in a live scene, `PANELATOR_WIDGET_INIT_BUDGET_US`). Given a declaration
  of a fresh instance traps, then the placement's state is `error` with the
  token `trap`; given it is still running when its limit ends, the host ends
  it as spec 128 AC-8 ends a call and the token is `budget`. In both cases
  the instance is destroyed, no export of it is called afterwards (no later
  declaration, no `pn_init`, no `pn_update`), the placement's `overruns`
  count does not rise, the error is reported with the tick as an error of a
  due update is (the scene's `on_error`, which on the board prints the
  placement line), and the placement's layer is no longer composed (spec 128
  AC-7). These are the outcomes the fresh instance's `pn_init` already has
  when it traps or overruns.
- AC-3. **The answers equal the first instance's.** The document has the
  declarations constant. The host keeps the first answers of every
  placement. Given a declaration of a fresh instance returns a value other
  than the first answer for that declaration, then the placement's state is
  `error` with the token `declaration`, with everything else as in AC-2. The
  token is `declaration` whatever the value is, also when it is a version
  the host would refuse at load or a rate or a side outside its range: the
  fault is that the answer changed. The rate the placement ran at and
  reports (`hz`) stays the first answer; the host never takes a rate, a
  version or a size from a fresh instance. *(Agent's call, as spec 271 AC-3
  for the browser engine: section 4.)*
- AC-4. Amended by [579-firmware-refuses-imports-during-declarations](../579-firmware-refuses-imports-during-declarations/spec.md) AC-3: the inconstant module is refused at initial load with `trap` and its three-row fresh-instance test is replaced by initial-load rejection tests while the replaced witness stays unchanged. **The tests.** Given the fixtures of `firmware/test/host/fixtures/`,
  then two are new, each with a memory of 1 page and a maximum of 4 as the
  other fixtures that load have:
  - `redeclare-order.wat`, *the replaced witness*: spec 286's witness module
    (the fixture `declaration-order.wat`: declaration number `k`, 1 to 4 in
    the table's order, replaces the 32-bit number `n` at address 0 with
    `n * 5 + k` before it returns its constant, and `pn_init` calls
    `draw_pixel(0, 0, (n << 8) | 255)` with the number then at address 0),
    with three differences: `pn_update_hz` returns 60, `pn_init` also calls
    `random_u32` once, and `pn_update` never returns. It imports only
    `draw_pixel` and `random_u32`.
  - `redeclare.wat`, *the inconstant module*: `pn_abi_version` returns 1,
    `pn_width` returns 4 and `pn_height` returns 4 after calling
    `time_unix_ms` once; `pn_update_hz` calls `random_u32` once and, for the
    result 1, returns 60; for 2, returns 30; for 3, traps (`unreachable`);
    for any other result, never returns. `pn_init` calls `time_unix_ms`
    once and draws nothing; `pn_update` never returns. It imports only
    `random_u32` and `time_unix_ms`. This module breaks the document's rule
    that a declaration calls no import, on purpose: a fresh instance of a
    module whose declarations call none always answers as the first did, so
    only such a module reaches AC-2 and AC-3.

  The host tests' platform returns from `random_u32` the number of calls
  made so far, counted in `host_random_calls`, and counts the calls of
  `time_unix_ms` in `host_time_calls`; a test sets either counter. Given the
  widget host's test (`firmware/test/host/test_widget_host.c`) and its live
  options (not the conformance run), then these tests are added to the
  file's `main` with the others:
  - a test sets `host_random_calls` to 0, makes a scene of one placement of
    the replaced witness, and requires after `wh_scene_create` the token
    `ok`, `host_random_calls` 1 and pixel (0, 0) of the placement's layer to
    be (0, 0, 194) with alpha 255. It then steps ticks 0, 1 and 2 and
    requires after each step: `overruns` is the tick plus 1, the token is
    `ok`, `host_random_calls` is the tick plus 1 (a fresh instance's
    `pn_init` ran before each update after the first), and pixel (0, 0) is
    (0, 0, 194) with alpha 255. The test's comment or failure message says
    what another number means (the base 5 digits are the calls made on the
    fresh instance, in order; 0 is none).
  - a test, for each of the three rows below, sets both counters to 0, makes
    a scene of one placement of the inconstant module, requires the token
    `ok`, `hz` 60 and `host_time_calls` 2, steps tick 0 and requires
    `overruns` 1 and the token `ok`, sets `host_random_calls` to the row's
    number, steps tick 1 and requires the row's token, with `hz` still 60,
    `overruns` still 1, `host_time_calls` still 2 (neither `pn_height` nor
    `pn_init` was called on the fresh instance), and the error reported
    once, with tick 1:

    | `host_random_calls` before tick 1 | `pn_update_hz` on the fresh instance | token |
    |---|---|---|
    | 1 | returns 30 | `declaration` |
    | 2 | traps | `trap` |
    | 3 | never returns | `budget` |

  The fixtures are assembled with the others by the build (the directory is
  globbed); they are host test fixtures and are not copied into the board's
  image, which embeds of the fixtures only `overrun`. The existing overrun
  tests of the file (spec 128 AC-14 item 8) pass unchanged: the `overrun`
  fixture's declarations are constant and call no import.
- AC-5. **Nothing else moves.** Given a module whose declarations write no
  state, then every frame it draws is as before, before and after an
  overrun. The document is byte for byte what it was; nothing under
  sdk/, widgets/ or web/ changes; the golden frames of the host test and of
  the board's conformance run, the budget line and every status and
  placement line are as before. `firmware/README.md` says, where it
  describes what an overrun does, that the fresh instance has the four
  declarations called on it and then runs `pn_init` before the next due
  update, and that a fresh instance whose declaration fails or answers
  otherwise than the first did leaves the placement in error (`trap`,
  `budget` or `declaration`).

## 4. Design notes *(agent's calls)*

**Why the firmware changes and the document does not.** The document's
first paragraph says it is right where a host differs from it, and its
sentences on the declarations and on `pn_init` speak of an instance: "after
instantiation and before `pn_init`". Spec 271 section 4 read "once" as once
for an instance, and spec 286 AC-1 added "on every instance a host calls
them on". A fresh instance is an instance that gets `pn_init`, so the
sentences already cover it. What the document does not have is the
replacement itself: its "Overrun" paragraph leaves a board's rule to a later
part of the ABI. Writing one sentence about a replaced instance into a
document that does not yet say instances are replaced would describe half a
rule; the spec that writes the board's overrun rule into the document states
the replacement with its declarations there, from spec 128 AC-8 as amended
here. So nothing is added to the document now, the version does not move,
and the two other hosts, which replace no instance, have nothing to follow.

**Why the answers are compared, and why the first answers win.** The issue
asks what the board does when a fresh instance declares other values than
the first did. Three ways were open. Taking the new values would change a
placement's rate in the middle of a scene and after the web app and the
status lines were told another. Ignoring the new values would run the
instance at a rate it did not declare. Ending the placement is what the
browser engine does for the same fault (spec 271 AC-3) and what a
declaration outside its range gets at load. The document has the
declarations constant, so a module that answers differently does not
conform; it is stopped with a token that names the declarations, and the
other placements run on. A module whose declarations call no import cannot
get here: a fresh instance of the same module starts in the same state and
runs the same instructions.

**Why the token is `declaration` for every changed answer.** At load the
token `version` says the host does not serve the version the module states.
On a fresh instance the module's version is known and was served; what is
wrong is that an answer changed. One token for one fault also makes the
check a comparison with the first answers and nothing else: an equal answer
has already passed the checks of spec 128 AC-4.

**Why the limit of the load.** Treating the fresh instance as the first
means its declarations get the limit they had. For a module that keeps to
the document the four calls return constants in microseconds, so a
replacement costs the frame what it cost before. A module written to be slow
can now hold the render task for up to five times the init budget on a
replacement (four declarations and `pn_init`) where it could hold it for
once that budget before; scene creation already allows the same five calls
for every placement. A declaration that is ended at its limit ends the
placement, so that case happens once. Bounding a module that keeps
overrunning is the planned child named in section 2; a shared limit for the
five calls would make a module that loaded fail on its first replacement for
being slow in a way the load accepted.

**Why the fixtures call imports from a declaration.** Superseded by [579-firmware-refuses-imports-during-declarations](../579-firmware-refuses-imports-during-declarations/spec.md) AC-3: Nothing else can make
a fresh instance differ from the first, so AC-2 and AC-3 can be reached only
that way. The firmware's host does not refuse such a call today. Should a
later spec make it refuse (the browser engine does, spec 271 AC-2), every
row of AC-4's table becomes `trap` and that spec amends the table.

**No ADR.** The change brings one path of one host to a sentence the
document already has, is small and is cheap to reverse; it changes no
decision of ADR 0017, the product spec or the design-tree.

## 5. Interfaces and files

Changed:

- `firmware/components/wasm/wh_scene.c` (a sensitive path): the placement
  keeps the first answers; `update` calls the four declarations on the fresh
  instance, compares them and ends the placement as AC-2 and AC-3 say; the
  comment above the fresh instance says so (AC-1 to AC-3). The host's public
  header and its other sources are not changed: the placement's record and
  the functions involved are private to this file.
- `firmware/test/host/fixtures/redeclare-order.wat` and
  `firmware/test/host/fixtures/redeclare.wat`: new, the fixtures of AC-4.
- `firmware/test/host/test_widget_host.c`: the tests of AC-4, and its header
  comment may name this spec.
- `firmware/README.md`: the sentences of AC-5.
- `specs/128-firmware-wasm-runtime/spec.md`: the marks on AC-8 and AC-14,
  written by this spec's PR.

Marks made by this spec's pull request: spec 128 AC-8 (`Amended by
[445-firmware-declarations-on-the-fresh-instance] AC-1`) and spec 128 AC-14
(`AC-4`).

Tests that pin what this spec changes: none has to change.
`firmware/test/host/test_widget_host.c` holds the tests of spec 128 AC-14
item 8, which use the `overrun` fixture and pass unchanged (AC-4); it gains
the tests of AC-4. No test reads the sentence of `firmware/README.md` that
AC-5 changes, and the static checks of the widget runtime in the HIL package
read other files.

Not changed: the document, the SDKs, the widgets, the conformance suite, the
browser engine, the reference host, the firmware's build scripts and CMake
files (the fixtures directory is globbed), the board's image contents apart
from the host's code, and the CI workflows.

## 6. Verification

> Amended by [579-firmware-refuses-imports-during-declarations](../579-firmware-refuses-imports-during-declarations/spec.md) AC-3: the old second test and its pre-change experiment no longer apply because the inconstant module is refused at initial load.

- The host tests of AC-4 run under `firmware/scripts/check-host.sh`, with
  the sanitizers. The step "Firmware host checks" of the CI workflow's job
  `firmware-host` runs that script on the pull request, and the required
  `test` check takes that job's result in. The implement stage runs `pnpm test:affected` from the repository root (the
  whole suite, since the diff is under firmware/) and
  `firmware/scripts/check-host.sh`, and puts both outputs in its final
  message, with AC-4's tests named among those that ran.
- The implement stage runs AC-4's tests once against
  `firmware/components/wasm/wh_scene.c` as `main` has it and reports what
  they showed: the first test is expected to fail after the step of tick 1
  with the pixel's blue 0 where 194 is required (the fresh instance's
  `pn_init` drew the number of a memory no declaration wrote), and the
  second to fail in each row with the token `ok`. The review reads this
  report as a claim; AC-1 to AC-3 rest on the tests and on the reading
  below.
- The review reads `update` in `firmware/components/wasm/wh_scene.c` against
  AC-1 to AC-3: the four calls in the table's order between the making of
  the fresh instance and its `pn_init`, each answer compared with the first
  answer, and one path that ends the placement for a failed call and for a
  changed answer without raising `overruns`.
- The review checks, on the list of changed files it is handed, that the
  pull request changes only the files section 5 names, and that
  `docs/widget-abi.md` is not among them (AC-5).

## 7. Open decisions

None.
