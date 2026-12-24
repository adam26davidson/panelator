# 262. A HIL result's log keeps the console of the image under test

Status: written 2026-12-14 from the delivery-system design for issue #878 (a
finding from the review of #436). Amends
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md)
AC-10 (`log` is no longer only the tail),
[258-hil-check-completed-when-patch-fails](../258-hil-check-completed-when-patch-fails/spec.md)
AC-2 (the further cut keeps the head too) and
[070-test-board](../070-test-board/spec.md) section 8, paragraph "The check
run" (`log`'s meaning in the HIL job contract). Spec 106 (issue #428) and
spec 070 (issue #132) are built, so their marks are plain and apply when
this spec is built. Spec 258's building issue #512 is still open, although
its implementation (PR #1125) is on `main`; this spec's build changes the
`cutLog` that spec 258 AC-2 calls, so that mark reads "applying once 262 is
built". *(agent's call)*
Class: tooling. Domain: automation (sensitive path `tools/hil/`,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
tests); [spec 106](../106-firmware-project-and-hil/spec.md) AC-10 (the result
file and its `log`) and AC-12 (the flashing run and its flash back);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-6 (every run that does
not store a last-good image flashes the stored one back); [spec
070](../070-test-board/spec.md) AC-2 (the fix stage reads the last 200 lines of
`log`) and section 8 (the HIL job contract); [ADR
0013](../../docs/decisions/0013-test-board-gate-before-firmware.md) (the
harness meets spec 070 section 8 and may tighten it).

## 1. Goal

A HIL result's `log` is today the last 32 KiB of everything the run read:
`finish` in `tools/hil/src/run.ts` calls `cutLog(log.text())`, and `cutLog`
(`tools/hil/src/result.ts`) keeps the tail. Every flashing run that does not
store a last-good image (a `pr` run, a failed `main` run, and since spec 191
AC-6 every run whose check is not `hil`) flashes the stored image back at the
end, and `restoreLastGood` writes that flash and the restored image's boot and
status lines into the same log. The tail is then the restored image's
console: the result keeps nothing of the image under test but the test
messages, neither its boot banner, its `esp_psram` lines, nor its runtime,
module and calls lines. The review of #436 found the consequence: a boot line
quoted as the image under test's was the restored `982194e`'s, and a plan
stage filed a wrong PSRAM-speed finding from it
(`dev-logs/2026-12-09-runtime-spike-measurement.md`, "The PSRAM speed"). The
fix stage has the same blind spot: spec 070 AC-2 gives it the last 200 lines
of `log`, which after a flash back are the restored image's.

This spec makes the stored log the image under test's:

1. **A flash back that succeeded leaves its console out**, replaced by one
   line naming the restored commit. Its success is already in the result
   (`board.firmware_sha` is the restored commit, `board`'s other fields are
   its status line). A flash back that failed keeps the tail of its console,
   since that is what a `bricked` result is about.
2. **The cut keeps the head of the image under test's console beside the
   tail.** The harness writes a line marking where that console starts; when
   the log is over its limit, the cut keeps the marker and the lines after it
   up to three eighths of the limit, a line saying the log was cut, and the
   tail in the rest. So the boot banner and the first lines after it (the
   boot log, the runtime, module and calls lines) survive a long suite, and
   the last lines, which the fix stage reads, are still the last lines the
   run read.

## 2. Out of scope

- **What a run tests, when it flashes back, and what each outcome means**
  (spec 106 AC-12 to AC-15, spec 191 AC-6): unchanged. Only what the log
  keeps changes.
- **The schema** `schemas/scheduler/hil-result.json`: unchanged. `log` stays
  one string, at most 32,768 characters; the cut stays at most
  `LOG_LIMIT` (32,768) bytes of UTF-8, which is never more characters.
- **The scheduler's reading of `log`** (spec 070 AC-2, the last 200 lines for
  the fix stage; `hil.result` events leave `log` out): unchanged in code. It
  reads the image under test's last lines once this spec is built.
- **A soak run, a build-failed run, a run that found no board and a run that
  timed out on the lock** (spec 106 AC-9, AC-11, AC-15): their logs hold no
  console of an image under test, have no marker, and keep today's tail.
- **The `restore` command** (`tools/hil/src/cli.ts`, spec 106 AC-13): it
  writes no result and its log is not stored; unchanged.
- **Redaction** (spec 182 AC-17): unchanged; as today it runs on the log
  `finish` cut, and the redacted log is cut again with `cutLog`.

## 3. Acceptance criteria

- AC-1. **A flash back that succeeded leaves its console out; one that failed
  keeps its tail.** Given a flashing run that flashes the last-good image back
  (after its tests in `flashing`, or in `didNotBoot` after the image under test
  did not boot), when `restoreLastGood` runs, then the restore's flasher output
  and console are written to a log of their own, not to the run's log. Given
  the restore returns `ok`, then the run's log gains exactly one line,
  `--- hil: the last-good image <commit> was flashed back; its console is left out ---`,
  and nothing else of the restore. Given it does not return `ok`, then the
  run's log gains the line `--- hil: flash back of the last-good image <commit> ---`
  followed by the restore's log cut by today's tail rule (the whole lines at
  the end, at a line boundary) to at most `RESTORE_LOG_LIMIT`, 8,192 bytes.
  `<commit>` is the last-good image's commit as `readLastGood` gives it. The
  result's `outcome`, `board`, `tests` and `reason` are what they are today.
- AC-2. **The image under test's console is marked.** Given a flashing run
  whose flash of the image under test succeeded, when the harness opens the
  board's serial session for the first time after that flash (the `reset:
  true` open in `flashing`), then just before it the run's log gains the line
  `--- hil: console of <sha> ---`, `<sha>` the run's commit under test
  (`input.sha`). The line is written once per run: the reopens of a board
  reset (spec 224 AC-19) and of a network write (spec 235 AC-19) write none.
  A run whose flash failed writes none.
- AC-3. Amended by [438-button-wipe-stack](../438-button-wipe-stack/spec.md) AC-5: case 3 also keeps, after the head, the text of a panic that starts in the part the cut drops. **The cut keeps the head of that console and the tail.** `cutLog(text,
  limit = LOG_LIMIT)` returns:
  1. `text` unchanged when it is at most `limit` bytes of UTF-8;
  2. otherwise, when no line of `text` starts with `--- hil: console of `
     and ends with ` ---`, the tail as today (the longest run of whole lines
     at the end that is at most `limit` bytes);
  3. otherwise the **head**, the **cut line** and the **tail**, concatenated:
     the head is the first such marker line and the whole lines after it, as
     many as keep the head at most `floor(limit × 3 / 8)` bytes (12,288 at
     32,768; the marker line alone when the next line would not fit); the cut
     line is `--- hil: log cut ---` with its newline; the tail is the text
     after the head cut by case 2's rule to at most `limit` minus the bytes of
     the head and of the cut line. What lies before the marker line (the
     download-mode query and the flasher's output) is left out in this case.
  The result is at most `limit` bytes, ends with the same line as `text`, and
  every line of it is a whole line of `text` or the cut line. `cutLog` of its
  own result at the same or a smaller limit still starts with the marker line
  and is within that limit; so the second cut after redaction in `run.ts` and
  spec 258 AC-2's further cuts in `fitResult` keep the head, at a smaller size
  for a smaller limit.
- AC-4. **A run that flashes back keeps the image under test's boot.** Given a
  `pr` run with a last-good image whose image under test boots, prints its
  banner and status lines, passes its tests, and whose console is longer than
  `LOG_LIMIT`, and whose flash back succeeds, when the result is written, then
  its `log` starts with `--- hil: console of <sha> ---` followed by the image
  under test's first console lines (its banner among them), contains the cut
  line once, ends with the AC-1 line naming the last-good commit, holds no
  line of the restored image's console (no banner or status line of the
  last-good commit), and is at most 32,768 bytes; the result validates
  against the schema. Given the same run with a console shorter than the
  limit, then its `log` is the whole log, the marker line before the image
  under test's first line and the AC-1 line last.
- AC-5. **A bricked flash back keeps both.** Given a run whose image under test
  boots and whose flash back gives no banner (outcome `bricked`), when the
  result is written, then its `log` holds the marker line and the image under
  test's first lines, the AC-1 line `--- hil: flash back of the last-good image
  <commit> ---`, and the restore's last lines (the flasher's output, or what
  the board printed while the harness waited for the banner), at most
  `RESTORE_LOG_LIMIT` bytes of them.

## 4. Interfaces and files

- `tools/hil/src/result.ts` (sensitive): `cutLog` takes AC-3's rule; it
  exports `RESTORE_LOG_LIMIT` (8,192) and the marker texts (a function giving
  the console line for a commit, and the cut line), so the run and the tests
  use the same strings. `LOG_LIMIT`, `OUTPUT_LIMIT` and `fitResult`'s steps
  are unchanged.
- `tools/hil/src/run.ts` (sensitive): `flashing` writes AC-2's marker line;
  `flashing` and `didNotBoot` pass a fresh `Log` to `restoreLastGood` and
  write AC-1's lines into the run's log from its outcome. A small helper for
  both call sites is the implementation's choice.
- `tools/hil/src/restore.ts` and `tools/hil/src/board.ts` (sensitive): no
  change is needed (`restoreLastGood` already writes to the `Log` it is
  given); a change the implementation finds it needs here is within scope.
- `tools/hil/test/pure.test.ts` (sensitive): AC-3's cases.
- `tools/hil/test/run.test.ts` and `tools/hil/test/fakes.ts` (sensitive):
  AC-1, AC-2, AC-4 and AC-5 through the faked board and flasher.
- Any other test, fixture or helper of the harness the build needs lives
  under `tools/hil/test/` (sensitive).
- `schemas/scheduler/hil-result.json`: unchanged.
- A dev-log under `dev-logs/` recording the build, as for other HIL specs.

## 5. Design notes (agent's calls)

- **Leave the successful restore's console out rather than cut before the
  restore.** Cutting before the restore and appending the restore afterwards
  would still put the restored image's lines last, where spec 070 AC-2's fix
  stage reads, and would spend part of the 32 KiB on a console that the
  `board` fields already summarise. A failed restore is the exception: it is
  the subject of a `bricked` result, so its tail is kept, bounded so a boot
  loop of the restored image cannot crowd out the image under test.
  *(agent's call)*
- **A marker line in the text rather than separate fields.** The log is cut
  three times on its way out (in `finish`, again after redaction, and by
  `fitResult` to GitHub's limit), each time on the string alone. A marker
  line lets each cut find the console's start without the schema gaining a
  field, and it tells a reader where the console of the image under test
  begins. The `--- hil: ` prefix is the harness's; no firmware line starts
  with it. *(agent's call)*
- **Three eighths of the limit for the head.** 12 KiB of a 32 KiB log holds
  the ESP-IDF boot log (a few KiB at info level), the banner and the first
  status, runtime, module and calls lines; the 20 KiB left keep more than the
  200 last lines the fix stage reads at the console's usual line length. A
  share rather than a fixed size keeps the head proportionate at the smaller
  limits of spec 258 AC-2. *(agent's call)*
- **Leave out what precedes the marker when the log is cut.** Before the
  marker lie the chip query and the flasher's output for an image that
  flashed (the marker exists only then); they carry no information the result
  lacks, and keeping them would push the boot log out of the head.
  *(agent's call)*

## 6. Verification

- `tools/hil/test/pure.test.ts`: the existing "cuts the log to the tail"
  test passes unchanged (no marker, case 2). New cases: a text at most the
  limit is returned unchanged with its marker; a text over the limit with
  setup lines, a marker, 1,000 console lines and a last line gives a result
  starting with the marker, holding no setup line, holding the first console
  lines up to `floor(limit × 3 / 8)` bytes, the cut line once, ending with
  the last line, within the limit, of whole lines of the text (multi-byte
  characters included), and valid in a result against the schema; cutting
  that result again at 32,768 and at 8,192 bytes keeps the marker first and
  stays within each limit; `fitResult` of a result with such a log and test
  messages that push the JSON over 65,535 characters gives a log that still
  starts with the marker.
- `tools/hil/test/run.test.ts`: a `pr` run with a last-good image whose flash
  back succeeds has the AC-2 marker before the image under test's banner, the
  AC-1 line last and no banner or status line of the last-good commit; the
  same with a console made longer than `LOG_LIMIT` meets AC-4; a run whose
  flash back gives no banner meets AC-5; a run whose image under test gives
  no banner and whose restore succeeds has the marker, the image under test's
  lines and the AC-1 line; a run whose board resets in a test has one marker
  line; a run whose flash fails has none; a passed `main` `hil` run (which
  stores, AC-1 does not apply) has the marker and no AC-1 line; a soak run's
  log is unchanged.
- `pnpm test` passes.

## 7. Open decisions

None.
