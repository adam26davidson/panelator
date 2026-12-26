# 494. A HIL step that waited on the runner host says so, and the banner wait starts when the reader is attached

Status: proposed, written 2026-12-26 for issue #1505. Amends no earlier spec and marks none: it makes the harness do what [spec 106](../106-firmware-project-and-hil/spec.md) AC-16 already asks (a banner "after the flash and reset ... within 30 seconds") and adds text to failure messages that no criterion fixes. Spec 106 is built (issue #428 is closed).
Class: tooling
Domain: automation
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) section 5 ("Firmware and the test board": firmware PRs wait on the board's check) and section 4 (every blocker that is not the maintainer's is resolved by agents); [spec 106](../106-firmware-project-and-hil/spec.md) AC-10, AC-12, AC-16 and AC-17 (the result, the flashing run, the suite, the tools run with docker from the pinned image); [spec 259](../259-hil-flasher-reads-board-timeouts/spec.md) AC-1 (the flasher's limits come from `tools/hil/board.json`); [spec 453](../453-hil-failure-history-entry-names-the-failed-tests/spec.md) AC-1 (the history entry of a failed `hil` check leads with each failed test's name and message, and with the result's reason).

## 1. Goal

Two `hil` runs lost a step to the runner host and their results read like a
failure of the board or of the diff. The records of issue #1505 were checked
on the host and against `main` before this spec was written:

- **hil run 50171268628** (2026-12-17). Its "Run the harness" step ran from
  23:23:17 to 23:35:47 local time. The host's kernel log holds, inside that
  window, `INFO: The task dockerd:437688 has been waiting for writeback
  completion for more than 132 seconds` (23:34:53) and the same for
  `dockerd:904` with 139 seconds (23:34:56). The same log has such lines on
  five days between 2026-12-15 and 2026-12-24, with waits up to 281 seconds.
  So the docker daemon itself was blocked on the host's disk while the four
  NVS generator calls of that run each ended at their 60 s limit. The comment
  in `prepareNetwork` (`tools/hil/src/run.ts`) gives another cause, "on the
  rig docker did not create the generator's container while the reader's
  container was alive", which the code on `main` contradicts: in every
  passing run `provision-claim-push` starts a Postgres container
  (`startBackend`) while the reader's container is alive.
- **hil run 50500509760** (2026-12-19, head 04589ef9). `boot-banner` failed
  after 30004 ms with `no boot banner within 30 s`. The run's console shows
  why: after the console marker come the lines of the image's entrypoint
  (`Activating ESP-IDF 5.5`, ..., `Done! You can now compile ESP-IDF
  projects.`) and no line of the board. The banner that the log holds comes
  from a later boot, read through a second reader that `reset-button`'s
  network write opened. The kernel log has no writeback line in that run's
  window (15:52 to 15:57 local; such a line needs a wait of two minutes), so
  what loaded the host is not known. The code settles the rest:
  `dockerSerial(...).open` returns as soon as `docker run` is spawned, so the
  30 s of `timeouts_s.banner` hold the creation of the container, the
  entrypoint of the ESP-IDF image and the start of Python before the reader
  opens the port and resets the board. Two earlier runs took 7070 ms and
  7768 ms for a banner the board prints well under a second after its reset:
  about six of the thirty seconds go to the container on a quiet host.

This spec does three things. The serial source reports a session as open
only when its reader has opened the port, so every wait for a line of the
board (the banner, a status line, the lines after a reset) is spent on the
board and none of it on docker. A docker step that the harness had to stop
at its limit says so in the result, in one fixed form that a fix stage and
the chain's history entry can recognise. And the comment in `run.ts` says
what the evidence supports.

## 2. Out of scope

- Any change to an outcome. A run whose docker step was stopped ends
  `fail`, `bricked` or as a harness failure exactly as it does today; only
  its text changes. Treating such a run as the rig's (outcome `rig`, re-run
  by verify instead of fixed, spec 276 AC-7 and AC-8) needs a new value of
  the result's `cause` enumeration, which `tools/README.md`, "Growing the
  HIL result", lands in the scheduler first; issue #1505 does not ask for
  it.
- `schemas/scheduler/hil-result.json` and everything the scheduler reads:
  no property is added, the note is part of `message` and `reason`.
- Making the host less busy, limiting what runs beside a HIL run, the docker
  daemon's storage, or the kernel's writeback settings (#1272 limited whole
  test suites; nothing here adds to it).
- The limits themselves, other than the one new limit of AC-2. The 60 s of
  the NVS generator, `timeouts_s.download_mode`, `timeouts_s.flash` and
  `timeouts_s.backend` stay.
