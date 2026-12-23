# Every security finding gets a fix path: public when safe to disclose, private while exploitable

Status: written 2026-12-23 for issue #1024, when spec 399 was split. Until
this design, a security finding ended as a draft repository advisory and a
notice that held only its id; nothing read the drafts, and 38 were open on
the day this was written. The maintainer's answer to question #8005139165
changes the recorded decision R8.Q5 from "never public" to "private while
exploitable" and asks for two fix paths, both without work by the maintainer
per finding. The work is six children here, because the notice, the
disclosure check, the private repository, the private chain, the landing and
the targets can each be built and reviewed alone, and the first two are
useful before the rest exist.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../delivery-system-design.md) section
3 (who decides what), section 6.1 (the findings filer) and section 8 (first
contact and the App's reach); [design tree](../design-tree.md) R8.Q5 and L3
(the maintainer's answer recorded); the charter's requirement that "no human
action is needed for any activity other than high-level product direction or
design decisions";
[spec 008](../../specs/008-agent-registry/spec.md) AC-22 and
[spec 014](../../specs/014-filer-batch-integrity/spec.md) AC-5, AC-6 and AC-9
(the draft advisory, its retries, and the rule that a security finding never
becomes a public issue);
[spec 019](../../specs/019-filer-collapses-identical-records/spec.md) AC-2;
[ADR 0014](../decisions/0014-github-first-contact-enforced-by-installation-scope.md)
and
[ADR 0030](../decisions/0030-wider-installation-scope-is-asked-once-and-the-answer-recorded.md)
(the App installation's scope);
[ADR 0051](../decisions/0051-private-repository-lane-for-exploitable-findings.md)
(the private repository as a second lane of the one chain).

## 1. Intent

A security finding is fixed by the pipeline, promptly, whatever it is:

- A finding that nothing running today can be attacked through is fixed by
  the ordinary public chain, from an issue that describes the change and not
  the attack.
- A finding that is exploitable, or in doubt, is fixed in a private
  repository by the same chain, with the same reviews and the same required
  tests. Nothing about it is public until its fix is pushed for the last
  check before the merge.
- The maintainer gets at most one advisory notice a day, and each advisory in
  it has a stated next step. The maintainer is told when a fix misses its
  target time.
- The advisory is closed or published once its fix is merged and deployed.

## 2. What is decided, and by whom

The maintainer's answer, in the maintainer's words (maintainer answer,
question #8005139165):

> Option 1 for findings that are safe to disclose, plus a private, autonomous
> path for the ones that are not. Both are required. An exploitable finding
> must not end as a draft waiting for me.
>
> This changes R8.Q5 from "never public" to "private while exploitable".
>
> **Safe to disclose (option 1).** An independent check judges each finding,
> after merging duplicates. If nothing running today can be attacked through
> it, the normal public chain fixes it. Public text describes the change, not
> the attack. Any doubt sends the finding to the private path.
>
> **Exploitable, or in doubt.** The pipeline must fix these by itself, in
> private and promptly:
> - It claims, specs, builds, reviews, tests and merges the fix without me,
>   including the security review.
> - Nothing about the finding is public before the fix lands: no issue, spec,
>   branch, PR, CI log or other public output.
> - The required tests run in private before anything is pushed to the public
>   repository. The time between that push and the merge is kept as short as
>   possible, and the public `test` check still applies.
> - These findings go ahead of ordinary work, ordered by severity, with a
>   target time to fix. The spec proposes the targets. I am told when one is
>   missed.
> - After the fix is merged, and deployed where that applies, the advisory is
>   closed or published as appropriate.
>
> Start from option 3 (a private repository with the App installed). Option 2
> does not fit: GitHub's documentation says integrations, including CI,
> cannot access temporary private forks, that branch protection is not
> enforced on their merges, and that someone with admin permission to the
> advisory merges them. If the spec finds a better mechanism that meets the
> points above, it may choose that and say why.
>
> One-time setup by me is fine (creating the repository, installing the App).
> List the exact steps. Work per finding by me is not.
>
> The private path is critical to the project, not a later improvement. Split
> the work if that gets it built sooner. Until it is live, list exploitable
> or doubtful findings for me in the daily notice, with severity and a
> proposed fix, but keep the details out of public places.

Everything in that answer is the maintainer's decision, and no child changes
it. This design keeps the mechanism the answer starts from, a private
repository with the App installed; ADR 0051 says why no other was chosen.

What this design decides itself, each marked *(author's call)* where it
stands: the private repository's name, that its required tests run in GitHub
Actions there, that private fixes run one at a time, how a private fix
reaches the public repository, the target times, and when an advisory is
published and when it is closed. A child's spec may change an author's call
with its reasons; it may not change the maintainer's answer.

Two rules hold for every child:

- **Public and private places.** Public are the repository
  `adam26davidson/panelator` (its issues, comments, pull requests, branches,
  commit messages and Actions logs) and anything readable without the
  maintainer's sign-in. Private are the draft advisory, the private
  repository of section 5, the scheduler's state directory, the maintainer's
  notification channel and the views behind the maintainer's sign-in. The
  text of a finding that is not judged safe to disclose (its title,
  description, evidence, proposed fix, and the fact that a given change fixes
  it) is written only to private places until its fix has merged.
- **No work per finding by the maintainer.** No child adds a step that waits
  for the maintainer for one finding, other than a question of design
  section 3 that a stage of the fix's own chain raises.

## 3. The advisory ledger and the daily notice

Child: `security-advisory-ledger-and-daily-notice`.

Today `applyFilerResult` (tools/scheduler/src/filer/apply.ts) creates the
draft advisory and calls the filer's `notify` with `Security advisory <id>`
and the finding's ref as the key, so every notice has its own label and none
counts as recurring.

**The ledger.** The scheduler keeps one private record per advisory in its
state directory, written when the advisory is created: the advisory id, the
finding's ref, the title, the severity, the affected paths (taken from the
finding's `where`), the time it was created, and a state. The states, which
the later children set, are:

| State | Meaning | Set by |
|---|---|---|
| `new` | created, not yet judged | this child |
| `duplicate` | the same flaw as another advisory, which the row names | section 4 |
| `public` | judged safe; fixed by the public issue the row names | section 4 |
| `waiting` | judged exploitable or in doubt; the private path cannot take it yet | section 4 |
| `private` | a private fix chain holds it | section 6 |
| `landing` | its fix is pushed to the public repository and waits for the `test` check | section 7 |
| `merged` | its fix is on the public `main` | sections 7 and 8 |
| `ended` | the advisory is closed or published | section 8 |

The child backfills a row for every draft advisory open when it is first
run, from the triage log and the advisory itself, so the 38 open drafts are
in the ledger.

**The notice.** The per-advisory notice `Security advisory <id>` is no longer
sent. Once a day at most, the scheduler sends one notification under one
fixed label, so it counts as one recurring notice. It lists every advisory
whose state changed since the last notice and every advisory that waits on
something: for each, the id, the title, the severity, the affected paths,
the state in words and the next step, with who takes it. Until section 4 is
built the next step of a `new` advisory reads that no fix path is built yet
and names this design. A day on which no state changed and nothing waits
sends no notice. The notice goes only to the maintainer's notification
channel, which is private.

The notices of a failed or held advisory (spec 014 AC-5) are not part of
this: they report that the advisory could not be created, and stay as they
are.

## 4. The disclosure check and the public path

Child: `security-disclosure-check-and-public-fix`.

**The check.** Each advisory in state `new` is judged by an independent
check: a read-only stage run of its own (Read, Glob and Grep, as the question
check has), never the run that reported the finding nor the filer run that
decided it. It is given the advisory's title, description and severity, the
finding, the other open advisories' titles and descriptions, and the list of
what runs today. It returns one of:

- `duplicate`, naming the open advisory that reports the same flaw. The
  scheduler closes the newer draft and keeps the older; the ledger row names
  it. This is the merging of duplicates the answer asks for, and it happens
  before the other two verdicts are acted on.
- `safe`, when nothing running today can be attacked through the flaw. With
  it come the public text (a title and a body that describe the change to
  make, not the attack), the class, and the affected paths.
- `private`, in every other case, with a severity and a proposed fix in a
  few sentences.

Any doubt is `private`: a check that fails, a result that does not validate,
a flaw the check cannot place against the list, and a `safe` verdict whose
public text the scheduler cannot use are all taken as `private`.

**What runs today.** The child adds a file under `agents/` that lists what
runs today and can be attacked: the scheduler on its host, the App and its
token, every credential of `agents/credentials.yaml`, the workflows of
`.github/`, the hosted console, and each service or firmware that is deployed
or released. The check's prompt carries it. A spec that deploys or releases
something new adds it to the file; until the file names a thing, the check
treats a flaw in it as in doubt.

**The public path.** For a `safe` verdict the scheduler files an ordinary
issue as the App: the title and body are the check's public text, with every
panelator marker neutralised as for any model-written text, the advisory's
id, the class label, `validated`, and the `priority` label, so the shortlist
takes it before unlabelled work (design tree R8.Q6). The normal chain builds
it, with the sensitive-path security review where its diff is sensitive, as
for any issue. No stage of that chain is shown the advisory. The ledger row
becomes `public` and names the issue.

This amends the rule that no issue is ever created for a security finding
(spec 008 AC-22, spec 014 AC-9, spec 019 AC-2): it now holds for every
finding not judged `safe`, and the child's spec PR marks those criteria. The
filer itself still decides `security` and creates the draft advisory exactly
as today; only the check opens the public path. The child's implementation PR
also brings `docs/process-spec.md` section 4.2 item 4 in line with design tree
R8.Q5 as it now reads, citing the answer. Item 4 says "Never the public tracker"
and "Fixes go through the sensitive-path review (section 5)". The first sentence
changes for a `safe` finding, as above. The second changes for the public path
only: a public fix goes through the normal chain's review, and gets the security
review only where its diff touches a sensitive path, as for any issue. It does
not get it for every fix, because that would change what decides that a diff
gets the security review, which is protected. The advisory's content is public
once judged `safe`, so the security review's reason for a private fix (that
nothing is yet disclosed) does not apply. Item 4 says so, and it keeps the
sensitive-path review for every fix of a finding not judged `safe`.

**The private verdicts.** For a `private` verdict the row becomes `waiting`
and holds the severity and the proposed fix. The daily notice lists every
`waiting` advisory every day, with its severity and proposed fix, and says
that the private path is not live yet (the answer's last paragraph). Once
section 6 is built, a `waiting` row is taken by the private chain and the
notice only reports it.

**The backlog.** The drafts open when the child is first run are judged like
new ones, most severe first, at a bounded number a day that the child's spec
sets.

## 5. The private repository lane

Child: `private-security-repository-lane`.

**The repository.** A private repository under the maintainer's account,
`adam26davidson/panelator-security` *(author's call)*, with the App installed
on it. It is not a fork: GitHub does not let a fork of a public repository
be private, and a temporary private fork is ruled out by the answer. The
scheduler pushes the public history to it. The maintainer creates it and
installs the App once (section 9); the scheduler does everything else.

**A lane.** The scheduler gains the notion of a lane: the repository a chain
works against, with its own clone, its own worktrees and its own records in
the state directory. The public lane is what exists today. The private lane
is the same chain code against the private repository (ADR 0051). The name
of the private repository is one setting in `agents/scheduler.yaml`; with it
unset the private lane is off and nothing else changes.

**Tokens.** The installation then reaches two repositories, and a stage run
must not. Every token the scheduler hands to a stage run is minted for one
repository only (GitHub's installation access token takes a list of
repositories): a public stage gets a token that reaches
`adam26davidson/panelator` alone, as today in effect, and a private stage
one that reaches the private repository alone. Only the scheduler's own
client holds a token for both. A test asserts that no stage run of either
lane is given a token that reaches the other lane's repository.

**The installation's scope.** The scope check (ADR 0014, ADR 0030) expects
exactly these two repositories once the setting names the private one, and
reports any other scope as it does today. The App's entry in
`agents/credentials.yaml` says the same.

**Readiness.** The scheduler checks, before it uses the lane and once a day,
that the private repository exists, is private, and is reachable with the
App's token. While one of these fails the lane is off: nothing is pushed
there, `waiting` advisories stay `waiting`, and the maintainer is told once
per change of state, with the setup step that is outstanding. A repository
found to be public is never pushed to.

**What is pushed there.** The private repository's `main` is the public
`main`: the scheduler sets it to the public head when a private fix starts,
and whenever the chain's own rules for a moved `main` need the newer head.
It does not follow every public merge, because each push of `main` starts a
workflow run there. Nobody else pushes to the repository.

**Actions there.** *(author's call)* The required tests of a private fix run
in GitHub Actions in the private repository, by the same `ci.yml` and so as
the same `test` check, whose logs are private there. This is what makes the
private chain the public chain's code unchanged, and it is the only way the
private result is certain to be the required check's result (ADR 0051). The
scheduler, which holds `actions: write`, disables every other workflow in
the private repository as soon as the first push has listed them, and
cancels the runs that pushes of its `main` start, since only a pull
request's run gates anything. GitHub gives a private repository a monthly
allowance of Actions minutes. The child's spec measures what one fix uses
against it; when the allowance is used up the lane cannot test, the
maintainer is told at once, and the spec says whether a request for funds
(spec 030) is the answer.

This child starts no chain. It ends with a lane that is ready, tested with a
mocked client, and reported when it is not.

## 6. The private fix chain

Child: `private-fix-chain`.

**Intake.** When the lane is ready, the scheduler takes the `waiting`
advisories, most severe first and oldest first within a severity, and for
the first files an issue in the private repository: the advisory's id, title
and severity, the finding, and the check's proposed fix. The ledger row
becomes `private`.

**One at a time.** *(author's call)* One private fix is in flight at a time.
The private repository's `main` then holds the public `main` plus that fix's
own merged spec and nothing else, which is what lets its fix reach the public
repository as one change (section 7). A fix that pauses on a question of
design section 3 for the maintainer keeps the lane; the notice says so.

**Ahead of ordinary work.** When a stage of the private fix is ready to run,
it takes the next free stage slot before any public issue, whatever that
issue's labels. A running stage is not stopped for it.

**The same chain.** The fix is claimed, specified, planned, built and
reviewed by the chain's existing stages, gates and bounds, run against the
private repository: the spec stage and its review, the question check, the
plan, the implement stage, the scope gate, the ordinary review and the
security review, and the required `test` check on each pull request there.
Every private fix gets the security review, and both reviews must approve,
whether or not its diff touches a sensitive path: the answer's words are
"including the security review" (maintainer answer, question #8005139165).
This adds a case in
which the security review runs and removes none; nothing else about the
sensitive paths, the review criteria or the merge conditions changes. The
spec's pull request merges into the private `main` as usual. The
implementation's pull request is not merged there: where the chain would
merge it, the landing of section 7 takes over.

**What a private stage writes.** A private stage's prompt says that the
finding is confidential and that everything it commits will become public
when the fix lands. So what it commits (the spec, its `## Children` bullet,
code, tests, commit messages) describes the change and not the attack, and
names the advisory's id, never an issue or pull request number of the
private repository, which would point at an unrelated public issue after
the landing. The attack's detail stays in the advisory and the private
issue.

**Numbers.** A spec or ADR number reserved for a private fix is held in the
scheduler's one reservation (ADR 0011) for both lanes until the fix lands or
is given up, so no public spec takes it meanwhile.

**Nothing leaks from a run.** A finding a private stage records in its
`findings` is queued as a security finding, so the disclosure check judges
it before any public issue can come of it. The child lists every place the
scheduler writes outside its host (the public repository, the hosted
console, metrics, notifications) and shows for each that a private fix's
text reaches it only when it is private in the sense of section 2. A
question for the maintainer from a private stage is posted on the private
issue and sent by the notification channel, never to the public repository.

**A fix that is given up.** A private fix the chain abandons, by its
ordinary bounds, frees the lane for the next advisory. Its row goes back to
`waiting` with the reason, and the daily notice lists it as needing the
maintainer's direction.

## 7. Landing a private fix

Child: `private-fix-landing`.

A private fix lands when its implementation pull request in the private
repository has both reviews' approval and a passed `test` check on its head,
and that head contains the private `main`, which in turn contains the
current public `main`. When the public `main` has moved on, the private
`main` is brought up to it first and the chain's rules for a moved `main`
apply in private, so the tests that pass are tests of the tree that will
land.

**The landing commit.** The scheduler makes one commit whose tree is exactly
the tree of the approved head and whose only parent is the public `main`
head that tree was built on. Its message is written by the scheduler from
the fix's spec title and names the advisory's id. No commit, message or
branch name of the private repository is pushed, so no private number
reaches the public repository.

**The public pull request.** The scheduler pushes the landing commit to a
branch of the public repository whose name is of none of the chain's forms
(`issue-<n>`, `spec-<n>`, `design-<n>`), and opens a pull request for it
whose title and body describe the change. The ledger row becomes `landing`.
No stage runs on this pull request. The scheduler merges it as soon as the
required `test` check passes, on these conditions, all checked by the
scheduler: the head's tree is the tree both private reviews approved and
the private `test` check passed; its parent is the public `main` head; and
the public `test` check passed on it. This is the whole public exposure
before the merge: one run of the required check.

**When the landing fails.** When the public check fails, or the public
`main` moves so that the pull request is no longer the tested tree on the
current head, the scheduler closes the pull request, deletes the branch, and
returns the fix to the private lane to be brought up to date, tested and
landed again, ahead of everything else. A landing that did not merge has
shown the change in public, so the maintainer is told at once, with how long
it was visible.

**After the merge.** The row becomes `merged`. The scheduler closes the
private pull request and issue with a note naming the public merge, sets the
private `main` to the public `main`, deletes the fix's branches in both
repositories, releases the reservation of section 6, and takes the next
`waiting` advisory.

## 8. Targets and the end of an advisory

Child: `security-fix-targets-and-advisory-end`.

**Targets.** *(author's call, as the answer asks the spec to propose them)*
The time from the verdict of the disclosure check to the fix's merge on the
public `main`, by the advisory's severity, on both paths:

| Severity | Target |
|---|---|
| critical | 24 hours |
| high | 3 days |
| medium | 7 days |
| low | 14 days |

The clock runs from the verdict, not from the advisory's creation, so the
backlog is not late on the day it is judged; while section 6 is not built,
a `waiting` advisory's clock does not run, and the notice says why. When a
target passes without the merge, the scheduler tells the maintainer once,
at that time, under a fixed label: the advisory, its severity, how late it
is and what it waits on. The daily notice then lists it as late until it
merges. The child also derives, for the metrics, the share of advisories
merged within target.

**A public fix that merges.** On the public path the row becomes `merged`
when the issue the row names is closed by a merged pull request. An issue
that is closed without one (abandoned, or closed as overtaken) sends the
row back to `new`, so the check judges the advisory again.

**The end.** Once a row is `merged`, and where the fix changed something
that is deployed (the scheduler itself, the hosted console, a service) once
that deployment has taken the merged commit, the scheduler ends the
advisory *(author's call)*:

- it publishes the advisory when the fix went by the private path and the
  flaw was in what a user of panelator runs or relies on (`firmware/`,
  `backend/`, `web/`, `sdk/`, `widgets/`), since those users are who an
  advisory warns;
- it closes the advisory in every other case, with the merged pull request
  named in the ledger: a flaw in the delivery system's own tooling, which
  nobody else runs, and every finding that was fixed in public.

The row becomes `ended`. When GitHub refuses the App the publishing, the
advisory stays a draft with its fix merged, and the missing capability
reaches the maintainer once, as spec 014 AC-6 does for a refused creation.

## 9. Setup by the maintainer (one time)

These are the only steps this design asks of the maintainer. They can be
done at any time; the lane of section 5 finds the repository when both are
done.

1. On GitHub, create a new repository: owner `adam26davidson`, name
   `panelator-security`, visibility **Private**. Add no README, no
   `.gitignore` and no licence, so that it is empty.
2. Leave its settings at their defaults. In particular leave Actions enabled
   and Issues enabled.
3. Open the account's Settings, then Applications, then Installed GitHub
   Apps, then Configure beside the `panelator-pipeline` App. Under
   Repository access keep "Only select repositories", add
   `panelator-security` to the list beside `panelator`, and save.
4. When this is done before section 5 is built, the scheduler's scope check
   asks once whether the wider installation is intended (ADR 0030). Answer
   that it is.

## 10. The split

| Section | Child | Waits for |
|---|---|---|
| 3 | `security-advisory-ledger-and-daily-notice` | nothing |
| 4 | `security-disclosure-check-and-public-fix` | section 3: it reads and sets the ledger's rows, and reports through the daily notice |
| 5 | `private-security-repository-lane` | nothing |
| 6 | `private-fix-chain` | section 4, whose `waiting` rows and proposed fixes it takes; section 5, whose lane it runs in |
| 7 | `private-fix-landing` | section 6: it lands what that chain approves |
| 8 | `security-fix-targets-and-advisory-end` | section 4, whose verdict starts the clock and whose public issue it follows |

Sections 3 and 5 start at once and in parallel. Section 4 gives the public
path and the daily list of private findings while the private path is being
built. Section 8 reads the ledger's `merged` state and so needs no code of
section 7; it covers private fixes from the day section 7 sets that state.

## Children

- planned: security-advisory-ledger-and-daily-notice
  title: Security advisories are kept in a private ledger and reported in one daily notice with a next step for each
  brief: Section 3 of this design. The scheduler writes one private record per draft advisory when
    `applyFilerResult` creates it (id, ref, title, severity, affected paths, created time, state), with
    the states of the table in section 3, of which this child sets only `new`, and backfills a record
    for every draft advisory already open. The notice `Security advisory <id>` sent per advisory is
    replaced by one notification a day at most, under one fixed label, listing every advisory whose
    state changed or that waits on something, each with its id, title, severity, affected paths, state
    and next step; a day with nothing to report sends none. The notices of a failed or held advisory
    (spec 014 AC-5) stay. The spec marks spec 008 AC-22 for the notice it replaces. It leaves judging
    an advisory, and every state after `new`, to its siblings.
  class: class:tooling
- planned: security-disclosure-check-and-public-fix
  title: An independent check judges each security advisory, and one that is safe to disclose is fixed by the public chain
  brief: Section 4 of this design. A read-only stage run, independent of the reporting run and of the
    filer, judges each advisory in state `new`, the open backlog included at a bounded daily rate: it
    returns `duplicate` (the newer draft is closed and the row names the older), `safe` with public
    text that describes the change and not the attack, or `private` with a severity and a proposed
    fix; any doubt or failure is `private`. The child adds the file under `agents/` that lists what
    runs today and the check's prompt and result schema. For `safe` the scheduler files an ordinary
    issue from the public text with the advisory's id and the `priority` label, and the row becomes
    `public`; for `private` the row becomes `waiting` and the daily notice lists it every day with
    severity and proposed fix until the private path takes it. The spec marks spec 008 AC-22, spec 014
    AC-9 and spec 019 AC-2, which now hold for findings not judged safe, and its implementation brings
    `docs/process-spec.md` section 4.2 item 4 in line with design tree R8.Q5, including its review
    sentence: a public fix gets the security review only where its diff is sensitive, as for any
    issue; every private fix still gets it. It leaves the private
    repository, the private chain, the targets and the end of an advisory to its siblings.
  after: security-advisory-ledger-and-daily-notice
  class: class:tooling
- planned: private-security-repository-lane
  title: The scheduler gains a private lane: a private repository it mirrors main to, with tokens scoped to one repository per stage run
  brief: Section 5 of this design and ADR 0051. A setting in `agents/scheduler.yaml` names the private
    repository `adam26davidson/panelator-security`; unset, nothing changes. The scheduler gains a lane
    (repository, clone, worktrees and state records) that the chain can be run against, mints every
    stage run's token for that run's one repository, expects exactly the two repositories in the
    installation scope check (ADR 0014, ADR 0030) and in `agents/credentials.yaml`, checks that the
    private repository exists, is private and is reachable before using it and daily, reports a lane
    that is not ready once per change with the outstanding setup step of section 9, never pushes to a
    repository found public, sets the private `main` to the public head on demand, disables every
    workflow there but `ci.yml` and cancels the runs its `main` pushes start. It measures the Actions
    minutes one fix uses against the plan's allowance and says what happens when they run out. It
    starts no chain: intake, the chain and the landing are its siblings'.
  class: class:tooling
- planned: private-fix-chain
  title: An exploitable or doubtful security finding is specified, built, reviewed and tested by the chain in the private lane, ahead of ordinary work
  brief: Section 6 of this design. With the lane ready, the scheduler files a private issue for the
    most severe, oldest `waiting` advisory (the row becomes `private`) and runs the existing chain on
    it in the private repository, one fix at a time, its ready stages taking the next free slot before
    any public issue. The stages, gates, reviews and bounds are the public chain's, with the security
    review on every private fix and the `test` check from Actions in the private repository; the
    spec's pull request merges into the private `main`, and the implementation's is left approved for
    the landing. Private stages are told the finding is confidential and commit text that describes
    the change, names the advisory's id and no private issue or pull request number; reserved spec and
    ADR numbers are held for both lanes; a private stage's `findings` are queued as security findings;
    questions go to the private issue and the notification channel only; and the spec lists every
    place the scheduler writes outside its host and shows that none carries a private fix's text in
    public. A fix that is abandoned frees the lane and returns its row to `waiting`. It leaves pushing
    anything to the public repository to `private-fix-landing`.
  after: security-disclosure-check-and-public-fix, private-security-repository-lane
  class: class:tooling
- planned: private-fix-landing
  title: An approved private fix lands on the public main as one commit that merges as soon as the required test check passes
  brief: Section 7 of this design. When a private fix's implementation pull request has both reviews'
    approval and a passed `test` check on a head that contains the current public `main`, the
    scheduler makes one commit with that head's tree on the public `main` head, with a message it
    writes itself, pushes it to a public branch whose name is of none of the chain's forms, opens a
    pull request that describes the change (the row becomes `landing`), runs no stage on it, and
    merges it once the public `test` check passes and the scheduler has checked that the tree is the
    approved and privately tested one and the parent is the public head. A failed check or a moved
    `main` closes the pull request, deletes the branch, returns the fix to the private lane and tells
    the maintainer how long the change was visible. After the merge the row becomes `merged`, the
    private pull request and issue are closed, the private `main` is set to the public head, the
    branches and reservations are released and the next `waiting` advisory is taken. It leaves the
    targets and the end of the advisory to `security-fix-targets-and-advisory-end`.
  after: private-fix-chain
  class: class:tooling
- planned: security-fix-targets-and-advisory-end
  title: A security fix has a target time by severity, a missed target is reported, and the advisory is closed or published once its fix is merged and deployed
  brief: Section 8 of this design. From the disclosure check's verdict to the fix's merge on the public
    `main` the targets are 24 hours (critical), 3 days (high), 7 days (medium) and 14 days (low) on
    both paths; a `waiting` row's clock does not run while the private chain is not built. A passed
    target is reported to the maintainer once, at that time, under a fixed label, and the daily notice
    lists the advisory as late until it merges; the share merged within target is derived for the
    metrics. A `public` row becomes `merged` when its issue is closed by a merged pull request, and
    returns to `new` when the issue is closed without one. Once a row is `merged`, and the deployment
    of what the fix changed has taken the merged commit where there is one, the scheduler publishes
    the advisory when the fix went by the private path and the flaw was in `firmware/`, `backend/`,
    `web/`, `sdk/` or `widgets/`, and closes it otherwise; the row becomes `ended`. A refused
    publication reaches the maintainer once as a capability question, as spec 014 AC-6 does. It reads
    only the ledger's states and so needs nothing of `private-fix-landing` beyond the `merged` state
    that sibling sets.
  after: security-disclosure-check-and-public-fix
  class: class:tooling
