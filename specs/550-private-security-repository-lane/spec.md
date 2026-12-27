# 550. The scheduler gains a private lane: a private repository it mirrors main to, with tokens scoped to one repository per stage run

Status: written 2026-12-27 for issue #1683 from
[docs/designs/security-fix-paths.md](../../docs/designs/security-fix-paths.md)
section 5. Specs derived from that design need no maintainer approval
(delivery-system design section 11). Amends
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-10 (through AC-4 here) and AC-11 (through AC-5 here),
[030-beyond-github](../030-beyond-github/spec.md) AC-3 (through AC-4 here) and
[281-contact-scope-asked-once-and-answer-recorded](../281-contact-scope-asked-once-and-answer-recorded/spec.md)
AC-4 (the question's first line and fix) and AC-5 (the reply to a narrowed answer), both through AC-5 here, each marked in this
spec's PRs. Specs 099, 030 and 281 are built (issues #257, #39 and #574
are closed); the marks are plain and this spec's build carries out the
amendments.
Class: tooling. Domain: backend (sensitive paths: section 4).
Parent: docs/designs/security-fix-paths.md
Derives from: [security-fix-paths design](../../docs/designs/security-fix-paths.md)
sections 2 (public and private places; no work per finding by the
maintainer), 5 (the private repository lane) and 9 (the maintainer's one-time
setup); [ADR 0051](../../docs/decisions/0051-private-repository-lane-for-exploitable-findings.md)
(the private repository as a second lane of the one chain, decisions 3 and 4);
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
and [ADR 0030](../../docs/decisions/0030-wider-installation-scope-is-asked-once-and-the-answer-recorded.md)
(the installation's scope);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-10 and AC-11 (the shim and the scope check; it marks both);
[030-beyond-github](../030-beyond-github/spec.md) AC-3 (marked) and AC-6 and
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-7 (a funds
request and the scheduler's own funds notice);
[281-contact-scope-asked-once-and-answer-recorded](../281-contact-scope-asked-once-and-answer-recorded/spec.md)
AC-5 (the reply to a narrowed answer; marked) and
[457-recovery-scheduler-checkpoint](../457-recovery-scheduler-checkpoint/spec.md)
AC-1 (`CHECKPOINT_PATHS` follows the catalog); `AGENTS.md`, section
"Persistent data stores".

## 1. Goal

The private fix path of the design needs a place to work that is not public.
This spec builds that place and nothing that uses it: a second lane of the
scheduler, against the private repository `adam26davidson/panelator-security`,
that is checked, reported, kept in step with the public `main` on demand, and
whose tokens reach that repository alone. Its siblings file the private issues
(`private-fix-chain`) and land the fixes (`private-fix-landing`).

What the lane is:

- **A setting.** `private_lane.repo` in `agents/scheduler.yaml` names the
  private repository. Without the block the scheduler behaves as today. This
  spec sets it.
- **A lane object.** The public lane is what exists today: the repository
  `repo`, the scheduler's own clone, `worktrees/` and the state directory's
  records. The private lane is the private repository, its own clone, its own
  worktrees directory and its own records root, all under `lanes/private/` in
  the state directory, so that the chain code can be handed either.
- **Tokens for one repository.** Every token file a stage reads is minted for
  one repository. On 2026-12-27 the installation's repository list read
  `adam26davidson/char-matrix-dashboard` and `adam26davidson/panelator`
  (a scope the maintainer was asked about under ADR 0030), so today's
  unscoped `token.json` already reaches a second repository; scoping it to
  `adam26davidson/panelator` makes true what the stage prompts already say of
  the token's reach. Only the scheduler's own client holds an unscoped token.
- **Readiness, reported once per change.** The lane is used only when the
  private repository exists, is private, has Issues on, is reachable with a
  token minted for it, runs Actions and has minutes left. Each other state
  is reported to the maintainer once, with the outstanding step of the
  design's section 9.
- **The private `main` on demand.** One function sets the private `main` to
  the public head (or to a commit that contains it), and after each such push
  the scheduler disables every workflow but `ci.yml` and cancels the runs the
  push started.
- **Minutes counted.** The lane counts the Actions minutes every private run
  uses, warns at 80% of the month's allowance, and turns a refused job into a
  funds request.

### What one fix uses

Measured on 2026-12-27 from fourteen completed `ci.yml` runs of the public
repository (the same workflow the private repository runs), by the job times
the Actions API returns, each job rounded up to a whole minute as GitHub bills
a private repository's job (every `ci.yml` job runs on `ubuntu-24.04`, at the
Linux rate of one billed minute per minute):

| Run | Jobs that ran | Billed minutes |
|---|---|---|
| a spec pull request (documentation only: `changes`, `docs`, `test`) | 3 | 3 |
| an implementation pull request (all nine jobs) | 9 | 41 to 45 |
| a push of `main` (all nine jobs, if not cancelled) | 9 | 46 to 51 |

In the same day's public history a spec pull request ran its check four or
five times before it merged, and an implementation pull request four to six
times. One private fix is then about 5 × 3 = 15 minutes for its spec, 4 to 6 ×
45 = 180 to 270 minutes for its implementation, and two pushes of the private
`main` (one when the fix starts, one when `main` moves), each cancelled within
one tick of 45 seconds, so that only the first job or two start: at most 18
minutes. The total is about 215 to 305 minutes, and this spec takes 300 as the
figure for one fix.

GitHub includes 2,000 Actions minutes a month for private repositories on
the Free plan (3,000 on Pro), shared by every private repository of the
account. The App cannot read the account's plan or its billing, so the
allowance is a setting, `private_lane.actions_minutes`, 2,000 by default. At
300 minutes a fix the Free allowance holds about six fixes a month. The 38
draft advisories open when the design was written can hold more exploitable
ones than that.

**When the minutes run out** *(author's call, as the design asks this spec to
say)*: the lane cannot test. GitHub refuses to start a job, the lane sees the
refusal (AC-10) and goes to state `minutes`, and the maintainer is told at
once by a **funds request** (spec 030 AC-6, sent as the scheduler's own funds
notice is in spec 022 AC-7): `$25` a month as an Actions budget, which at
GitHub's per-minute price for a Linux runner (about $0.008 when this was
written) buys about ten more fixes. A funds request is the answer, not a wait
for the month to end, because a critical fix's target is 24 hours (design
section 8) and the price of a fix is a few dollars. The scheduler cannot set a
GitHub budget itself, so spending the funds is the maintainer's action, as
spec 030 says of every funds answer. It is asked at most once per time the
minutes run out, never per finding. The lane finds out by itself when jobs
start again (AC-10).

