# An exploitable or doubtful security finding is specified, built, reviewed and tested by the chain in the private lane, ahead of ordinary work

Status: written 2026-12-27 for issue #1684, when spec 558 was split. Spec
558 asked for the whole of section 6 of the parent design in one
implementation pull request: fifteen criteria over some twenty-five files
of the scheduler. Its implementation was retried four times; each attempt
built part of it and ended at the fix loop's bound with criteria still
unbuilt (the intake not called by any tick, chains not keyed by lane, the
slot order and the number holders unchanged). The work is five children
here, because the lane's chain, what its stages are told and reviewed
against, where its records go, its numbers and slot, and its start and end
can each be built and reviewed alone, and the first four are inert until
the fifth files the first private issue.
Parent: docs/designs/security-fix-paths.md
Derives from: [security-fix-paths design](security-fix-paths.md) sections
2 (public and private places; no work per finding by the maintainer), 3
(the ledger's states) and 6 (the private fix chain);
[ADR 0051](../decisions/0051-private-repository-lane-for-exploitable-findings.md)
(a lane of the one chain, sharing quota and number reservation; one fix at
a time); [ADR 0011](../decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the number reservation);
[550-private-security-repository-lane](../../specs/550-private-security-repository-lane/spec.md)
(the lane, `laneReady`, `pushMain`, the lane's records root and token);
[552-security-disclosure-check-and-public-fix](../../specs/552-security-disclosure-check-and-public-fix/spec.md)
AC-7 (the `waiting` rows and their proposed fixes) and AC-10 (findings
queued as security findings);
[549-security-advisory-ledger-and-daily-notice](../../specs/549-security-advisory-ledger-and-daily-notice/spec.md)
AC-1 and AC-6 (the ledger and the notice);
[014-filer-batch-integrity](../../specs/014-filer-batch-integrity/spec.md)
AC-9 (a confidential record is only ever a draft advisory or a discard).

## 1. Goal

Spec 550 built a private lane that starts no chain. This design runs the
chain in it: the scheduler takes one `waiting` advisory at a time, files a
private issue for it in `adam26davidson/panelator-security`, and drives
the existing chain on that issue there, with the existing stages, gates,
reviews and bounds, until the implementation's pull request is approved
with a passed `test` check. It merges nothing of that pull request:
landing the fix on the public repository is the parent's planned child
`private-fix-landing`.

## 2. The private lane's chain

The driver is handed the private lane instead of the public one: the
private repository, the lane's clone and worktrees (spec 550), a GitHub
client bound to the private repository, the lane's token file, and the
lane's records (claims, runs, usage, patches, paused, blocked,
escalations, question log, events, main checks and log) under the lane's
records root. Everything else is shared with the public lane: the quota
book, the parameters, the findings queue and triage, the advisory ledger,
the notifier's state and the host's records. The quota book books a
private stage in flight under a key of its own (`private:<n>`), and every
other place that keys work by issue number (the chains in flight, the
build-space admissions) keys it by lane and number, so that private issue
7 and public issue 7 are two chains. The lane's claims, paused and blocked
records are listed with the public ones at every tick and at service
start, so a private chain resumes after a restart as a public one does.
Every request a private chain makes to GitHub is under the private
repository's path, or is one of the client's existing GraphQL operations
on the private repository's nodes, or reads the public head's checks
(below); no client bound to the public repository is handed to it.

*(agent's call)* The lane has no hardware run: spec 550 disables every
workflow of the private repository but `ci.yml`, and the rig serves the
public repository alone. A private chain requests no HIL run and waits for
none; a firmware fix is first tested on the rig by the public `main`'s HIL
runs once it has landed.

*(agent's call)* The private `main`'s checks are the public head's. Spec
550 cancels the runs a push of the private `main` starts, so where the
chain reads `main`'s checks it reads those of the public commit that
`lane.json` records as last pushed to the private `main`, from the public
repository, and asks for no re-run on the private `main`. When that
commit cannot be read, the chain treats `main`'s checks as unknown; it
never falls back to the private `main`.

## 3. What a private stage is told and reviewed against

Every pull request of a private chain gets the security review after the
ordinary review, and both must approve, whether or not a sensitive path is
in the diff (the maintainer's answer recorded in the parent's section 2
asks for the security review on every private fix). This adds a case; the
public lane's choice of the security review, `isSensitive` and the review
criteria are unchanged.

Every stage run of a private chain gets a block first in its prompt
(`agents/stages/private-lane.md`, a prompt fragment that the stage loader
skips): the work is a confidential finding in the private repository;
what it commits becomes public at the landing, so it describes the change
and not the attack; committed text names the advisory's id and never a
private issue or pull request number; the fix is one spec; no hardware run
exists. *(agent's call)* A private fix is one spec because a split files
planned children as issues, which would be several fixes at once in a
lane that holds one; a split result of a private stage is a failed
attempt. A gate refuses committed text that names the private issue's
number or a number of any pull request of the chain, the merged spec's
included, which the chain state therefore keeps after the spec merges.

## 4. Where a private chain's records go

A private stage's findings, and every finding the loop writes about a
private chain (its errors, outages and liveness), are queued as security
findings with no private issue number in the shared queue and a mark of
the private lane; their events, and the filer's triage event, go to the
lane's event store only, and the public backfill skips the private lines
of the shared files. A question of a private chain goes to the private
issue and the notification channel only, is logged in the lane's question
log, and a reply resumes the private chain, never a public issue of the
same number; the channel's question list tells the two lanes apart. Every
place the scheduler writes outside its host is listed in the child's spec
with what of a private fix's text can reach it, and none of the public
places carries any.

## 5. Numbers and slots

The number reservation holds numbers for both lanes (ADR 0051): a public
reservation skips the numbers of the private `main`, of the private open
pull requests and of the lane's reservations, and a private one skips the
public lane's, through the one serial reservation. A holder of the
private lane is described as `the private lane`, with nothing of the fix.
A ready private stage takes the next free running slot before every other
launch, an answered resume and a pipeline stopper's among them; a running
stage is not stopped for it, and every quota rule applies.

## 6. The start and the end of a private fix

With the lane ready and no fix holding it, a tick takes the most severe,
oldest takeable `waiting` advisory: it sets the private `main` to the
public head, files (or finds by its marker) the private issue, claims it
as the shortlist would, and writes the ledger row `private`. *(agent's
call)* The intake claims the issue itself, since the lane has no
shortlist. When the implementation's pull request is approved with a
passed check, the chain merges nothing and waits for the landing, holding
the lane. A fix given up by the chain's bounds returns its row to
`waiting`, frees the lane and waits for the maintainer *(agent's call)*:
the intake does not take it again by itself, since the chain's own bounds
have just failed on it, and removing the `abandoned` label from the
private issue retries it. A fix found to need no change writes `merged`.
The daily notice names these states, and the lane's recovery from
`actions-off` drops nothing merged for a fix that still holds the lane.

## 7. Not part of this design

- Pushing anything to the public repository, merging the implementation's
  pull request, bringing the private `main` up to a newer public `main`
  while a fix holds it, and the rows `landing` and `merged` of a landed
  fix: the parent's `private-fix-landing`.
- Targets, lateness and the end of an advisory:
  `specs/555-security-fix-targets-and-advisory-end/spec.md`.
- The lane's readiness, tokens, minutes, `pushMain` and the private
  repository's workflows: spec 550, used unchanged but where a child
  amends it.
- The security review's criteria and instructions, the sensitive paths,
  the scope gate's rule on sensitive paths, `ci.yml` and every other file
  under .github/.

## 8. Breakdown

| Part | Child |
| --- | --- |
| Section 2: the lane's deps, keying, listing, HIL and `main`'s checks | `private-chain-lane-deps` |
| Section 3: the security review, the prompt block, the split refusal, the number gate | `private-chain-stage-rules` |
| Section 4: findings, events, questions and notifications of a private chain | `private-chain-private-records` |
| Section 5: numbers for both lanes and the private stage's slot | `private-chain-numbers-and-slots` |
| Section 6: the intake, the ledger rows, the ends, the notice, the recovery | `private-chain-intake-and-ends` |

The first four change nothing while no private claim exists, and only the
fifth writes one; it therefore waits for the other four, so that no private
chain runs before its text, reviews, records and numbers are kept private.
Should a child prove larger than one chain, it is split as a sub-design of
this one.

## Children

- planned: private-chain-lane-deps
  title: A claim of the private lane is driven by the existing chain against the private repository, with the lane's records, client and token
  brief: Section 2 of docs/designs/private-fix-chain.md. `laneDriverDeps(deps, lane)` in a new
    tools/scheduler/src/lanes/chain-deps.ts returns the public `DriverDeps` with the private
    repository as `cfg.repo`, the lane's clone and worktrees, a `GitHubClient` bound to the
    private repository, the lane's token file in the stage environment, and `paths` from
    `statePaths(privateLaneRecords)` for the keys claims, runs, usage, patches, paused, blocked,
    escalations, questionsLog, events, eventsIndex, eventsBackfilled, mainChecks and log, with
    `worktrees` set to `privateLaneWorktrees` itself (no worktree under the records root, no
    recovery catalog path moved) and the public paths for every other key; a test asserts exactly
    those fourteen keys differ. The quota book's in-flight key of a private stage is `private:<n>`
    (tools/scheduler/src/quota/book.ts), the loop keys chains in flight by lane and issue, the
    build-space admission and release take an optional lane and its restart scan reads both
    lanes' claims, and tools/scheduler/bin/scheduler.ts, the loop and the tick steps list the
    lane's claims, paused and blocked records at every tick and at start and drive them with
    those deps. The private chain requests no HIL run and waits for none, and reads `main`'s
    checks from the public commit `lane.json` records as `pushed.sha` with the public client,
    asking for no re-run and treating the checks as unknown, never the private `main`'s, when that
    commit cannot be read. An integrated test with a fake adapter and a mocked GitHub drives a
    claim written under the lane's records root from the spec stage to an approved implementation
    pull request and asserts every REST path is under the private repository (but the public
    head's checks), every `POST /graphql` has the private repository's variables or nodes, the
    spec's pull request merged there and nothing was written to the public repository; tests
    cover the firmware fix without HIL, the comparison with the public head's checks, and public
    and private issue 7 in flight together, in the quota book and in the build space. It leaves
    the security review, the prompt and the number gate to `private-chain-stage-rules`, the
    findings and questions to `private-chain-private-records`, the numbers and the slot order to
    `private-chain-numbers-and-slots`, and the intake, the end at an approved pull request and the
    ledger rows to `private-chain-intake-and-ends`; until that one lands no private claim exists,
    so this child's tests write their claim by hand.
  class: class:tooling
- planned: private-chain-stage-rules
  title: Every private pull request gets the security review, and a private stage is told the finding is confidential and names no private number in committed text
  brief: Section 3 of docs/designs/private-fix-chain.md. For a pull request of a private chain
    (spec, design or implementation) the review step runs the ordinary review and then the
    security review (`securityPass`), and both must approve, whether or not `isSensitive` finds a
    sensitive path; the public lane's choice is unchanged, and tests show a private
    implementation pull request touching no sensitive path does not go on after the ordinary
    approval alone while the same diff in the public lane gets the ordinary review only. A new
    agents/stages/private-lane.md is the first block of every private stage's prompt and takes
    precedence over the stage prompt: the private repository and the advisory's id; the token
    reaches that repository alone and the stage prompt's paragraph on the App's reach and the
    `ref/<repository>` branch do not apply; what is committed becomes public at the landing, so it
    describes the change and not the attack; committed text names the advisory's id, never `#<n>`,
    `issue #<n>` or `PR #<n>` of the private repository (a spec's status line reads `written <date>
    for advisory <id>` and its `## Children` bullet has no issue number), while a pull request body
    still starts `Refs #<n>`; the fix is one spec; no hardware run exists in the private lane.
    `loadStageDefinitions` skips that fragment by name and still loads the eight stages; public
    prompts are unchanged; tests build each stage's prompt for a private and a public claim. A spec
    or design result of a private chain that splits is a failed attempt with the reason `a private
    fix is one spec: write one spec`. After a spec, design, implement or fix stage of a private
    chain, `privateNumbers` in a new tools/scheduler/src/gates/private-text.ts reads the branch's
    added lines and its commit messages and refuses `#<n>`, `issue <n>`, `issue #<n>`, `PR <n>`,
    `PR #<n>`, `pull request <n>` and `pull request #<n>` (any case) naming the private issue or any
    pull request of the chain, the merged spec's included, which the chain state keeps after the
    spec merges; the failed attempt names each file and line or commit and says `Name the advisory
    <id> instead of the private repository's numbers.` Tests: `for issue #3` with private issue 3
    fails, `see issue #1273` passes, `Fix (#4)` with private pull request 4 fails, and `PR #5`
    after private spec pull request 5 merged fails.
  after: private-chain-lane-deps
  class: class:tooling
- planned: private-chain-private-records
  title: A private chain's findings, events, questions and notifications stay in private places
  brief: Section 4 of docs/designs/private-fix-chain.md. Every finding of a private chain (a
    stage result's, an escalation's, a merge-stage finding, and the loop's chain-error, outage and
    liveness findings about it) is appended to the shared findings queue with `security: true`
    whatever the stage wrote, the envelope's `issue` 0 and `lane: "private"`, and its
    `finding.queued` event in the lane's event store only; the filer
    (tools/scheduler/src/filer/apply.ts) writes the triage row of such a record with `lane:
    "private"` and its `finding.triaged` event in the lane's store only, and the public backfill
    (tools/scheduler/src/events/backfill.ts) skips every queue and triage line with `lane:
    "private"`; tests cover the forced flag and envelope, a filer run on a private record, and a
    backfill with a private and a public pair. A question the question check sends for a private
    stage is posted on the private issue by the lane's client and sent by the notification channel,
    logged in the lane's question log, and a reply there or by the channel resumes the private
    chain (`TelegramAnswers.handle` reads the lane's log), never a public issue of the same number;
    paused records carry `lane: "private"`, `openQuestionsList` lists a private one as `p<n>
    Private fix <advisory id>` with the callback `pick:p<n>` and a public one as today, and
    `matchUpdate` picks a private record only by `pick:p<n>` or a reply naming `p<n>`. Every
    notification of a private chain has its label prefixed `private-` and its text prefixed
    `Private fix <advisory id> (adam26davidson/panelator-security#<n>): `. The spec lists every
    place the scheduler writes outside its host (the public repository and its Actions logs, the
    private repository, draft advisories, the notification channel, the hosted console, metrics and
    reflection, recovery copies, the delivery AWS account, the model provider) with what of a
    private fix's text can reach it, and shows none of the public ones carries any; it adds,
    moves and reclassifies no store, the lane's records being spec 550's
    `scheduler-private-lane-records`. It leaves the lane's deps to `private-chain-lane-deps`.
  after: private-chain-lane-deps
  class: class:tooling
- planned: private-chain-numbers-and-slots
  title: Spec and ADR numbers are held for both lanes, and a ready private stage takes the next free running slot first
  brief: Section 5 of docs/designs/private-fix-chain.md. `holders` of
    tools/scheduler/src/chain/numbers.ts lists, besides the public lane's holders, the numbers of
    the private `main`'s files under specs/ and docs/decisions/ (from the lane's clone), of the files
    added by the private repository's open pull requests (read with the lane's client) and of the
    reservations of the lane's claims, paused and blocked records, excepting the reserving claim by
    lane and issue; a private reservation equally skips the public lane's holders, both through the
    one `reserveSerially`, and tools/scheduler/bin/scheduler.ts wires the private lane into the
    public chain's number deps too, so the live scheduler, not only the tests, holds them. A holder
    of the private lane is described as `the private lane`, with no path, title or number. Tests: a
    public reservation skips a private claim's number and the private `main`'s merged spec and its
    reason names `the private lane`; a private reservation skips a public claim's. A ready private
    stage (not running, postponed, in an outage, paused or blocked) is started before an answered
    resume (amending spec 016 AC-1 and AC-3), a ready pipeline-stopping launch (spec 370 AC-2), the
    claim holding the next merge (spec 439 AC-6), every other claim and the shortlist, in
    tools/scheduler/src/service/pipeline-priority.ts and the loop's slot grant; a public chain's
    next launch within an asynchronous drive yields to it; a running stage is not stopped for it;
    the standing agents' turn counts it as a chain; every quota rule applies. Tests with `slots: 1`
    cover the answered resume, the stopper launch and a public stage already running. It leaves
    the intake, which releases a private reservation at the end of a fix, to
    `private-chain-intake-and-ends`.
  after: private-chain-lane-deps
  class: class:tooling
- planned: private-chain-intake-and-ends
  title: The scheduler files a private issue for the most severe, oldest waiting advisory and ends a private chain at an approved pull request, an abandonment or no change
  brief: Section 6 of docs/designs/private-fix-chain.md. With the lane configured and ready and no
    ledger row `private` or `landing`, a tick runs `privateIntake` of a new
    tools/scheduler/src/lanes/intake.ts, which takes the takeable `waiting` row (one whose reason
    does not start `abandoned:`) first by severity and then oldest, runs `pushMain` for the public
    head (stopping, row unchanged, when it refuses), finds an open App-authored issue with the
    marker `<!-- panelator-security-private:<id> -->` or files `Security fix: <advisory title>` with
    labels `class:bug` and `validated` (creating them when missing), a body with the marker, the
    confidentiality line, the advisory's fields, its triage finding or `none recorded`, and the
    proposed fix, every other panelator marker neutralised; writes the claim under the lane's
    records root with the claim label; and appends the row. At most one private issue is claimed
    in a tick, outside the shortlist and spec 370 AC-1's hold. Rows are new ledger lines with the
    advisory's fields kept, `by: "private-chain"` and `private_issue`: `private` at the intake and a
    retry, `waiting` with `abandoned: <reason cut to 200 characters>` at an abandonment, `merged`
    with `no change: <ground>` at a confirmed no-change; `isAdvisoryRow` accepts them (amending spec
    552 AC-8). An approved implementation pull request with a passed check is not merged: the claim
    stays at `merge` with `awaiting_landing: { pr, head_sha, tree }`, holds the lane and its
    reservation, launches nothing, takes no slot and logs `private-fix-approved` once. An
    abandonment by the bounds, or the private issue closed, gives the issue what a public
    abandonment gives, releases the claim and its reservation, frees the lane and writes the
    abandoned row; removing the `abandoned` label retries it before every takeable row, after
    `pushMain`, removing the issue's `Spec:` line and the carried `prMerged`, under a fresh
    reservation. A confirmed no-change closes the issue and writes `merged`; a paused or blocked
    chain keeps the lane. The daily notice's `waiting` and `private` entries say who acts next
    (amending spec 552 AC-11), the abandoned row naming the private issue and asking the
    maintainer. The recovery from `actions-off` while a row holds the lane pushes only when the
    private `main` is `pushed.sha`, otherwise logs `private-lane-recover-deferred`, returns to
    `ready` on a `pull_request` run of `ci.yml` created after the last push's listing, and keeps
    the lane's token file while a row holds it (amending spec 550 AC-4 and AC-9). Tests: the four
    `waiting` rows case, a marker found after a failed call, no second issue while one is held, the
    approved end making no merge request, the abandonment, the retry after a merged spec, the
    no-change row, the notice entries (tools/scheduler/test/advisory-notice.test.ts takes `landing`
    as its state with no entry) and the deferred recovery. It leaves the landing to the parent's
    `private-fix-landing`.
  after: private-chain-lane-deps, private-chain-stage-rules, private-chain-private-records, private-chain-numbers-and-slots
  class: class:tooling
