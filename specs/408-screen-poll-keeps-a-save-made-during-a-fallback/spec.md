# 408. Firmware: a save the relay task makes during a fallback is kept when the screen is kept

Status: written 2026-12-23 for issue #1059 (`pn_screen_poll` writes the
running record back even when it kept the screen, and so undoes a
`pn_screen_set_stored` the relay task made meanwhile); a spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). It marks as amended
[spec 237](../237-screen-fallback-is-the-previous-screen/spec.md) AC-2 (the
`stored` flag after the kept screen runs again; AC-1 here) and, in its
section 5, the titled paragraph "The record is written outside the
creation." (when the glue writes the copy back; AC-1 here). Spec 237 is
built (issue #1010 closed), so the marks are plain and this spec's build
carries out what they point to.
Class: bug. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board", "Checks arrive with the
layer") and its children
[spec 224](../224-firmware-screen-config/spec.md) (AC-9 apply then store,
AC-11 the same screen again, AC-15 the mailbox's lock and portable code) and
[spec 237](../237-screen-fallback-is-the-previous-screen/spec.md) (AC-1 the
fallback, AC-2 the running record, AC-3 the portable function and its host
tests, section 5 the copy of the record);
[product spec](../../docs/product-spec.md) section 4 (the offline rule) and
section 13 (host-side unit tests).

## 1. Goal

When a pushed screen's scene cannot be created and the screen that ran
before runs again, the render task leaves the running record as it stands at
that moment. A save of that screen which the relay task made while the
scenes were being created keeps its `stored=1`, so the board does not save
the same bytes a second time and the record says what the store holds.

### What the issue found

`pn_screen_poll` in `firmware/main/wasm/pn_screen.c` copies the running
record (the running screen's SHA-256 and its `stored` flag) under the lock,
calls `wh_screen_fall_back`, which creates scenes and so takes time, and
then writes the copy back under the lock whatever the outcome. Spec 237
section 5 prescribes the copy and the write-back. The relay task can change
the shared record in between:

1. Screen P runs with `stored=0` (its save failed).
2. The relay task posts a push N. The render task takes it, copies the
   record (P, `stored=0`) and starts creating N's scene.
3. P is pushed again. The relay task reads the shared record, which is
   still P's, finds the push `unchanged`, saves P and calls
   `pn_screen_set_stored(true)` (spec 224 AC-11).
4. N's scene cannot be created and P's is created again from its kept
   bytes. `wh_screen_fall_back` leaves its copy untouched on this outcome,
   and the write-back puts the copy's `stored=0` over the relay task's
   `stored=1`.

The record then says P is not saved although the store holds it. The next
push of P saves it again (one more flash write of the same bytes) and sets
the flag. Nothing a person sees changes and no acceptance criterion of spec
224 or 237 is broken, but the update is lost.

### The fix *(agent's call)*

After the kept screen runs again nothing is written to the shared record.
After the other two outcomes (the pushed screen runs, the live scene runs)
the record is written as now. The step that writes the record becomes a
portable function with host tests, so the kept outcome's rule is tested off
the board (section 5 gives the reasons and the alternative the issue named).

## 2. Out of scope

- **Tying `pn_screen_set_stored` to a screen's SHA-256.** The relay task
  sets the flag without saying which screen it saved. Two other
  interleavings can therefore leave a wrong flag: a save that ends after the
  render task has replaced the record, and a second post of the bytes
  already running whose first post's save lands while its scene is created
  again. Neither is the issue's case, both need a change to the relay task's
  side, and both are reported as a finding of this spec's run. This spec
  changes neither `pn_screen_set_stored` nor any caller of it.
- **`wh_screen_fall_back`.** Its signature, behaviour, header comment and
  the four host tests of spec 237 AC-3 stay as they are.
- **Any line, status field, store format or relay message**, and the order
  of apply then store (spec 224 AC-9).
- **A HIL test of the interleaving.** The rig can neither make a scene's
  creation fail on demand (spec 237 section 2) nor time a push inside the
  creation; the host tests of AC-3 hold the rule.

## 3. Acceptance criteria

- AC-1. **A kept screen's record is left as it stands.** Given a screen P
  running and a push N handed to the render task, when N's scene cannot be
  created and P's scene is created again from its kept bytes (spec 237
  AC-1), then `pn_screen_poll` writes nothing to the shared running record:
  its SHA-256 and its `stored` flag are those the shared record holds at
  that moment, including a flag the relay task set with
  `pn_screen_set_stored` after `pn_screen_poll` copied the record and before
  the fallback ended. Given the sequence of section 1 (P running with
  `stored=0`; P pushed again, found `unchanged`, saved and flagged while
  N's scene is being created; N fails and P runs again), then the record
  afterwards is P's SHA-256 with `stored=1`, and a later push of P is
  `state=unchanged` and writes nothing to flash (spec 224 AC-11). Given the
  relay task set nothing meanwhile, then the record is as spec 237 AC-2 has
  it: P's SHA-256 with the flag P had, so a P applied with `stored=0` keeps
  `stored=0` and a later push of it saves it.

- AC-2. Amended by [548-stored-flag-names-the-saved-screen](../548-stored-flag-names-the-saved-screen/spec.md) AC-2: after the pushed screen's scene is created the record is left as it stands when it already names the pushed screen running, so a flag the relay task set on those bytes is kept. **The other two outcomes write the record as before.** Given the
  pushed screen's scene is created, when `pn_screen_poll` ends, then the
  shared record is the pushed screen's SHA-256 with `stored=0`, whatever the
  relay task set meanwhile (a flag set meanwhile is that of a screen that
  ran before, section 5), until the relay task's save of the pushed screen
  sets it (spec 224 AC-9). Given neither the pushed nor the kept scene is
  created, or no screen was kept, then no screen is recorded as running and
  the flag is 0 (spec 237 AC-2). In both cases the SHA-256, the running
  mark and the flag are written in one critical section of the lock of spec
  224 AC-15, and no scene is created or destroyed while the lock is held.

- AC-3. Amended by [548-stored-flag-names-the-saved-screen](../548-stored-flag-names-the-saved-screen/spec.md) AC-2: on the pushed outcome `wh_screen_commit` leaves the shared record untouched when it already names the pushed screen running. **The write is portable and host tested.** The rule of AC-1 and
  AC-2 is a portable function in `firmware/components/wasm/`, declared
  beside `wh_screen_fall_back` and named `wh_screen_commit`. It takes the
  shared record, the copy that `wh_screen_fall_back` updated and the
  outcome `wh_screen_fall_back` returned. For the kept outcome
  (`WH_SCREEN_RAN_KEPT`) it leaves the shared record untouched; for the
  other two it makes the shared record equal to the copy. It allocates,
  frees and opens nothing and cannot block. After the fallback,
  `pn_screen_poll` writes the shared record only by calling this function
  under the lock: no other statement of `pn_screen_poll` assigns the
  running screen or the `stored` flag. Host tests in the fallback's test
  file, run by `firmware/scripts/check-host.sh` under the sanitizers, each
  take a copy of a shared record, change the shared record as the relay
  task would where the case says so, run `wh_screen_fall_back` on the copy
  with the fake creating function of spec 237 AC-3, and call
  `wh_screen_commit`. They cover:
  (a) **the case the issue found**: the shared record is P's with
  `stored=0`; after the copy is taken the shared flag is set to 1; a push N
  whose creation fails while P's succeeds; then the outcome is the kept
  screen and the shared record is running, with P's SHA-256 and `stored=1`;
  (b) the same without a save meanwhile: the shared record stays P's with
  `stored=0`;
  (c) the shared record is P's with `stored=0`, the shared flag is set to 1
  after the copy is taken, and N's creation succeeds: the shared record is
  N's SHA-256, running, with `stored=0`;
  (d) the shared record is P's, the shared flag is set to 1 after the copy
  is taken, and the creation of both N and P fails: the shared record is
  not running and its flag is 0.

- AC-4. Amended by [548-stored-flag-names-the-saved-screen](../548-stored-flag-names-the-saved-screen/spec.md) AC-1: `pn_screen_set_stored` takes the saved message's SHA-256 and the relay task's two calls pass it. **Nothing else changes.** `pn_screen_set_stored`,
  `pn_screen_running` and every other function of
  `firmware/main/wasm/pn_screen.c` behave as now, and the relay task's code
  is not changed. Every line, status field, the store's file and the order
  of apply then store are those of specs 224 and 237. `firmware/README.md`
  says nothing of the record's write-back and is not changed. The four host
  tests of spec 237 AC-3 pass with their assertions unchanged, and the HIL
  tests pass with none added or changed.

## 4. Interfaces and files

Sensitive paths this spec's implementation changes (each matched by the
glob for the firmware's wasm directories in the list of sensitive paths):

- `firmware/components/wasm/wh_screen.c` and
  `firmware/components/wasm/include/wh_screen.h`: the function
  `wh_screen_commit` of AC-3 and its comment, beside `wh_screen_fall_back`:

  ```c
  /* Writes the record after a fallback: untouched after the kept screen ran again, else *after. */
  void wh_screen_commit(wh_screen_record_t* shared, const wh_screen_record_t* after, wh_screen_outcome_t outcome);
  ```

- `firmware/main/wasm/pn_screen.c`: `pn_screen_poll` calls the function
  under the lock in place of the two assignments that follow
  `wh_screen_fall_back`. The file may hold the shared record as one
  `wh_screen_record_t` in place of the running screen and the flag kept
  apart, with the functions that read or write them changed to match and
  behaving as now.
- `firmware/main/wasm/pn_screen.h`: only if its comments need it.

Other files:

- `firmware/test/host/test_screen_fallback.c`: gains the four cases of
  AC-3. Its four tests of spec 237 AC-3 stay, with no assertion changed:
  `wh_screen_fall_back` is not changed, so no existing assertion becomes
  false. The test is already built and registered in the host tests' CMake
  file, which needs no change.
- `specs/237-screen-fallback-is-the-previous-screen/spec.md`: the two marks
  only, in this spec's PR.

The relay task's source (relay.c under firmware/main/), the store, the
runtime stubs of the host tests, the firmware's README and the HIL harness
do not change. The searches for tests that pin the change (the tests naming
spec 237, the tests and stubs naming `pn_screen_poll`, `wh_screen_fall_back`
or the shared record) found the fallback's test file alone, and it holds no
assertion this spec makes false.

## 5. Design notes *(agent's calls)*

- **Why write nothing, and not merge the flag.** The issue named two narrow
  fixes: write the record back only when the outcome changed it, or merge
  `stored` instead of overwriting it. On the kept outcome
  `wh_screen_fall_back` leaves its copy untouched (its header comment says
  so), so the copy holds nothing the shared record lacks, and writing
  nothing loses nothing. A merge (keeping a flag that was set meanwhile on
  every outcome) would be wrong for the other two: a flag set meanwhile is
  that of a screen that ran before, and the pushed screen is not saved
  yet, while after the live scene no screen is recorded at all.
- **A flag set for a save begun meanwhile is the kept screen's.** Only the
  render task writes the running screen's SHA-256 after boot, and it does
  so at the end of `pn_screen_poll`. So while the scenes are being created
  the relay task reads the record of the screen that ran before, and a save
  it begins then concerns that screen: the `unchanged` push saves the
  message whose SHA-256 equals the record's, and the applied report saves
  the pending message only when its SHA-256 equals the one the render task
  last reported as applied, which is the record's. When that screen is
  kept, the flag is right as the relay task left it. A save begun before
  the record last changed and ending while the scenes are created is the
  first case section 2 leaves out: its flag is wrong wherever it lands,
  today and after this spec, which neither causes nor cures it.
- **Why a function.** `firmware/main/wasm/pn_screen.c` needs FreeRTOS and
  the runtime and has no host test; the host tests' stub replaces
  `pn_screen_poll`. A one-line condition in the glue would be held by
  nothing but a reading of the code. With the write in a portable function,
  case (a) of AC-3 fails if the kept outcome's rule is removed, and the glue
  keeps only the lock and the call (spec 237 section 5, "Why a function
  with a callback", and the parent design's "Checks arrive with the
  layer").
- **The lock.** Spec 224 AC-15 has the mailbox's critical section hold no
  call, which spec 237 AC-2 reads as "no scene is created or destroyed
  while the lock is held"; the build of spec 224 already copies a SHA-256
  with `memcpy` inside the lock. `wh_screen_commit` is of that kind: it
  copies at most one record (a SHA-256 and two flags) and returns, so the
  critical section stays bounded and holds no call that can block or
  allocate.
- **Spec 237's text.** Its AC-2 says a screen applied with `stored=0` keeps
  `stored=0` after a fallback, and its section 5 has the glue write the
  copy back; both are marked as amended by AC-1 here. Its AC-3 holds as it
  is: `wh_screen_fall_back` still updates the copy it is given, and the
  glue still writes the record under the lock.

## 6. Verification

- The step of CI's `firmware-host` job that runs
  `firmware/scripts/check-host.sh` passes: formatting, clang-tidy and the
  host tests, among them the four fallback tests of spec 237 AC-3 with
  their assertions unchanged and the four cases of AC-3 here. A
  `wh_screen_commit` that copies the record on every outcome fails case
  (a), whose shared flag would be 0.
- The step of CI's `firmware-build` job that runs
  `firmware/scripts/build.sh` builds both modes.
- The implement stage runs `pnpm test:affected` and reports its output; CI's
  required `test` check carries the suite.
- The `hil` check passes on the implementation PR, with no HIL test added
  or changed (AC-4).
- The review, by reading the PR's head and its diff: after
  `wh_screen_fall_back`, `pn_screen_poll` writes the shared record only
  through `wh_screen_commit`, called once between taking and releasing the
  lock (AC-3); `wh_screen_fall_back` and the four earlier tests are
  unchanged in the diff; and the list of changed files holds only files
  that section 4 names, the relay task's source not among them (AC-4).

## 7. Open decisions

None.
