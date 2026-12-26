# 510. Every console deploy records its commit, and a failed automatic deploy is reported once

Status: written 2026-12-26 from the delivery-system design for issue #2005;
specs derived from that design need no maintainer approval (design section
11). It builds on [509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md)
AC-5 to AC-7, which let the automatic deploy run on the earlier reservation,
and is implemented after 509 is built. Amends
[367-console-deploys-itself-from-main](../367-console-deploys-itself-from-main/spec.md)
AC-4 and AC-5 and [324-reflection-sees-the-deployed-console](../324-reflection-sees-the-deployed-console/spec.md)
AC-1 and AC-6, each marked in this spec's PR. Both are built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 9 ("The console"); [charter](../../docs/charter.md) (the interface
kept up to date as the system improves; problems reported so that they can be
resolved autonomously);
[ADR 0043](../../docs/decisions/0043-scheduler-deploys-the-console-from-main.md);
[509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md)
AC-5 to AC-7.

## 1. Goal

The charter reflection's input has `deployed_commit` and `behind_main` `null`,
so nobody can tell whether the online console shows what was merged after
2026-12-19, such as spec 446's Hardware screen. The investigation on the
pipeline host, on 2026-12-26, found the following:

- `deployConsole` writes the deploy record whenever it runs to its end with
  a known source (spec 324 AC-1, tested in `tools/scheduler/test/console.test.ts`).
  It has not run since spec 324 was built. The console running today was
  deployed on 2026-12-05.
- That deploy booked the console as the one reservation of spec 051's first
  layout, `maintainer console (CloudFront, Lambda, DynamoDB)`, at 2 USD. The
  ledger still holds it and none of the three parts of spec 140.
- Spec 367's decision waits, reason `not deployed`, while any part lacks an
  open reservation. So every tick since spec 367 was built has logged
  `{ kind: "console-deploy", status: "waiting", reason: "not deployed" }` for
  each new commit of `main`. No attempt was ever made, so there is no
  `console/auto-deploy.json` and no finding.
- Spec 509, for issue #1671, found the same deadlock from the cost side and
  fixes it: AC-7 lets the automatic deploy go ahead on the earlier
  reservation and AC-5 and AC-6 have the deploy replace it by the parts with
  no forecast check. Once 509 is built, the first tick deploys `main`'s
  console and every later change under console/ on `main` is deployed within
  a tick. This spec does not repeat that.

What 509 leaves is two gaps that this issue asks to close:

- a deploy whose commit and console tree cannot be known (a dirty checkout,
  or git failing) still completes without a record;
- an automatic deploy that fails is reported only after its third attempt, and
  the attempts before it are silent outside the service log, where this
  issue's own cause stayed hidden for days.

After this spec every deploy that runs to its end, by hand or by the service,
writes the record, and a failed automatic deploy is reported in one finding on
its first attempt, which names the retries that follow.

## 2. Out of scope

- The earlier reservation, the parts' re-booking, `replaceSpend` and the
  `earlier` fact of the decision: spec 509 AC-5 to AC-7.
- The console's cost, and the forecast over the cap: issue #1671.
- The first launch of a console that has no reservation at all. That stays
  with the hand-run command (ADR 0043).
- A wait of the automatic deploy (`parameter off`, `aws off`, `scaled down`,
  `restart pending`, `retry later`, `not deployed`) stays a service log line.
- The console's screens, API, stack and check. Nothing under console/
  changes.
- `console check`, `console destroy` and `console state` as commands.
- The record's shape, the charter reflection's input and its prompt
  (spec 324 AC-2 to AC-5): they already read the record this spec has written.

## 3. Acceptance criteria

Terms are those of spec 367: *deploy record*, *the state*, *the parts*
(`CONSOLE_PARTS`), *main's commit* and *main's tree*.

- AC-1. **Every deploy writes the deploy record.** `deployConsole` reads its
  source first, before the secret check and before any `aws` call or
  reservation. Given the source is `null`, it throws. The message says that
  the deploy is refused because the checkout has uncommitted changes under
  console/, or no git commit, and that committing them and deploying again
  records the deploy. Nothing is reserved, replaced or released, no `aws`
  command runs, and the deploy record is left as it was. Given a source, the
  deploy runs on as spec 324 AC-1 gives (the earlier record removed once
  `cloudformation deploy` has succeeded, the record written at the end). So
  every deploy that runs to its end, from `console deploy` or from the
  service, writes `{ commit, console_tree, deployed_at }`. The line "the
  deployed commit is not recorded" is no longer printed.
- AC-2. **A failed automatic deploy is reported once.** Given an attempt ends
  with outcome `failed`, `rolled-back` or `check-failed`, then:
  - given its `attempts` is 1, the service appends one finding, under spec
    367 AC-4's envelope, with that criterion's `what`, `where` and
    `noticed_how`. Its `evidence` is the state's `reason` and then one
    sentence on what follows. For `failed` with fewer than 3 attempts, it
    says that the service tries the same console tree again 30 minutes after
    the attempt started, at most 3 attempts in all, that every attempt is in
    the service log as `kind: console-deploy`, and that no further finding is
    appended for this tree. For `rolled-back` and `check-failed`, it says
    that this tree is not taken up again and that the next change to `main`'s
    console/ is;
  - given its `attempts` is 2 or more, no finding is appended, because the
    first attempt's finding has reported this tree.

  A state found `running` by a new process (spec 367 AC-5, reason
  `interrupted`) follows the same rule. No notification is sent, as before.
  The API key is in no finding.