## 2. Out of scope

- Filing a private issue, running any stage in the private lane, the ledger
  of advisories and its states, the priority of private work, the reservation
  of numbers for both lanes, and what a private stage is told: the sibling
  `private-fix-chain`. This spec starts no chain.
- Pushing anything to the public repository and landing a fix: the sibling
  `private-fix-landing`.
- Which of the chain's records a private chain keeps under the lane's records
  root and which it shares with the public lane (the quota and the number
  reservation are shared, ADR 0051): `private-fix-chain`. This spec declares
  the root and classifies it, and writes nothing in it.
- Creating the private repository and adding it to the installation: the
  maintainer's one-time setup of the design's section 9. This spec reports
  which step is outstanding; it asks for nothing else.
- Any change to `ci.yml` or to the other workflows of `.github/`: the private
  repository runs the same files, and the lane disables the others there by
  the API.
- The scope question of ADR 0030 for a repository outside the two expected
  ones: as today.

## 3. Acceptance criteria

- AC-1. **The setting.** Given `agents/scheduler.yaml` with a block
  `private_lane: { repo, actions_minutes, usd_per_minute, funds_request_usd }`,
  when `loadConfig` reads it, then `cfg.private_lane` holds those values, with
  `actions_minutes` 2000, `usd_per_minute` 0.008 and `funds_request_usd` 25
  when absent; `loadConfig` throws when `repo` is not `owner/name`, when its
  owner is not `maintainer`, or when it equals `repo` (case-insensitively).
  Given no block, `cfg.private_lane` is undefined and there is no private
  lane: nothing of AC-6 to AC-11 happens, no request names a private
  repository, no file under `lanes/` is written, only `token.json` is minted
  (scoped as AC-4 says), and the scope check expects `repo` alone, as today. The committed `agents/scheduler.yaml` sets
  `private_lane: { repo: adam26davidson/panelator-security }` and nothing
  else in the block, with a comment naming this spec.
