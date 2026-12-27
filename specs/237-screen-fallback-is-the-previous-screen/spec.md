# 237. Firmware: a screen that cannot be created falls back to the screen that ran before it, from its kept bytes

Status: written 2026-12-12 for issue #1010 (spec 224 AC-9 and the build of
issue #440 disagree on what runs after a push whose scene cannot be
created); a spec derived from its parent design needs no maintainer
approval (delivery-system design section 11). It marks as amended
[spec 224](../224-firmware-screen-config/spec.md) AC-9 (what runs after
`state=failed reason=memory`; AC-1 here) and, in its section 5, the titled
paragraph "The old scene is destroyed before the new one is created." (the
same fallback; AC-1 here). Spec 224 is built (issue #440 closed), so the
marks are plain and this spec's build carries out what they point to.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "Checks arrive with the
layer") and its child [spec 224](../224-firmware-screen-config/spec.md)
(AC-9 apply then store, AC-10 the boot, AC-11 the same screen again, AC-15
the mailbox's lock and portable code, AC-16 the host tests, and section 5
"Apply, then store": the offline rule promises the *last applied* screen);
[product spec](../../docs/product-spec.md) section 4 (the offline rule) and
section 13 (host-side unit tests).

## 1. Goal

When a pushed screen's scene cannot be created, the board shows again the
screen that ran just before the push, from the message bytes it kept for
that screen, or the build's live scene when no screen ran; the store is not
read. Spec 224 and the firmware then say the same thing, and a host test
holds the case where they differed.

### What the issue found

Spec 224 AC-9 says that after `state=failed reason=memory` "the board
applies the stored screen as at boot (AC-10), or the live scene when there
is none", and its design note says the same. The build of issue #440
(`pn_screen_poll` in `firmware/main/wasm/pn_screen.c`) and
`firmware/README.md` fall back to the previous screen's kept bytes, else the
live scene, and never read the store. The two give different screens in two
cases: (a) the previous screen was applied with `stored=0` (its save
failed), so the store holds an older screen or none; (b) the board was
showing the live scene while a stored file exists. In every other case the
kept bytes are the stored file's bytes.

### The decision *(agent's call)*

The fallback is the screen that ran before, from its kept bytes, as built;
spec 224 AC-9 is amended to say so. The reasons:

- **It is the last applied screen.** Spec 224's own note "Apply, then
  store" says the offline rule promises the *last applied* screen, and that
  a failed save costs only that a *reboot* shows the screen before it. In
  case (a) the store's older screen would replace, while the board is
  still running, the screen the user last saw run, which is the cost that
  note keeps to a reboot. The running record (spec 224 AC-11) also stays
  that of the screen shown, with `stored=0`, so the push that follows the
  next hello is `unchanged` and saves it.
- **Case (b) gains nothing from the store.** The board shows the live scene
  with a stored file present only when that file was refused or could not
  be created at boot, or when an earlier fallback already failed; applying
  it again would be refused the same way or fail for the same lack of
  memory.
- **It needs no file, no second allocation and no second task.** The kept
  bytes are already in PSRAM. Reading the store would have the relay task
  read up to 64 KB into a new PSRAM buffer, at the moment memory has just
  run short, and post it back through the mailbox (the render task opens no
  file after the content loop starts), with the live scene shown between
  the two and a second applied line to explain.

The fallback becomes a portable function with host tests, so the choice is
tested off the board: no HIL run can make a scene's creation fail on
demand.

## 2. Out of scope

- **The boot path.** A stored screen whose scene cannot be created at boot
  already shows the live scene (`source=boot state=failed reason=memory`,
  spec 224 AC-10 and AC-14); nothing changes there.
- **Two scenes side by side**, so that the old one keeps running while the
  new one is created: spec 224 section 5 rules it out on memory, and this
  spec keeps that.
- **Telling the backend of the failure.** The wire has no acknowledgement
  of a push (spec 210 section 2, spec 217 section 5); the backend still
  holds the failed screen as applied and pushes it again after the next
  hello, which is tried again as any push.
- **Any line, status field, store format or relay message.** The
  `state=failed reason=memory` line of spec 224 AC-14 is printed as now.
- **A HIL test of the fallback.** The rig cannot make creation fail on
  demand; the host tests of AC-3 hold it.

## 3. Acceptance criteria

- AC-1. **What runs after a scene that cannot be created.** Given a push
  that passed spec 224 AC-3 and AC-7 and was handed to the render task, when
  the render task has destroyed the running scene and cannot create the
  pushed screen's scene, then: the relay task prints
  `panelator screen source=push state=failed reason=memory` and saves
  nothing (as spec 224 AC-9 has it); the pushed message's bytes are freed;
  and the render task creates again the scene of the screen that ran before
  the push, from the bytes it kept for that screen (spec 224 AC-9: they
  stay allocated for as long as their scene runs), with the budgets and
  placement lines of spec 224 AC-9. Given no screen ran before the push (the
  live scene ran), or that screen's scene cannot be created again either,
  then the kept bytes, if any, are freed and the build's live scene
  (`PANELATOR_LIVE_SCENE`) runs, as spec 128 AC-9 has it. The store is not
  read on this path by either task, and the render task opens no file.

- AC-2. Amended by [548-stored-flag-names-the-saved-screen](../548-stored-flag-names-the-saved-screen/spec.md) AC-2: a created push whose screen the record already names running keeps that record's `stored` flag. Amended by [408-screen-poll-keeps-a-save-made-during-a-fallback](../408-screen-poll-keeps-a-save-made-during-a-fallback/spec.md) AC-1: after the screen that ran before runs again the record is left as it stands, so a `stored` flag the relay task set while the scenes were created is kept. **The running record after a fallback.** Given AC-1 shows the
  screen that ran before, then the running screen's SHA-256 and its
  `stored` flag (spec 224 AC-11) stay those of that screen: a screen
  applied with `stored=0` keeps `stored=0`, so a later push of the same
  message is `state=unchanged` and saves it (spec 224 AC-11). Given AC-1
  shows the live scene, then no screen is recorded as running (the status
  line's `screen=live`, spec 224 AC-14) and a later push of any screen,
  the previous one included, is applied, not `unchanged`. Given the pushed
  scene is created, then the running record is the pushed screen's with
  `stored=0` until the relay task's save sets it, as now. The record is
  written under the mailbox's lock of spec 224 AC-15, which holds no call:
  no scene is created or destroyed while the lock is held.

- AC-3. **The fallback is portable and host tested.** The choice of AC-1
  and the record of AC-2 are made by a portable function in
  `firmware/components/wasm/` (beside `wh_screen_decide`), which takes the
  pushed message, the kept message (or none), the running record and a
  function that creates a message's scene and reports whether it did; it
  returns which of the three ran (the pushed screen, the kept screen, the
  live scene) and updates the record, and it neither allocates, frees nor
  opens a file. `pn_screen_poll` in `firmware/main/wasm/` calls it and does
  only the glue: freeing the bytes the outcome no longer needs, switching
  to the live scene, writing the record under the lock and reporting to
  the relay task. Host tests run by `check-host.sh` under the sanitizers,
  with a fake creating function that fails for the messages a test names
  and records the messages it was given, cover:
  (a) **the case the issue found**: a screen P running with `stored=0`
  while the store holds an older screen O (written with the store of spec
  224 AC-2 into a scratch directory); a push N whose creation fails; then
  the outcome is the kept screen, the creating function was given N and
  then P and never O, the record is P's SHA-256 with `stored=0`, the
  scratch store still holds O unchanged, and `wh_screen_decide` on P
  against that record returns `WH_SCREEN_UNCHANGED`;
  (b) the live scene running (no kept message) and a push whose creation
  fails: the outcome is the live scene, the creating function was given
  the push only, and no screen is recorded as running;
  (c) a screen P running and a push N whose creation fails, then P's
  creation failing too: the outcome is the live scene and no screen is
  recorded as running;
  (d) a push whose creation succeeds: the outcome is the pushed screen and
  the record is its SHA-256 with `stored=0`.

- AC-4. **Nothing else changes.** Every line, status field, the store's
  file and the order of apply then store are those of spec 224. The
  firmware's description in `firmware/README.md` ("When the scene cannot be
  created ... the screen that ran before (from its kept bytes), else the
  live scene, runs again") already states AC-1 and stays as it is, or is
  touched only to name the portable function. The HIL tests of spec 224
  AC-19 and of earlier specs pass unchanged.

## 4. Interfaces and files

Sensitive paths this spec's implementation changes (each listed in
`agents/sensitive-paths.txt` by the glob `firmware/**/wasm/**`):

- `firmware/components/wasm/`: the portable fallback function and its
  outcome type, in `firmware/components/wasm/wh_screen.c` and
  `firmware/components/wasm/include/wh_screen.h`.
- `firmware/main/wasm/`: `firmware/main/wasm/pn_screen.c` calls the
  function from `pn_screen_poll` (and `firmware/main/wasm/pn_screen.h` only
  if its comments need it).

Other files:

- `firmware/test/host/test_screen_scene.c` (or a new test file under
  `firmware/test/host/` with its line in
  `firmware/test/host/CMakeLists.txt`): the cases of AC-3. The store of
  case (a) is `pc_store` of spec 224 AC-2 in a scratch directory, as
  `firmware/test/host/test_screen_store.c` uses it.
- `firmware/README.md`: only as AC-4 allows.
- `specs/224-firmware-screen-config/spec.md`: the two marks only, in this
  spec's PR.

No relay, network, storage or harness file changes: the relay task already
prints the failed line and saves nothing on this path.

## 5. Design notes *(agent's calls)*

- **Why not the store, read by the relay task.** The issue named it as the
  other way to make spec and build agree. It changes behaviour only in the
  two cases of section 1, and in both it is worse or no better: in case (a)
  it replaces the last applied screen with an older one while the board
  runs, and in case (b) the stored file was already refused or failed. It
  also costs a file read and a 64 KB allocation right after memory ran
  short, a round trip through the mailbox with the live scene between, and
  a second `applied` line whose `source` no value of spec 224 AC-14 fits.
- **Why a function with a callback.** Creating a scene needs WAMR and the
  board; choosing what to create and what the record says does not. With
  the creation passed in, the host tests drive every outcome, including
  failures no board run can cause on demand, and the glue keeps only what
  touches memory, FreeRTOS and the runtime.
- **The record is written outside the creation.** Amended by [408-screen-poll-keeps-a-save-made-during-a-fallback](../408-screen-poll-keeps-a-save-made-during-a-fallback/spec.md) AC-1: the glue writes the copy back only after the pushed screen or the live scene runs, and writes nothing after the screen that ran before runs again. Spec 224 AC-15 has the
  mailbox's critical section hold no call; the function works on a copy of
  the record and the glue writes it back under the lock, so a scene is
  never created inside a critical section.

## 6. Verification

- `firmware/scripts/check-host.sh` passes: formatting, clang-tidy and the
  host tests, the four cases of AC-3 among them. Changing the fallback to
  try the store's screen, or to leave the record as the pushed screen's
  after a failure, makes case (a) fail.
- `firmware/scripts/build.sh` builds both modes.
- `pnpm test` passes.
- The `hil` check passes on the implementation PR with the tests of spec
  224 AC-19 unchanged (AC-4).

## 7. Open decisions

None.
