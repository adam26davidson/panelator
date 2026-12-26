# 324. The charter reflection sees the deployed console and whether it is behind main

Status: written 2026-12-19 from the delivery-system design for issue #1023;
specs derived from that design need no maintainer approval (design section
11). Amends [028-reflection-agents](../028-reflection-agents/spec.md) AC-2
and AC-5 and [051-console](../051-console/spec.md) AC-7, each marked in this
spec's PR. Both are built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the charter reflection judges "whether the console (section 9)
still gives the maintainer the visibility and control the charter asks for")
and section 9 ("The console"); [charter](../../docs/charter.md) (the online
interface; the interface kept up to date; parameters tuned through it);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-2 (the prompt)
and AC-5 (the input); [051-console](../051-console/spec.md) AC-1 (the
`console` block) and AC-7 (`console deploy`);
[129-console-deploy](../129-console-deploy/spec.md) AC-4 (`console check`).

## 1. Goal

The charter reflection's input says `console_available: false` whatever the
facts are, and its prompt says the console does not exist. The console has been
online since 2026-12-06, so the reflection misjudges the charter's clauses on
remote visibility and on control through the interface.

After this spec the input says whether the console is configured and answers
its checks, which commit it was deployed from, and whether `main` has a
different console, and the prompt tells the reflection how to use that.

Two facts the issue asks for are kept nowhere today: no deploy records its
commit, and no `console check` result is stored, nor does anything run the
check on a schedule. So `console deploy` starts to record what it deployed, and
the scheduler runs the check while it builds this input.

## 2. Out of scope

- Deploying the console after a merge, or telling the maintainer that it is
  behind `main`: issue #894. It can read the record of AC-1.
- The commit of a deploy made before this spec is built. Nothing recorded it,
  so `deployed_commit` and `behind_main` are `null` until the next `console
  deploy` (section 4). This spec's implementation deploys nothing.
- The requests `console check` makes, its output and its exit code (spec 129
  AC-4), and the console's screens, API and stack.
- The inputs of the delivery reflection and the meta-reflection.

## 3. Acceptance criteria

*Console tree* is the git tree hash of the directory console/ at a commit
(`git rev-parse <commit>:console`). *Deploy record* is the file
`console/deploy.json` in the state directory.

- AC-1. Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-1: a deploy whose source is `null` is refused before anything changes, so every deploy that runs to its end writes the record. **A deploy records what it deployed.** `consoleSource(dir)`, in a new
  file `tools/scheduler/src/console/source.ts`, returns `{ commit,
  console_tree }` for the `HEAD` of the checkout at `dir`, or `null` when git
  fails there or `git status --porcelain -- console` lists any change,
  untracked files included. `deployConsole` takes it as an option beside
  `build`, and the command passes the checkout it builds from.
  - Given a deploy that runs to its end, when the source read before the
    launch is not `null`, then the deploy record holds exactly `{ commit,
    console_tree, deployed_at }`, with `deployed_at` the ISO time of `ctx.now()`.
  - Given the source is `null`, then the deploy still completes, no deploy
    record is left, and one printed line says that the deployed commit is not
    recorded and why it cannot be (uncommitted changes under console/, or no
    git commit).
  - Given `aws cloudformation deploy` has succeeded, then an earlier deploy
    record is removed before any later step, so a deploy that fails after
    that point leaves none. Given the deploy stops before or at
    `cloudformation deploy`, then the earlier record is unchanged.
  - Given `console destroy` has deleted the stack, or found none, then the
    deploy record is removed.
- AC-2. **The charter reflection's input describes the console.** Given
  `def.name` is `charter-reflection` and `agents/scheduler.yaml` has a
  `console` block, then the input carries `console` with exactly these fields:
  - `url`: the block's URL;
  - `deployed_commit`: the deploy record's `commit`; `null` when there is no
    record or it cannot be read as one;
  - `main_commit`: the `HEAD` commit of the run's fresh worktree, which is
    `origin/main`; `null` when git cannot say;
  - `behind_main`: `true` when the deploy record's `console_tree` differs from
    the console tree of `main_commit`, `false` when they are equal, `null`
    when either is unknown. So a merge that leaves console/ alone does not
    make the console behind, although the two commits then differ;
  - `last_check_at` and `last_check_ok`: the time and the result of AC-3's
    check, both `null` when the caller supplied no check.

  Given no `console` block, then `console` is `null`. The input of the other
  two reflections has neither `console` nor `console_available`, as today.
  `schemas/scheduler/reflection-input.json` describes `console` as `null` or
  that object, with every field required and no other allowed.