- AC-2. **The lanes.** `statePaths(root)` gains the keys `privateLaneToken`
  (`lanes/private/token.json`), `privateLaneState` (`lanes/private/lane.json`),
  `privateLaneMinutes` (`lanes/private/actions-minutes.jsonl`),
  `privateLaneClone` (`lanes/private/repo`), `privateLaneWorktrees`
  (`lanes/private/worktrees`) and `privateLaneRecords`
  (`lanes/private/state`). Given a config, `lanes(cfg, paths, repoDir)` in
  `tools/scheduler/src/lanes/lane.ts` returns the public lane `{ name:
  "public", repo: cfg.repo, repoDir, worktrees: paths.worktrees, records:
  paths, tokenFile: paths.token }` and, when `private_lane` is set, the
  private lane `{ name: "private", repo: cfg.private_lane.repo, repoDir:
  paths.privateLaneClone, worktrees: paths.privateLaneWorktrees, records:
  statePaths(paths.privateLaneRecords), tokenFile: paths.privateLaneToken }`.
  `ensureLaneClone(lane, publicRepoDir)` creates the private clone with `git
  init` when it is missing, with the remote `origin` set to
  `https://github.com/<private repo>.git` and the remote `public` set to the
  scheduler's own clone's path, and throws, changing nothing, when an existing
  clone's `origin` is any other URL. `ensureWorktree` of
  `tools/scheduler/src/runner/worktree.ts` takes the private lane's `repoDir`
  and `worktrees` unchanged. Nothing in this spec writes under
  `privateLaneRecords` or creates a worktree of the private lane.
- AC-3. **The lane's stores are classified.** `tools/recovery/stores.yaml`
  assigns each new key of AC-2 to a dataset, and `tools/recovery/catalog.yaml`
  gives each a `match` line under the root `scheduler-state` (never the root
  `git-checkout`, although the clone holds a `.git` directory):
  - `privateLaneToken` to the existing `scheduler-app-token` (privacy
    `secret`, excluded, `secret-reissue`: the token is short-lived and minted
    again from the App key);
  - `privateLaneState` to the existing `scheduler-work-state` (privacy
    `internal`, protected as that dataset is): the lane's state, the last
    state reported, the last check and the pending push of AC-9, which name
    no finding. That dataset's snapshot is `writer-checkpoint`, so
    `CHECKPOINT_PATHS` of `tools/scheduler/src/recovery/checkpoint.ts` gains
    the element `lanes/private/lane.json` *(agent's call, answering the plan
    stage)*: spec 457 AC-1 has that list equal, as a set, the
    `scheduler-state` match paths of the `writer-checkpoint` datasets, and
    `tools/recovery/test/checkpoint-paths.test.ts` fails until it follows, so
    the lane's state is copied by the scheduler's checkpoint export as the
    rest of its work state is. No other new key is a checkpoint path:
    `scheduler-spend` is copied by `file-copy`, and the token and the three
    new datasets are excluded;
  - `privateLaneMinutes` to the existing `scheduler-spend` (privacy
    `internal`, protected as that dataset is): run ids, workflow paths,
    months and minutes;
  - `privateLaneClone` to a new dataset `scheduler-private-lane-clone`: owner
    `scheduler`, `source_of_truth: github`, privacy `private`, treatment
    `exclude`, exclusion `rebuildable`, reason: it is fetched again from the
    private repository and the scheduler's own clone, and a copy elsewhere
    would carry unlanded security fixes outside the places the
    security-fix-paths design's section 2 counts as private;
  - `privateLaneWorktrees` to a new dataset `scheduler-private-lane-worktrees`:
    owner `scheduler`, `source_of_truth: local`, privacy `private`, treatment
    `exclude`, exclusion `disposable`, reason: working copies of the private
    lane's branches, whose work is pushed to the private repository, and a
    copy elsewhere would carry it outside the private places;
  - `privateLaneRecords` to a new dataset `scheduler-private-lane-records`:
    owner `scheduler`, `source_of_truth: github`, privacy `private`, treatment
    `exclude`, exclusion `rebuildable`, reason: the private chain's records
    are rebuilt from the private repository's issues and pull requests, and a
    copy would carry a finding's text outside the private places. The sibling
    `private-fix-chain`, which writes there, may reclassify it in its own
    spec with its reasons.
  No value is `undecided`, and the suite's store checks (spec 448) pass with
  the new keys. **The runbook follows the catalog** *(agent's call, answering
  the plan stage)*: the committed `tools/recovery/runbook.txt` is the render
  of `renderRunbook` over the catalog (spec 483 AC-8), and its section "WHAT
  YOU HAVE AFTER A RECOVERY, WITH NO RECOVERY POINT" lists every dataset by
  its coverage class, so the implementation regenerates the file from the
  changed catalog and commits it: `scheduler-private-lane-clone` and
  `scheduler-private-lane-records` (exclusion `rebuildable`) join the list of
  class `rebuilt`, and `scheduler-private-lane-worktrees` (exclusion
  `disposable`) the list of class `disposable`. The file is never edited by
  hand, and `tools/recovery/test/runbook-files.test.ts`, which compares it
  with the render, needs no change; it passes once the file is regenerated.
  The other datasets of AC-3 already exist, so no other list of the runbook
  changes, and `tools/recovery/activation.txt`, rendered from the custody
  register and not from the catalog, does not change.
