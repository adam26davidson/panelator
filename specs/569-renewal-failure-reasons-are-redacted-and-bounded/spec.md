# 569. A renewal's failure reason is redacted and bounded as a command check's is, and a timeout says so

Status: written 2026-12-27 from the delivery-system design for issue #2183
(security advisory GHSA-49jj-g4j7-6v33, judged safe to disclose); specs
derived from that design need no maintainer approval (design section 11).
Amends [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-13 (what the reason of a failed renewal holds), which carries a mark
(section 5). Spec 099 is built (issue #257 closed), so the mark applies now.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Credentials": every credential is checked, and a renewable one
is renewed by the credential check; no secret reaches an agent, a log or a
message) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-2 (the shims and `runThroughShim`) and AC-13 (`renew_credential`, its
failed row and its one `credential-expiry` notification);
[185-command-checks-run-through-the-shim](../185-command-checks-run-through-the-shim/spec.md)
AC-1 (a command check's reason: redaction before every cut, the last
non-empty line, 200 characters) and AC-5 (what follows a check after a
renewal).

## 1. Goal

`renew_credential` (`tools/scheduler/src/actions/renew-credential.ts`) runs
an entry's renew command and, after a check that passed, its expiry probe,
both through `runThroughShim` (`tools/scheduler/src/credentials/shims.ts`).
The shim puts the entry's secret into the command's environment. A command
check (spec 185 AC-1) passes `runThroughShim` a `redact` function that
replaces the stored secret with `<secret>` before the output is cut, and
its reason keeps only the first 200 characters of the last non-empty line.
Renewal does neither: it passes no `redact`, and a failed renew command
gives the reason `renew command failed (exit <code>): <output>`, where
`<output>` is the last 500 characters of everything the command printed,
over several lines. That reason becomes the failed row of the action log,
the line of the standing run's summary, and the Telegram notification
`<name>: renewal failed: <reason>` (`tools/scheduler/src/standing/run.ts`).
A renew command that prints the secret it was given (a verbose flag, a
debug trace, an error echoing its input) sends the secret to all three. A
renew command killed at its timeout reads `renew command failed: <output>`,
the same as one that could not be spawned.

After this spec, renewal reports its status by the command check's
contract: the renew command and the expiry probe run with the same
`redact`, built from the entry's stored secret; a failed renew command's
reason is a fixed prefix and at most 200 characters of the last non-empty
line of the redacted output; a timeout is named as one, with its limit;
and tests hold the row reason and the notification reason for success,
failure and timeout.

## 2. Out of scope

- The command check (`commandCheck` in `tools/scheduler/src/credentials/check.ts`)
  and its reasons (spec 185 AC-1 to AC-4) are unchanged: a check that
  times out still reads `check command failed: <line>`. Its reason after a
  renewal (`check failed after renewal: <reason>`, spec 185 AC-5) is
  already redacted and bounded and stays as it is.
- The notification's wording and when it is sent (`renewal failed:
  <reason>` through `onRenewFailure`, at most one per credential a day,
  `tools/scheduler/src/standing/run.ts`) are unchanged; only the reason it
  carries changes.
- What happens on success is unchanged: the row is `applied` with the undo
  `null` and the reason "a rotated secret cannot be un-rotated" (spec 099
  AC-13). An expiry probe that fails, times out or prints no time still
  leaves the expiry unwritten and the row applied, with no notification, as
  now.
- The redaction matches the stored secret as a whole, as spec 185 AC-1's
  does. A renew command that prints a part or a re-encoding of it, or a new
  value it obtained, is not caught *(agent's call: the renew command is
  named in the maintainer's reviewed catalogue, as spec 185 reasons for the
  check command; the repository catalogue has no renewable entry)*.
- Whether a renew command must start with its wrapper's command, as a
  check's must (spec 185 AC-2): not asked by the issue, unchanged.
- The production timeouts (600 s for the renew command, 60 s for the
  expiry probe) are unchanged.

## 3. Acceptance criteria

- AC-1. **The renew command runs with the check's redaction.** Given
  `renew_credential { name }` for an entry with `renew: { command }` and a
  shim directory, when `apply` runs, then before it spawns anything it reads
  the entry's secret with `cr.store.readSecret(entry.name)`:
  1. when that throws, the row is `failed` with the error's message (the
     store's reason, which names `cred set <name>`), `onRenewFailure` is
     called once with the same reason, and no command is run *(agent's
     call: the shim's `cred-exec.ts` would fail the same way, and this is
     what a command check does, spec 185 AC-1 step 1)*;
  2. otherwise it calls `runThroughShim` for the renew command with
     `redact(text)`, which replaces every occurrence of the trimmed secret in
     `text` with `<secret>` and returns `text` unchanged when the trimmed
     secret is empty, exactly as spec 185 AC-1 step 3 defines it. Because
     `runThroughShim` redacts the whole output before it keeps the last 500
     characters (spec 185 AC-1, "Redaction comes before every cut"), no cut
     below can leave a part of the secret.

  The same `redact` is passed to the expiry probe's `runThroughShim` call
  (AC-4).

- AC-2. **A failed renew command has a stable, bounded reason.** Given the
  renew command's run returns, when its code is not 0, then the row is
  `failed` and `onRenewFailure` is called once with the same reason, which
  is, with `<line>` the first 200 characters of the last non-empty line
  (trimmed) of the output `runThroughShim` returned, already redacted:
  - `renew command failed (exit <code>): <line>` for a non-zero code, or
    `renew command failed (exit <code>)` when the output has no non-empty
    line;
  - `renew command timed out after <s> s: <line>` when the run was ended
    by its timeout (AC-3), where `<s>` is the timeout in milliseconds divided
    by 1000 and written as a JavaScript number (`600` in production), or the
    same text ending at `s` when there is no non-empty line;
  - `renew command failed: <line>` when the code is null for any other cause
    (the command could not be spawned; `<line>` is then the spawn error's
    redacted message), or `renew command failed` with no line.

  No check runs and the expiry is not written. The longest reason is
  therefore a fixed prefix and 200 characters, on one line. The other
  reasons of `renew_credential` (`<name> is renewed by hand (renew:
  <renew>)`, `no shim directory for this run`, `check failed after renewal:
  <reason>`, `check skipped after renewal: <reason>`) are unchanged.

- AC-3. **`runThroughShim` says when its timeout ended the run.** Its
  result gains `timedOut: boolean`: `true` when the timer fired and killed
  the process group, `false` when the run ended by `close` or by `error`.
  `code` and `output` are as now (`code` is `null` on a timeout and on a
  spawn error). No other caller changes what it does with the result.

- AC-4. **The expiry probe runs with the same redaction and its own
  timeout.** Given the check after the renew command returned `ok`, when the
  expiry probe runs, then it goes through `runThroughShim` with the `redact`
  of AC-1 and the probe's timeout; its last output line is parsed and
  written as the expiry as now (spec 099 AC-13, spec 185 AC-5), and a probe
  that exits non-zero, times out or prints no time leaves the expiry as it
  was, with the row `applied` and no `onRenewFailure` call.

- AC-5. **The timeouts can be shortened for a test.** The `credentials`
  member of `ActionContext` (`tools/scheduler/src/actions/index.ts`) gains
  the optional `timeoutsMs?: { renew?: number; probe?: number }`.
  `renew_credential` uses `timeoutsMs.renew ?? 600_000` for the renew
  command and `timeoutsMs.probe ?? 60_000` for the expiry probe. No
  production caller sets it, so the service's timeouts are as now.

- AC-6. **Tests hold the contract.** `tools/scheduler/test/credentials.test.ts`
  gains a `describe` titled `renew_credential reports its status (spec 569)`
  whose tests use the existing `setup()` fixture (the `fake-token` entry and
  `fakecmd`), and each asserts the row's exact `status` and `reason` and the
  exact list the fixture's `onRenewFailure` collects (`<name>: <reason>`,
  the reason the standing run's notification prints after `renewal failed:
  `):
  1. *success*: the plain renewal gives `applied`, the reason "a rotated
     secret cannot be un-rotated" and an empty failure list;
  2. *failure*: with `FAKECMD_RENEW_FAIL=1` the reason is exactly
     `renew command failed (exit 1): renew failed`;
  3. *a leaked secret*: with the entry's renew command `fakecmd --leak`
     (which prints the secret to stderr and exits 2) the reason is exactly
     `renew command failed (exit 2): <secret>`, and neither the row's reason
     nor any collected failure contains `S3CRET`;
  4. *a long line*: with the renew command `fakecmd ` followed by 300 `x`
     characters and `FAKECMD_EXIT=3`, the reason is exactly
     `renew command failed (exit 3): args: ` followed by 194 `x`
     characters;
  5. *a spawn failure*: with the renew command `nosuchcmd-569 --renew` the
     reason is exactly `renew command failed: spawn nosuchcmd-569 ENOENT`;
  6. *a missing secret*: with the entry's `.cred` file removed from the
     store the row is `failed`, its reason starts `cannot read credential
     fake-token:`, one failure is collected with the same reason, and no
     process was spawned (with the renew command `fakecmd --hang`,
     `timeoutsMs: { renew: 2_000 }` and `FAKECMD_PIDFILE` set, the pid file
     is not written);
  7. *a renew timeout*: with the renew command `fakecmd --hang`,
     `timeoutsMs: { renew: 2_000 }` and `FAKECMD_PIDFILE` set, the reason is
     exactly `renew command timed out after 2 s: hanging <secret>`, the
     expiry is not written, the hung process is gone afterwards, and the
     test kills it by its recorded pid in a `finally` if it is not;
  8. *a probe timeout*: with the entry's expiry probe `fakecmd --hang`,
     `timeoutsMs: { probe: 2_000 }` and `FAKECMD_PIDFILE` set, the row is
     `applied` with the reason "a rotated secret cannot be un-rotated", the
     expiry is as it was before, and the failure list is empty; the hung
     process is handled as in item 7.

  Items 6 to 8 set a test timeout of 25 s, as the shim's timeout test does.

  The existing test of the shim's timeout (`describe("the shim's timeout
  (spec 185 AC-1 steps 3 and 4)")`) expects `{ code: null, output:
  "hanging <secret>", timedOut: true }`, and a test asserts that a run that
  exits by itself returns `timedOut: false`. The existing tests of
  `describe("renew_credential (spec 099 AC-13)")` and `describe("renew_credential
  after a check (spec 185 AC-5)")` pass unchanged.

- AC-7. **The earlier text is marked.** Spec 099 AC-13 carries the mark of
  section 5; the earlier text follows unchanged.

## 4. Interfaces and files

tools/scheduler/ is a sensitive path; the implementation changes or adds
only these files under it:

- `tools/scheduler/src/actions/renew-credential.ts`: the secret read, the
  `redact` passed to both `runThroughShim` calls, the reasons of AC-2 and
  the timeouts of AC-5 (AC-1, AC-2, AC-4, AC-5).
- `tools/scheduler/src/credentials/shims.ts`: `runThroughShim`'s result
  gains `timedOut` (AC-3).
- `tools/scheduler/src/actions/index.ts`: the optional `timeoutsMs` member
  of `ActionContext.credentials` (AC-5).
- `tools/scheduler/test/credentials.test.ts`: the new `describe` of AC-6,
  the `timedOut` assertions on the shim's timeout test (whose `toEqual` on
  `{ code: null, output: "hanging <secret>" }` AC-3 makes false), and a test
  of `timedOut: false` (AC-3, AC-6).
- `tools/scheduler/test/`: the directory of the tests and their helpers;
  the existing helper `fakecmd` already has the `--renew`, `--leak`,
  `--hang` and default modes the tests need, so no helper is expected to
  change.

The tests found for what this spec changes: a search of the test files for
`spec 099` and `spec 185`, `renew_credential`, `runThroughShim`,
`onRenewFailure` and `renewal failed` finds only
`tools/scheduler/test/credentials.test.ts` (the renewal tests, which use
`stringContaining` on `renew command failed` and keep passing, and the
shim's timeout test, which changes as above) and a prompt-text assertion in
tools/scheduler/test/contacts.test.ts that this spec does not touch. No test
asserts the notification text `renewal failed:`, and
tools/scheduler/src/standing/run.ts and tools/scheduler/src/credentials/check.ts
are unchanged.

Spec 099's file specs/099-beyond-github-rest-on-the-credential-store/spec.md gets the mark of section 5 (AC-7).

## 5. Marks on earlier specs

- Spec 099 AC-13: `Amended by [569-renewal-failure-reasons-are-redacted-and-bounded](../569-renewal-failure-reasons-are-redacted-and-bounded/spec.md) AC-2: a failed renew command's reason is redacted with the stored secret and bounded to the first 200 characters of the last non-empty output line, and a timeout is named as one.`
  It goes after `AC-13. ` and before the mark of spec 185 that is there.

## 6. Verification

- The tests of AC-6 run in `pnpm test` (the file
  `tools/scheduler/test/credentials.test.ts`), so CI's required `test`
  check carries them.
- The implement stage runs the new `describe` of AC-6 on `main` before the
  change and reports in the pull request's description that items 3, 4, 6, 7
  and 8 fail there (on `main` item 6's reason is `renew command failed (exit 1): cred-exec: cannot read credential fake-token: ...`, which does not start with `cannot read credential fake-token:`, since `renew-credential.ts` reads no secret and the shim fails on the missing blob; item 3's reason carries `S3CRET-renew-value`,
  item 4's carries all 300 `x` characters, and items 7 and 8 cannot shorten
  the timeout, so the 30 s sleep of `fakecmd --hang` outlasts the test, or
  ends with exit 0 and an applied row for item 7). This is a claim; the tests above hold the behaviour.
- The review checks by reading that the list of changed files holds only
  the four files of section 4 and `specs/099-beyond-github-rest-on-the-credential-store/spec.md`
  is not among them (the mark lands with this spec's pull request), that
  both `runThroughShim` calls in `tools/scheduler/src/actions/renew-credential.ts`
  pass `redact`, and that no reason of that file carries `run.output`
  whole.

## 7. Open decisions

None.
