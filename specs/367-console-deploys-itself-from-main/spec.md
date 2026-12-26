# 367. The scheduler deploys the console when main's console changes

Status: written 2026-12-22 from the delivery-system design for issue #894;
specs derived from that design need no maintainer approval (design section
11). The choice between deploying and only reporting is
[ADR 0043](../../docs/decisions/0043-scheduler-deploys-the-console-from-main.md).
Amends no earlier criterion and writes no mark.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system") and section 9 ("The console");
[charter](../../docs/charter.md) (no human action outside product direction
and design decisions; the interface kept up to date; problems reported so that
they can be resolved autonomously);
[ADR 0043](../../docs/decisions/0043-scheduler-deploys-the-console-from-main.md);
[051-console](../051-console/spec.md) AC-7 (`console deploy`);
[129-console-deploy](../129-console-deploy/spec.md) AC-3 and AC-4 (the deploy's
failures, `console check`);
[140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
AC-1 and AC-4 (the three parts, the refusal while one is scaled down);
[324-reflection-sees-the-deployed-console](../324-reflection-sees-the-deployed-console/spec.md)
AC-1 (the deploy record) and AC-3 (the service's check).

## 1. Goal

A merged change under console/ reaches the deployed console only when someone
runs `panelator-scheduler console deploy` by hand. Nothing runs it after a
merge, so the deployed console falls behind `main` without anyone being told.
Spec 219's hosted-side guard, for one, "takes effect at the next `console
deploy`", and nothing schedules that deploy.

After this spec the scheduler's service deploys the console itself. On each
tick it compares the console of `origin/main` with the deploy record of spec
324. When they differ it builds `main`'s console in a worktree of its own and
runs the same `deployConsole` the command runs. It then runs the console check,
and puts the earlier console back when the new one fails it. A deploy that
keeps failing becomes a finding, which the filer turns into an issue.

The hand-run command stays as it is. It is still the only thing that launches
the stack for the first time.

## 2. Out of scope

> Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-2: an automatic deploy re-books the earlier single reservation as the three parts, which adds no expected cost.

- The first launch of the stack and anything that reserves AWS spend. An
  automatic deploy runs only while the three parts are reserved (AC-1), so it
  reserves nothing and changes no expected cost.
- `console deploy`, `console check` and `console destroy` as commands: their
  arguments, output and exit codes are unchanged, and so is `deployConsole`.
- The console's screens, API and stack, and the snapshot. Nothing under
  console/ changes. Showing the deployed commit on the console is a design
  decision for a later spec.
- A new event kind in the event store. The deploy is recorded in the service
  log and in the deploy record (section 4).
- A Telegram notice. A failed deploy asks nothing of the maintainer that an
  existing notice does not already ask (section 4).
- The order of a console deploy and the scheduler's own restart when one merge
  changes both, beyond AC-1's rule that no deploy starts while a restart is
  pending.
- The sensitive paths. console/ is not one, and this spec does not change the
  list.

## 3. Acceptance criteria

Terms. *Console tree* and *deploy record* are those of spec 324: the git tree
hash of console/ at a commit, and `console/deploy.json` in the state
directory. *Main's commit* is the commit `origin/main` names once the tick's
fetch has succeeded, and *main's tree* is its console tree. *The state* is a
new file, `console/auto-deploy.json` in the state directory, holding exactly
`{ console_tree, commit, attempts, last_attempt_at, outcome, reason }`:
the tree and commit the service last took up, how many attempts it has made
for that tree, the ISO time the last one started, `outcome` one of `running`,
`deployed`, `failed`, `rolled-back` and `check-failed`, and `reason` a string
or `null`. A missing or unreadable state is no state. *The parts* are the
three entries of `CONSOLE_PARTS`.

- AC-1. Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-1: in case 8 an open earlier single reservation counts as the console reserved, so it is not `not deployed`. **When the service starts a deploy.** A function
  `autoDeployDecision`, in a new file
  `tools/scheduler/src/console/auto-deploy.ts`, takes the facts below and
  returns either `{ deploy: { commit, console_tree, attempt } }` or
  `{ wait: <reason> }` or `{ nothing: true }`. It reads no file and runs no
  command, so a test can give it every case. The service calls it once on each
  tick whose fetch succeeded, in the `aws` step after the identity check, and
  starts the deploy of AC-2 when it returns one. The cases, the first that
  applies deciding:
  1. Given no `console` block or no `aws` block in `agents/scheduler.yaml`,
     then nothing.
  2. Given main's tree is unknown (git could not say), then nothing.
  3. Given the deploy record's `console_tree` equals main's tree, then
     nothing: the console is current.
  4. Given the state's `console_tree` equals main's tree and its `outcome` is
     `deployed`, `rolled-back` or `check-failed`, or is `failed` or `running`
     with `attempts` 3 or more, then nothing: each console tree of `main` is
     taken up once, so a console put back by AC-3, or deployed by hand from
     another commit, stays until `main`'s console changes again.
  5. Given a deploy of this process is in flight, then nothing.
  6. Given the parameter `console.auto_deploy` is `false`, then wait, reason
     `parameter off`.
  7. Given AWS is off (the identity check of spec 022 AC-2 last failed, or has
     not passed in this process), then wait, reason `aws off`.
  8. Given any of the parts has no open reservation in the ledger, then wait,
     reason `not deployed`: the service never launches the stack. Given every
     part has one and any is in the scale state `down`, then wait, reason
     `scaled down`, as `deployConsole` would refuse (spec 140 AC-4).
  9. Given the service is stopping, or the self-update restart of spec 345 is
     in any phase but `clean`, then wait, reason `restart pending`. So the
     process that deploys runs the scheduler code of the commit it deploys.
  10. Given the state's `console_tree` equals main's tree, its `outcome` is
      `failed` or `running`, and less than 30 minutes have passed since
      `last_attempt_at`, then wait, reason `retry later`.
  11. Otherwise deploy main's commit and tree. `attempt` is the state's
      `attempts` plus 1 when the state's `console_tree` equals main's tree, and
      1 otherwise.

  A missing or unreadable deploy record equals no tree, so case 3 does not
  apply to it. A state left `running` by a process that has ended is read as a
  failed attempt: cases 4 and 10 treat the two alike.
- AC-2. Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-2: with the earlier single reservation open, `deployConsole` re-books it as the parts at the same expected cost. **What a deploy does.** Given AC-1 returned a deploy of commit `C`
  with tree `M` as attempt `n`, then the service, without holding up the tick:
  - writes the state `{ console_tree: M, commit: C, attempts: n,
    last_attempt_at: <now>, outcome: "running", reason: null }` before
    anything else, and reads the deploy record as it stands, for AC-3;
  - removes a directory `console-deploy` left under the worktrees directory,
    makes the host-space check a fresh standing worktree gets
    (`checkHostSpace` on the worktrees directory), and creates the detached
    worktree `console-deploy` there at `C`;
  - calls `deployConsole` with the service's own `AwsContext`, the configured
    maintainer, the `console` block's `github_client_id` (the empty string
    when it has none), the credentials path the command uses, the template
    `console/infra/stack.yaml` of that worktree, `consoleSource` of that
    worktree as the source, and a build that runs the command's two scripts
    (`pnpm -F @panelator/console build`, then `build:api`) in that worktree
    and returns its `console/dist` and `console/dist-api/lambda.zip`. Each
    script runs as a child process given an argument array, awaited without
    blocking the service's event loop (no `execSync`), with its output
    captured and not written to the service's terminal. The dependency
    install of section 4 runs the same way before them. The install has a
    timeout of 10 minutes and each script one of 10 minutes; a child process
    that passes its timeout is killed and the attempt fails with the timeout
    as its reason;
  - removes the worktree when the attempt ends, whatever its outcome.

  Given `deployConsole` returns, then AC-3 follows. Given it throws, or the
  worktree cannot be made, then the state's `outcome` becomes `failed` and its
  `reason` the error's message followed by the lines `deployConsole` printed,
  cut to the last 2000 characters. The deploy record is whatever
  `deployConsole` left (spec 324 AC-1). Nothing here reserves or releases
  spend: with every part reserved, `deployConsole` reserves none.
- AC-3. **The new console is checked, and the earlier one put back.** Given
  `deployConsole` returned, then the service runs the check it runs for the
  charter reflection (spec 324 AC-3, `checkConsole` with the block's values and
  the pusher's snapshot builder). Given it fails or throws, then the service
  waits 60 seconds and runs it once more.
  - Given either run passes, then the state's `outcome` becomes `deployed`.
  - Given both fail, and the deploy record read at the start of AC-2 held a
    commit `P` whose `console_tree` is not `M`, then the service deploys `P` by
    the steps of AC-2 (its own worktree at `P`, the same `deployConsole`
    call), without changing the state's `console_tree`, `commit` or
    `attempts`. Given that deploy returns, then `outcome` becomes
    `rolled-back`, whatever a check would now say. Given it throws, or `P`
    cannot be checked out, then `outcome` becomes `check-failed`.
  - Given both fail and there was no such record, then `outcome` becomes
    `check-failed`.

  In the last two cases, and in `rolled-back`, the state's `reason` holds the
  `failed` lines of the second check, or the message it threw, and after them
  the message of a rollback that failed. The API key is in no state, log line
  or finding.
- AC-4. Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-4: the one finding is appended when an attempt numbered 1 ends other than `deployed`, and none after a later attempt. **A deploy that did not succeed is a finding.** Given an attempt ends
  with `outcome` `failed` and `attempts` 3, or with `rolled-back` or
  `check-failed`, then the service appends one finding with `appendFindings`,
  under the envelope `{ issue: 0, stage: "scheduler", run_id:
  "console-deploy" }`. Its `what` names the outcome and the short commit, its
  `where` is `console deploy of <commit>`, its `evidence` is the state's
  `reason` with the attempt count, and its `noticed_how` is `automatic console
  deploy`. A first or second failed attempt appends none, and no finding is
  appended twice for one console tree. No notification is sent.
- AC-5. Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-4: an interrupted attempt is reported by that rule, when its `attempts` is 1. **One at a time, and across a restart.** At most one automatic deploy
  runs in a process. Given one is in flight, then the service does not exit
  for a self-update restart until it has ended. The wait is finite: a deploy
  is the install (10 minutes), two builds (10 minutes each), `deployConsole`
  (its own bounds, 30 and 10 minutes for its waits, 60 seconds for each other
  `aws` call), two checks and the 60 seconds between them, and a rollback made
  of the same parts, and the service does not hold the exit for it longer than
  3 hours in all. When that limit passes, the service stops holding the exit,
  and the next process takes the path below (`interrupted`). A fix that
  enters full draining (spec 345 AC-6) thus reaches the running service within
  this envelope, which spec 345 AC-5 counts in its L as one more finite step. Given the service is stopped
  while one is in flight, then nothing more is written. The next process, on
  its first tick, removes a `console-deploy` worktree it finds, and rewrites a
  state it finds `running` as `failed` with the reason `interrupted`,
  appending AC-4's finding when its `attempts` is 3. It then decides from the
  deploy record and the state as AC-1 gives it.
- AC-6. **The parameter.** `agents/parameters.yaml` gains
  `console.auto_deploy`: type `boolean`, default `true`, mode `auto`, with a
  description that says the scheduler deploys the console from `main` when its
  console changes and that `false` leaves deploys to the hand-run command.
  Given it is set to `false` while a deploy is in flight, then that deploy
  runs to its end. The console's Parameters screen lists it as it lists every
  boolean parameter, with no change under console/.
- AC-7. **The service log.** Each automatic deploy writes one line `{ kind:
  "console-deploy", status: "started", commit, console_tree, attempt }` when
  it starts and one when it ends, with `status` the final `outcome` and, for
  any outcome but `deployed`, the state's `reason`. A rollback writes `status:
  "rolling-back"` with the commit `P` before it starts. Given AC-1 returns a
  wait, then one line `{ kind: "console-deploy", status: "waiting", reason,
  commit }` is written when the reason or the commit differs from that of the
  last such line this process wrote, and none otherwise.
- AC-8. **The README says so.** The console section of `tools/README.md` says
  that the service deploys `main`'s console by itself when it differs from the
  deploy record, under which conditions it waits, that it checks the new
  console and puts the earlier one back, that a deploy which keeps failing is
  a finding, that `console.auto_deploy` turns this off, and that a console
  deployed by hand from another commit stays until `main`'s console changes.

## 4. Design notes (agent's calls)

**It deploys; it does not only report** *(agent's call, ADR 0043)*. The
charter asks that no human action be needed outside product direction and
design decisions, and that the interface be kept up to date. The process spec
already has the product's backend and web app deploy automatically. The
scheduler already runs its own merged code unattended (spec 345) and already
uses the `aws-sso` session unattended, for the cost pull and for `aws_scale`.
The permissions a deploy needs were granted for spec 129 and are unchanged.

**A comparison, not a merge trigger** *(agent's call)*. A step run "after a
merge that changes console/" would miss a merge made by hand, a deploy that
failed, and a service that was down when the merge happened. Comparing main's
tree with the deploy record on every tick covers all three, and costs one `git
rev-parse` and two small file reads.

**The console on the host today has no deploy record.** It was deployed
before spec 324 was built. Case 3 of AC-1 does not apply without a record, so
the first tick after this spec is built deploys `main`'s console and writes
the record. That deploy has no earlier commit to go back to, so a failed check
there ends as `check-failed`.

**Each tree once** *(agent's call)*. Without case 4, the service would deploy
`main` again one tick after a rollback, and would overwrite a console the
maintainer or a stage deployed from a branch on purpose. With it, such a
console stays until `main`'s console changes, which is also when a fix
arrives. The charter reflection's `behind_main` (spec 324) shows the lag in
the meantime.

**A release step, not a level 1 action** *(agent's call)*. The issue asks as
what kind of action the deploy runs. Design section 6.2's direct actions are
what a standing agent asks for in its result, and `applyAction` runs them one
at a time behind one lock. A deploy can wait 30 minutes on CloudFormation, and
would hold every parameter change and undo made on the console for that time.
The firmware's release step is the precedent: the service publishes and
promotes by itself in the tick (spec 070), and only the maintainer's overrides
are action kinds. The way back from a bad console is AC-3's rollback, a
revert on `main`, or `console.auto_deploy` off and a hand deploy.

**A finding, not a notice** *(agent's call)*. Spec 282 made notices that ask
nothing of the maintainer into records. A deploy that fails leaves the earlier
console serving, and what fixes it is a change on `main`, which a filed issue
gets. Where the maintainer must act, a notice exists already: `aws-access`
when the session has ended (case 7 waits on it and counts no attempt), and a
credential request from the fix's own spec when a permission is missing.

**A worktree of its own** *(agent's call)*. The hand-run command builds in
the checkout it is run from. The service's checkout is fast-forwarded on every
tick, so a build there could mix two commits. A detached worktree at `C`
cannot. A worktree has no `node_modules`, so the runner installs the
dependencies itself, as a step of its own before the first script: `pnpm
install --frozen-lockfile` (an argument array, in the worktree), so that
nothing depends on `verifyDepsBeforeRun` (ADR 0008) to do it. The sweep's list is closed
over issue and standing worktrees, so it never removes this one; AC-2 and AC-5
remove it.

**No new event kind** *(agent's call)*. No metric reads console deploys, and a
kind costs a schema entry and a place in the end-to-end chain tests. The
service log and the deploy record hold what happened. An issue can add the
kind when a metric needs it.

**A hand deploy at the same time.** `console deploy` run while an automatic
deploy is in flight fails in CloudFormation, which refuses a second update of
a stack, and says so (spec 129 AC-3). No lock is added for it.

## 5. Interfaces and files

- `tools/scheduler/src/console/auto-deploy.ts` (new): `autoDeployDecision`,
  the reader and writer of the state, and the runner of AC-2 and AC-3 with its
  dependencies passed in (git, the build, `deployConsole`, the check, the
  clock, the wait, the log, `appendFindings`).
- `tools/scheduler/src/console/`: nothing else there needs to change;
  `deployConsole` is called as it is. The directory is named so that a small
  export the runner needs is in scope.
- `tools/scheduler/src/state/paths.ts`: the path of the state file.
- `tools/scheduler/src/service/loop.ts`: an optional dependency for the
  automatic deploy; the call in the `aws` step; the deploy in flight holding
  the self-update restart (AC-5).
- `tools/scheduler/src/service/`: named for a helper the loop's change needs.
- `tools/scheduler/bin/scheduler.ts`: the service passes the dependency when
  the configuration has both a `console` and an `aws` block: the worktree, the
  build's two child processes, and the check it already builds for spec 324.
- `agents/parameters.yaml`: AC-6.
- `tools/README.md`: AC-8.
- `tools/scheduler/test/console-auto-deploy.test.ts` (new): AC-1 to AC-4 and
  AC-7.
- `tools/scheduler/test/`: the loop's test of AC-5 and of the call on a tick,
  in a file the plan names, and any helper it needs.

Commands, outbound calls and listeners (the security review's list):

- Commands, each through an argument array and never a shell string. `git`:
  a rev-parse of the remote main branch and one of that commit's console
  directory, in the service's checkout on each tick; a detached worktree
  added and removed for each deploy; and the three calls of `consoleSource`
  in the worktree. `pnpm`: in the worktree, `install --frozen-lockfile` first, which
  runs the install and postinstall scripts of the packages the lockfile
  pins, unattended and with the service's environment, then the two build
  scripts. `aws`:
  only inside
  `deployConsole`, through the `AwsCli` of the service's `AwsContext`, as
  the command makes them; no `aws` process is spawned outside
  tools/scheduler/src/aws/.
- Outbound calls: the install's fetches of the locked packages from the npm
  registry, once for each deploy (a failed install ends the attempt before
  any build or `aws` call). The `aws` calls of `deployConsole` are now also made by the
  service, unattended, with the `aws-sso` profile it already uses. They need
  the statements of console/infra/pipeline-policy.json, which the maintainer
  granted for spec 129; no permission is added. The check's five requests to
  the `console` block's URL (spec 324 section 5) are made at most twice after
  each deploy.
- What is built and deployed is the console of a commit on the remote main
  branch, or
  of the commit the deploy record named (AC-3). No input from an issue, a
  pull request or an agent's result chooses the commit.
- Listeners: none added.

The searches for the changed files (the deploy module and its callers, the
loop's aws step, the parameter definitions) and for a count or list of
parameters in the tests of tools/scheduler/, console/ and web/ found no
existing assertion that this spec makes false. Everything under tools/scheduler/ and agents/ is a
sensitive path, so the security review runs on the implementation PR. The
scheduler's configuration file is read and not changed.

## 6. Verification

`pnpm test` runs these, so CI's required `test` check carries them. No test
calls AWS, builds the console or requests a deployed console: `deployConsole`,
the build and the check are fakes handed to the runner.

- AC-1, in the new test file: one case for each of the eleven cases, each
  built so that every earlier case does not apply, and the three notes: a
  missing record deploys; a state `running` with `attempts` 2 and an old
  `last_attempt_at` deploys as attempt 3; the same with `attempts` 3 is
  nothing.
- AC-2, in the new test file, on a temporary git repository with two commits
  that differ under console/: the state is `running` before `deployConsole` is
  called; the worktree is at `C`, and the template path, the source and the
  build's directory lie in it; the worktree is gone after a deploy that
  returns and after one that throws; a leftover `console-deploy` directory
  does not stop the next attempt; a throw gives `failed` with the message and
  the printed lines.
- AC-3, in the new test file, with a fake wait: a check that passes the
  second time gives `deployed` and no rollback; two failures with an earlier
  record call `deployConsole` a second time from a worktree at `P` and give
  `rolled-back`; two failures without a record, and a rollback that throws,
  give `check-failed`; a secret passed as the API key appears in no state, log
  line or finding.
- AC-4, in the new test file: the findings queue is empty after a first and a
  second `failed`, holds one finding after the third, and one after
  `rolled-back` and after `check-failed`; a further tick on the same tree adds
  none.
- AC-5, in a loop test: with a deploy in flight and a scheduler update
  pending, the restart is not requested until the deploy's promise settles;
  a second tick starts no second deploy. In the new test file: a state found
  `running` on a first tick becomes `failed` with `interrupted`, with a
  finding when its `attempts` is 3 and none when it is 2, and the leftover
  worktree is removed.
- AC-6: `loadParameterDefinitions` on `agents/parameters.yaml` gives
  `console.auto_deploy` as a boolean, `true`, in mode `auto`.
- AC-7, in the new test file: the lines of a deploy that succeeds, of one
  that is rolled back, and one `waiting` line over three ticks with the same
  reason.

The review reads the diff for AC-8, for the wiring in
`tools/scheduler/bin/scheduler.ts` (the build runs in the deploy's worktree
without `execSync`; the check is the one spec 324 built), and for the list of
changed files: nothing under console/ changes.

## 7. Open decisions

None.
