# 548. Firmware: the stored flag names the screen that was saved

Status: written 2026-12-27 for issue #1675 (`pn_screen_set_stored` sets
the running record's `stored` flag without naming the screen that was
saved, so a save that ends after the render task replaced the record
marks the wrong screen, and a second post of the bytes already running
undoes a save of them). A spec derived from its parent design needs no
maintainer approval (delivery-system design section 11). It marks as
amended [spec 408](../408-screen-poll-keeps-a-save-made-during-a-fallback/spec.md)
AC-2 and AC-3 (the write after the pushed screen's scene is created; AC-2
here) and AC-4 (`pn_screen_set_stored` and the relay task's code; AC-1
here), and
[spec 237](../237-screen-fallback-is-the-previous-screen/spec.md) AC-2
(the pushed screen's record with `stored=0`; AC-2 here). Specs 408 and
237 are built (issues #1059 and #1010 closed), so the marks are plain and
this spec's build carries out what they point to.
Class: bug. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board", "Checks arrive with the
layer") and its children
[spec 224](../224-firmware-screen-config/spec.md) (AC-9 apply then store,
AC-11 the same screen again, AC-15 the mailbox's lock and portable code),
[spec 237](../237-screen-fallback-is-the-previous-screen/spec.md) (AC-2
the running record) and
[spec 408](../408-screen-poll-keeps-a-save-made-during-a-fallback/spec.md)
(AC-3 `wh_screen_commit`, section 2 the case left out);
[product spec](../../docs/product-spec.md) section 4 (the offline rule) and
section 13 (host-side unit tests).

## 1. Goal

The running record's `stored` flag says 1 only while the store holds the
screen the record names. A save the relay task makes sets the flag of the
screen it saved, never that of another screen the render task recorded
meanwhile, and the render task's write of a push whose bytes are the
screen the record already names keeps that screen's flag.

### What the issue found

The running record (`s_record` in `firmware/main/wasm/pn_screen.c`) holds
the running screen's SHA-256 and the `stored` flag. The render task writes
it at the end of `pn_screen_poll`, through `wh_screen_commit` (spec 408
AC-3), after the scenes have been created outside the lock. The relay task
reads it with `pn_screen_running`, saves a screen to flash, and then calls
`pn_screen_set_stored(stored)`, which sets the flag of whatever screen the
record names by then. It does so in two places of
`firmware/main/relay.c`: `on_config_push`, for a push found `unchanged`
whose screen was not saved (spec 224 AC-11), and `report_applied`, for the
pending message once the render task reports it applied (spec 224 AC-9).

1. **A stale save.** The render task is creating the scene of a push N1.
   The relay task posts N2, then receives a push of P, the screen the
   record still names with `stored=0`, finds it `unchanged` and starts
   saving P. The render task finishes and records N1 with `stored=0`. The
   relay task's `pn_screen_set_stored(true)` lands on N1's record. N1's
   applied report is not the relay task's pending message (that is N2),
   so nothing corrects the flag. If N2's scene then cannot be created and
   N1 runs again, N1 stays `stored=1` while the store holds P: a later
   push of N1 is `unchanged` and not saved, and a reboot shows P.
2. **The same bytes posted twice.** P is pushed twice before the render
   task records it, so both pushes are posted (the record names neither).
   After the first is applied the relay task saves P and sets `stored=1`
   while the render task is creating the second post's scene; that poll's
   commit writes P's record with `stored=0` over it. Its applied report is
   not the relay task's own (the pending message was freed after the
   first), so nothing sets the flag again, and the next push of P writes
   the same bytes to flash once more.

Neither case is reproduced on a board: each needs a push timed inside a
scene's creation or a flash write. Both follow from reading the two
tasks' code on `main`.

### The fix *(agent's call)*

- `pn_screen_set_stored` takes the SHA-256 of the message saved. When the
  record names that screen running, the flag becomes the save's result.
  Otherwise the flag becomes 0: the record names another screen, or none,
  and the store no longer holds that screen, or not certainly (case 1).
- `wh_screen_commit` leaves the shared record untouched after the pushed
  screen ran when the shared record already names the pushed screen
  running: the bytes are those the record names, so the flag the relay
  task left on them is right (case 2).
- Both rules are portable functions in `firmware/components/wasm/` with
  host tests; the glue keeps only the lock and the calls (section 5).

## 2. Out of scope

- **Any line, status field, store format or relay message**, and the
  order of apply then store (spec 224 AC-9). In particular the `applied`
  line of a report that is not the relay task's pending message keeps
  `bytes=0` and `stored=0`, as now: that report saved nothing, and the
  line says what the report did. What this spec corrects is the record,
  which decides whether a later push saves (spec 224 AC-11).
- **Holding back a second post of bytes already posted.** The issue named
  it as the other way to cure case 2; section 5 gives why it is not taken.
- **`wh_screen_fall_back`.** Its signature, behaviour, header comment and
  the four host tests of spec 237 AC-3 stay as they are.
- **`pn_screen_poll`'s structure.** It still copies the record, calls
  `wh_screen_fall_back` outside the lock and writes the record only
  through `wh_screen_commit` under the lock (spec 408 AC-3).
- **A HIL test of either interleaving.** The rig can time neither a push
  inside a scene's creation nor one inside a flash write (spec 408
  section 2); the host tests of AC-3 hold the rules.

## 3. Acceptance criteria

- AC-1. **A save sets the flag of the screen it saved.** Given the relay
  task has saved a message to flash (the `unchanged` push of spec 224
  AC-11, or the pending message after its applied report, spec 224 AC-9),
  when it records the save's result, then it passes the saved message's
  SHA-256 with the result to `pn_screen_set_stored`, and under the lock of
  spec 224 AC-15: given the shared record names a running screen with that
  SHA-256, the flag becomes the result (1 when the save succeeded, 0 when
  it failed); given the record names a running screen with another
  SHA-256, or no screen runs, the flag becomes 0 and the running screen
  and its SHA-256 are left as they are. Given the sequence of section 1,
  case 1 (P saved while N1 is recorded), then N1's record keeps
  `stored=0`, and a later push of N1, after N2's scene cannot be created
  and N1 runs again, is `state=unchanged` and saves N1 (spec 224 AC-11).
  Both callers in `firmware/main/relay.c` pass the SHA-256: `on_config_push`
  the push's, `report_applied` the pending message's (`s_pending_sha`). No
  other call of the relay task sets the flag.

- AC-2. **A push of the screen already recorded keeps its flag.** Given
  the pushed screen's scene is created (`WH_SCREEN_RAN_PUSHED`) and the
  shared record, at the moment `pn_screen_poll` writes it, names a running
  screen with the pushed screen's SHA-256, then the shared record is left
  as it stands, its `stored` flag included. Given the sequence of section
  1, case 2 (P posted twice; the relay task saves P and sets its flag
  while the second post's scene is created), then the record afterwards is
  P's SHA-256, running, with `stored=1`, and a later push of P is
  `state=unchanged` and writes nothing to flash (spec 224 AC-11). Given the
  shared record names another screen or none, then the record is the
  pushed screen's SHA-256, running, with `stored=0`, as spec 408 AC-2 has
  it. The kept outcome (spec 408 AC-1) and the live outcome (spec 237
  AC-2) are written as now.

- AC-3. **Both rules are portable and host tested.** The rule of AC-1 is a
  portable function in `firmware/components/wasm/`, declared beside
  `wh_screen_commit` and named `wh_screen_set_stored`, which takes the
  record, the saved message's SHA-256 and the save's result;
  `pn_screen_set_stored` calls it under the lock and does nothing else to
  the record. The rule of AC-2 is in `wh_screen_commit`, whose signature
  stays. Neither function allocates, frees, opens or blocks. Host tests in
  the fallback's test file, run by `firmware/scripts/check-host.sh` under
  the sanitizers, cover:
  (a) **case 1**: a record of N running with `stored=0`;
  `wh_screen_set_stored` with P's SHA-256 and `true` leaves it N's,
  running, with `stored=0`;
  (b) a record of N running with `stored=1`; `wh_screen_set_stored` with
  P's SHA-256 and `true` leaves it N's, running, with `stored=0`;
  (c) a record of P running with `stored=0`; `wh_screen_set_stored` with
  P's SHA-256 and `true` makes `stored=1`, and with `false` then makes
  `stored=0`;
  (d) a record with no screen running; `wh_screen_set_stored` with P's
  SHA-256 and `true` leaves it not running, with `stored=0`;
  (e) **case 2**: the shared record is P's, running, with `stored=0`; a
  copy is taken; `wh_screen_set_stored` sets the shared flag with P's
  SHA-256 and `true`; `wh_screen_fall_back` on the copy with P as the
  pushed message, whose creation succeeds, returns `WH_SCREEN_RAN_PUSHED`;
  after `wh_screen_commit` the shared record is P's, running, with
  `stored=1`;
  (f) the same with no save after the copy: the shared record is P's,
  running, with `stored=0`;
  (g) the shared record holds P's SHA-256 with no screen running and
  `stored=0`; P is pushed and created: after `wh_screen_commit` the shared
  record is P's, running, with `stored=0`.
  The four tests of spec 237 AC-3 and the four of spec 408 AC-3 stay, with
  their assertions unchanged.

- AC-4. **Nothing else changes.** Every line the board prints (spec 224
  AC-14), every status field, the store's file and the order of apply then
  store are those of specs 224, 237 and 408. `wh_screen_fall_back`,
  `pn_screen_poll`, `pn_screen_running`, `pn_screen_post` and
  `pn_screen_take_applied` behave as now. `firmware/README.md` says nothing
  of the record or the flag and is not changed. The HIL tests pass with
  none added or changed.

## 4. Interfaces and files

Sensitive paths this spec's implementation changes (the first four
matched by the glob for the firmware's wasm directories, the fifth by the
glob for the firmware's relay files, in the list of sensitive paths):

- `firmware/components/wasm/include/wh_screen.h`: the declaration and
  comment of `wh_screen_set_stored`, beside `wh_screen_commit`, and the
  comment of `wh_screen_commit` brought in line with AC-2:

  ```c
  /* Sets the flag after a save of the message with this SHA-256: the save's result when the record names that screen
   * running, else false (spec 548 AC-1). */
  void wh_screen_set_stored(wh_screen_record_t* record, const uint8_t sha256[WH_SCREEN_SHA_BYTES], bool stored);

  /* Writes the record after a fallback: untouched after the kept screen ran again, and after the pushed one ran when
   * *shared already names it running; else *after. */
  void wh_screen_commit(wh_screen_record_t* shared, const wh_screen_record_t* after, wh_screen_outcome_t outcome);
  ```

- `firmware/components/wasm/wh_screen.c`: `wh_screen_set_stored` of AC-1
  and the rule of AC-2 in `wh_screen_commit`.
- `firmware/main/wasm/pn_screen.h`: `pn_screen_set_stored` becomes
  `void pn_screen_set_stored(const uint8_t sha256[WH_SCREEN_SHA_BYTES], bool stored);`
  with a comment saying it names the saved message.
- `firmware/main/wasm/pn_screen.c`: `pn_screen_set_stored` calls
  `wh_screen_set_stored` on `s_record` under `s_lock`.
- `firmware/main/relay.c`: the two calls of AC-1 pass the SHA-256 (`sha`
  in `on_config_push`, `s_pending_sha` in `report_applied`). Nothing else
  in the file changes.

Other files:

- `firmware/test/host/test_screen_fallback.c`: gains the seven cases of
  AC-3 and a helper for a commit with P as the pushed message (the
  existing helper of spec 408 always pushes N). Its eight existing tests
  stay with no assertion changed: case (c) of spec 408 AC-3 pushes N over
  a record of P, which AC-2 here still writes, and the others concern the
  kept and live outcomes, which do not change. The test is already built
  and registered in the host tests' CMake file, which needs no change.
- `specs/408-screen-poll-keeps-a-save-made-during-a-fallback/spec.md` and
  `specs/237-screen-fallback-is-the-previous-screen/spec.md`: the marks
  only, in this spec's PR.

The host tests' runtime stubs replace `pn_screen_boot` and
`pn_screen_poll` only and do not change. The searches for tests that pin
the change (the tests naming specs 237 and 408 and their criteria, and the
tests and stubs naming `pn_screen_set_stored`, `wh_screen_commit`, the
record type, relay.c or pn_screen.c) found the fallback's test file and
the runtime stubs alone; neither holds an assertion this spec makes false.
No test asserts the `applied` line of a report that is not the relay
task's own, and no line changes.

## 5. Design notes *(agent's calls)*

- **Why the SHA-256 and not a generation count.** The record already names
  its screen by SHA-256, and both callers hold the SHA-256 of the message
  they saved (`on_config_push` computed it to decide `unchanged`,
  `report_applied` kept it as `s_pending_sha`). A screen's bytes are the
  same whichever post carried them, so a flag set for them is right on
  any record that names them; a count would tell two posts of the same
  bytes apart and so would lose case 2's save.
- **Why a mismatch clears the flag.** The store holds one screen. A save
  of P that ends while the record names N has overwritten whatever was
  there, or may have, when it failed. So the record's flag can stay 1 only
  if N is still stored, which it is not, or not certainly. By the order of
  the relay task (it saves one message at a time, and a later post
  replaces the pending message) a record of N with `stored=1` should not
  meet a save of P; the rule makes the invariant of section 1 hold by
  construction rather than by that argument. A wrong 0 costs at most one
  more flash write of the same bytes on the next `unchanged` push; a wrong
  1 loses a screen on reboot.
- **Why keep the record on a push of the same screen, and not hold back
  the second post.** The issue named both. Holding back a post of bytes
  already pending needs a line for the push that is not posted (none of
  spec 224 AC-14 fits) and a rule for when the first post's scene could
  not be created, and it lives in the relay task, which has no host test.
  Keeping the record in `wh_screen_commit` is one condition in a portable
  function already host tested, and it is right whatever the order: when
  the relay task's flag lands before the commit, the commit keeps it; when
  it lands after, `wh_screen_set_stored` finds P's record and sets it. When
  the shared record names the pushed screen, that screen's scene was
  created from the same bytes before, so the record's SHA-256 and running
  mark are already those the commit would write.
- **Why only for the pushed outcome.** After the kept outcome the record
  is untouched already (spec 408 AC-1). After the live outcome no screen
  runs, so the record must say so whatever it named.
- **The lock.** Both functions copy or compare at most one record (a
  SHA-256 and two flags) and return, so the critical sections stay bounded
  and hold no call that can block or allocate (spec 224 AC-15, spec 408
  section 5).
- **Earlier specs' text.** Spec 408 AC-2 has the record after a created
  push be the pushed screen's with `stored=0` "whatever the relay task set
  meanwhile", and its AC-3 has `wh_screen_commit` copy the record on that
  outcome; both are marked as amended by AC-2 here, and spec 237 AC-2,
  which says the same of the created push, likewise. Spec 408 AC-4 kept
  `pn_screen_set_stored` and the relay task's code unchanged; it is marked
  as amended by AC-1 here. Spec 408 section 2 says what that spec left
  out, which stays true of it, and is not marked.

## 6. Verification

- The step of CI's `firmware-host` job that runs
  `firmware/scripts/check-host.sh` passes: formatting, clang-tidy and the
  host tests, among them the eight existing fallback and commit tests with
  their assertions unchanged and the seven cases of AC-3. A
  `wh_screen_set_stored` that sets the flag without comparing the SHA-256
  fails cases (a) and (b); one that leaves the flag on a mismatch fails
  case (b); a `wh_screen_commit` that copies the record on every pushed
  outcome fails case (e); one that keeps the record whenever the SHA-256
  matches, running or not, fails case (g).
- The step of CI's `firmware-build` job that runs
  `firmware/scripts/build.sh` builds both modes, so both callers in
  `firmware/main/relay.c` compile against the new signature.
- The implement stage runs `pnpm test:affected` and reports its output;
  CI's required `test` check carries the suite.
- The `hil` check passes on the implementation PR, with no HIL test added
  or changed (AC-4). No on-panel or optical check is asked: the rules are
  held by the host tests, and no line changes.
- The review, by reading the PR's head and its diff: `pn_screen_set_stored`
  takes the SHA-256 and only calls `wh_screen_set_stored` under the lock;
  the two calls in `firmware/main/relay.c` pass `sha` and `s_pending_sha`
  and no other line of that file changes; `pn_screen_poll` still writes
  the record only through `wh_screen_commit` (AC-3); `wh_screen_fall_back`
  and the eight earlier tests are unchanged in the diff; and the list of
  changed files holds only files that section 4 names (AC-4).

## 7. Open decisions

None.
