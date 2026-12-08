# 185. A command check runs through its entry's shim, and `renew_credential` records an expiry only after a check that passed

Status: written 2026-12-08 from the delivery-system design for issue #391;
specs derived from that design need no maintainer approval (design section
11). Builds the general command check that
[030-beyond-github](../030-beyond-github/spec.md) AC-2 defines ("a command
run through the wrapper whose exit 0 means the credential works") and that
no spec has owned since the shims exist. Amends
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-5 (a command check is `skipped: wrapper not built`),
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1's paragraph "How the check runs" (every other string check stays
`skipped`) and
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-13 (what `renew_credential` does after a check that did not pass), each
of which carries a mark (section 4). Specs 069, 068 and 099 are built
(issues #257 and #130 closed, spec 069's chain merged), so the marks apply
now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Credentials": every credential is checked, and a renewable one is
renewed by the credential check) and section 10 ("Small work skips layers": a
bug spec hangs directly off a top design);
[030-beyond-github](../030-beyond-github/spec.md) AC-2 (the catalogue's
`check`: a command through the wrapper, or a builtin probe) and AC-14 (a
renewal is checked before it counts);
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-5 (`runCheck`, the one function every check goes through and the only
writer of the index's check fields);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-2 (the shims, `cred-exec.ts` and `runThroughShim`), AC-5 (the "Done"
answers), AC-12 (the credential check's pre-run) and AC-13
(`renew_credential`);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1 (the `provider: aws` branch of `runCheck`, unchanged here).

## 1. Goal

`runCheck` (`tools/scheduler/src/credentials/check.ts`) answers
`{ status: "skipped", reason: "wrapper not built" }` for every catalogue
entry whose `check` is a command and whose provider is not `aws`. The
catalogue loader requires every entry with a wrapper to have a command
check, and only an entry with a wrapper can be renewed by command, so no
renewable entry can ever reach `ok`. Two things follow:

- `renew_credential` treats `skipped` after a renew command that exited 0 as
  success and writes the expiry probe's time to the index with nothing
  verified (the code comment at `renew-credential.ts:23` says so). Spec 099
  AC-13 asks for the expiry only "on `ok`".
- A maintainer's "Done" on a credential request for a wrapped entry can only
  be answered `done (not checked: wrapper not built)`: the exception spec 099
  AC-5 allows for has become the rule.

Spec 069 wrote the skip "until the shims exist" *(agent's call)*. Spec 099
built the shims and `runThroughShim` and left `runCheck` unchanged; spec 068
routed the `provider: aws` entry through `src/aws/cli.ts` and said the
general command check was "not this issue's". This spec is that issue's.

**The fix.** `runCheck` runs a non-`aws` command check through the entry's
shim with `runThroughShim`, so the wrapped command gets the secret from
`cred-exec.ts` exactly as a stage's call does. Exit 0 is `ok`; anything else
is `failed` with a short reason that never carries the secret. `CheckContext`
gains the shim options every caller already has to hand (the configuration,
the catalogue and the scheduler's `bin/` directory), and both places that
build a `CheckContext` (the command line and the service, in
`bin/scheduler.ts`) pass them, so `cred set`, `cred check`, `cred import`,
the "Done" path, the credential check's pre-run and `renew_credential` all
get the real check through the one function. `renew_credential` writes the
expiry only after `ok`; a `skipped` check after the renew command fails the
row as a `failed` check does.

The test catalogue's `fake-token` entry (`check: "fakecmd --check"`) is the
first command check to reach `ok`. The repository catalogue has no non-`aws`
wrapped entry today, so nothing on the laptop changes until one is added.

## 2. Out of scope

- The `provider: aws` branch of `runCheck` (spec 068 AC-1): unchanged. It is
  taken first, as now, and never reaches the shim.
- The builtin probes (`github-app`, `telegram-get-me`,
  `claude-auth-status`, `console-sign-in`): unchanged.
- Running an entry's `expiry: { probe }` from `runCheck` or from `cred
  check`. Spec 069 AC-10 says `cred check`'s expiry probe is skipped "with
  the check until the shims exist"; the issue asks only for the check, and
  the probe is still run only by `renew_credential` (spec 099 AC-13). It is
  recorded as a finding of this run for its own issue.
- The catalogue loader and `schemas/scheduler/credential-catalogue.json`:
  no new rule. A check whose first word is not its wrapper's command is
  reported by `runCheck` (AC-2), not refused at load, so no catalogue that
  loads today stops loading.
- `writeShims` and `cred-exec.ts`: unchanged. The shim is written exactly
  as for a renewal. `runThroughShim` gains only the `redact` option (AC-1);
  its two calls in `renew_credential` pass none.
- The wording of the "Done" answers (spec 099 AC-5) and the outcomes
  recorded with them (spec 068 AC-3): unchanged. A command check that runs
  now yields `done (verified)` or `done (check failed: <reason>)` through
  the existing mapping.
- `renew_credential`'s undo, its level, its failure notification and the
  renew command's own timeout and reason: unchanged.

## 3. Acceptance criteria

**The command check** (spec 030 AC-2, spec 069 AC-5)

- AC-1. **A command check runs through the entry's shim.** Given a catalogue
  entry whose `check` is a string, whose `provider` is not `aws` and whose
  `wrapper` is `{ command, env }`, and a `CheckContext` whose `shim` is set,
  when `runCheck(entry, ctx)` runs, then it:
  1. reads the entry's secret with `ctx.store.readSecret(entry.name)`; when
     that throws, the result is `failed` with the error's message (the
     store's reason, which names `cred set <name>`), and nothing is run;
  2. splits `check` on whitespace (as `renew_credential` splits its
     command) and, when the first word is not `wrapper.command`, returns
     `failed` with `check does not run <wrapper.command>` and runs nothing
     (AC-2);
  3. makes a fresh directory with `mkdtemp` under the system's temporary
     directory (prefix `panelator-check-`), calls `runThroughShim(entry,
     words, { ...ctx.shim, runDir: <that directory>, timeoutMs: 60_000,
     redact })`, where `redact(text)` replaces every occurrence of the
     trimmed secret in `text` with `<secret>` (and returns `text` as it is
     when the trimmed secret is empty), and removes the directory afterwards, whatever the result
     *(agent's call: a shim file holds paths and no secret, but a check
     leaves nothing behind; renewal's shim directory belongs to its run,
     a check has none)*;
  4. returns `{ status: "ok" }` when the code is 0; otherwise `failed` with
     `check command failed (exit <code>): <line>` for a non-zero code, or
     `check command failed: <line>` when the code is null (the command
     could not be spawned or was killed at the timeout), where `<line>` is
     the first 200 characters of the last non-empty line of the output
     `runThroughShim` returns, already redacted (below); with no output the reason ends at the closing parenthesis
     (`check command failed (exit 1)`) or reads `check command failed`.

  **Redaction comes before every cut.** `runThroughShim` gains the option
  `redact?: (output: string) => string` and applies it to the whole of what
  it collected (the full stdout and stderr, or the spawn error's message)
  before it trims it and keeps the last 500 characters. So the tail, the
  choice of the last line and the cut to 200 characters all work on text
  that no longer holds the secret: they can shorten `<secret>`, never leave
  part of the secret, and a secret of several lines is replaced whole before
  a line is picked. A caller that passes no `redact` gets what it gets now.
  The redaction matches the secret as a whole; a command that prints a part
  or a re-encoding of it is not caught *(agent's call: the check command is
  named in the maintainer's reviewed catalogue)*.

  `runCheck` then writes `last_checked_at` and `last_check` (`ok` or
  `failed: <reason>`) as it does for every check (spec 069 AC-5). The
  reason is redacted because it reaches the index, `cred check`'s output,
  the credential check's input, the "Done" answer posted on the issue, and
  the action log *(agent's call)*.

- AC-2. **A check that does not start with its wrapper is a failure, not a
  skip.** Given an entry with `wrapper: { command: fakecmd, ... }` and
  `check: "othercmd --check"`, when `runCheck` runs with `shim` set, then
  the result is `failed: check does not run fakecmd`, no process is
  spawned and no temporary directory is left. *(agent's call: spec 030 AC-2
  defines the check as run through the wrapper; a command that bypasses it
  would run without the secret and prove nothing.)*

- AC-3. **Without shim options the check is skipped, with a reason that
  says why.** Given a non-`aws` command-check entry and a `CheckContext`
  with no `shim`, when `runCheck` runs, then the result is `{ status:
  "skipped", reason: "no shim options: command checks run only where the
  scheduler wires them" }`, nothing is read or spawned, and `last_check` is
  written `null` as for every `skipped` result (spec 069 AC-5). The reason
  `wrapper not built` is no longer produced anywhere.

- AC-4. **Every caller gets the shim options.** `CheckContext` gains
  `shim?: { configPath: string; binDir: string; cataloguePath?: string }`
  (spec 099's `ShimOptions` without `runDir`). In `bin/scheduler.ts` both
  places that build a `CheckContext` set it: the command line's
  `credentials.probe` (used by `cred set`, `cred check`, `cred import`) and
  the service's `checkContext` (used by the "Done" path in
  `src/chain/driver.ts`, the credential check's pre-run and the
  `cred_check` and `renew_credential` actions of a standing run, which take
  `probe` from it). `configPath` is the `--config` flag or the default
  configuration path, `binDir` is the directory of `bin/scheduler.ts`
  (where `cred-exec.ts` lives) and `cataloguePath` is
  `join(<agents directory>, "credentials.yaml")`, the file the catalogue
  was loaded from. No other caller of `runCheck` changes: each receives the
  context it is given.

**What follows from a check that runs**

- AC-5. **`renew_credential` records the expiry only after `ok`.** Given
  `renew_credential { name }` for an entry with `renew: { command }` whose
  renew command exits 0, when `apply` calls `runCheck`, then:
  - on `ok`, the expiry probe runs through the shim and its time is written
    to the index as now (spec 099 AC-13), and the row is `applied` with the
    undo `null` and the reason "a rotated secret cannot be un-rotated";
  - on `failed`, the row is `failed` with `check failed after renewal:
    <reason>`, as now, and the expiry is not written;
  - on `skipped`, the row is `failed` with `check skipped after renewal:
    <reason>`, the expiry is not written, and the one `credential-expiry`
    notification of spec 099 AC-13 is sent through `onRenewFailure`, as for
    any other failure *(agent's call: the secret may already be rotated, but
    a renewal nobody verified is what the maintainer must hear about; an
    unverified expiry would silence the next warning)*.

  The comment that calls `skipped` "a command check spec 069 has not built
  yet" is removed.

- AC-6. **A credential "Done" on a wrapped entry is verified.** Given a
  credential request for `fake-token` (the test catalogue's entry) and the
  service's `checkContext` with `shim` set, when the maintainer answers
  `Done`, then the stage resumes with `done (verified)` and the outcome
  `verified` when `fakecmd --check` exits 0, and with `done (check failed:
  check command failed (exit 1): check failed)` and the outcome
  `check_failed` when it exits 1. `done (not checked: <reason>)` remains for
  a `skipped` result (`aws: off`, a context without `shim`, a builtin that
  skips), as spec 099 AC-5 writes it.

- AC-7. **The credential check's input sees the real result.** Given the
  test catalogue's `fake-token` set in the store and a `probe` with `shim`
  set, when the credential check's pre-run builds its input (spec 099
  AC-12), then `checks["fake-token"]` is `{ status: "ok" }`, the index's
  `last_check` for it is `ok`, and the input contains no secret.

## 4. Marks on earlier specs

Each mark is prepended to the unit named; the earlier text follows unchanged.

- Spec 069 AC-5, after `AC-5.`: `Amended by
  [185-command-checks-run-through-the-shim](../185-command-checks-run-through-the-shim/spec.md)
  AC-1: a command check of an entry whose provider is not aws runs through
  the entry's shim and is ok on exit 0, else failed; skipped is left for a
  context without shim options (AC-3), and "wrapper not built" is no longer
  a result.`
- Spec 068 AC-1, the paragraph "How the check runs", after its bold title:
  `Amended by
  [185-command-checks-run-through-the-shim](../185-command-checks-run-through-the-shim/spec.md)
  AC-1: every other string check (the test catalogue's fakecmd --check) now
  runs through its entry's shim instead of staying skipped with "wrapper not
  built".`
- Spec 099 AC-13, after `AC-13.`: `Amended by
  [185-command-checks-run-through-the-shim](../185-command-checks-run-through-the-shim/spec.md)
  AC-5: a check that is skipped after the renew command fails the row as a
  failed check does, and the expiry is written only after ok.`

## 5. Interfaces and files

Changed by the implementation, all under `tools/scheduler/`:

- `src/credentials/check.ts`: `CheckContext.shim` (AC-4); the command-check
  branch of `runCheck` after the `provider: aws` branch (AC-1 to AC-3), using
  `runThroughShim` from `src/credentials/shims.ts`, `mkdtemp` and `rm` from
  `node:fs/promises` and `tmpdir` from `node:os`.
- `src/credentials/shims.ts`: the `redact` option of `runThroughShim`,
  applied before the trim and the 500-character tail (AC-1).
- `test/helpers/fakecmd`: a `--leak` case that prints `$FAKE_SECRET` on
  stderr and exits 2, for the several-line test of section 6.
- `src/actions/renew-credential.ts`: `skipped` fails the row; the expiry is
  written only after `ok` (AC-5).
- `bin/scheduler.ts`: `shim` in the command line's `credentials.probe` and in
  the service's `checkContext` (AC-4).
- `test/credentials.test.ts`: the tests of section 6.
- `test/question.test.ts`: the "Done on a wrapped entry" test now passes a
  `checkContext` with `shim` and expects `done (verified)` and `done (check
  failed: ...)` (AC-6); a context without `shim` keeps the `done (not
  checked: <reason>)` case with AC-3's reason.
- `test/events.test.ts`: the `text` case's sample answer becomes `done (not
  checked: aws: off: no aws block in agents/scheduler.yaml)`, a `skipped`
  answer that still exists (the recording itself is unchanged).

`bin/cred-exec.ts`, `src/chain/driver.ts`,
`src/standing/credential-check-input.ts`, `src/actions/cred-check.ts`,
`agents/credentials.yaml` and `test/fixtures/test-catalogue.yaml` are
unchanged, and so are `fakecmd`'s other cases: `fakecmd --check` already exits 0 when
the secret is in its environment and 1 with `check failed` on stderr when
`FAKECMD_CHECK_FAIL` is set or the secret is absent.

`tools/scheduler/` is a sensitive path; the security review runs on the
implementation PR (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, what routes a sensitive diff to the security
review, design section 3, or any text marked as a maintainer answer. The
secret is read into the scheduler's memory for one check, as the builtin
probes and the `aws` branch already do, and reaches the wrapped command only
through `cred-exec.ts`; the check puts it, whole or cut short by the
scheduler, in no reason, log line, index field, event payload, prompt or
file left behind (AC-1's redaction and temporary directory, tested in
section 6).

## 6. Verification

`pnpm test` from the repository root passes and `pnpm -F
@panelator/scheduler typecheck` is clean, with these tests in
`test/credentials.test.ts`, each using the test catalogue's `fake-token`,
the `test/helpers/fakecmd` stand-in first on `PATH`, the fake
`systemd-creds` and a `CheckContext` whose `shim` names a scheduler
configuration pointing at the test store, `bin/` and the test catalogue (as
the existing `renew_credential` setup does):

- `runCheck` with the secret set: `ok`, the index's `last_check` is `ok`
  (AC-1).
- `runCheck` with `FAKECMD_CHECK_FAIL=1`: `failed: check command failed
  (exit 1): check failed`, the same in `last_check` (AC-1).
- `runCheck` over the entry patched to `check: "fakecmd <the secret>"` with
  `FAKECMD_EXIT=2`, so `fakecmd` prints `args: <the secret>` and exits 2:
  the result is `failed: check command failed (exit 2): args: <secret>`, and
  the secret is in neither the result nor the index (AC-1's redaction).
- The same with a 600-character secret, longer than the 500-character tail:
  the result is `failed: check command failed (exit 2): args: <secret>`
  (AC-1: redacted before the tail).
- The same with the entry patched to `check: "fakecmd <190 times x> <the
  secret>"`, so the secret sits across the 200-character cut: the result is
  exactly `failed: check command failed (exit 2): args: <190 times x> <se`,
  the first 200 characters of the redacted line, the same in `last_check`
  (AC-1: redacted before the cut).
- `runCheck` over `check: "fakecmd --leak"` with a secret of two lines:
  `failed: check command failed (exit 2): <secret>` (AC-1: redacted before
  the last line is picked).
- No `panelator-check-` directory is left after a passing, a failing and a
  refused (AC-2) check.
- `runCheck` with the secret removed from the store: `failed` with the
  store's reason, nothing spawned (AC-1 step 1).
- `runCheck` over an entry whose check is `othercmd --check`:
  `failed: check does not run fakecmd` (AC-2).
- `runCheck` with no `shim` in the context: `skipped` with AC-3's reason and
  `last_check` null (AC-3).
- `renew_credential` with the check passing: `applied`, the expiry from
  `FAKECMD_EXPIRES` in the index (the existing test, now through a real
  `ok`); with `FAKECMD_CHECK_FAIL=1`: `failed` with `check failed after
  renewal: ...`, `expires_at` unchanged, one failure notification; with a
  probe context without `shim`: `failed` with `check skipped after renewal:
  ...`, `expires_at` unchanged, one failure notification (AC-5).
- The credential check input test: `checks["fake-token"]` is `{ status: "ok"
  }` and the input holds no secret (AC-7).

And in `test/question.test.ts`, AC-6's two answers and the `skipped` one.

`grep -rn "wrapper not built" tools/scheduler/src` finds nothing.

## 7. Open decisions

None.