- AC-3. **The check is run while the input is built.** Given a `console` block
  and the service's check, when the charter reflection's input is built, then
  `checkConsole` (spec 129 AC-4) runs once, with the block's URL and client id
  and the snapshot builder the service's pusher uses. Then:
  - `last_check_ok` is its `ok`, and `last_check_at` is the time it ended;
  - given a check that fails or throws, then `last_check_ok` is `false`, the
    input is still built and the run goes on, and one service log line `{ kind:
    "console", status: "check-failed", lines }` carries the `failed` lines, or
    the error's message. The API key is in neither the log nor the input.
- AC-4. **`console_available` is derived.** It is `true` when the block has a
  non-empty `url` and a non-empty `github_client_id` and `last_check_ok` is
  `true`; in every other case it is `false`. A missing deploy record does not
  make it `false`.
- AC-5. **The prompt uses the data.** `agents/standing/charter-reflection.md`
  no longer says that the console does not exist. It says:
  - what `console_available` and each field of `console` mean, `null` being
    unknown: never evidence that the console is current, nor that it is behind;
  - that `behind_main` compares all of console/, its tests included;
  - to judge, for the charter's clauses on the online interface, on keeping it
    up to date and on tuning parameters through it, whether the console gives
    the maintainer that visibility and control, from these fields, the input's
    `parameters` and the console's source in the worktree, and to file an item
    where it does not;
  - that with `console_available` `false` it says which is the case: no
    console configured (`console` is `null`), no client id, or a failed check;
  - to point at an open issue on the same gap with `existing_issue` rather than
    file another.
- AC-6. Amended by [510-console-deploy-runs-and-records](../510-console-deploy-runs-and-records/spec.md) AC-4: the sentence that a deploy with uncommitted changes under console/ records none is replaced by the refusal. **The README says so.** The console section of `tools/README.md` says
  that `console deploy` records the deployed commit in `console/deploy.json` in
  the state directory, that a deploy with uncommitted changes under console/
  records none, and that the charter reflection's input reads the record and
  runs the check.

## 4. Design notes and amendments (agent's calls)

