# 528. A HIL reset that leaves the board in the ROM's download mode is reset once more and named in the result

Status: proposed, written 2026-12-27 for issue #1602. Amends no earlier spec and marks none. It adds to the reset that [spec 224](../224-firmware-screen-config/spec.md) AC-19 and [spec 235](../235-firmware-provisioning/spec.md) AC-19 (b) give the harness. It keeps the BOOT hold of spec 235 AC-19 (a) and the reader's attach line of [spec 494](../494-hil-host-steps-say-when-the-host-was-slow/spec.md) AC-1 as they are, and it adds text to test messages that no criterion fixes.
Class: tooling
Domain: automation
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) section 5 ("Firmware and the test board": firmware PRs wait on the board's check) and section 4 (every blocker that is not the maintainer's is resolved by agents); [spec 106](../106-firmware-project-and-hil/spec.md) AC-16 and AC-17 (the suite; the reader runs from the pinned image and pulses the reset line); [spec 235](../235-firmware-provisioning/spec.md) AC-19 (the BOOT hold, the network write and its reset); [spec 494](../494-hil-host-steps-say-when-the-host-was-slow/spec.md) AC-1 and AC-2 (the attach line; a session is open once the reader is attached).

## 1. Goal

In hil run 51117314892 (PR #1455, head 1fe9d8c8), after a reset by
`time-cert-dates`, the board's console read
`rst:0x1 (POWERON),boot:0x20 (DOWNLOAD(USB/UART0))` and then
`waiting for download`. The ESP32-S3 ROM had read GPIO 0 low as EN rose and
stayed in download mode. `time-cert-dates` failed with `no boot banner after
the reset within 60 s`. `portal-screen`, the next test to need the board,
failed with `no button state=held line within 60 s`. The pull request changed
no firmware, an earlier run on the same branch passed, and so did main's
scheduled run. Neither message said what the console showed, so a fix run
went looking for a cause in the diff and changed nothing.

**What the harness drives, by reading `main`.** The devkit's auto-program
circuit pulls EN low when RTS is asserted and DTR is not. It pulls GPIO 0 low
when DTR is asserted and RTS is not. With both asserted or both released,
neither line moves. The ROM enters download mode only when GPIO 0 is low as
EN rises: DTR asserted and RTS released at the end of a reset. A test's reset
(`reopen` in `tools/hil/src/run.ts`) closes the reader and opens a new one in
reset mode. These are the line states the harness then goes through:

- **Close.** `close` in `tools/hil/src/docker.ts` kills the docker client and
  removes the container. On the last close of the port the kernel drops both
  lines (HUPCL). Whatever the state before, this ends with both released and
  moves no reset.
- **Open.** The kernel asserts both lines as the port opens. In
  `tools/hil/src/reader.py`, pyserial then releases DTR (which pulls EN low)
  and then RTS (which lets EN rise). GPIO 0 is high at that rise.
- **The pulse.** `reader.py` releases DTR, asserts RTS for 0.1 s and releases
  it. DTR is released when EN rises.
- **A BOOT hold** (`tools/hil/src/boot-hold.ts`) asserts DTR with RTS
  released, so GPIO 0 is low and EN stays high. Nothing resets, so the ROM
  reads no strap.

So no sequence that `main` drives puts DTR asserted with RTS released as EN
rises. One sequence could. `reader.py` starts reading `lines` commands from
standard input as soon as the pulse ends. A hold command already waiting
there would assert DTR a few milliseconds after RTS was released, while EN is
still rising through its RC delay. No test sends a hold there today:
`time-cert-dates` holds nothing, and each hold of `reset-button` and
`portal-screen` waits for a line of a running boot first. Whatever strapped
the chip in run 51117314892 lies outside what the code asks for. It may be
the order in which the bridge or its driver applies the two lines, a USB-level
event, or the overlap of the old container's close with the new one's open.
Reading cannot settle which. The logs of that run hold only the console lines
quoted above. They hold no record of the line states, and the run's log
cannot be read now.

This spec does four things:

- When the board shows the ROM's download banner after a harness reset, the
  harness resets it once more. The download banner comes from the strapping
  pins as EN rose, which the image under test does not set, so one more reset
  hides no failure of the image.
- A test that fails while the board is in download mode says so in its
  message, and a test during which the harness reset once more says that too.
- The reader keeps both lines released for a moment after its pulse. This
  closes the one software sequence above.
- The reader reports the line states the driver holds after its pulse, and
  the harness log records each BOOT hold. The next occurrence then shows
  which sequence it was.

## 2. Out of scope

- Any change to an outcome or to `schemas/scheduler/hil-result.json`. A test
  that still fails in download mode fails as it does today. Only its message
  changes. Treating such a run as the rig's (outcome `rig`, spec 276) would
  need a new `cause` value, which issue #1602 does not ask for.
- A second repeat. One harness reset leads to at most one more reset.
- The flash back to the last-good image (`flashBack`), the soak read and the
  before read. They read through no `LiveBoard` with a reset, and the issue
  is about a test's reset.
- `boot-banner`'s `noBanner` path (`didNotBoot`, the restore of the last-good
  image), which stays. Its message gains the note of AC-3 like any other.
