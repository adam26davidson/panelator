# 558. An exploitable or doubtful security finding is specified, built, reviewed and tested by the chain in the private lane, ahead of ordinary work

Status: written 2026-12-27 for issue #1684 from
[docs/designs/security-fix-paths.md](../../docs/designs/security-fix-paths.md)
section 6. Specs derived from that design need no maintainer approval
(delivery-system design section 11). Amends
[016-fair-slot-scheduling](../016-fair-slot-scheduling/spec.md) AC-1 and AC-3,
[370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-2 and
[439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md)
AC-6 (all through AC-6 here: a ready private stage takes a free running slot
first), and
[552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md)
AC-8 (through AC-2 here: the ledger rows this spec writes) and AC-11 (through
AC-13 here: the daily notice's entries), each marked in this spec's PR, and
[550-private-security-repository-lane](../550-private-security-repository-lane/spec.md)
AC-4 and AC-9 (through AC-15 here: the token file kept, and the recovery from
`actions-off`, while a fix holds the lane), marked in the PR that answered the plan stage's questions. Specs
016, 370, 439, 550 and 552 are built (issues #17, #965, #1774, #1683 and
#1682 are closed); the marks are plain and this spec's build carries out the
amendments.
Class: tooling. Domain: backend (sensitive paths: section 4).
Parent: docs/designs/security-fix-paths.md
Derives from: [security-fix-paths design](../../docs/designs/security-fix-paths.md)
sections 2 (public and private places; no work per finding by the maintainer),
3 (the ledger's states) and 6 (the private fix chain);
[ADR 0051](../../docs/decisions/0051-private-repository-lane-for-exploitable-findings.md)
(a lane of the one chain, sharing quota and number reservation; one fix at a
time); [ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the number reservation);
[550-private-security-repository-lane](../550-private-security-repository-lane/spec.md)
(the lane, `laneReady`, `pushMain`, the lane's records root and token);
[552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md)
AC-7 (the `waiting` rows and their proposed fixes) and AC-10 (findings queued
as security findings); [549-security-advisory-ledger-and-daily-notice](../549-security-advisory-ledger-and-daily-notice/spec.md)
AC-1 and AC-6 (the ledger and the notice); [014-filer-batch-integrity](../014-filer-batch-integrity/spec.md)
AC-9 (a confidential record is only ever a draft advisory or a discard); the
maintainer's answer recorded in the design's section 2 ("including the
security review", maintainer answer, question #8005139165).

## 1. Goal

Spec 550 built a private lane that starts no chain. This spec runs the chain
in it: the scheduler takes one `waiting` advisory at a time, files a private
issue for it in `adam26davidson/panelator-security`, and drives the existing
chain on that issue there, with the existing stages, gates, reviews and
bounds, until the implementation's pull request is approved with a passed
`test` check. It merges nothing of that pull request: landing the fix on the
public repository is the sibling `private-fix-landing`.

The parts:

- **Intake** (AC-1, AC-2): the most severe, oldest `waiting` advisory becomes
  a private issue, claimed at once; the ledger row becomes `private`.
- **One lane, the same chain** (AC-3 to AC-5): the driver is handed the
  private lane (its repository, clone, worktrees, client, token and records)
  instead of the public one; which records are the lane's own and which are
  shared is fixed here, as spec 550 left it to this spec.
- **Ahead of ordinary work** (AC-6): a ready private stage takes the next free
  running slot before any public issue's launch.
- **Every private pull request gets the security review** (AC-7).
- **What a private stage writes** (AC-8, AC-9): the prompt says the finding is
  confidential and that what it commits becomes public at the landing; a gate
  refuses committed text that names the fix's private issue or pull request
  numbers.
- **Numbers held for both lanes** (AC-10).
- **Findings, questions and notices stay private** (AC-11, AC-12), and every
  place the scheduler writes outside its host is listed with what a private
  fix's text can reach there (section 4.1).
- **The end of a private chain short of the landing** (AC-14): approved and
  waiting for the landing, given up, or found to need no change.
- **The lane's recovery keeps a held fix** (AC-15): spec 550's recovery from
  `actions-off` drops nothing merged for a fix that still holds the lane.

### Decisions this spec makes *(agent's call)*

- **The intake claims the issue itself.** The private lane has no shortlist:
  the one private issue is the lane's only work, so the intake writes its
  claim as the shortlist would, and nothing else of the public tick (the
  shortlist, the children scan, the filer, the standing agents, the console
  push, the merge watch) runs on the private lane.
- **A private fix is one spec.** A split files planned children as issues,
  which in the private lane would be several fixes at once and so break the
  rule of one fix at a time (design section 6). The private stages are told
  so, and a split result in the private lane is a failed stage attempt (AC-8).
- **No hardware run in private.** Spec 550 AC-9 disables every workflow of
  the private repository but `ci.yml`, and the test rig serves the public
  repository's workflows only. A private chain neither requests nor waits for
  a HIL run; its prompts say no HIL evidence exists, and a firmware fix is
  first tested on the rig by the public `main`'s HIL runs once it has landed.
- **The private `main`'s checks are the public head's.** Spec 550 AC-9 cancels
  the runs a push of the private `main` starts, so the private `main` has no
  completed `test` result of its own. Where the chain reads `main`'s checks
  (to compare a pull request's failure with `main`'s, or to wait for a
  failing `main`), the private lane reads the checks of the public commit the
  private `main` was last set to, from the public repository, and never asks
  for a re-run on the private `main`.
- **An abandoned fix waits for the maintainer.** Its row goes back to
  `waiting`, as the design says, but the intake does not take it again by
  itself, since the chain's own bounds have just failed on it. The maintainer
  retries it as an abandoned public issue is retried: by removing the
  `abandoned` label from the private issue, which stays open (AC-14).

## 2. Out of scope

- Pushing anything to the public repository, merging the implementation's
  pull request, bringing the private `main` up to a newer public `main`,
  releasing a reservation after a landing, and the rows `landing` and
  `merged` of a landed fix: the sibling `private-fix-landing`.
- Targets, lateness and ending or publishing an advisory: the sibling
  `security-fix-targets-and-advisory-end`.
- The lane's readiness, tokens, minutes, `pushMain` and the workflows of the
  private repository: spec 550, used here unchanged.
- Any change to the security review's criteria or instructions, to
  `isSensitive`, to agents/sensitive-paths.txt, to the scope gate's rule that a
  sensitive path is listed in the spec, or to the public lane's choice of when
  the security review runs (AC-7).
- Any change to `ci.yml` or to another file under `.github/`.
- The hosted console's view of private work: it shows none (section 4.1).

## 3. Acceptance criteria

- AC-1. **Intake.** Given the private lane configured and `laneReady` true
  (spec 550 AC-11), no ledger row in state `private` or `landing`, and one or
  more current rows in state `waiting` that are *takeable* (a row is takeable
  unless its `reason` starts with `abandoned:`), when a tick runs, then
  `privateIntake` in `tools/scheduler/src/lanes/intake.ts` takes the takeable
  row first by severity (`critical`, `high`, `medium`, `low`) and then by
  `created_at`, oldest first, and, in this order:
  1. runs `pushMain` of spec 550 AC-8 for the public head, so that the private
     `main` is exactly the public `main` (an earlier abandoned fix's merged
     spec is dropped by it); when `pushMain` refuses, the tick stops here and
     the row stays `waiting`;
  2. looks among the private repository's open issues for one whose body holds
     the marker `<!-- panelator-security-private:<id> -->` and was opened by
     the App, and uses it when found (an earlier tick that failed after filing
     it); else files the private issue as the App, through a client bound to
     the private repository, with the title `Security fix: <advisory title>`
     and the labels `class:bug` and `validated`, creating either label in the
     private repository when it is missing. The body holds the marker; a line
     saying that this is a private fix of the advisory `<id>` and that the
     text below is confidential until the fix lands; the advisory's id, title,
     severity and affected paths; the finding of the row's `ref` from the
     triage log (its `what`, `where`, `evidence`, `noticed_how` and
     `suspected_cause`), or `none recorded` when there is none; and the row's
     `proposed_fix`. Every panelator marker in that text but the issue's own is
     neutralised as for any model-written text;
  3. writes the chain's claim for the private issue under the lane's records
     root (AC-3) and adds the claim label, as the shortlist does for a public
     issue;
  4. appends the ledger row of AC-2 with state `private`.
  Given no takeable row, a row in `private` or `landing`, the lane not
  configured or `laneReady` false, then the intake files nothing, claims
  nothing and pushes nothing. At most one private issue is claimed in a tick.
  The intake is not an issue of the shortlist and is not held by spec 370
  AC-1, which holds new claims of eligible public issues. A test with a mocked
  client and four `waiting` rows (`high` newer, `critical`, `high` older, a
  `critical` whose reason starts `abandoned:`) asserts that the `critical`
  without that reason is taken, that `pushMain` ran before the issue was
  filed, that a second tick files nothing while its row is `private`, and
  that a tick after an issue call that failed after the issue was created
  finds it by its marker and files no second one.
- AC-2. **The rows.** Every row this spec writes is a new ledger line
  (spec 549 AC-1) for the advisory's id, with its `ref`, `title`, `severity`,
  `paths`, `created_at` and `proposed_fix` kept, `at` from the clock and
  `by: "private-chain"`, and carries `private_issue`, the number of the
  private issue: state `private` at the intake and at a retry (AC-14), state
  `waiting` with `reason` `abandoned: <the chain's reason, cut to 200
  characters>` at an abandonment, and state `merged` with `reason`
  `no change: <ground>` when the no-change check confirms the private issue
  needs no change (AC-14). The ledger reader (`isAdvisoryRow`) accepts `by:
  "private-chain"` and `private_issue` a positive integer, and still skips a
  line whose `private_issue` has another type. No store is added, moved or
  reclassified: the rows stay in the ledger's dataset `scheduler-findings`,
  which already holds advisory titles and proposed fixes, and the new field
  is a number of the private repository.
- AC-3. **The lane's records and the shared ones.** `laneDriverDeps(deps,
  lane)` in `tools/scheduler/src/lanes/chain-deps.ts` returns, for the private
  lane, the `DriverDeps` of the public lane with: `cfg.repo` the private
  repository; `repoDir` the lane's clone and the worktrees under the lane's
  `worktrees` (spec 550 AC-2); `gh` a `GitHubClient` bound to the private
  repository and authenticated by the scheduler's own installation client;
  `fetchOrigin` fetching the lane's clone from `origin`; the stage
  environment's token file the lane's (spec 550 AC-4); and `paths` the
  lane's records, `statePaths(privateLaneRecords)`, for the keys `claims`,
  `runs`, `usage`, `patches`, `paused`, `blocked`, `escalations`,
  `questionsLog`, `events`, `eventsIndex`, `eventsBackfilled`, `mainChecks`
  and `log`, with the key `worktrees` set to the lane's worktrees directory
  itself (`privateLaneWorktrees`, spec 550 AC-2), never to the `worktrees`
  the records root would give, so that no worktree is created under the
  records root and no path of the recovery catalog moves; and the public lane's paths for every other key (the
  quota book, the parameters, the findings queue and triage, the advisory
  ledger, the notifier's and the Telegram channel's state, the host and the
  recovery hold among them). The quota book is shared, as ADR 0051 says: the
  in-flight key of a private stage is `private:<n>`, never `issue:<n>`, so it
  cannot be taken for a public issue's. The public lane's deps are unchanged.
  A test lists the keys of the returned `paths` that differ from the public
  lane's and asserts they are exactly the fourteen keys above, that `worktrees` is
  `privateLaneWorktrees` and that the other thirteen lie under
  `privateLaneRecords`.
- AC-4. **The same chain, against the private repository.** Given a claim
  under the lane's records root, when the scheduler drives it, then it runs
  `driveChain` of `tools/scheduler/src/chain/driver.ts` with the deps of AC-3:
  the same stages, gates, reviews, bounds, question check, no-change check,
  correction track and `test` check (from Actions in the private repository),
  and the spec's (and a design's) pull request merges into the private `main`
  under the chain's own merge conditions. The scheduler keys every chain in
  flight by lane and issue number, so that private issue 7 and public issue 7
  are two chains; the claims, paused and blocked records of the lane are
  listed with the public ones at every tick and at service start, and a
  private chain interrupted by a restart resumes as a public one does. The
  private chain's merge order and stacking (specs 439 and 486) are among the
  private lane's claims only. Every request a private chain makes to GitHub,
  other than token mints, is under `/repos/adam26davidson/panelator-security/`,
  or reads the public repository's checks of AC-5, or is one of the existing
  GraphQL operations of the `GitHubClient` (`POST /graphql`) bound to the
  private repository *(agent's call)*: the issue-list count, whose `owner` and
  `repo` variables are `adam26davidson` and `panelator-security`; the
  comment-edit history, whose node id the client has just read by a REST
  request under the private repository's path; and marking a draft pull
  request ready, whose node id is that of a pull request the lane's client
  read from the private repository. No other GraphQL operation is made by a
  private chain, and no client bound to the public repository is handed to
  it. The reservation coordinator of AC-10 is not the private chain: its
  reads of the public repository's open pull requests are made with the
  public lane's own client, independently of the private chain's, and write
  nothing. The build-space admission of
  `tools/scheduler/src/runner/build-space.ts` keys the builds it admits by
  lane and issue (`issue:<n>` and `private:<n>`, as the quota book's
  in-flight key of AC-3) *(agent's call)*, so that admitting or releasing
  private issue 7 never overwrites or releases the admission of public issue
  7, and its scan at a restart reads the claims of both lanes, so that a
  running build of either counts; the public lane's calls keep their form,
  the lane being an optional argument. A test drives a private issue with a
  fake adapter and a mocked GitHub from the spec stage to an approved
  implementation pull request, and asserts the request paths, the operation
  and the variables of every `POST /graphql` (a `repo` variable of
  `panelator-security`, or a node id the test's private repository returned),
  that the spec's pull request was merged in the private repository, and that
  no request wrote to `adam26davidson/panelator`. A build-space test admits
  public and private issue 7 together, asserts both are counted, releases the
  private one and asserts the public one still is, and asserts both are
  counted by a new admission after a restart with a build stage claimed in
  each lane.
- AC-5. **What the private lane does not do.** In the private lane the chain
  requests no HIL run and waits for none (its prompts carry the line `No
  hardware run exists in the private lane: leave on-rig checks unverified.`);
  its reading of `main`'s checks reads the checks of the public commit that
  `lane.json` records as last pushed to the private `main` (spec 550 AC-9),
  from the public repository with the scheduler's own client, and it asks for
  no re-run of a check on the private `main`. Nothing of the shortlist, the
  children scan, the findings filer, the standing agents, the console push or
  the merge watch reads the lane's records or runs against the private
  repository. Tests: a firmware private fix reaches its review with no HIL
  request; a failing pull request in the private lane is compared with the
  public head's checks, not the private `main`'s cancelled run.
- AC-6. Amends spec 016 AC-1 and AC-3, spec 370 AC-2 and spec 439 AC-6.
  **Ahead of ordinary work.** The private claim holds a slot against new
  claims as every claim does (spec 009). Given a free running slot and a
  private claim whose next stage may launch (not running, not postponed, not
  in an outage, not paused or blocked), when the tick grants running slots,
  then the private stage is started first: before an answered resume (spec
  016 AC-1, AC-3), a ready pipeline-stopping launch (spec 370 AC-2), the claim
  that holds the next merge (spec 439 AC-6), any other claim on disk and the
  shortlist. Within an asynchronous drive, a public chain reaching its next
  agent launch while the private stage waits for a slot yields to it, as an
  ordinary chain yields to a stopper under spec 370 AC-2. A running stage is
  not stopped for it. The standing agents' turn of spec 016 AC-4 and AC-5
  counts the private chain as a chain. Every quota rule applies to the private
  launch as to any other, the stopper's protected headroom of spec 370 AC-4
  and AC-5 included: only the order changes. Tests with `slots: 1`: a ready
  private stage and an answered paused public issue start the private stage
  first and the resume on the tick after it ends; a ready private stage and a
  ready stopper launch start the private stage first; a public stage running
  when the private claim becomes ready is not stopped.
- AC-7. **The security review on every private pull request.** Given a
  pull request of a private chain (spec, design or implementation), when its
  review runs, then the review step treats the diff as sensitive for the
  review pair: the ordinary review runs first and then the security review
  (`securityPass`), and both must approve before the chain goes on, whether
  or not `isSensitive` finds a sensitive path in the diff. This adds a case in
  which the security review runs and removes none (design section 6).
  `isSensitive`, the scope gate's rule that a sensitive path must be listed in
  the spec and the security review's criteria and instructions are
  unchanged, and for a public-lane claim the choice of the security review is
  exactly as before. Tests: a private implementation pull request that
  touches no sensitive path gets both reviews and does not proceed on the
  ordinary review's approval alone; the same diff in the public lane gets the
  ordinary review only, as today.
- AC-8. **What a private stage is told.** Every stage run of a private chain
  gets, as the first block of its prompt, the text of
  `agents/stages/private-lane.md`, which says, and takes precedence over the
  stage prompt where they differ:
  - this run works in the private repository `adam26davidson/panelator-security`
    on a confidential security finding, the advisory `<id>`; its token reaches
    that repository alone, and the stage prompt's paragraph on the reach of the
    App's token and the `ref/<repository>` branch do not apply;
  - everything it commits (the spec and its `## Children` bullet, an ADR,
    code, tests, fixtures and commit messages) becomes public in
    `adam26davidson/panelator` when the fix lands, so it describes the change
    to make and not how the flaw is attacked, and the attack's detail stays in
    the private issue;
  - committed text names the advisory's id where it would name the issue,
    and never an issue or pull request number of the private repository
    (`#<n>`, `issue #<n>`, `PR #<n>`), since after the landing such a number
    points at an unrelated public issue: a spec's status line reads `written
    <date> for advisory <id>` and its `## Children` bullet carries no
    `(issue #<n>)`;
  - a pull request body still starts `Refs #<n>` with the private issue's
    number, as the chain requires: it stays in the private repository;
  - the fix is one spec: the stage does not split it (no `README.md` split, no
    sub-design with planned children);
  - no hardware run exists in the private lane (AC-5).
  A spec or design result of a private chain that splits is a failed attempt
  of that stage with the reason `a private fix is one spec: write one spec`,
  counted against the stage's bounds as any failed attempt. Public stages'
  prompts are unchanged. The block is a prompt fragment, not a stage: it has
  no frontmatter, and `loadStageDefinitions` of
  `tools/scheduler/src/stages/definition.ts`, which parses each `.md` file of
  agents/stages as a stage definition, skips it by name, from a list of the
  directory's prompt fragments that holds `private-lane.md` alone *(agent's
  call)*; every other `.md` file there is still parsed as a stage, and a
  missing stage still fails the load, so the scheduler's start and the tests
  that load the committed stages read the eight stages as before. A test builds the prompt of each stage for a private
  claim and for a public one, and asserts the block is first in the private
  ones and absent from the public ones; a test loads the committed
  agents/stages and asserts it returns exactly the eight stages with
  `private-lane.md` present in the directory.
- AC-9. **No private number in committed text.** After a spec, design,
  implement or fix stage of a private chain returns, and before its result is
  accepted, `privateNumbers` in `tools/scheduler/src/gates/private-text.ts`
  reads the lines the branch adds against the private `main` and the messages
  of the branch's commits not on the private `main`, and finds every
  `#<n>`, `issue <n>`, `issue #<n>`, `PR <n>`, `PR #<n>`, `pull request <n>`
  and `pull request #<n>` (any case) whose `<n>` is the private issue's number
  or the number of a pull request of the chain. A finding is a failed attempt
  of the stage whose fix text names each file and line (or commit) and says:
  `Name the advisory <id> instead of the private repository's numbers.` The
  gate runs in the private lane only. Tests: an added line `Status: written
  2026-12-28 for issue #3` with private issue 3 fails; `see issue #1273` with
  private issue 3 passes; a commit message `Fix (#4)` with private pull
  request 4 fails.
- AC-10. **Numbers held for both lanes.** Given a reservation for a claim of
  either lane, when `holders` of `tools/scheduler/src/chain/numbers.ts` lists
  the numbers held, then it lists, besides what it lists today for the public
  lane, the numbers of the private `main`'s files under `specs/` and
  `docs/decisions/` (read from the lane's clone), of the files added by the
  private repository's open pull requests, and of the reservations of the
  lane's claims, paused and blocked records, other than the claim it reserves
  for, which `holders` names by lane and issue, so that a private claim's
  reservation never excepts the public claim of the same number or the
  reverse. The coordinator reads each repository's open pull requests with
  that repository's own client, the public one with the public lane's and the
  private one with the lane's *(agent's call)*: they are reads, they write
  nothing, and they are not requests of a chain (AC-4). A holder of the private lane is described as `the private lane`, with
  no path, title or number, wherever the reason for a held number is written,
  so a public stage's prompt or a public comment that cites it names nothing
  of the fix. A private claim keeps its reservation until its chain ends as
  AC-14 says or the landing releases it (sibling `private-fix-landing`).
  Reservations of both lanes go through the one `reserveSerially`. Tests: a
  public reservation skips a number reserved by a private claim and one held
  by the private `main`'s merged spec, and its reason text names `the private
  lane` and not the spec's slug; a private reservation skips a public claim's
  number.
- AC-11. **Findings of a private stage are security findings.** Every
  finding a private chain queues (a stage result's `findings`, an
  escalation's finding, a merge-stage finding) is appended to the shared
  findings queue with `security: true` set on the finding, whatever the stage
  wrote, and with the envelope's `issue` `0` and `lane: "private"`, so no
  private issue number enters the public lane's records. Its `finding.queued`
  event is recorded in the lane's event store, not the public one. The filer
  can then only make it a draft advisory or discard it (spec 014 AC-9), and
  the disclosure check judges it as any other advisory. Downstream, the
  private finding stays out of the public event store as well *(agent's
  call)*: the filer (`tools/scheduler/src/filer/apply.ts`) writes the triage
  row of a record whose envelope carries `lane: "private"` with `lane:
  "private"` too, still in the shared triage file, and records its
  `finding.triaged` event in the lane's event store and none in the public
  one; the backfill of the public event store
  (`tools/scheduler/src/events/backfill.ts`) skips every line of the findings
  queue and of the triage file that carries `lane: "private"`, so that a
  missing marker never copies a private finding or the filer's reason for it
  into the public store. The lane's event store is written live and is not
  backfilled from the shared files: it lies under the lane's records root,
  rebuildable (spec 550 AC-3). Omitting the events, rather than recording
  reduced metadata, keeps the public metrics free of counts that would tell
  when a private fix is running. A test queues a
  private stage's finding with `security: false` and asserts the queued line
  has `security: true`, `issue: 0` and `lane: "private"`, and that the public
  event store has no `finding.queued` for it; a filer test triages that
  record and asserts the triage row carries `lane: "private"` and that its
  `finding.triaged` event is in the lane's store and not in the public one;
  a backfill test with a private queue line, its private triage line and a
  public pair, and no marker, asserts that only the public pair is recorded
  in the public store.
- AC-12. **Questions and notices of a private chain.** A question of a
  private stage that the question check sends is posted as a comment on the
  private issue, by the lane's client, and sent by the notification channel;
  nothing of it is written to the public repository, and it is logged in the
  lane's `questionsLog`, which the hosted console does not read. A reply on
  the private issue, or by the notification channel to that question, is
  applied to the private chain: `TelegramAnswers.handle` finds the question in
  the lane's log and resumes the private chain, never a public issue of the
  same number. The paused records of both lanes are offered to the channel's
  matching, and a private one carries `lane: "private"`; so that the
  selection of an open question never confuses the two lanes *(agent's
  call)*, `openQuestionsList` of `tools/scheduler/src/telegram/questions.ts`
  lists a private record as `p<n> Private fix <advisory id>` with the
  callback `pick:p<n>`, and a public record as today (`#<n> <title>`,
  `pick:<n>`); `matchUpdate` picks a private record only by `pick:p<n>` or by
  a reply to the list naming `p<n>`, and a public record only by `pick:<n>`
  or a reply naming `<n>` or `#<n>`, never a record of the other lane; a
  button with a question's nonce, or a reply to the question's own message,
  its reminder or its thread, matches that one record, as today. Every notification a private chain sends has its label
  prefixed `private-` and its text prefixed `Private fix <advisory id>
  (adam26davidson/panelator-security#<n>): `, so it never collapses with a
  public issue's notice of the same number (spec 102). Tests: a private
  question is posted to the private repository's issue and sent once by the
  channel; a Telegram reply to it resumes the private claim while a public
  claim of the same number is untouched; with a private and a public question
  of issue 7 both open, the list offers `pick:p7` and `pick:7`, `pick:p7` and
  a reply `p7` to the list pick the private record, and `pick:7` and a reply
  `#7` pick the public one.
- AC-13. Amends spec 552 AC-11. **The daily notice.** The state entries of
  the daily notice (`STATE_ENTRIES` of `tools/scheduler/src/filer/advisory-notice.ts`)
  become, for `waiting` and `private`, with the others as spec 552 AC-11 has
  them:
  - `waiting`: words `waiting, judged exploitable or in doubt`; waits; next
    step `The private chain takes it, most severe and oldest first, one fix at
    a time, while the private lane is ready (the lane's own notices say when it
    is not). Who: the scheduler; nothing is asked of you.`; its lines end as
    spec 552 AC-11 says. A `waiting` row whose `reason` starts `abandoned:`
    instead has the next step `A private fix was given up (<reason after
    "abandoned: ">) and needs your direction: comment on the private issue if
    you want to steer it, and remove its abandoned label to have the chain try
    again. Who: you.` and its line ends, after the fix, with `| private issue
    adam26davidson/panelator-security#<private_issue>`.
  - `private`: words `private, a private fix chain holds it`; waits; next step
    `The private chain specifies, builds, reviews and tests the fix; landing
    it on the public repository follows (docs/designs/security-fix-paths.md
    section 7). Who: the pipeline; nothing is asked of you.`; its lines end
    `| private issue adam26davidson/panelator-security#<private_issue> | stage
    <the private claim's stage>`, and, while the chain is paused on a
    question, `| waits for your answer on the private issue`, and, once the
    implementation's pull request is approved with a passed check (AC-14), `|
    approved, waits for the landing`.
  The notice still goes only to the notification channel (spec 549).
- AC-14. **How a private chain ends here.** Given a private chain, then:
  - **Approved.** When its implementation's pull request has both reviews'
    approval and a passed `test` check, where the public lane would merge it,
    the private chain merges nothing: its claim stays with stage `merge` and
    the field `awaiting_landing: { pr, head_sha, tree }`, holds the lane and
    its reservation, launches no agent and takes no running slot (spec 346),
    and logs `private-fix-approved` once with the advisory id and the head.
    The landing (sibling `private-fix-landing`) takes it from there. A test
    asserts that no merge request is made and that the next tick's intake
    files nothing.
  - **Given up.** When the chain abandons the issue by its ordinary bounds,
    or the private issue is closed while the chain holds it, the private issue
    gets what the public chain's abandonment gives an issue (the `abandoned`
    label, the comment, the closed pull requests), stays open unless the
    maintainer closed it, the claim and its reservation are released, the
    lane is free, and the row becomes `waiting` with the reason of AC-2. The
    next intake takes the next takeable row.
  - **Retried.** Given a `waiting` row whose reason starts `abandoned:` and
    whose private issue is open without the `abandoned` label, and the lane
    free and ready, then the intake takes that row before every takeable row,
    runs `pushMain` for the public head, then, before claiming, removes the
    `Spec:` line from the private issue's body and takes the issue's claim
    anew without the carried `prMerged`, so that the spec is written again
    under a fresh reservation of its number; it then claims the same private
    issue (a retried chain, with the other earlier work the public chain gives
    a retried issue) and appends the row `private`. The same applies to a
    private issue whose spec was merged into the private `main` before it was
    abandoned: `pushMain` drops that spec from the private `main`, so the
    retry never rests on a `Spec:` line naming a file the private `main` lacks.
    While the row waits for the retry, the number of that dropped spec is held
    by nothing, and the retry takes a number free in both lanes (AC-10). A test
    abandons a fix after its spec merged, retries it, and asserts the `Spec:`
    line is gone, `prMerged` is false and the spec is reserved under a number
    that `holders` reports held.
  - **No change.** When the no-change check confirms the private issue's
    no-change claim, the issue is closed as the public chain closes such an
    issue, the lane is free, and the row becomes `merged` with the reason of
    AC-2, since what the fix asks for is already on the public `main`.
  - **Paused or blocked.** A chain paused on a question or blocked waiting for
    `main` keeps the lane and its reservation (design section 6).
  Tests: an abandonment frees the lane, the row is `waiting` with the reason,
  and the next tick takes the next row and not this one; removing the label
  makes the next intake claim the same private issue; a confirmed no-change
  writes `merged`.
- AC-15. Amends spec 550 AC-9. **The recovery from `actions-off` while a fix
  holds the lane.** *(agent's call)* Given the lane in `actions-off` and a
  ledger row in state `private` or `landing`, when the daily check reaches
  the recovery of spec 550 AC-9 (`recoverActionsOff` of
  `tools/scheduler/src/lanes/private.ts`), then it lists and fixes the
  workflows as before, and runs `pushMain` for the public head only when the
  private `main` is the commit `lane.json` records as last pushed
  (`pushed.sha`), that is, when nothing has been merged into the private
  `main` since (no spec or design of the fix); otherwise it pushes nothing,
  so the fix's merged work is never dropped while its advisory is held, and
  logs `private-lane-recover-deferred` with the advisory id once at that
  check. While the recovery is deferred, readiness returns in either of two
  ways, and the held fix is kept in both:
  - a `ci.yml` run of the private repository whose event is `pull_request`
    and that was created after the ten-minute listing of the last push ended
    (`pushed.at` plus ten minutes) is the same evidence as the push run of
    spec 550 AC-9 that Actions run `ci.yml`: the daily check lists such runs
    (`GET /repos/<private repo>/actions/runs` with event `pull_request`) and,
    when one is listed, returns the state to `ready` and deletes a token file
    that only the recovery wrote. A run of a pull request is never cancelled.
    Once Actions are on, the chain's next push to one of its pull requests
    starts such a run. That push needs the lane's token file, which spec 550
    AC-4 deletes in every state but `ready`; so this criterion also amends
    spec 550 AC-4: while the lane is `actions-off` and a ledger row in state
    `private` or `landing` holds it, the token file of the lane is kept (the
    scheduler mints it as for `ready`, and it reaches the private repository
    alone), and it is deleted as spec 550 AC-4 says once no row holds the
    lane. The deferred recovery thus never leaves a held fix without the
    credential of its pushes;
  - once the fix ends here (AC-14: given up or no change), no row holds the
    lane and the recovery runs as spec 550 AC-9 says, which drops nothing the
    fix still needs: an abandoned fix's merged spec is dropped by the intake
    and by a retry anyway (AC-1, AC-14). A landing's own pushes are the
    sibling's (`private-fix-landing`).
  While the lane is not `ready`, the private chain goes on under its ordinary
  bounds; a pull request's `test` check that does not report is handled as
  the chain handles any such check, and an abandonment that follows frees the
  lane as AC-14 says. With no row in `private` or `landing`, the recovery is
  exactly spec 550 AC-9's. Tests with a mocked client: `actions-off`, a row
  `private`, a differing public head and a private `main` other than
  `pushed.sha` push nothing and log `private-lane-recover-deferred`; the same
  with a private `main` equal to `pushed.sha` pushes once, as spec 550 AC-9
  does; a `pull_request` run of `ci.yml` created after the listing ended
  returns the state to `ready`, and one created within it does not; the lane's
  token file exists in `actions-off` while a row is `private` and is deleted
  when no row holds the lane.

## 4. Interfaces and files

Files the implementation changes or adds (all sensitive: they lie under
tools/scheduler/ and agents/):

- `tools/scheduler/src/lanes/`: `tools/scheduler/src/lanes/intake.ts` (new,
  `privateIntake`, the retry, AC-1, AC-14) and
  `tools/scheduler/src/lanes/chain-deps.ts` (new, `laneDriverDeps`, AC-3,
  AC-5), and the changes the plan needs in the existing files there.
- `tools/scheduler/src/chain/driver.ts`: the security pass for every private
  review (AC-7), the split refusal and the private-number gate's call (AC-8,
  AC-9), the HIL and `main`-check readings of the private lane (AC-5), the
  findings envelope (AC-11), the held-number reason text (AC-10) and the
  `awaiting_landing` end (AC-14).
- `tools/scheduler/src/chain/machine.ts` and `tools/scheduler/src/chain/types.ts`:
  the `awaiting_landing` field and the merge step that does not merge in the
  private lane (AC-14), the security pass for a private review (AC-7).
- `tools/scheduler/src/chain/numbers.ts`: the private lane's holders (AC-10).
- `tools/scheduler/src/gates/private-text.ts` (new): `privateNumbers` (AC-9).
- `tools/scheduler/src/service/loop.ts`, `tools/scheduler/src/service/tick-steps.ts`
  and `tools/scheduler/src/service/pipeline-priority.ts`: chains keyed by lane
  and issue, the lane's records listed at each tick and at start, the intake
  step and the slot order (AC-1, AC-4, AC-6).
- `tools/scheduler/src/quota/book.ts`: the in-flight key `private:<n>` (AC-3).
- `tools/scheduler/src/state/findings.ts` and `tools/scheduler/src/runner/run.ts`:
  the private envelope and the forced `security` (AC-11).
- `tools/scheduler/src/stages/prompt.ts`: the private-lane block (AC-8).
- `tools/scheduler/src/notify/chain.ts` and `tools/scheduler/src/telegram/answers.ts`:
  the label and text prefixes and the reply to a private question (AC-12).
- `tools/scheduler/src/filer/advisory-ledger.ts`: `by: "private-chain"` and
  `private_issue` (AC-2).
- `tools/scheduler/src/filer/advisory-notice.ts`: the entries and suffixes of
  AC-13.
- `tools/scheduler/src/github/client.ts`: a client bound to a given
  repository and the issue search by marker, if the plan needs them (AC-1,
  AC-3).
- `tools/scheduler/bin/scheduler.ts`: wiring the private lane's driver deps
  (AC-3).
- `agents/stages/private-lane.md` (new): the block of AC-8.
- `tools/scheduler/src/stages/definition.ts`: `loadStageDefinitions` skips
  the prompt fragment `agents/stages/private-lane.md` (AC-8).
- `tools/scheduler/src/runner/build-space.ts`: admissions keyed by lane and
  issue, and the restart scan of both lanes' claims (AC-4).
- `tools/scheduler/src/telegram/questions.ts`: the `p<n>` entries and
  `pick:p<n>` callbacks of the open-question list and the lane-aware matching
  (AC-12).
- `tools/scheduler/src/filer/apply.ts` and `tools/scheduler/src/events/backfill.ts`:
  the private triage row and its event in the lane's store, and the public
  backfill that skips private lines (AC-11).
- `tools/scheduler/src/lanes/private.ts`: the deferred recovery, the
  `pull_request` run that returns the lane to `ready` and the token file kept
  while a held fix's recovery is deferred (AC-15).
- `tools/scheduler/src/filer/input.ts` and `tools/scheduler/src/state/paused.ts`:
  the `lane?: "private"` field of `TriageEntry` and of `PausedRecord`
  (AC-11, AC-12).
- `tools/scheduler/test/`: the tests of AC-1 to AC-15 and their helpers. Tests
  that hold an assertion this spec makes false:
  `tools/scheduler/test/advisory-notice.test.ts`, whose case "groups by
  state in the table order, a state with no entry is named and listed only
  when changed" uses a `private` row as the state with no entry and expects
  `Next step: not defined yet`; AC-13 gives `private` an entry, so the case
  takes `landing` instead. Its case for spec 552 AC-11 gains the abandoned
  `waiting` next step and the `private` entry.

The searches for spec 016, 370 and 439 in the tests found the cases of
answered resumes, stopper launches and the merge holder (in
tools/scheduler/test/loop-5.test.ts, tools/scheduler/test/loop-6.test.ts,
tools/scheduler/test/pipeline-priority.test.ts,
tools/scheduler/test/pipeline-priority-integration.test.ts and
tools/scheduler/test/loop-slot-free-steps.test.ts); none has a private claim,
so each stays true and none needs a change: AC-6's cases are new tests. The
search for `disclosure-check` and `isAdvisoryRow` in the tests found the
ledger's shape cases of tools/scheduler/test/advisory-ledger.test.ts, which
accept the values they test and need no change. The search for the
`waiting` next step's text (`not live yet`) found no test: the notice tests
read `STATE_ENTRIES`. The search for `holders(` found
tools/scheduler/test/numbers.test.ts and tools/scheduler/test/own-patch.test.ts,
whose deps have no private lane and whose results stay as they are. The
search for spec 550 found the AC-9 cases of
tools/scheduler/test/private-lane.test.ts ("turns to actions-off when no
ci.yml run is listed in ten minutes, and the daily check pushes once and
returns to ready", "pushes nothing and stays actions-off when the heads are
equal"), which have no ledger row in `private` or `landing` and so stay true
under AC-15. The searches for `createBuildSpace`, `openQuestionsList`,
`matchUpdate`, `pick:`, the backfill and finding.triaged found
tools/scheduler/test/build-space.test.ts, tools/scheduler/test/telegram.test.ts,
tools/scheduler/test/loop-2.test.ts, tools/scheduler/test/e2e-1.test.ts,
tools/scheduler/test/events.test.ts and tools/scheduler/test/metrics.test.ts:
their calls and records are of the public lane, whose forms (a numeric
admission, `pick:<n>`, `#<n>` in the list, lines without `lane`) AC-4, AC-11
and AC-12 keep, so none needs a change. The search for
`loadStageDefinitions` and agents/stages found
tools/scheduler/test/stages.test.ts and the loop and driver harnesses, which
load the eight stages and stay true with the fragment skipped (AC-8).

No store is added, moved or reclassified (AC-2, AC-3): the private chain
writes under the lane's records root, which spec 550 AC-3 classified
(`scheduler-private-lane-records`, privacy `private`, excluded as
`rebuildable`), and that classification stays: a lost record is rebuilt from
the private issue, which keeps its labels, its comments and the marker, and
the ledger row, which names it. So tools/recovery/catalog.yaml and
tools/recovery/stores.yaml do not change.

Interfaces:

- `AdvisoryRow` gains `private_issue?: number`; `by` gains `"private-chain"`.
- `privateIntake(ctx): Promise<{ taken: string | null }>`, the advisory id
  taken.
- `laneDriverDeps(deps: DriverDeps, lane: Lane): DriverDeps`.
- `privateNumbers(input: { added: { file: string; line: number; text: string }[]; messages: { sha: string; text: string }[]; numbers: number[] }): { where: string; text: string }[]`.
- `FindingEnvelope`, `TriageEntry` and `PausedRecord` gain `lane?: "private"`.
- The build-space admission and release take an optional lane beside the
  issue number.
- The Telegram callback `pick:p<n>` for a private question.
- Log kind `private-lane-recover-deferred`.
- Claim state gains `awaiting_landing?: { pr: number; head_sha: string; tree: string }`.
- The issue marker `<!-- panelator-security-private:<id> -->`.
- Log kind `private-fix-approved`.

### 4.1 Where the scheduler writes outside its host

Section 2 of the design counts as private the draft advisory, the private
repository, the scheduler's state directory, the notification channel and
the views behind the maintainer's sign-in. Every place the scheduler writes
outside its host, and what of a private fix's text can reach it once this
spec is built:

| Place | What of a private fix reaches it | Why it is private or carries nothing |
|---|---|---|
| The public repository `adam26davidson/panelator` (issues, comments, labels, pull requests, branches, pushes, check re-runs) | Nothing. | The private chain's client is bound to the private repository (AC-3, AC-4); the reason for a held number names `the private lane` alone (AC-10); findings are security findings (AC-11); its GraphQL operations name the private repository or its nodes (AC-4); the only public reads are of the public head's checks (AC-5), and the reservation coordinator's reads of the public open pull requests are the public lane's own (AC-10). The landing is the sibling's. |
| The public repository's Actions logs | Nothing. | No private branch or commit is pushed there (AC-4); the private repository runs its own workflow, .github/workflows/ci.yml (spec 550). |
| The private repository `adam26davidson/panelator-security` (issue, comments, branches, pull requests, Actions logs) | The fix's whole text. | Private (design section 2). |
| Draft security advisories | A private stage's findings, as drafts. | Private; the filer can only draft or discard them (AC-11). |
| The notification channel | Questions, notices and the daily notice. | Private (AC-12, AC-13). |
| The hosted console | Nothing. | The console reads the public lane's claims, events, question log and usage only; the private chain's are under the lane's records root (AC-3, AC-12). |
| Metrics and reflection | Nothing. | They read the public event store; a private chain's events, its findings' finding.queued and finding.triaged among them, are in the lane's, and the public backfill skips the private lines of the shared queue and triage file (AC-3, AC-11). |
| Recovery copies (the checkpoint export and the snapshots of the catalog) | The advisory ledger's rows, as today (dataset `scheduler-findings`), with the private issue's number added. | The lane's records, clone and worktrees are excluded (spec 550 AC-3); no new store (section 4). |
| The delivery AWS account | Nothing. | The scheduler reads costs there and writes no chain text. |
| The model provider of each stage's harness | The stage's prompt and its worktree's content. | The same as for every stage run, the disclosure check and the filer: the pipeline fixes the finding with agents, as the maintainer's answer asks, and the provider is not a public place in the sense of section 2. |

## 5. Verification

- `pnpm test` runs the tests named in section 3 and section 4, so CI's
  required `test` check carries every criterion: AC-1 and AC-14 in the
  intake's tests under `tools/scheduler/test/`; AC-2 and AC-13 in
  `tools/scheduler/test/advisory-ledger.test.ts`,
  `tools/scheduler/test/advisory-notice.test.ts` and the new tests; AC-3 to
  AC-12 and AC-15 in the tests the plan adds under `tools/scheduler/test/`.
- The review checks by reading: the diff changes no file under `.github/`,
  no file under tools/recovery/, not agents/sensitive-paths.txt, not
  `isSensitive` in tools/scheduler/src/gates/sensitive.ts, not the rule of
  tools/scheduler/src/gates/scope.ts that a sensitive path is listed in the
  spec, and nothing under agents/profiles/security/ (AC-7); the choice of the
  security review for a public-lane claim reads as before, and the private
  lane's only adds the security pass (AC-7); no code of the diff merges a
  private implementation's pull request or pushes anything to the public
  repository (AC-14, section 2); `agents/stages/private-lane.md` says each
  point of AC-8; the public stage prompts under agents/stages/ are unchanged.
- No criterion rests on a command the implement stage runs before the change:
  the private lane's chain does not exist on `main`, so its tests have nothing
  to run against there.

## 6. Open decisions

None.