**The check runs, it is not looked up** *(agent's call)*. The issue asks for
the result of the last `console check`. Nothing runs that command on a
schedule, so a stored result would be missing or weeks old. A check made for
the input is the last one by construction and needs no stored state. It runs
weekly, on a standing run that takes minutes, and each of its five requests
already has a 30 s timeout. Its one write, the snapshot push, is the one the
scheduler makes all day.

**A record in the state directory, not a version in the console** *(agent's
call)*. A version file served by the console would also work, but it would add
a public route and a network read to learn what the deploying command knows.
The AWS ledger in the same state directory already ties `console deploy` to
that host.

**Trees, not ancestry** *(agent's call)*. A deploy may come from a branch that
was squash-merged, whose commit is not on `main` and may be gone later.
Comparing console trees still gives the right answer, and the stored hash needs
no old commit. A console deployed from an unmerged branch reads as behind: it
does not run `main`'s console. The source is read before the launch, so if the
checkout moves during the build the record names the older commit, and the
error is towards reporting a lag.

**The console deployed now.** Its deploy recorded no commit. A commit guessed
from dates would be an assumption passed off as data, which is what this issue
removes, so the fields stay `null` until a deploy records them. The first input
after this spec therefore shows the URL, `main_commit` and the check; the
deployed commit and `behind_main` follow the next `console deploy`.

**Marks.** In this spec's PR:
- [028-reflection-agents](../028-reflection-agents/spec.md) AC-2: the prompt
  judges the console from the input's data (AC-5 here); AC-5: the charter
  input carries `console`, and `console_available` is derived (AC-2 to AC-4).
- [051-console](../051-console/spec.md) AC-7: a deploy records its commit and
  destroy removes the record (AC-1 here).

## 5. Interfaces and files

- `tools/scheduler/src/console/source.ts` (new): `consoleSource(dir)` and the
  reader of the deploy record (AC-1, AC-2).
- `tools/scheduler/src/console/deploy.ts`: the option for the source; writing
  and removing the record (AC-1).
- `tools/scheduler/src/state/paths.ts`: the path of the deploy record.
- `tools/scheduler/src/reflection/input.ts`: `ReflectionDeps` gains an optional
  `console` (the block's URL and client id, and the check); `console` and
  `console_available` in the input (AC-2 to AC-4).
- `tools/scheduler/src/standing/run.ts`: an optional `consoleCheck` dependency,
  a function returning `checkConsole`'s result, passed on with `cfg.console`
  and the log.
- `tools/scheduler/src/service/loop.ts`: the same optional dependency on the
  scheduler, which hands its dependencies to the standing run.
- `tools/scheduler/bin/scheduler.ts`: `console deploy` passes the source of its
  checkout; the service passes `consoleCheck` when there is a `console` block.
- `schemas/scheduler/reflection-input.json`: `console` (AC-2).
- `agents/standing/charter-reflection.md`: the prompt (AC-5).
- `tools/README.md`: AC-6.
- `tools/scheduler/test/console.test.ts`: the cases of AC-1; the existing
  `deployConsole` calls gain the new option.
- `tools/scheduler/test/reflection.test.ts`: the cases of AC-2 to AC-4.
- `tools/scheduler/test/reflection-e2e.test.ts`: a charter run with a `console`
  block and a check.
- `tools/scheduler/test/standing.test.ts`: the prompt's assertions (AC-5).

Commands, outbound calls and listeners (security review's list):

- Commands: `git`, each through an argument array and never a shell string.
  `consoleSource(dir)` runs `git rev-parse HEAD`, `git rev-parse HEAD:console`
  and `git status --porcelain -- console` in `dir`, when `console deploy` reads
  its checkout (AC-1). The input builder runs `git rev-parse HEAD` and `git
  rev-parse <main_commit>:console` in the run's fresh worktree, where
  `<main_commit>` is the hash the first of the two printed (AC-2). The tests
  run `git` the same way in temporary repositories.
- Outbound calls: the service gains one call site, the check of AC-3, which
  nobody types. It makes the five requests of `checkConsole` to the URL of the
  `console` block, once per charter-reflection input build (a retried attempt
  builds the input again): `GET /`; `GET /state` without a credential; `PUT
  /state`, with the snapshot as its body; `GET /changes`, which applies no
  change; and `GET /auth/login`. The API key is sent by `PUT /state` and `GET
  /changes` only, in their `authorization` header. No redirect is followed, so
  nothing is requested from GitHub, and each request has the 30 s timeout of
  spec 129's check. The tests request no deployed console.
- Listeners: none added.

The searches for specs 028 and 051, for the changed files and for
console_available found no existing assertion that this spec makes false.
Everything under tools/scheduler/ and agents/ is a sensitive path, so the
security review runs on the implementation PR. The scheduler's configuration
file is read and not changed.

## 6. Verification

`pnpm test` runs these, so CI's required `test` check carries them:

- AC-1, in the console test file, with the fake `aws` command:
  `consoleSource` on a temporary git repository gives the commit and tree, and
  `null` with a modified file or an untracked file under console/ and outside a
  repository, but not `null` with a change elsewhere; a full deploy writes the
  record; one with a `null` source removes the earlier record and prints the
  line; a deploy whose `build` throws leaves no record; one whose
  `cloudformation deploy` fails keeps the earlier one; destroy removes it.
- AC-2 to AC-4, in the reflection test file, on a temporary git repository as
  the root: a record with `main`'s console tree gives `behind_main` `false`,
  also after a commit outside console/; a later commit under console/ gives
  `true`; no record and a malformed record give `null` with
  `console_available` still `true`; a failed check and a check that throws give
  `false`, the input and the log line; an empty client id gives `false`; no
  block gives `console` `null` and `false`; no check supplied gives `null`,
  `null` and `false`. Each input validates against the schema, and a `console`
  with a missing or an extra field does not.
- AC-3, in the reflection end-to-end test: a charter run with a `console` block
  and a passing check has `"console_available":true` and the URL in its prompt,
  and the check ran once.
- AC-5, in the standing test file: the prompt does not contain "does not exist
  yet" and names `console_available`, `deployed_commit` and `behind_main`.

The review reads the diff for AC-5 and AC-6, and for the wiring in
`tools/scheduler/bin/scheduler.ts`: the source is that of the checkout the
command builds from, and the service's check uses the block's values and the
pusher's snapshot builder.

## 7. Open decisions

None.