- AC-4. Amended by [558-private-fix-chain](../558-private-fix-chain/spec.md) AC-15: while the lane is `actions-off` and a private fix holds it, the lane's token file is kept. **One repository per token.** `AppClient.installationToken(repo?)`
  mints, when given `owner/name`, a token whose request to
  `POST /app/installations/{id}/access_tokens` carries `repositories:
  ["<name>"]` (octokit's `repositoryNames`). `refreshTokenFile` writes
  `token.json` minted for `cfg.repo`'s name, whether or not the private lane is
  set; the scheduler's own installation client is unchanged and unscoped, and
  no token minted without `repositories` is written to any file. While the
  private lane is `ready` (AC-6), `refreshLaneToken` writes
  `privateLaneToken` minted for the private repository's name, on the same
  50-minute timer and the same tick-time margin refresh as `token.json`; in
  every other state, and when `private_lane` is unset, that file is deleted
  (the one push of AC-9 from `actions-off` writes it for its own length).
  `stageEnv` takes the lane's token file and sets `PANELATOR_TOKEN_FILE` to
  it; `tools/scheduler/bin/gh` and `tools/scheduler/bin/git-credential-panelator.ts`
  read the file `PANELATOR_TOKEN_FILE` names, and `$PANELATOR_STATE_DIR/token.json`
  only when it is unset, and the shim still fails closed when the file holds
  no token. A test runs one stage of each lane through the runner with a fake
  adapter and a mocked GitHub that records each mint's body, runs the shim
  (with a fake `gh` that prints `GH_TOKEN`) and the credential helper in each
  stage's environment, and asserts that the public stage sees only the token
  minted for `panelator`, the private stage only the token minted for
  `panelator-security`, and that neither stage's environment names the other
  lane's token file.
- AC-5. **The installation's scope.** `checkInstallationScope` takes the
  expected repositories: `[repo]`, or `[repo, private_lane.repo]` when the
  setting is set. It returns `ok` when there is exactly one installation, its
  `id` is `app.installation_id`, its `repository_selection` is `selected`, the
  list holds `repo`, and every listed repository is expected; the private
  repository's absence is no scope failure, since AC-6 reports it. A failure
  names each repository that is not expected, and `found` is the whole sorted
  list as today, so a decision recorded under spec 281 compares as before.
  `SCOPE_FIX` becomes a function of the expected repositories and reads
  "open the App's installation settings and set Only select repositories to
  adam26davidson/panelator and adam26davidson/panelator-security" when both
  are expected (the one name alone otherwise). The `github-app-key` entry of
  `agents/credentials.yaml` replaces its line "installed on
  adam26davidson/panelator only (repository_selection: selected)" with
  "installed on adam26davidson/panelator and adam26davidson/panelator-security
  only (repository_selection: selected); each token a stage run gets reaches
  one of them", and `agents/standing/credential-check.md` quotes the new line
  as the baseline. **The reply to a narrowed answer** *(agent's call,
  answering the plan stage)*: when the maintainer answers a scope question
  "narrowed" (spec 281 AC-5) and the scope check run then returns `ok`,
  `TelegramAnswers.handle` in `tools/scheduler/src/telegram/answers.ts`
  replies `The installation reaches <repo> only.` when `private_lane` is
  unset, as today, and, when it is set, `The installation reaches no
  repository but <repo> and <private_lane.repo>.` That sentence is true both
  when the installation lists the two repositories and when it lists the
  public one alone, which are the two lists AC-5 finds `ok`, so the reply
  never tells the maintainer that the App reaches the public repository only
  while it may reach the private one too; `ScopeResult` keeps its shape. The
  other replies of spec 281 AC-5 are unchanged. **Every judgement knows the
  expected repositories** *(agent's call, answering the plan stage)*:
  `JudgeDeps` of `tools/scheduler/src/contacts/scope-decision.ts` gains
  `expected?: string[]`, `[repo]` when absent (so the existing callers in
  the tests type-check unchanged), and `questionText` and
  `formatScopeAuthLine` take the list, `[repo]` when absent,
  so that the scope question tells the maintainer to narrow the installation
  to the expected repositories (`SCOPE_FIX` of the list) and never to remove
  the private repository. Each caller passes the list it gave
  `checkInstallationScope`: the start-up judgement and the `--check-auth`
  line in `tools/scheduler/bin/scheduler.ts`, the recheck after an answer in
  `tools/scheduler/src/telegram/answers.ts`, and the credential-check
  pre-run's `judgeScope` in `tools/scheduler/src/standing/run.ts`, which today
  passes `repo: d.cfg.repo` alone and builds the expected list from `d.cfg`
  as the others do, so a scope change first found by the daily credential
  check asks the same question as one found at start-up. With one expected
  repository every text is as today: the question's first line `contact-scope:
  the App installation reaches more than <repo>` and the line `installation
  scope ok (<repo> only)`. With two, the first line reads `contact-scope: the
  App installation reaches more than <repo> and <private_lane.repo>` and the
  `ok` line `installation scope ok (no repository but <repo> and
  <private_lane.repo>)`. Tests: with the lane set, the two repositories pass, the
  public one alone passes, and a third fails naming it; with the lane unset,
  the private repository listed fails naming it; the catalogue line names
  exactly the repositories of the committed `agents/scheduler.yaml`; in
  `tools/scheduler/test/scope-decision.test.ts`, a narrowed answer whose
  recheck is `ok` gets `The installation reaches o/r only.` with the lane
  unset, as its existing case asserts, and `The installation reaches no
  repository but o/r and o/r-private.` (the test's names) with the lane set;
  with the lane set, the question's first line and its fix name both
  repositories and `formatScopeAuthLine` of `ok` gives the two-repository
  line, while the existing cases with one expected repository stay as they
  are; and a test under tools/scheduler/test/ runs the credential check
  through `runStandingAgent` with the lane set and a failed scope, and
  asserts that the question it sends names both repositories in its fix.
- AC-6. **Readiness.** `checkLane(ctx)` asks, with the scheduler's own client,
  `GET /repos/<private repo>` and, when that succeeds, mints a token for the
  private repository, and sets the lane's state in `privateLaneState`:
  - `missing` on a `404` (outstanding: steps 1 and 3 of the design's section
    9, since the App cannot tell a repository that does not exist from one
    not added to the installation);
  - `public` when the response's `private` is not `true` (outstanding: step
    1's visibility **Private**);
  - `issues-off` when `has_issues` is `false` (outstanding: step 2);
  - `unreachable` on a `403`, or when the mint for the repository is refused
    (outstanding: step 3);
  - `actions-off` and `minutes` as AC-9 and AC-10 set them, kept until those
    criteria clear them;
  - `ready` otherwise.
  A network error or a `5xx` leaves the state as it was and the check runs
  again at the next tick. The check runs at service start, before every push
  of AC-8, and at the first tick 24 hours or more after the last check;
  `lane.json` holds the state and the time of the check.
- AC-7. **Reported once per change.** Given a check whose state differs from
  the last state reported, the scheduler sends one notification (gate `infra`,
  label `private-lane-<state>`) naming the private repository and the state in
  words; for a state other than `ready` and `minutes` the text quotes, with
  their numbers, the outstanding steps of the design's section 9 named in
  AC-6; for `ready` it says the lane is ready. Before sending it clears the
  earlier `private-lane-` notices (spec 102 AC-6, by label prefix), so that a
  return to a state is sent at once, and it records the state reported in
  `lane.json`, so that a restart sends nothing again. A check that ends in the
  state last reported sends nothing. A test drives the states `missing`,
  `missing`, `public`, `ready`, `ready` through a mocked client and asserts
  three notices, the first with steps 1 and 3, the second with step 1.
- AC-8. **The private `main`, on demand, never to a public repository.**
  `pushMain(ctx, commit?)` sets the private repository's `main` to `commit`,
  by default the public head (the scheduler's clone's `origin/main` after the
  tick's fetch). It refuses, starting no git process, unless `commit` is the
  public head or has it as an ancestor, and unless a fresh `GET /repos/<private
  repo>` of AC-6 finds the repository existing, private, with Issues on and
  reachable. Then it fetches `commit` from the remote `public` into the lane's
  clone and runs `git push --force-with-lease=main:<the private main last
  read, or empty when there is none> origin <commit>:refs/heads/main` with
  the credential environment of `stageEnv` and `PANELATOR_TOKEN_FILE` set to
  the lane's token file. It pushes no other ref, and nothing else in the
  scheduler pushes to the private repository. A test with a mocked client
  whose repository reads `private: false` asserts that no git process starts,
  that the lane's token file is gone and that the state reported is `public`.
  `pushMain` is called by the siblings; this spec calls it from nothing but the daily check of a lane in `actions-off` (AC-9).
- AC-9. Amended by [558-private-fix-chain](../558-private-fix-chain/spec.md) AC-15: while a private fix holds the lane, the recovery from `actions-off` pushes only when the private `main` is the last pushed commit, and a later `pull_request` run of `ci.yml` also returns the lane to `ready`. **Workflows and the runs a push of `main` starts.** After each push of
  AC-8, `lane.json` records the pushed commit and the time. At each tick until
  ten minutes after the push, the scheduler, with its own client: lists the
  private repository's workflows (`GET /repos/<private repo>/actions/workflows`),
  disables (`PUT .../actions/workflows/{id}/disable`) each one whose `path` is
  not `.github/workflows/ci.yml` and whose `state` is `active`, and enables
  `ci.yml` when its `state` is not `active`; then lists the runs with event
  `push`, branch `main` and the pushed commit as `head_sha`
  (`GET /repos/<private repo>/actions/runs`) and cancels
  (`POST .../actions/runs/{id}/cancel`) each one not completed, of any
  workflow. A run of a pull request is never cancelled. When ten minutes pass
  and no `ci.yml` run of the pushed commit was listed, the state becomes
  `actions-off` (outstanding: step 2); a later push whose `ci.yml` run is
  listed returns it to `ready`. Without a way to ask for a push, the maintainer would be stuck, so at each
  daily check of a lane in `actions-off` (and only then) the scheduler, using
  only the permissions the App holds (no `administration` permission is
  needed or asked for), first lists and fixes the workflows as above and then,
  when the public head differs from the private `main`, runs `pushMain` of AC-8
  for the public head. For that one push it mints the lane token for the
  private repository's name, writes it to the lane's token file and deletes it
  again when the push and the ten-minute listing of this criterion have ended.
  When the push's `ci.yml` run is listed the state returns to `ready`; when
  it is not, the state stays `actions-off`. A push of an unchanged ref starts
  no run, so when the public head equals the private `main` the check pushes
  nothing and the state stays until the public `main` moves, which on this
  repository is a matter of days at most. The maintainer who turns
  Actions on therefore needs no edit of `lane.json` and no new permission. A
  test with a mocked client drives `actions-off`, a differing public head, a
  run listed after the push, and asserts `ready`, that one push was made, and
  that the token file is gone afterwards; a second case with equal heads
  asserts that no git process starts and the state stays `actions-off`.
  The workflow listing and disabling also run
  at each daily check of AC-6 once the private `main` exists.
- AC-10. **Minutes counted, and a refusal is a funds request.** At each daily
  check, and after the ten minutes of AC-9, the scheduler lists the private
  repository's completed runs not yet in `privateLaneMinutes`, reads each
  one's jobs (`GET /repos/<private repo>/actions/runs/{id}/jobs`), and appends
  one line per run: its id, workflow path, event, the UTC month of its
  completion, and its minutes, the sum over its jobs of the job's time from
  `started_at` to `completed_at` rounded up to a whole minute. When a UTC
  month's sum first reaches 80% of `actions_minutes`, one notification
  (gate `infra`, label `private-lane-minutes-80`) gives the sum and the
  allowance. A run with a job that ended `failure` with no step and no runner
  name is a job GitHub refused to start: the state becomes `minutes`, and the
  notice of AC-7 for it is a funds request, a notification whose `contact` is
  `{ kind: "funds", request: { type: "funds", amount_usd: funds_request_usd,
  purpose, charter_goal } }`, whose purpose says the private repository's
  Actions minutes are used up and the private lane cannot test, gives the
  month's counted minutes, the allowance and the price per minute of
  `usd_per_minute`, and gives the step to set an Actions budget of that amount
  in the account's billing settings, and whose `charter_goal` quotes the
  charter's sentence on a "secure production-grade product". While the state
  is `minutes`, each daily check asks GitHub to re-run the refused run's
  failed jobs (`POST .../actions/runs/{id}/rerun-failed-jobs`); when a job of
  that re-run starts (it has a step or a runner name), the state becomes
  `ready`. Tests with mocked job lists: the rounding (a job of 61 seconds is
  two minutes), the 80% notice sent once a month, the refusal turning into one
  funds notice, and the re-run that starts clearing it.
- AC-11. **The lane starts no chain.** Given the lane `ready`, when ticks run,
  then the requests the scheduler makes to the private repository are only
  those of AC-6 to AC-10: no issue, pull request, comment, label or branch is
  created there, no stage runs in the private lane, and no worktree is created
  under `privateLaneWorktrees`. `laneReady(ctx)` returns whether the private
  lane's state is `ready`, for the siblings. A test with a mocked client asserts
  the set of request paths of a day's ticks.

## 4. Interfaces and files

Files the implementation changes or adds (the sensitive paths among them are
under tools/scheduler/, tools/recovery/ and agents/):

- `tools/scheduler/src/lanes/` (new): `tools/scheduler/src/lanes/lane.ts` with `lanes`, `ensureLaneClone`,
  `checkLane`, `laneReady`, `pushMain`, the after-push step of AC-9 and the
  minutes count of AC-10, in as many files as the plan chooses.
- `tools/scheduler/src/config.ts`: the `private_lane` block (AC-1).
- `tools/scheduler/src/state/paths.ts`: the six keys of AC-2.
- `tools/scheduler/src/github/auth.ts`: `installationToken(repo?)`,
  `refreshTokenFile` scoped to `repo`, `refreshLaneToken` (AC-4).
- `tools/scheduler/src/github/client.ts` and `tools/scheduler/src/github/types.ts`:
  the repository, workflow, run, job, cancel and re-run calls of AC-6 to
  AC-10.
- `tools/scheduler/src/runner/credentials.ts` and `tools/scheduler/src/runner/run.ts`:
  `stageEnv`'s token file and `PANELATOR_TOKEN_FILE` (AC-4).
- `tools/scheduler/bin/gh` and `tools/scheduler/bin/git-credential-panelator.ts`:
  reading `PANELATOR_TOKEN_FILE` (AC-4).
- `tools/scheduler/bin/scheduler.ts`: the scoped mint, the scope check's
  expected repositories, the lane's start-up check (AC-4, AC-5, AC-6).
- `tools/scheduler/src/service/loop.ts` and `tools/scheduler/src/service/tick-steps.ts`:
  the lane's tick step (AC-6, AC-9, AC-10) and the tick-time refresh of both
  token files (AC-4).
- `tools/scheduler/src/contacts/scope.ts` and `tools/scheduler/src/contacts/scope-decision.ts`:
  the expected repositories, `SCOPE_FIX`, `JudgeDeps.expected`,
  `questionText` and `formatScopeAuthLine` (AC-5).
- `tools/scheduler/src/standing/run.ts`: the credential-check pre-run passes
  the expected repositories to `judgeScope` (AC-5).
- `tools/scheduler/src/telegram/answers.ts`: the reply to a narrowed answer
  whose recheck is `ok`, naming both repositories when the lane is set
  (AC-5).
- `tools/scheduler/src/recovery/checkpoint.ts`: `CHECKPOINT_PATHS` gains
  `lanes/private/lane.json` (AC-3).
- `agents/scheduler.yaml`: the `private_lane` block (AC-1).
- `agents/credentials.yaml`: the `github-app-key` installation line (AC-5).
- `agents/standing/credential-check.md`: the quoted baseline line (AC-5).
- `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml`: the
  classification of AC-3.
- `tools/recovery/runbook.txt`: regenerated from the changed catalog, its
  `rebuilt` and `disposable` coverage lists gaining the three new datasets
  (AC-3).
- `tools/scheduler/test/`: the tests of AC-1 to AC-11 and their helpers
  (the mocked GitHub's `access_tokens` handler in
  `tools/scheduler/test/helpers/mock-github.ts` records the request body).
  Tests that hold an assertion this spec makes false or that gain one:
  `tools/scheduler/test/contacts.test.ts` (its catalogue-line assertion, AC-5,
  and its "bin/gh is byte-identical to HEAD's" assertion, which AC-4 makes
  false by changing `tools/scheduler/bin/gh`: the test is removed, and the
  shim's behaviour is asserted in `tools/scheduler/test/token.test.ts`),
  `tools/scheduler/test/scope-decision.test.ts` (it gains AC-5's scope
  cases, the narrowed reply, the question's first line and fix and the
  `--check-auth` line with the lane set; its cases asserting
  `The installation reaches o/r only.`, `contact-scope: the App installation
  reaches more than o/r` and `installation scope ok (o/r only)` stay as they
  are, with one expected repository), `tools/scheduler/test/auth.test.ts` (the mint's
  `repositories`, AC-4), `tools/scheduler/test/token.test.ts` (the shim and
  helper reading `PANELATOR_TOKEN_FILE`, AC-4) and
  `tools/scheduler/test/config.test.ts` (the committed block, AC-1).
- `tools/recovery/test/catalog.test.ts`: its table of keys and datasets
  gains the six keys of AC-3. tools/recovery/test/checkpoint-paths.test.ts
  compares `CHECKPOINT_PATHS` with the catalog and needs no change; it passes
  once both name `lanes/private/lane.json` (AC-3), and
  tools/scheduler/test/recovery-checkpoint.test.ts reads the list from the
  constant and needs no change either. The store checks of
  tools/recovery/test/governance.test.ts compare the register with
  `statePaths` and need no change; they pass once the register names the
  keys. tools/recovery/test/runbook-files.test.ts compares the committed
  `tools/recovery/runbook.txt` with its render and needs no change; it
  passes once the file is regenerated (AC-3).

The test of spec 099 AC-11 that reads the catalogue line, and the
byte-identical test of spec 099 AC-10, are the ones in
`tools/scheduler/test/contacts.test.ts` named above; the search for `spec 099`,
`AC-10` and `AC-11` in the tests found no other assertion this spec makes false.
The search for the narrowed reply's text (`installation reaches`) found only
the case of `tools/scheduler/test/scope-decision.test.ts` named above; the
searches for `reaches more than`, `scope ok (` and `judgeScope` found the
cases of that file named above and the call in
tools/scheduler/test/credentials.test.ts, which passes no `expected` and
needs no change; the search for `CHECKPOINT_PATHS` found only the two
checkpoint tests named above; and the search for `runbook.txt` found
tools/recovery/test/runbook-files.test.ts and
tools/recovery/test/runbook-inactive.test.ts, which needs no change: it
forbids naming the file under tools/scheduler/src, tools/scheduler/bin and
agents, and no file this spec has the implementation change there names
it.

Interfaces:

- `cfg.private_lane?: { repo: string; actions_minutes: number; usd_per_minute: number; funds_request_usd: number }`.
- `interface Lane { name: "public" | "private"; repo: string; repoDir: string; worktrees: string; records: StatePaths; tokenFile: string }`.
- `type LaneState = "ready" | "missing" | "public" | "issues-off" | "unreachable" | "actions-off" | "minutes"`.
- `checkInstallationScope(ctx: { app; installationId; repo; expected?: string[] })`, `expected` defaulting to `[repo]`.
- Environment: `PANELATOR_TOKEN_FILE`, set by `stageEnv` for every stage run.
- Notification labels: `private-lane-<state>` and `private-lane-minutes-80`,
  gate `infra`.

## 5. Verification

- `pnpm test` runs the tests named in section 4, so CI's required `test`
  check carries every criterion: AC-1 in `tools/scheduler/test/config.test.ts`;
  AC-2 and AC-4 to AC-11 in the tests the plan adds under
  `tools/scheduler/test/` and those it changes; AC-3 in
  `tools/recovery/test/catalog.test.ts`, the store checks of
  `tools/recovery/test/governance.test.ts`, the checkpoint-list check of
  `tools/recovery/test/checkpoint-paths.test.ts` and the runbook check of
  `tools/recovery/test/runbook-files.test.ts`.
- The review checks by reading: the committed `agents/scheduler.yaml` has the
  `private_lane` block with `repo: adam26davidson/panelator-security` alone
  (AC-1); `agents/credentials.yaml` and `agents/standing/credential-check.md`
  carry the new line of AC-5 and no longer the old one; the catalog and
  register give each key of AC-3 the dataset and classification AC-3 names
  and no value `undecided`; no code of the diff creates an issue, a pull
  request or a branch in the private repository, or pushes any ref there but
  `main` from `pushMain` (AC-8, AC-11); and the diff changes no file under
  `.github/`.
- The implement stage reports in the pull request's description the output of
  the AC-4 test run once on `main` before the change, where it fails because
  `token.json` is minted without `repositories`. The review takes it as a
  claim; the test itself is the evidence.

## 6. Open decisions

None.