- The retry of the NVS generator (`dockerNvs`), which stays as it is, and
  the generation of the image once before the flash, which stays too.
- Commands that are not docker: `nmcli`, the relay stub, the backend binary.
- Waits that are not a docker step's own limit, such as `Postgres did not
  accept connections within <n> s`.

## 3. Acceptance criteria

Two fixed texts are used below.

**The attach line** is `--- hil: reader attached ---`.

**The host note** of a docker step is one line of this form, with `<step>`
one of `reader`, `chip-query`, `erase-storage`, `flash`, `write-image`,
`nvs-image` and `postgres`, `<n>` the step's limit in whole seconds (a limit
that is not whole is rounded up), and the last clause one of two:

```
host step slow: docker <step> did not finish within <n> s and was stopped; its container printed nothing
host step slow: docker <step> did not finish within <n> s and was stopped; its container had printed output
```

"Printed nothing" means the docker command wrote nothing to its standard
output or standard error before it was stopped, whitespace aside. One
exported function of the harness makes the note, and every site below uses
it. The note is made only for a command the harness itself stopped at the
limit, never for a command that ended on its own with a failure.

- AC-1. **The reader says when it is attached.** Given
  `tools/hil/src/reader.py` in either mode, when it has opened the serial
  port, then it prints the attach line on its standard output and flushes
  it, before it pulses the board's reset line (mode `reset`) and before it
  prints any line read from the port. Given the port cannot be opened, then
  it prints no attach line.

- AC-2. **A session is open once the reader is attached.** Given the real
  serial source (`dockerSerial` in `tools/hil/src/docker.ts`), when `open`
  is called, then the promise it returns resolves only after the attach
  line has been read from the reader's standard output. What the docker
  command printed before the attach line, on either stream, is not the
  board's console: `nextLine` never returns it and never returns the attach
  line, so the first line `nextLine` returns is the first the reader printed
  after the attach line. Lines after the attach line, the `reader: ` lines
  of its standard error included, are returned as today. The wait for the
  attach line is bounded by a new `timeouts_s.reader_attach` of
  `tools/hil/board.json`, 120 (seconds), which `loadConfig` requires to be
  a number above 0 as it requires the other limits. The `Serial` interface
  (`tools/hil/src/serial.ts`) says in its comment that `open` resolves when
  the reader is attached to the port.

- AC-3. **A reader that does not attach.** Given the attach line has not
  been read when `timeouts_s.reader_attach` seconds have passed since the
  docker command was spawned, then `open` stops the command and removes its
  container as `close` does, and rejects with an error whose message is the
  host note of step `reader`. Given the docker command ends, or cannot be
  spawned, before the attach line was read, then `open` removes the
  container likewise and rejects with an error whose message starts `the
  serial reader ended before it attached` and, when the command printed
  anything, goes on with `: ` and at most the last five lines it printed,
  joined by ` | `; this message is not a host note.

- AC-4. **The banner wait is the board's.** Given a reader whose docker
  command prints the image's entrypoint lines, then nothing for 40 seconds,
  then the attach line, then a banner line of the commit under test, when a
  session is opened on it with the limit of AC-2, then `open` resolves
  after the attach line and the first `nextLine` returns the banner line.
  No change is made to `timeouts_s.banner`, to `boot-banner`
  (`tools/hil/src/suite/boot-banner.ts`) or to its message `no boot banner
  within <n> s`: the test's wait starts when the suite starts, which is
  after `open` has resolved, as on `main`. The same holds for every other
  wait that follows an `open`: the soak read, the before read, the flash
  back's banner, and the lines a test waits for after it reset the board or
  wrote the network configuration.

- AC-5. **A run whose reader did not attach.** "The reader's message" is the
  message of the error of AC-3, of either kind.
  1. Given `open` rejects before anything was written to the board's flash
     (the soak read of a soak or build-failed run, the before read of a
     flashing run), then the run ends as it does today for any thrown
     error: the harness failure of spec 106 AC-11, whose `harness` test and
     `reason` carry the reader's message; in a flashing run nothing is
     flashed.
  2. Given the image under test was flashed and the `open` that follows the
     flash rejects, then the result's `tests` hold one entry, `boot-banner`
     with status `fail`, `duration_ms` 0 and the reader's message as its
     message, with no `the image under test did not boot` appended, since
     that is not known. The run then ends as a run with a failed test ends:
     outcome `fail`, no last-good image stored, and the last-good image
     flashed back when one exists (spec 106 AC-12), with the relay stubs
     stopped and the run's network files removed as after any run.
  3. Given a test asked for a reset of the board or a write of the network
     configuration and the `open` inside it rejects, then that test fails
     as a test that throws does today, its message `threw: ` followed by
     the reader's message (after the write's own error where the write
     failed too, as today); the run goes on.
  4. Given the `open` that follows a flash in `flashAndAwaitBanner`
     (`tools/hil/src/restore.ts`: the flash back of a run and the `restore`
     command) rejects, then the function returns `{ ok: false, why:
     "no-banner", message }` with message `the serial reader did not attach
     after flashing <commit>: ` followed by the reader's message, and does
     not throw. Its callers treat it as they treat a missing banner today:
     the run's reason carries the message (`the last-good image <commit>
     was not running after the flash back: ...`, `the image under test did
     not boot and the restore of <commit> failed: ...`), and `restore`
     prints its one line and exits 1.

- AC-6. **A flasher or generator step stopped at its limit says so.** The
  `Exec` of `tools/hil/src/docker.ts` reports whether it stopped the
  command at its limit, and `dockerFlasher` and `dockerNvs` pass on, beside
  `ok` and `output`, the host note of the step when the command they judge
  was stopped: `chip-query` with `timeouts_s.download_mode`,
  `erase-storage`, `flash` and `write-image` with `timeouts_s.flash`,
  `nvs-image` with the generator's 60 s. For the generator, which runs its
  command a second time after a failure, the note is that of the last
  call. A command that ended on its own carries no note. Then:
  1. Given the last chip query of an attempt to enter download mode
     carries a note, then the reason `download mode could not be entered`
     reads `download mode could not be entered: <note>`, and the reason
     `the image under test did not boot, no last-good image exists and
     download mode does not answer` reads the same with `: <note>` after it.
  2. Given the flash of the image under test fails with a note (of
     `erase-storage` or of `flash`), then `boot-banner`'s message
     `flashing the image under test failed` reads `flashing the image under
     test failed: <note>`, before whatever the run appends to it today.
  3. Given the flash in `flashAndAwaitBanner` fails with a note, then its
     message `flashing <commit> failed` reads `flashing <commit> failed:
     <note>`.
  4. Given the write of the network configuration fails with a note, then
     the error `writing the network configuration failed` reads `writing
     the network configuration failed: <note>`.
  5. Given the generator fails with a note, then the error `the NVS
     partition generator failed` of `writeNvsImage`
     (`tools/hil/src/net-config.ts`) reads `the NVS partition generator
     failed: <note>`, so the relay's problem reads `no network
     configuration was written: the NVS partition generator failed:
     <note>`. The generator's output is still not passed on: the note holds
     the step, the limit and whether anything was printed, and no printed
     text.
  6. Given none of these commands was stopped at its limit, then every
     message and reason above is, character for character, what it is on
     `main`.
  No outcome changes: a run that could not enter download mode is still
  `bricked`, and so on for each case.

- AC-7. **Postgres.** The `Run` of `tools/hil/src/portal.ts` reports, in an
  optional member of its result, whether it stopped the command at its
  limit. Given the `docker run` that starts Postgres in `startBackend`
  (`tools/hil/src/backend-runner.ts`) was stopped at its limit, then the
  error that today reads `docker could not start Postgres (exit none): ...`
  reads `docker could not start Postgres: <note>`, with step `postgres`,
  the limit the command was given, and "printed" judged on the command's
  two streams together; no text the command printed is in the message.
  Given the command ended on its own with a failure, then the message is
  what it is on `main`, the password replaced as today. What is stopped and
  removed after a failed start is unchanged, and `provision-claim-push`
  reports the error as it reports it today.

- AC-8. **The comment says what the evidence supports.** The comment above
  the first `writeNvsImage` call in `prepareNetwork`
  (`tools/hil/src/run.ts`) no longer says that docker did not create the
  generator's container while the reader's container was alive, and names
  no container as the cause. It says: that the image is generated once,
  before the flash, and that a write in the middle of the run writes the
  same bytes again, so that no docker step of the generator runs in the
  middle of a run; that in hil run 50171268628 four generator calls made in
  the middle of the run each ended at their 60 s limit; and that the host's
  kernel log of that time reports the docker daemon waiting for writeback
  completion for more than two minutes, so that any docker step can stall
  when the host's disk is busy. The comment in `dockerNvs` stays.

- AC-9. **Documented.** `tools/README.md`, in its HIL part, says: that a
  serial session is open once the reader printed the attach line, within
  `timeouts_s.reader_attach`, so that no wait for a line of the board
  includes the start of the reader's container; the two forms of the host
  note and the steps that can carry it; that a note is written only for a
  docker command the harness stopped at its limit, that "printed nothing"
  points at a container docker never started, and that either form says
  the run waited on the runner host and is not known to be a failure of the
  board or of the diff; and that the note changes no outcome.

- AC-10. **Tested where it is built.** The harness's tests, which `pnpm
  test` runs with fakes and without docker or a board, hold at least:
  1. for AC-1, a test that reads `tools/hil/src/reader.py` as text and
     finds one statement printing the attach line (the constant the harness
     compares against, imported from the harness's source and not repeated
     in the test), placed after the call that opens the port and before
     the reset pulse;
  2. for AC-2 to AC-4, tests that drive `dockerSerial` through an injected
     spawn with a fake child and injected time (the implementation adds the
     parameters; the real spawn and clock are the defaults): `open` is
     still pending after the entrypoint's lines and 40 seconds; it resolves
     on the attach line; the first `nextLine` is the line after the attach
     line; a `reader: ` line after the attach line is returned; with no
     attach line by the limit, `open` rejects with exactly the host note of
     `reader` and 120 s, in each of its two forms, and the container is
     removed; with a child that ends first, `open` rejects with the message
     of AC-3 holding at most five lines;
  3. for AC-2, a test that `loadConfig` refuses a `board.json` without
     `timeouts_s.reader_attach` or with 0, and that the committed file's
     value is 120;
  4. for AC-5, run-level tests with a fake serial whose `open` rejects at a
     chosen call: before the flash (a harness failure with the reader's
     message, and the fake flasher's flash never called); after the flash
     of the image under test with a last-good image in the cache (`tests`
     equal to the one `boot-banner` entry of AC-5.2, outcome `fail`, the
     last-good image flashed back, no `did not boot` in any message);
     inside a test's reset (`threw: ` and the reader's message); and in the
     flash back (the reason of AC-5.4);
  5. for AC-6, a test for each of the five numbered sites with a fake
     `Exec` or fake flasher or generator that reports a stopped command,
     asserting the whole message or reason, and for each site its
     counterpart with a command that failed on its own, asserting the
     message of `main`; a test of the real `dockerExec` with a command that
     outlives a short limit is not required;
  6. for AC-7, a test of `startBackend` with a fake `Run` whose `docker
     run` reports that it was stopped, asserting the whole message, and its
     counterpart with exit 125, asserting the message of `main`;
  7. for the note itself, a test of its function for both forms and for a
     limit that is not whole.
  Every existing test passes with at most these changes: a fake that
  implements `Exec`, `Flasher`, `NvsGenerator`, `Run` or `Serial` may gain
  the new optional members, and a test that lists the keys of `timeouts_s`
  gains `reader_attach`.

## 4. Interfaces and files

The implementation changes or adds files in these places and nowhere else.
tools/hil/ is a sensitive path; the paths below are the ones it may change.

- `tools/hil/src/reader.py`: the attach line (AC-1).
- `tools/hil/src/docker.ts`: `dockerSerial` (AC-2, AC-3), `Exec`,
  `dockerExec`, `dockerFlasher`, `dockerNvs` (AC-6), the attach line's
  constant.
- `tools/hil/src/serial.ts`: the comment of `Serial.open` (AC-2).
- `tools/hil/src/flasher.ts`: the optional note on `ToolResult` (AC-6).
- `tools/hil/src/net-config.ts`: the optional note on the generator's
  result and the error of `writeNvsImage` (AC-6.5).
- `tools/hil/src/run.ts`: the comment (AC-8); the reader that did not
  attach after the flash (AC-5.2); the reasons and messages of AC-6.1,
  AC-6.2 and AC-6.4.
- `tools/hil/src/restore.ts`: AC-5.4 and AC-6.3.
- `tools/hil/src/backend-runner.ts` and `tools/hil/src/portal.ts`: AC-7.
- `tools/hil/src/config.ts` and `tools/hil/board.json`:
  `timeouts_s.reader_attach` (AC-2).
- `tools/hil/src/`: the directory, for the file that holds the host note's
  function when the implementation gives it one of its own, and for
  `tools/hil/src/cli.ts` should the `restore` command or the wiring of
  `dockerHardware` need the new limit passed in.
- `tools/hil/test/`: the directory of the harness's tests, fixtures and
  fakes. Known to change: `tools/hil/test/docker.test.ts` (AC-10.1, .2,
  .5), `tools/hil/test/run.test.ts` (AC-10.4, .5), `tools/hil/test/fakes.ts`
  (a fake serial whose `open` can reject, fakes that report a stopped
  command), `tools/hil/test/pure.test.ts` (AC-10.3, .7),
  `tools/hil/test/e2e-equipment.test.ts` and `tools/hil/test/e2e-fakes.ts`
  (AC-10.6). No test names `writeNvsImage` today, so the test of AC-6.5
  is new, in one of these files or in a new file of that directory.
- `tools/README.md`: AC-9.

Tests that pin what changes. The searches for the changed messages (`no
boot banner`, `download mode could not be entered`, `NVS partition generator
failed`, `could not start Postgres`, `flashing the image under test failed`,
`writing the network configuration failed`), for `timeouts_s`, for
`reader.py`, `readerArgs` and `dockerSerial`, and for the fakes of `Serial`
found hits only under tools/hil/test/. No existing assertion becomes false,
because every message of `main` is unchanged when no command was stopped
(AC-6.6) and the fake serial's `open` already resolves before the suite
starts; a test that enumerates the keys of `timeouts_s`, if one does, gains
the new key. The files listed above gain assertions.

Not changed: schemas/scheduler/hil-result.json, everything under
tools/scheduler/, .github/workflows/hil.yml, firmware/, and
tools/hil/src/suite/boot-banner.ts. The spec adds no persistent data store:
nothing new is written outside the worktree or the run's own temporary
directory.

## 5. Verification

- **Tests, carried by CI's required `test` check.** The tests of AC-10 run
  in `pnpm test`. They need no docker, no board and no network.
- **The `hil` check of the pull request's head.** The implementation
  changes files under tools/hil/, so the board job runs the harness of the
  head with the real reader. A run that gets past `boot-banner` shows that
  the real reader prints the attach line and that the harness reads it; a
  reader that never printed it would end every run of the head with the
  host note of `reader`. The review reads the check's conclusion as it is
  handed to it. No optical or on-panel check is part of this spec.
- **The review, by reading the head and the diff.** That the comment in
  `prepareNetwork` says what AC-8 lists and names no container as the
  cause; that `tools/README.md` holds what AC-9 lists; that the note is
  made by one function and that each site of AC-6 and AC-7 takes it from
  the command's own report of having been stopped, not from an exit code
  or from the text a command printed; that no outcome, no schema and no
  file outside section 4 is changed, on the list of changed files the
  review is handed.
- **The implement stage** runs `pnpm test:affected` as `AGENTS.md` asks and
  reports its output in the pull request's description. No criterion rests
  on that report alone.

## 6. Design notes *(agent's calls)*

- **Why a line from the reader, and not a longer banner limit.** Raising
  `timeouts_s.banner` would hide the same defect behind a larger number and
  would make a board that really prints no banner cost that much longer in
  every such run. The reader knows the one moment that matters, the port
  being open just before the reset, and one printed line carries it. The
  line is printed before the reset pulse so that no line of the boot can
  precede it.
- **Why the lines before the attach line are dropped from the console.**
  They are the entrypoint of the ESP-IDF image, the same lines at
  every open, and a run opens the reader many times. They are kept only
  where they explain something: in the message of a reader that ended
  before it attached.
- **Why 120 s.** A quiet host needs about six seconds. The stalls the
  kernel log records run from two to almost five minutes, and no limit that
  fits the job's 20 minutes covers the longest of them, so the limit is set
  to pass a loaded host (the run of 2026-12-19 needed more than 30 s) and
  to end a stalled one with a message that says what happened. A reset of
  the board inside a test opens a new reader; its own wait
  (`timeouts_s.reset`, 60 s) now starts after that reader is attached.
- **Why the result's text and no new property.** The fix stage reads the
  failed check's lines, and the history entry of spec 453 leads with each
  failed test's `name: message` and with the reason. A fixed prefix in
  those texts reaches both today with no change to the schema or to the
  scheduler. A property the scheduler would act on (a re-run, as for `rig`)
  is the larger change section 2 leaves out.
- **Why "stopped at its limit" and not a judgement of the host.** The
  harness cannot see the host's disk. What it knows is that it stopped a
  docker command at the limit and whether the command had printed
  anything. Each of these commands ends on its own well inside its limit
  when the board is at fault (`esptool` gives up connecting after seconds
  and exits non-zero), so a stopped command points at the host, and the
  "printed nothing" form at a container docker never started. The note
  states the two facts and the README says how to read them.
- **Why a reader that did not attach after the flash is a failed
  `boot-banner` and not a harness failure.** A thrown error there would
  skip the flash back and leave the board in its bootloader with the image
  under test, where the next soak run finds no status line. As a failed
  test the run restores the last-good image by the path it already has.
  The suite is not run, since it has no session to read; listing its other
  tests as skipped would need each test to run against no board.

## 7. Open decisions

None.