- esptool's own reset sequences (`--before default_reset`, `--after
  hard_reset`, `--after no_reset`) and the flasher's arguments.
- The BOOT hold's line states (spec 235 AC-19 (a)) and the attach line of
  spec 494 AC-1, which stay as they are.
- Any physical or optical check. The rig is the devkit on USB with no carrier
  and no panel (`hardware/status.yaml`, reported 2026-12-15).

## 3. Acceptance criteria

Four fixed texts are used below. One exported module,
`tools/hil/src/download-mode.ts`, holds the matcher and the two notes, and
every site below uses it.

- **The download banner** is a console line that reads `waiting for download`
  once surrounding whitespace is removed.
- **The download note** is `the board is in the ROM's download mode: <rst> |
  waiting for download`. `<rst>` is the last line that starts with `rst:`
  among the three lines before the banner. When there is no such line, the
  note is `the board is in the ROM's download mode: waiting for download`.
- **The repeat note** is `the harness reset the board once more after it read
  the ROM's download banner`.
- **The pulse line** is `--- hil: reset pulsed; the driver reports dtr=<d>
  rts=<r> ---`. `<d>` and `<r>` are `1` or `0`, from the driver's modem bits,
  or `?` when the driver cannot report them.

**Download mode.** The console lines read so far "show the board in download
mode" when the last download banner among them has no line containing
`panelator boot ` after it.

- AC-1. **The note is made from the console.** Given a list of console lines,
  when `downloadModeNote(lines)` from `tools/hil/src/download-mode.ts` is
  called, then:
  - it returns the download note when the lines show the board in download
    mode;
  - it returns `null` when they hold no download banner, or when a
    `panelator boot ` line follows the last one;
  - for the excerpt of run 51117314892 (the `rst:0x1 (POWERON),boot:0x20
    (DOWNLOAD(USB/UART0))` line followed by `waiting for download`), it
    returns `the board is in the ROM's download mode: rst:0x1
    (POWERON),boot:0x20 (DOWNLOAD(USB/UART0)) | waiting for download`.

  A unit test covers each case, a banner with trailing `\r` or spaces
  included.

- AC-2. **The harness resets once more.** `LiveBoard` (`tools/hil/src/board.ts`)
  is made with its `reopen`. Given one of these, the board is "armed":
  - `LiveBoard` was just constructed;
  - its `reset` resolved;
  - its `writeNetwork` resolved.

  Each of these arms it; a later one replaces an earlier one. Then:
  1. Given the board is armed, when a read of the board (`waitForLine` or
     `drain`) takes a download banner into `lines()`, then the board stops
     being armed. The harness writes the repeat note to the run's log as
     `--- hil: <repeat note> ---`, calls `reopen` once more, and counts the
     repeat in a counter that `LiveBoard` exposes (`repeatedResets`). The
     read then goes on with the same deadline, through the new reader, and
     every line read stays in `lines()` as before.
  2. Given the board is armed, when a read takes a line containing
     `panelator boot `, then the board stops being armed and no reset
     follows.
  3. Given the board is not armed, when a read takes a download banner, then
     no reset follows. So a reset that lands in download mode again leads to
     no third reset.
  4. Given the repeated `reopen` rejects, then the read rejects with its
     error, as the reset's own `reopen` does today.
  5. Given `reopen` is absent (the soak read, the before read, a test's own
     `LiveBoard` without one), then nothing is armed and nothing changes.

  `lines()` holds the same lines in the same order whether or not a repeat
  happened. A test's marks, taken before its reset, still find the banner of
  the boot after the repeat. Unit tests with the harness's fakes
  (`tools/hil/test/fakes.ts`) cover each case. One of them is a reset whose
  reopened session prints the run 51117314892 excerpt and whose next reopened
  session prints a healthy boot: `time-cert-dates`, run on that board, passes,
  and the fake serial source records one more `open:reset` than on a healthy
  board.

- AC-3. **The result says what the console showed.** `runHil`
  (`tools/hil/src/run.ts`) builds each test's result. When it does:
  1. Given a test ended `fail`, and at its end the board's `lines()` show the
     board in download mode, then the test's message is its own message,
     then `; `, then the download note.
  2. Given `repeatedResets` grew while a test ran, then the test's message,
     whatever its status, ends with `; ` and the repeat note. A test with no
     message of its own gets the repeat note as its message. When both apply,
     the download note comes first.
  3. Given neither applies, then the message is as on `main`.
  4. Given a failed test that sets `noBanner`, then the message `didNotBoot`
     receives is the message with these additions.

  Unit tests in `tools/hil/test/run.test.ts` cover a run in which both
  resets land in download mode. `time-cert-dates` fails with a message that
  starts with `no boot banner after the reset within <n> s` (the time tests'
  wrapper then appends its `lines:` and `stub events:` text) and ends with
  `; <download note>; <repeat note>`. The next
  test that reads the board (`portal-screen`, when its prerequisites passed)
  fails with its own message and `; <download note>`, and has no repeat note.