- AC-3. **A tick deploys and records.** Given spec 509 is built, a ledger whose
  only console reservation is the earlier one and a `main` whose console tree
  has no record, when the service ticks, then one deploy starts, the deploy
  record is written with `main`'s commit and tree, and no waiting line is
  logged. This is the issue's check that `deployed_commit` is non-null and
  `behind_main` false after a merge under console/.
- AC-4. **The README says so.** The console section of `tools/README.md`
  says that a deploy with uncommitted changes under console/ is refused, so
  every deploy records its commit, and that a failed automatic deploy is one
  finding, on its first attempt, naming the retries that follow. The
  sentences these replace go: "one made with uncommitted changes under
  console/ records none" and the account of the finding after 3 failures.
  Spec 509 AC-7 owns the sentence on the earlier reservation.

## 4. Design notes (agent's calls)

**Why the record was missing** *(investigation)*. The issue offers two
causes: `console deploy` never ran since spec 324, or it does not write the
record. It is the first. `deployConsole` writes the record, and spec 324's
test of that passes on `main`. But nothing ran it: the hand command was
never run after 2026-12-05, and the service's step was blocked by case 8
(section 1), which spec 509 AC-7 lifts. AC-1 closes the remaining gap, a
deploy that completes without a record.

**Refuse an unrecorded deploy.** Spec 324 let a deploy from a dirty
checkout complete without a record, and an honest record cannot be written
for it: its files are at no commit. The issue asks that every deploy record
its commit and tree. A refusal is the one way to have both: the person
deploying commits first, on any branch, and the record names that commit
(spec 324's note "trees, not ancestry" handles an unmerged branch as
behind). The service's own deploys are from a clean detached worktree, so
for them a `null` source means git failed, and the attempt fails with the
message and is reported by AC-2.

**Report the first failure.** Spec 367 appended a finding only after the
third failure. The first two retries were silent outside the service log,
which no one reads. With the first failure reported, the filer opens an issue
at once. The finding names the retries, so none of them is silent, and later
attempts add nothing, so the failure is reported once. A rollback or a
failed check after an earlier failed attempt is in the state and the service
log, and the issue the first finding produced covers the tree.

**The first deploy after this spec.** No deploy record exists, so the first
tick after 509 and this spec are built deploys `main`'s console. It has no
earlier commit to roll back to, so a check that fails twice ends as
`check-failed` (spec 367's note), and AC-2 reports it.

**Marks.** In this spec's PR:
- [367-console-deploys-itself-from-main](../367-console-deploys-itself-from-main/spec.md)
  AC-4 and AC-5: the finding's rule (AC-2 here).
- [324-reflection-sees-the-deployed-console](../324-reflection-sees-the-deployed-console/spec.md)
  AC-1: a `null` source refuses the deploy (AC-1 here); AC-6: the README
  no longer says a deploy with uncommitted changes records none, it says the
  deploy is refused (AC-4 here).

## 5. Interfaces and files

- `tools/scheduler/src/console/deploy.ts`: the source read first and the
  refusal (AC-1).
- `tools/scheduler/src/console/auto-deploy.ts`: the finding's rule and its
  evidence sentence, also for the interrupted state (AC-2).
- `tools/README.md`: AC-4.
- `tools/scheduler/test/console.test.ts`: the test "removes the earlier record
  and says why when the source is unknown (spec 324 AC-1)" becomes the
  refusal of AC-1, and its cases are added (AC-1).
- `tools/scheduler/test/console-auto-deploy.test.ts`: the tests "a throw
  gives failed ...", "two failures with an earlier record ... give
  rolled-back", "a secret passed as the API key is in no state, log line or
  finding", "none after the first and second failure, one after the third,
  none more on the same tree" and "a state found running on the first tick
  becomes failed/interrupted; a finding only at 3 attempts" assert spec
  367's finding rule and change to AC-2's. A tick on a ledger holding only
  the earlier reservation is added (AC-3).

Commands, outbound calls and listeners (the security review's list):

- Commands: none added. `deployConsole` makes the `aws` calls it makes today,
  and now makes none at all when its source is `null`.
- Outbound calls: none added. Listeners: none added.

Everything under tools/scheduler/ is a sensitive path, so the security review
runs on the implementation PR. No ledger code changes here. No persistent
data store is added, moved or reclassified: the deploy record and the state
keep their paths and classification.

## 6. Verification

`pnpm test` runs these, so CI's required `test` check carries them:

- AC-1, in `tools/scheduler/test/console.test.ts`, with the fake `aws`
  command. A deploy with a `null` source throws the refusal, makes no `aws`
  call (the fake records none), leaves the ledger and an existing deploy
  record as they were, and writes no credentials file. A deploy with a source
  writes the record.
- AC-2, in `tools/scheduler/test/console-auto-deploy.test.ts`. A first
  attempt that ends `failed` appends one finding whose evidence names the
  retry, 30 minutes and the 3 attempts. Attempts 2 and 3 failing append
  none. A `check-failed` at attempt 1 appends one that says the tree is not
  taken up again. A `rolled-back` at attempt 2 appends none. A `running`
  state with `attempts` 1 found on the first tick appends one, and with 2 or
  3 none. The API key is in no finding.
- AC-3, in the same file, with the deploy function faked to write the
  record: the tick starts one deploy and logs no waiting line.

The review reads the diff for AC-4.

## 7. Open decisions

None.