- AC-4. **The reader's pulse is followed by a settle and its line.** Given
  `tools/hil/src/reader.py` in mode `reset`, the pulse ends when RTS is
  released. After that:
  1. The reader keeps DTR and RTS released for at least 0.2 s before it starts
     the thread that reads `lines` and `write` commands from standard input.
     A command already waiting there is applied after that wait, not during
     EN's rise.
  2. After that wait, and before that thread starts, the reader reads the
     driver's modem bits (`TIOCMGET`) and prints the pulse line on its
     standard output, flushed. When the ioctl raises an error, the line
     reports `?` for both values, and the reader goes on.

  The attach line of spec 494 AC-1 is still printed once, after the port is
  opened and before the pulse. Mode `passive` is unchanged. The
  `tools/hil/test/docker.test.ts` test of the reader's source holds the order:
  `ser.open()`, then the attach line, then `if mode == "reset":`, then a
  `time.sleep(` of at least `0.2` after the pulse's release, then the pulse
  line, then `threading.Thread(target=control`.

- AC-5. **The log records each BOOT hold.** Given a test holds the BOOT button
  through the run's `holdBoot` (`tools/hil/src/run.ts`), then the run's log
  gets `--- hil: BOOT hold: lines dtr=1 rts=0 for <ms> ms ---` before the hold
  starts and `--- hil: BOOT release: lines dtr=0 rts=0 ---` after it is
  released. Neither line goes into the board's `lines()`. A unit test in
  `tools/hil/test/run.test.ts` reads both from the log of a run whose
  `reset-button` holds twice: each hold's two lines (hold, then release) come
  before the `button state=held` line read after that hold and after the
  lines read before it.

## 4. Interfaces and files

These are the files the implementation may change or add. All of them are
under tools/hil/, a sensitive path, so each is named here in full.

- `tools/hil/src/download-mode.ts` (new): the download banner matcher,
  `downloadModeNote`, the download note and the repeat note (AC-1, AC-2,
  AC-3).
- `tools/hil/src/board.ts`: the arming, the repeat in `waitForLine` and
  `drain`, and `repeatedResets` on `LiveBoard`; the `reset` and
  `writeNetwork` members wrap the functions it is given (AC-2).
- `tools/hil/src/run.ts`: the additions to each test's message (AC-3), and
  the two log lines around `holdBoot` (AC-5).
- `tools/hil/src/reader.py`: the settle, the modem-bit read-back and the pulse
  line, and its header comment (AC-4).
- `tools/hil/test/download-mode.test.ts` (new): AC-1, and AC-2 on a
  `LiveBoard` with a fake session and `reopen`.
- `tools/hil/test/run.test.ts`: the runs of AC-2 (a `time-cert-dates` that
  passes after the repeat), AC-3 and AC-5.
- `tools/hil/test/docker.test.ts`: the reader's source order of AC-4, beside
  the existing attach line test, which keeps holding.
- `tools/hil/test/fakes.ts`: a helper or fixture for a reset whose reopened
  session prints the download excerpt, if the existing `reboot` splitting of
  `FakeSerial` does not cover it.

The tests that pin the changed files were searched: `rg -n 'reader\.py'`,
`rg -n 'again: true'`, `rg -n 'holdBoot'` and `rg -n 'board\.reset\|reset!()'`
over `tools/hil/`. `tools/hil/test/docker.test.ts` asserts the reader's
order (`ser.open()`, attach line, `if mode == "reset":`), and AC-4 keeps that
order. tools/hil/test/provisioning.test.ts, tools/hil/test/screens.test.ts
and tools/hil/test/assets.test.ts build a `LiveBoard` with a `reopen`. They
print no download banner, so AC-2 makes none of their assertions false and
they need no change. No test asserts the whole text of the run's log, so the
log lines of AC-5 and of AC-2 1 make no assertion false. No persistent data
store is added, moved or reclassified. No schema, no tools/hil/board.json
key and no workflow changes.

## 5. Verification

- `pnpm test` runs the unit tests of AC-1 to AC-5 in
  `tools/hil/test/download-mode.test.ts`, `tools/hil/test/run.test.ts` and
  `tools/hil/test/docker.test.ts`, together with the rest of the harness's
  tests, which pass unchanged except where section 4 names them. CI's
  required `test` check carries them.
- The implement stage runs the new `tools/hil/test/download-mode.test.ts`
  and the new cases of `tools/hil/test/run.test.ts` on `main`'s sources
  before it changes them, and reports in the pull request's description that
  they fail there. The review reads this report as a claim. The tests
  themselves hold what the criteria ask.
- The review checks by reading that the list of changed files is within
  section 4. It checks by reading `tools/hil/src/reader.py` that mode
  `passive` is unchanged, and by reading `tools/hil/src/board.ts` that at most
  one `reopen` follows a harness reset.
- No HIL run is required of this pull request. The rig cannot be made to land
  in download mode on demand, so the board's behaviour is what the fakes
  model. The first real occurrence after the merge shows up as the repeat
  note in a test's message, with the pulse line and the hold log lines in the
  run's log. No physical or optical check is asked for.

## 6. Open decisions

None.
