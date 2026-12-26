# Delivery system design: no human gate on the path to main

Status: design agreed with the maintainer in a brainstorming session,
2026-10-18 to 2026-10-20. Derives from [charter.md](charter.md). Supersedes the
human gates in [process-spec.md](process-spec.md) sections 3 and 5 and in
[specs/001-scheduler-core](../specs/001-scheduler-core/spec.md) sections 3, 5
and 8. It is broken into specs in section 11. Calls the maintainer made are
stated plainly. Calls made by the design author and not discussed with the
maintainer are marked *(author's call)*; the builder may revisit those with a
reason.
Parent: docs/charter.md

## 1. Intent

The [charter](charter.md) asks for a system that delivers the product on its
own, improves itself, and needs the maintainer only for high-level direction.
Today the scheduler stops for a human in about ten places (`needs-human`,
`needs-spec`, `needs-design`, `needs-clarification`, `security-review`, the
automation-change gate, spec approval). Every one of those either goes away or
becomes work for an agent. The pipeline gains standing agents, measurement,
reflection, reach beyond GitHub, and a console where the maintainer sees and
steers it.

## 2. Goals, non-goals, anti-goals

Goals:

- No part of the path from a filed issue to a merge on `main` waits on a
  human, except for the three kinds of question in section 3.
- The system adds its own agents, changes its own code and process, picks its
  own metrics, and acts directly on operational problems.
- The maintainer is reached on Telegram and can answer in seconds; the system
  resumes immediately on a reply.
- The maintainer can see the system's state and history, and set or lock its
  parameters, from a phone, tablet or desktop.

Non-goals:

- Changing the product's own hosting, budget or degradation ladder
  ([product-spec](product-spec.md) 5.4, 5.5). Those stay as specified.
- Community-filed intake. The authority rule (only issues from the pipeline's
  bot are worked) stays.
- Designing the console's final look here. Mockup A (section 9) is a
  direction; the console's own design stage produces the design.

Anti-goals (failure even if everything technically works):

- The system drifts from the charter, or edits it.
- The maintainer is asked things an agent could have decided.
- An agent quietly makes a product decision, or an uncertain large technical
  one, that was the maintainer's.
- The system games its own metrics: success is redefined so the numbers look
  better.
- The delivery system's spending touches the product's budget, or the reverse.
- An agent contacts a new outside party without the maintainer's approval.

## 3. When the system reaches the maintainer

Only for:

1. **Product decisions.** Big-picture choices about what panelator is and
   what it promises its users: audience, scope and non-goals, built-in
   widgets, milestones, trust and privacy promises, money and hosting (the
   kinds of decision recorded in `product-spec.md`). That a user could
   notice a change does not make it a product decision: a slightly slower
   response, a layout or wording choice within an agreed design, or any
   other detail that keeps the product's promises is decided by agents (UI
   and UX detail by the design stage and its visual review).
2. **Large technical decisions with real uncertainty.** Large means costly to
   reverse (language, runtime, database, major structure). Real uncertainty
   means sensible options remain after the agent's own investigation, and the
   choice turns on the maintainer's priorities or direction. A large decision
   with one clearly right answer proceeds on the agent's judgement and is
   recorded as an ADR in `docs/decisions/` with its reasoning.
3. **What agents cannot do.** Physical actions (recovering a bricked test
   board), credentials and access, funds, and first contact with a new outside
   party (section 7).

Every other blocker is resolved by agents (section 4).

**Who judges.** The agent that wants to ask writes the question; a second
independent reviewer (section 6.3) checks that it belongs in one of the three
kinds above before it is sent. If it does not, it goes back to the asking agent
as "decide it yourself", with the reviewer's reasoning. *(author's call)*

**What a question looks like.** A short proposal from the strongest available
model: the options, the cost of each, and a recommendation (as process-spec
4.2 step 3 already describes for design flaws). Simple choices carry Telegram
reply buttons; free text always works. *(author's call on buttons)*

**What happens while it waits.** The work that raised the question stops until
the maintainer answers. It releases its concurrency slot so other work
continues. On a reply it returns to the shortlist ahead of everything else and
resumes where it stopped. If unanswered for 24 hours, one reminder is sent.
After that it stays paused, listed on the console's Questions screen and in
each reflection plan, and is never abandoned without the maintainer. A reply
that is itself a question or a request for more detail gets a follow-up from
the stage that asked, and the work stays paused; such an exchange does not
count against any bound.
*(author's call: slot release, priority on resume, reminder, no timeout,
follow-ups)*

**Recording.** Every question and answer is logged in the questions log
(feeds the "questions per week" and "answered 'obvious, just do it'"
measurements, which tune the threshold), and the decision is written where it
belongs (section 10): a product answer into `product-spec.md` or the relevant
top design, a technical answer into the spec or an ADR. Every recorded answer
is marked with its question comment id. *(author's call: the marking)*

## 4. The chain with no human stops

Replaces the `needs-human` rows of spec 001 section 5 and the gates in section
8 that route to a human.

| Situation (spec 001 today) | New behaviour |
|---|---|
| plan or implement failed twice; scope violated twice; fix loop exhausted (`needs-human`, AC-10, AC-13) | **Rescue:** one more attempt on the strongest available model (Fable, or Opus when Fable is limited, ADR 0003 amendment 2026-11-17) with the full history of attempts, results and review findings. If it fails: the PR is closed and its branch saved as a patch, and the issue is planned again from scratch. If re-planning also fails: the issue goes to the spec agent, on the theory that the spec is wrong. If the spec agent finds nothing to change, it may escalate as a large technical question; if the section 3 check sends that back as "decide it yourself", the spec agent must pick an approach and the chain runs once more on it. If that fails too, the issue is labelled `abandoned` with the full record and left open for spec C to re-triage, a finding is filed, and delivery reflection picks it up. The maintainer is told, for information only, with no request to act; C's re-triage is the recovery path. *(author's call: the terminal state)* |
| review returns `escalate` | The review result must carry a reason classified as one of section 3's kinds, or as "other". A section 3 kind goes to the maintainer; "other" becomes input to a rescue attempt. Exception: when the fix requires changing the issue's own spec, the implementation PR and the claim are kept, and the objection goes to the spec agent for a revision that is reviewed and merged separately; then the plan is updated as needed, and the existing PR is fixed, verified and reviewed again. Ordinary escalations, section 3 approvals, the per-issue bounds and the required independent reviews stay as they are (maintainer answer, question #7886801654). |
| security finding on a sensitive path (AC-11, `security-review`) | Fix loop with the finding as input, then a fresh security review by an independent reviewer (section 6.3). Reaches the maintainer only if a finding raises a section 3 question. |
| `needs-spec`, `needs-design` (AC-7, AC-8) | Work for the spec agent: write or complete the spec, or run the design stage to produce the design artifacts. |
| plan returns `spec_gap` (AC-9, `needs-clarification`) | The spec agent answers each question. Technical answers are written into the spec and marked as the agent's call. Only section 3 questions reach the maintainer. |
| spec approval by the maintainer (process-spec 3) | The maintainer's sign-off is the grilling session, where direction is set. The spec drafted from it is checked by an agent against the grilling record. Bug, debt and tooling specs, and the system's specs for its own work, never need the maintainer unless they contain a section 3 question. |
| automation-change gate (AC-12) | Removed. Changes to `tools/scheduler/` and `agents/` go through normal review plus the protections in section 5. |
| authority gate (AC-6) | Unchanged: it is intake defence, not a merge gate. |

The **spec agent** is a new agent stage, strong tier. *(author's call: one
agent for spec writing, spec gaps and design-artifact requests; the builder may
split it.)*

Bounds still apply: a rescue, a re-plan and a spec revision are each counted
per issue, and the counts are chain configuration like the existing fix bound,
not something a prompt can change.

Which failures spend these bounds is the maintainer's direction of
2026-11-17, recorded in
[ADR 0015](decisions/0015-host-outage-pauses-scheduler.md): a host that
cannot work pauses the scheduler; only an issue's own failures spend its
bounds. *(author's call: this pointer; the direction it points to is the
maintainer's, recorded in ADR 0015)*

**Two tracks.** An issue whose whole fix is a correction to a landed spec's
text or to the tests and code that spec already covers takes the correction
track: plan, implement, verify, review, security review where the diff is
sensitive, merge, all in one PR. The findings filer or the spec stage chooses
it, and the plan stage confirms or refuses it. Review rejects a change on that
track that adds behaviour no spec describes. Every other issue keeps the
spec-first track. *(author's call: ADR 0025, spec 200)*

**An issue that needs no change.** The spec stage or the plan stage may claim
that an issue needs no change, on one of two grounds: the issue names a
condition for its own closing and that condition holds on `main`, or what the
issue asks for already holds on `main`. The stage closes nothing itself: an
independent reviewer (section 6.3) reads `main` and confirms or refuses the
claim. A confirmed claim closes the issue with a comment carrying the claim,
its evidence and the reviewer's reasoning. A refused claim returns the issue to
the stage, once per chain. Abandonment and the bounds are unchanged.
*(author's call: ADR 0047, spec 393)*

## 5. The charter and self-modification

- `docs/charter.md` is the only document agents may not change. Requests to
  change it go to the maintainer on Telegram (charter, last paragraph).
- **Enforcement is by AI review, as the maintainer chose.** No GitHub ruleset.
  `docs/charter.md` is added to `agents/sensitive-paths.txt`, so any PR
  touching it gets the security review profile, whose instructions say to
  reject any change to the charter. *(author's call: the sensitive-path route)*
- Everything else, including the scheduler, `agents/`, the process spec, and
  this document, may be changed by the system through a reviewed PR. Changes to
  the scheduler and `agents/` must keep the recorded end-to-end chain tests
  passing, and are reviewed by an independent reviewer (section 6.3).
- **The maintainer's recorded decisions are protected.** Protected are: the
  statements in this document not marked *(author's call)*, section 3 itself,
  the recorded product decisions in `product-spec.md`, and the decision entries
  in `docs/design-tree.md`. Not protected are statements marked *(author's
  call)* and the editorial and tracking parts (the section 11 table, section
  12, the children lists); those change with an ordinary reviewed PR. A change
  to a protected statement is a section 3 question, always sent to the
  maintainer by the question check. A PR may otherwise change one only by
  citing a maintainer answer the scheduler can verify: an answered entry in the
  questions log, referenced by its question comment id. `docs/product-spec.md`,
  `docs/design-tree.md` and this document are added to
  `agents/sensitive-paths.txt`, so the security review enforces it (spec 006).
  *(author's call: the mechanism)*
- process-spec section 5's "changes to the automation need a human-approved
  spec, always" is replaced by the points above.

**Firmware and the test board.** Firmware is tested on a real test board
attached to the laptop (the HIL rig, process-spec 6.1). process-spec 5's "one
human release action" is removed. Until spec G lands there is no promotion
from beta to stable at all; once it lands, promotion is automatic when the
board's tests pass, under G's criteria. If a test bricks the board, recovery is a
physical action: the system tells the maintainer and pauses firmware work until
the maintainer confirms the board is back. *(author's call: the pause)* The
criteria for automatic promotion (which HIL tests, any soak time on beta) are
left to the spec that builds it.

## 6. Standing agents and how far they may act

### 6.1 Registry

The scheduler runs more than the issue chain. Each standing agent is a file
under `agents/` (alongside today's `agents/stages/`), with its trigger
(schedule or event), harness, model, bounds, input and output schemas. Adding
a file adds an agent; the system creates agents itself by PR, without the
maintainer's approval. *(author's call: file-per-agent format, mirroring stage
definitions)*

Event triggers include at least: a merge, a finding appended to the queue, a CI
failure on `main`, an infrastructure alarm, a maintainer reply, a credential
nearing expiry.

Initial roster:

| Agent | Woken by | Produces |
|---|---|---|
| Issue chain | a shortlisted issue | merged PRs |
| Spec agent | the chain (section 4) | spec edits, design artifacts, questions |
| Findings filer | new records in the findings queue | issues, discards with reason, escalations (process-spec 4.2) |
| Infra health | alarms, plus a periodic sweep | direct actions, findings (the ops-watcher slot of process-spec 4.4) |
| Credential check | daily, and before known expiry dates | early Telegram warnings; automated renewals where possible |
| Delivery reflection | weekly, or after N merges | a plan: bottlenecks and metric trends |
| Charter reflection | weekly | a plan: the system against each charter clause, including whether new agents are needed and whether the console (section 9) still gives the maintainer the visibility and control the charter asks for; and a review of every time the maintainer was contacted in the period, filing an issue to automate each recurring kind (the charter's "expand the scope of what can be automated") |
| Meta-reflection | monthly | a plan: whether the metrics and the reflections themselves are working |
| Action audit | periodically | findings about direct actions that went wrong |

Schedules are parameters (section 9). *(author's call: the initial
cadences above)*

**A reflection's plan is actionable** (charter): it comes out as issues, each
linked to the plan, which the chain then builds. Changes that fit level 1
below may be applied directly and are listed in the plan.

### 6.2 Three levels of action

1. **Act directly.** Operational and reversible, within limits that already
   exist: restart a service, rerun a job, scale resources within the AWS cap,
   rotate a credential, change a parameter set to auto, pause an agent.
2. **Reviewed PR.** Anything that changes repository content: code, agent
   definitions, specs, the process spec, the scheduler. Bigger directional
   changes (a new agent, a redesigned stage, a new metric) carry a design
   write-up in the PR, and review judges the design as well as the code.
   A PR that adds an agent, a parameter or a metric includes its console
   exposure (section 9), or files an issue for it, so the console keeps up
   with the system. *(author's call)*
3. **Ask the maintainer.** Section 3.

Guards on level 1 *(author's calls)*:

- Every direct action is recorded: what, why, which agent, and how to undo it.
- Locked parameters and the AWS cap cannot be changed by the system. The
  scheduler enforces this in code, not in a prompt. The maintainer trusts the
  system to keep honouring locks even though it can change that code through
  reviewed PRs; no store outside the system's reach is built for now.
- The action audit agent reviews the log; a kind of action that goes wrong
  repeatedly is moved to level 2.

### 6.3 Independent reviewers

Wherever this document asks for an independent reviewer (the section 3
check, security re-review, review of changes to the scheduler and `agents/`),
what is required is a fresh session with no context from the work under
review. A model from the other vendor is used when its quota allows; the
maintainer does not plan to grow the OpenAI plan for this, so the normal
fallback is a Claude model, and the same Claude model in a fresh session
counts as independent. Which one was used is recorded with the review. pi
reviewers run with spec 004's read-only tool default; container isolation is
needed only before pi runs write-capable stages unattended. *(author's call
on the last point)*

**A review after the scheduler's own update from `main`.** Approvals stay
bound to the reviewed head. When the scheduler merges `main` into the branch
of an approved pull request, verify and every required review run again on
the new head, the security review included, each a fresh run with its own
verdict. A review that runs only for that reason is told so: that the pull
request was already approved on the earlier head, that the head moved only
through the scheduler's own update from `main`, whether the pull request's
own patch is unchanged, and what `main` brought in. When the patch is
unchanged, the reviewer judges whether `main`'s changes affect the pull
request and carries the rest forward from the earlier review. The security
review gets the same context, with the record of its own earlier review, and
is scoped the same way. When the patch did change, the review is as on any
new head (maintainer answer, question #8003529078).

**A review after a stacked update.** While one pull request holds the next
merge, the scheduler may merge the head of the pull request ahead of an
approved pull request that waits (the holder's head, or the head of one
already stacked behind it, each of which is `main` plus pull requests that
are approved and not yet merged) into that pull request's branch, so that
its checks and reviews run while the holder's run. The paragraph above holds for such an update:
approvals stay bound to the reviewed head, verify and every required review
run again on the new head, and each review is told how the head moved
(through the scheduler's own merge of that head, not of `main` alone),
whether the pull request's own patch is unchanged and what that head brought
in, and is scoped in the same way when the patch is unchanged. For a stacked
head the scope gate, the decision that a diff is sensitive and the reviews
read the pull request's own patch against the head it was stacked on. It
merges only when `main` holds exactly that head's tree and the merge gives
the tree that was checked and reviewed, and before the merge request the
scheduler reads the changed files again as the difference between `main`
and the head and refuses the merge when they are not the files the scope
gate and the reviews judged (maintainer answer, question #8076934194). The
design is `docs/designs/stacked-merge-updates.md`.

## 7. Measurement

- **Raw events, derived metrics.** Every run, stage, merge, CI result, review,
  finding, direct action, question and answer, queue and shortlist wait time,
  time paused waiting on the maintainer, concurrency slot occupancy, and AWS
  cost record is stored as a raw event and never discarded. A metric is a query over those events, so a
  new metric can be computed back over the whole history. This replaces
  process-spec 7's "raw events in the backend's Postgres": the delivery
  system's data lives in its own store, separate from the product's backend.
  *(author's call: separation; the store itself is left to the builder)*
- **Reflection chooses metrics.** The maintainer chose that metrics are
  discovered and changed by the reflection agents as the project moves through
  stages, not fixed up front.
- **Seed set,** so reflection has a starting point on day one *(author's
  call)*: issue-to-merge time (speed), merged issues per week split product vs.
  system (delivery), rework and post-merge defects (quality), cost per merged
  issue (spend), and questions to the maintainer per week (autonomy).
- **Against gaming.** A metric change is a level 2 change with a design
  write-up. The reviewer judges it against the charter's goals, not against
  whether the numbers improve. A replaced metric keeps being computed beside
  its replacement for a few weeks, so a jump caused by the switch alone is
  visible. Meta-reflection's main job is to check that the metrics still track
  what the charter asks for. *(author's calls)*

## 8. Beyond GitHub

**Telegram.** Scope for spec A is the question conversation: a question,
the maintainer's replies, the agent's follow-ups, pushback, until the
decision is settled. Intake and grilling over Telegram (process-spec 4.1, 6.3)
are a later spec. *(author's call)* The "grilling record" that spec B's
check reads is what process-spec 4.1 already prescribes: the GitHub issue the
grilling session posts, carrying the design tree and spec draft.

The scheduler (or a companion service, process-spec 6.3 already
specifies a persistent long-polling process) holds a Telegram long-poll
connection open at all times. A reply wakes the system immediately; there is
no timer. The reply resumes the agent session that asked, with its context,
which answers in the same thread within seconds. If the laptop was asleep,
Telegram holds the update and the system picks it up on wake and says so.
*(author's call: the "picked up your reply" message)* Telegram carries
questions, credential and fund requests, first-contact requests, alerts and
reminders.

**AWS for the delivery system.**

- The delivery system gets its own AWS account in the same organization as the
  product's. The charter's monthly cap applies to that account only; the
  product's spend is governed by product-spec 5.5. Agents may operate the
  product's account (for example infra health restarting a service) within the
  product's rules. *(author's call: separate accounts)*
- The cap is enforced by AWS Budgets: an alert to the maintainer at 80%, and at
  100% a budget action that blocks creating new resources, which the system's
  own code cannot override. Because AWS cost data lags up to a day, the
  scheduler also keeps its own running estimate and stops launching new
  resources before the line. *(author's calls)*
- Before launching anything, an agent states the expected monthly cost; if it
  does not fit under what is left, it becomes a funds request instead.
- The system forecasts the month's spend daily and acts early when the
  forecast exceeds the cap: shrinking or stopping what it does not need, or
  asking for budget days ahead. The maintainer expects good planning to make
  hitting the cap rare.
- The laptop stays a working fallback home: whatever moves to the cloud, the
  system keeps the ability to run on the laptop again, so a missed forecast
  means slower, not stopped. Hitting the actual cap is an incident sent to the
  maintainer and treated by reflection as a planning failure.
- Token spend is bounded by the maintainer's Anthropic and OpenAI
  subscriptions (charter); no separate cap.

**Credentials** *(author's calls)*: kept in an encrypted store on the laptop;
agents use them through wrappers, as with today's `gh` wrapper, and never see
the secret. A request names the exact access needed and gives step-by-step
setup. Least privilege. The credential check automates renewal wherever the
provider allows.

**Funds.** Requested from the maintainer on Telegram, with what for, the amount,
and the charter goal it serves.

**First contact.** Before an agent contacts any outside party for the first
time (a vendor, a support desk, a contributor), it asks the maintainer on
Telegram: who, why, and what it would send. Once approved, later contact with
that party proceeds. This is the maintainer's choice "for a start" and is a
locked parameter, `first_contact_needs_approval`, on by default.

## 9. The console

The maintainer's interface (charter). Built for **mobile, tablet and desktop**;
every screen is designed and reviewed at all three sizes.

- **Home, direction "A" (chosen by the maintainer from three mockups):** a
  banner for open questions to the maintainer; one large card for the
  current issue with its stage progress (plan, implement, verify, review, fix,
  merge), model, elapsed time and cost so far; "up next"; then four stat
  tiles (merged per week, median issue-to-merge, rework, AWS spend against
  the cap). On wider screens the extra width is the design stage's to use.
- **Other screens** *(author's call on the set)*: Questions (open and answered,
  linked to the Telegram thread and the decision record); History (metrics
  over time, including old and new side by side after a metric change);
  Actions (the direct-action log, each with undo); Agents (last run, next run,
  cost, pause); Parameters (each with an auto or locked switch).
- **Parameters at the start** *(author's call on the list and values)*: AWS cap
  (locked); ratio of work on the system vs. the product (auto, starting with
  most work on the system as the charter allows; replaces process-spec 4.5's
  fixed 2:1); agent schedules (auto); concurrency slots (auto);
  `first_contact_needs_approval` (locked, on). The system may add parameters.
  The parameter store (auto and locked, enforced in code) and the shortlist's
  use of the ratio belong to spec C; the console shows and sets them.
- **Hosting and access** *(author's calls)*: hosted in the delivery system's
  own AWS account, counted against its cap. Nothing connects in to the laptop:
  the scheduler pushes state to the console, and changes made in the console
  (a parameter, an undo, a pause) are pulled by the scheduler over a held-open
  connection, as with Telegram. Sign-in with GitHub, allowed only for the
  maintainer's login.
- **Design first.** Per the charter, the console goes through a dedicated
  design stage with design tools and visual review by the model before
  implementation. This makes the console the first job of the design stage
  (section 11, spec E). Mockup A is that stage's input, not its output.
- **Package.** A delivery-system package separate from `web/`, reusing the web
  app's React toolchain so there is one front-end stack. *(author's call)*

## 10. Design hierarchy

The maintainer chose to formalize how direction becomes code: designs split
into sub-designs or specs, specs into plans, plans into PRs. Every artifact has
exactly one parent, so the system can trace any change up to the charter and
any design down to the code it produced.

```
docs/charter.md                         root; only the maintainer changes it
├── docs/product-spec.md                top design for the product
│   ├── designs, any depth
│   │   └── specs/NNN-<slug>/spec.md
│   └── specs (small work may hang directly off a top design)
└── docs/delivery-system-design.md      top design for the delivery system
    └── ... same shape
spec ──> plan (state directory, issue comment) ──> PR
```

Rules:

- **One document type for designs, any depth.** A design states its parent and
  lists its children, each a design or a spec. Each child names its parent.
  Sub-designs live in `docs/designs/<slug>.md`. *(author's call: location)*
  The two top designs stay where they are.
- **A design must have at least two children;** a design with one child is a
  spec and is written as one. This replaces a depth limit.
- **Small work skips layers.** Bug, debt, dependency and tooling specs may name
  a top design as their parent directly.
- **Specs gain a `Parent:` line** in the status block (spec 001 section 10 field
  set), alongside the existing "Derives from" links, which keep pointing at
  research and ADRs.
- **Decisions sit where they belong.** Product decisions and uncertain large
  technical choices (section 3) are recorded in the upper designs; lower
  designs and specs are agent territory. A spec that would contradict its
  parent is a change to the parent first, made as a reviewed PR (level 2).
  A maintainer's product answer is written into `product-spec.md` (or the
  relevant top design) through a reviewed spec PR that cites the logged
  answer; a technical answer goes into the spec or an ADR. Each is marked with
  its question comment id, and changing marked text without a newer logged
  answer is a review finding. *(author's call)*
- **Enforced in code.** The spec-present gate rejects a spec whose parent does
  not exist or does not list it as a child. A design-tree check (part of the
  same gate module, run in CI) rejects designs with fewer than two children,
  dangling links and cycles.
- **Staleness.** When a design changes, the system walks its descendants and
  files a finding for each spec or design whose content may no longer fit.
  Reflection flags designs with children missing a spec and specs with no
  implementation. *(author's call: findings, not automatic rewrites)*

This document's own children are specs A to G below (F split into F1 and F2;
E into spec 029, the design stage, and spec 051, the console, both children
of this document). *(author's call: this sentence describes the breakdown,
as the `## Children` section does)* Agents keep the sentence before this
one in line with the `## Children` section through ordinary reviewed PRs;
that permission covers that sentence only, and every other unmarked
statement of this section stays the maintainer's
(maintainer answer, question #6819390363). The existing specs
001 to 005 get `Parent: docs/delivery-system-design.md` as part of B.

## 11. Breaking it into specs

Each becomes a spec under `specs/NNN-<slug>/` in the section 10 field set of
spec 001. The maintainer does not approve them individually: this document is
the direction, and the system writes the specs and builds them through the
pipeline, reaching the maintainer only for section 3 questions.

Order *(author's call)*: B first, because until it lands the old gates still
make every scheduler PR wait for the maintainer's `validated` label and stop
on security findings. Until A exists, a question for the maintainer is posted
as an issue comment that @-mentions the maintainer, the 24-hour reminder
likewise, and the existing notify interface logs both (spec 006). B (spec
006) is built by hand in a supervised session, not through the pipeline,
because under the old gates the pipeline would stop on it for the maintainer.
Then A,
and the rest in the order C, D, F1, E, F2, G (each depends on the ones
before). F is split so
that the AWS account and cap enforcement exist before E hosts the console in
that account. *(author's call: the split)*

The breakdown into specs is the `## Children` section at the end of this
document, where each child's row letter and issue are recorded. Children that
do not exist as files yet are listed there as planned children, and the
scheduler files one issue for each when this document changes on `main`
(spec 031). *(author's call: the table became the children list)*

The findings filer (spec 001's out-of-scope list calls it "spec 004"; that
number has since been used) belongs with C. *(author's call)* Spec numbers in
spec 001's out-of-scope list (002 shortlist, 003 Telegram, 004 filing agent)
are stale and are corrected as part of B.

## 12. Documents this changes

- `docs/process-spec.md`: section 2 (the maintainer's place is section 3 of
  this document, not "one gate"), section 3 (spec row), 4.5 (ratio becomes a
  parameter), 5 (automation rule, sensitive-path blocking, stable promotion),
  7 (storage). Section 1's piece table gains the charter above it.
- `specs/001-scheduler-core/spec.md`: AC-7 to AC-13, the section 5 table, and
  section 8 rows for spec present, UI design present, automation change,
  ready, scope, sensitive path and fix loop.
- `agents/sensitive-paths.txt`: add `docs/charter.md`, `docs/product-spec.md`,
  `docs/design-tree.md` and this document.
- `specs/README.md`: spec approval wording, the `Parent:` line, and the design hierarchy rules of section 10.
- `docs/product-spec.md` and this document: a children list each.

## 13. Left to the builder

- The event store's technology and schema.
- The agent definition file's exact fields, and how event triggers are wired
  into the scheduler's poll and wake model.
- Whether the Telegram long-poller lives in the scheduler process or a
  companion service.
- How a resumed session is driven in each harness (Claude Code `--resume`,
  pi's session id).
- The console's stack details within "reuse the web app's toolchain", and how
  state is pushed and changes pulled.
- The precise rescue, re-plan and spec-revision bounds.
- Promotion criteria for firmware stable.

## Children

- `docs/designs/hardware-lifecycle.md` (rig evidence, prototype tracking, read-only order reconciliation, inventory and acceptance; #1186–#1188)
- `docs/designs/data-protection-and-recovery.md` (delivery host inventory, encrypted backups, independent archives and tested recovery)
- `specs/001-scheduler-core/spec.md`
- `specs/002-pipeline-smoke-run/spec.md`
- `specs/003-stage-scope-runtime-max/spec.md`
- `specs/004-pi-tool-names/spec.md`
- `specs/005-keep-unpushed-commits/spec.md`
- `specs/006-no-human-stops/spec.md` (row B, built by hand)
- `specs/007-telegram-channel/spec.md` (row A, issue #9)
- `specs/008-agent-registry/spec.md` (row C, issue #10)
- `specs/009-postponed-chain-holds-slot/spec.md`
- `specs/010-approve-esbuild-build/spec.md`
- `specs/011-asking-stage-keeps-its-work/spec.md`
- `docs/designs/metrics-reflection.md` (row D, issue #15, abandoned; its children's issues are #93, #94 and #95)
- `specs/013-quota-planning/spec.md`
- `specs/014-filer-batch-integrity/spec.md`
- `specs/015-chain-keeps-its-work/spec.md`
- `specs/016-fair-slot-scheduling/spec.md`
- `specs/017-read-only-stages-not-told-to-run-tests/spec.md`
- `specs/018-filer-class-labels/spec.md`
- `specs/019-filer-collapses-identical-records/spec.md`
- `specs/020-failure-finding-does-not-wake-its-agent/spec.md`
- `specs/021-stale-spec-text-after-008/spec.md`
- `specs/022-delivery-aws-account/spec.md` (row F1, issue #37)
- `specs/023-waiting-claim-is-not-stalled/spec.md`
- `specs/024-rebase-respects-merged-main/spec.md`
- `specs/025-filer-results-and-wakes/spec.md`
- `specs/029-design-stage/spec.md` (row E, the design stage, issue #38)
- `specs/030-beyond-github/spec.md` (row F2, issue #39, abandoned 2026-11-05 with its work unmerged; its store, catalogue, App-key rule and `cred` commands (AC-1, AC-2, AC-3's key rule, AC-4) are built by issue #131 through spec 069; its remaining criteria are built by issue #257 through spec 099)
- `specs/031-design-files-children/spec.md`
- `specs/032-spec-008-lists-advisory-lookup/spec.md`
- `specs/033-rerun-workflow-permission/spec.md` (issue #53)
- `specs/034-claim-drops-slot-field/spec.md` (issue #55)
- `specs/035-pnpm-pinned-and-install-before-run/spec.md` (issue #56)
- `specs/036-main-checks-watcher-needs-subscriber/spec.md` (issue #57)
- `specs/037-filer-apply-lists-open-issues-once/spec.md` (issue #58)
- `specs/038-param-mode-leaves-the-action-log/spec.md` (issue #59)
- `specs/039-spec-pr-marks-superseded-text/spec.md` (issue #60)
- `specs/040-held-work-per-branch/spec.md` (issue #68)
- `specs/041-registry-validates-standing-definitions/spec.md` (issue #70)
- `specs/042-poller-handler-failure-is-not-an-outage/spec.md` (issue #74)
- `specs/043-telegram-connects-with-backoff/spec.md` (issue #75)
- `specs/044-conversation-turn-outside-a-conversation-is-an-invalid-result/spec.md` (issue #76)
- `specs/045-standing-agent-waits-out-network-outage/spec.md` (issue #78)
- `specs/046-agents-md-conditions-pnpm-test-on-a-shell/spec.md` (issue #80)
- `specs/047-spec-017-cites-stages-section/spec.md` (issue #81)
- `specs/048-bin-drops-dead-finding-queued-listener/spec.md` (issue #83)
- `specs/049-plan-prompt-names-the-directory-scope-entry/spec.md` (issue #84)
- `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md` (issue #100)
- `specs/051-console/spec.md` (row E, the console, issue #101)
- `specs/052-spec-pr-lists-its-new-sub-design/spec.md` (issue #102)
- `specs/053-incomplete-implement-run-keeps-its-work/spec.md` (issue #106)
- `specs/054-ci-installs-chromium-with-its-libraries/spec.md` (issue #107)
- `specs/055-design-stage-lint-runs-in-ci/spec.md` (issue #108)
- `specs/056-check-failure-history-keeps-the-failing-lines/spec.md` (issue #109)
- `specs/057-design-stage-e2e-run-carries-held-work/spec.md` (issue #110)
- `specs/058-loop-test-polls-for-the-started-chain/spec.md` (issue #111)
- `specs/059-full-disk-postpones-runs/spec.md` (issue #114)
- `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` (issue #115)
- `specs/061-claude-adapter-reports-api-retries/spec.md` (issue #117)
- `specs/062-capability-answer-settles-nothing/spec.md` (issue #122)
- `specs/063-pipeline-stopping-finding-ranks-first/spec.md` (issue #123)
- `specs/064-disk-sweep-and-infra-health/spec.md` (issue #124; the infra health agent of row F2, taken over from spec 030)
- `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md` (issue #125; the scheduler reserves spec and ADR numbers, ADR 0011)
- `specs/066-filer-files-blocked-issues/spec.md` (issue #126; the filer files issues blocked on their predecessors)
- `specs/067-incomplete-request-is-sent-back-for-completion/spec.md` (issue #129; an incomplete credential, funds or first-contact request is sent back for completion, ADR 0012)
- `specs/068-beyond-github-aws-and-events/spec.md` (issue #130; row F2, second part: the AWS and event half of spec 030)
- `specs/069-github-app-key-check-signs-with-the-stored-key/spec.md` (issue #131; the `github-app-key` check signs with the stored key; a `wrapper: none` entry's check is a scheduler probe; carries spec 030's store, catalogue and `cred` commands, which the probe stands on; the `cred` commands are the action kinds `cred_set`, `cred_check`, `cred_import` and `cred_remove`)
- `specs/098-web-ui-profile/spec.md` (issue #206; the `web-ui` profile: `profile.yaml` with the backend profile's shell tools and `review-criteria.md`, instructions that build TypeScript and React packages on the spec 029 AC-6 catalog against the spec's merged `design/`, review criteria holding the implementation to the design's renders at the three viewports, every named screen state built and tested, 44 CSS pixel tap targets, WCAG AA contrast and the design's tokens; `web-ui` added to the plan prompt's implementation-profile sentence as spec 077 AC-4 requires)
- `specs/070-test-board/spec.md` (row G, issue #132; supersedes issue #40; the HIL workflow, suite and beta publication are the firmware's own, written against its section 8, ADR 0013)
- `specs/290-hil-results-survive-main-advancing/spec.md` (issue #623; discover HIL checks through the configured workflow's available main-branch run history, so late results and old reruns still update the board and the measured image's soak after main advances; amends spec 070 AC-9)
- `specs/296-stable-release-supersedes-older-betas/spec.md` (issue #633; a recorded stable release, however it became stable, makes `latest` false for the builds it descends from and supersedes the beta releases among them at every tick, and the scheduler promotes only at a tick that has just read the releases and the HIL results, so an older beta is not promoted after a newer build was published as stable by hand; amends spec 070 AC-10)
- `specs/071-spec-pr-moves-its-spec/spec.md` (issue #133; a spec PR can move its spec: the result names the new path and the scheduler rewrites the issue's `Spec:` line)
- `specs/072-plain-credential-file-reminder/spec.md` (issue #139; a plain credential file left after its import is a weekly reminder to the maintainer, not a credential check finding; the Telegram poller reads `telegram-bot` from the store)
- `specs/073-reflection-reads-planned-children/spec.md` (issue #141; the delivery reflection reads planned children from `designTreeReport`, which reports a file child's `exists` and a planned child's `dead`; amends spec 028 AC-1 and AC-5)
- `specs/074-children-scan-records-issue-filed/spec.md` (issue #142; the children scan's issue filing is one of spec 026's recorded creations: spec 026 AC-2 and section 5 name it, and a test asserts its `issue.filed`)
- `specs/075-spec-006-split-closes-issue/spec.md` (issue #143; spec 006 AC-4 and its chain table name spec 031 AC-9's split, which closes the issue `done` instead of escalating; marks on spec 006)
- `specs/076-one-marker-neutraliser/spec.md` (issue #144; one neutraliser for every `panelator-` marker, to a fixed point, applied by every scheduler writer of an App-authored body or comment; the filer's merge guard matches the whole marker; marks on specs 014, 028, 031 and 066)
- `specs/077-plan-names-its-implementation-profiles/spec.md` (issue #145; the plan prompt names each domain's area and the domains with an implementation profile, `backend` for `tools/`, `agents/` and the scheduler; the plan's domain check accepts only an implementation profile and its reason names them; marks on spec 001 section 9)
- `specs/078-children-scan-repairs-blocked-comment/spec.md` (issue #146; the children scan posts a blocked comment it failed to post when the App put the `blocked` label on its own child issue, then judges unblocking as spec 031 AC-6; a design's planned children are filed in dependency order; marks on spec 031 AC-4 to AC-6)
- `specs/079-rerun-proof-spares-head-run/spec.md` (issue #149; spec 033's re-run and cancel proof uses a run of a commit other than the PR head, and the head keeps a green run of its own; marks on spec 033 AC-3 and section 5, written by the implementation PR)
- `specs/080-review-reads-pr-description/spec.md` (issue #158; the review stage's input carries the pull request's description, read before each review run, so a criterion stated as description content is judged from the input; the implement and fix prompts say a description reports only commands actually run, with their observed output)
- `specs/081-loop-tests-fail-on-unexpected-tick-errors/spec.md` (issue #159; the loop test harness watches every tick's `errors` and fails a test on one it did not declare, and `setup()` answers the check-run listing so a test that loads the checked-in registry is not failed by a route the harness lacks)
- `specs/083-contact-records-leave-the-action-log/spec.md` (issue #170; a refused first-contact call and the maintainer's `contacts remove` are recorded in `contacts/log.jsonl`, read by `contacts log`, not in the action log, which keeps one writer and only defined kinds; marks on spec 030 AC-11, AC-12, section 5 and section 6)
- `specs/082-filer-listings-skip-label-events/spec.md` (issue #160; the findings filer's three open-issue listings, `listOpenIssuesByLabel`, `listOpenIssuesByAuthor` and `searchOpenIssuesByMarker`, list with `labelEvents: false`, so they make no timeline request per issue; the shortlist's `listOpenIssues()` keeps the label events the authority gate reads)
- `specs/084-spec-006-branch-left-at-held-head/spec.md` (issue #171; spec 006 AC-21's Branch paragraph names spec 011's held-work exception: with held work on `spec-<issue>` the branch is left at the held head instead of being created from `origin/main`; the `syncWorktree` doc comment says the same; marks on spec 006 AC-21)
- `specs/085-spec-rescue-keeps-issue-hold/spec.md` (issue #172; a spec-track rescue clears only the hold on `spec-<issue>` and keeps the hold implement left on `issue-<issue>` while the spec stage records an answer, so the merged spec PR still hands that work back to plan; every other escalation still clears every hold; marks on spec 040 section 2 and AC-4, spec 011 section 2 and AC-7, spec 053 AC-3)
- `specs/086-scheduler-records-use-their-schemas/spec.md` (issue #173; the parameter definitions, the parameter store, agent state, the action log and the triage log are checked against their schemas under `schemas/scheduler/` when loaded or before they are written, the schemas are tightened to the code's types, and `parameter-definition.json` is made to compile under the strict validator; `action.json` is already checked through `standing-result.json` and gains a test)
- `specs/087-spec-041-schemas-not-a-sensitive-path/spec.md` (issue #174; spec 041 section 5's sentence on sensitive paths names `tools/scheduler/` only, since `agents/sensitive-paths.txt` lists no glob under `schemas/`; a direct one-line correction of the landed text, as specs 021, 032 and 047 did)
- `specs/088-scheduler-bin-exit-78-test/spec.md` (issue #175; a spawn test runs `tools/scheduler/bin/scheduler.ts` against a temporary config and a copied `agents/` tree and checks that a bad standing definition, and each other wrapped loader's failure, exits 78 with the reason on stderr and a `config-error` record in the service log, and that a valid tree loads through to the App-ids check; the bin gains a `--agents-dir` flag so the test can point it at the copy)
- `specs/089-non-json-auth-status-is-not-auth-error/spec.md` (issue #186; `TelegramApiError` gains `bot_api`, set only for a Bot API error object, and `isAuthError` requires it, so an HTML 401 or 404 from a proxy or captive portal leaves the poller's connect step retrying as `telegram: connecting` instead of turning Telegram off)
- `specs/090-telegram-attach-failure-and-pause-test/spec.md` (issue #187; the Telegram poller calls its attach hook after the `getMe` loop and retries a rejecting hook on its own with the connect backoff, logging `telegram-attach-failed` once, instead of re-entering the `getMe` retry; the spec 043 AC-3 loop test pauses through the driver with no channel attached and asserts `telegram: null`, the mention, `channel: "issue"` and no `telegram-send-failed` line)
- `specs/091-spec-044-result-errors-text-and-review-retry-test/spec.md` (issue #188; spec 044 AC-1 is amended to say its one `resultErrors` entry is the bare `conversation turn outside a conversation`, as section 4 and the code have it, and the spec 044 AC-2 driver test's second step asserts that the second review run's `approve` moves the chain to `merge`)
- `specs/092-chain-stage-waits-out-network-outage/spec.md` (issue #189; a chain stage run whose judgement `transientRun` finds transient (the harness could not reach the model API) rejects the driver step as a transient error, so the loop waits it out with spec 015's backoff, alarm and ceiling instead of counting an attempt; no fallback run, the rebase undone, an implement run's commits held, `resumeSession` kept)
- `specs/093-scheduler-failure-findings-name-their-cause/spec.md` (issue #190; the scheduler's `standing agent <name> failed twice` and `pending work keeps failing` findings end their `what` with a short cause label (the outage's transient label past the ceiling, else the error's first line, at most 60 characters), so spec 008 AC-19's repeat marking, keyed on `what` and `where` and unchanged, matches a discard only of the same cause)
- `specs/094-default-emit-event-reaches-subscribers/spec.md` (issue #198; four recorded tests leave `deps.emitEvent` to the `Scheduler` constructor's default and assert `issue_abandoned`, both `infra_alarm` call sites, `merge` and `maintainer_reply` in a subscriber's `pending_events`, and a unit test pins the default's contract; tests only)
- `specs/095-issue-claimed-event-drops-slot/spec.md` (issue #199; the `issue.claimed` event's payload is `{}` instead of `{ slot }`, the schema stops knowing `slot`, and stored lines that carry it stay as they are: ADR 0007 removed the slot from the claim, and the held-count the recording call substituted is the pseudo-slot that ADR rejected)
- `specs/096-stale-claim-drop-records-issue-released/spec.md` (issue #204; the service loop's stale-claim drop records `issue.released` with reason `stopped` after removing the claim, and only when the event index holds an open `issue.claimed` for the issue, so a label removed by hand closes the claimed interval and a claim whose labelling failed leaves no release without a claim; marks on spec 026 AC-2)
- `specs/097-verify-rebases-conflicting-pr/spec.md` (issue #366; a verify poll that finds a required check with no run reads the PR, and a PR GitHub reports not mergeable is rebased onto main and pushed through spec 060's `rebase_push` at once instead of waiting out the six-hour pending bound; a conflict goes to the fix as spec 024's `rebase_conflict`, `mergeable: null` keeps waiting; marks on spec 006 AC-17 and spec 060 AC-8)
- `specs/099-beyond-github-rest-on-the-credential-store/spec.md` (issue #257; the rest of spec 030 on spec 069's store: the shims and `cred exec`, the `credentials` profile field, the expiry producer, the request buttons and the "Done" path, the `TelegramNotifier`, `checkContact` and the `contacts` commands, the credential check agent and `renew_credential`; first contact on GitHub is enforced by the App installation's scope, verified daily, with no `gh`-argument gate, ADR 0014; marks on spec 030 section 1, AC-3, AC-8, AC-11 and section 5 and on spec 083 AC-1)
- `specs/100-host-outage-pauses-scheduler/spec.md` (issue #251; a host probe (GitHub's hosts reachable, the checked volumes with space) decides a global pause: no claim, no run, no release, no failure counted until it passes, re-probed on a backoff, one notice for a long pause; liveness, verify pending and an outage's age subtract the downtime log's intervals (pauses, sleeps, gaps between processes); an issue's own failures with the probe passing are counted as today; ADR 0015 records the maintainer's two kinds of failure; marks on specs 015 AC-8 and AC-13, 045 AC-2 and AC-6, 059 AC-3 and AC-4, 001 AC-15 and 006 AC-17)
- `specs/101-out-of-scope-check-failure-costs-nothing/spec.md` (issue #252; spec 060's re-run re-runs the failed jobs of the check's workflow run through `actions: write` instead of the check-run rerequest the App cannot make, once per head; a fix that returns the head unchanged without a verdict is told so before its next run; the out-of-scope block sets `fixes` to 0 and returns the rescue spent reaching the verdict; the spec 042 AC-4 loop test waits on the state it asserts with a bound of at least 20 s; marks on spec 060 AC-3, AC-6 and AC-9)
- `specs/102-scheduler-alerts-reach-telegram/spec.md` (issue #253; on spec 099's `TelegramNotifier`: a notice raised while Telegram is off or a send fails waits in `telegram/outbox.json` and is sent, oldest first, when the channel is back, so the host-pause notice of spec 100 arrives; the rate limiter's window is 24 hours for the lasting-condition gates (`standing`, `infra`, `chain_error`, `aws`, `credential-expiry`), its sent map survives a restart, and a condition that clears (a standing agent's successful run, the host probe passing) is re-armed; the standing failure's label is its spec 093 cause; the `question` and `question-reminder` gates are not sent twice; marks on spec 099 AC-6, spec 068 AC-4 and spec 001 AC-27)
- `specs/103-torn-jsonl-line-is-skipped/spec.md` (issue #254; one tolerant JSONL reader in `src/state/jsonl.ts` for the service log, action log, parameter history, findings queue and triage log: a torn line is skipped, a NUL-prefixed record is recovered, the findings queue keeps its line positions, each read that skipped a line writes one `jsonl-skipped-lines` service-log record; the infra health input reads the service log from its tail back to the 24-hour cutoff and carries `skipped_lines`, and its prompt files a finding when the same torn lines recur; `ActionLog.list()` reads the same way)
- `specs/104-pending-restart-is-downtime/spec.md` (issue #412; with a self-restart pending the tick resumes no claim, so it judges none stalled, and the next process records the pending interval as `restart` downtime, which liveness, verify pending and an outage's age subtract; marks spec 100 AC-6)
- `specs/109-firmware-and-widget-profiles/spec.md` (issue #459, built by hand; the `firmware` and `widget` profiles: the backend profile's shell tools, instructions that hold firmware work to the pinned ESP-IDF image, host-side tests, clang-format and clang-tidy and keep stages off the board and its eFuses, and widget work to `docs/widget-abi.md`, the pinned Rust toolchain and the golden frames; review criteria for each; both names added to the plan prompt's implementation-profile sentence)
- `specs/113-retried-chain-starts-from-closed-pr/spec.md` (issue #256; the abandonment records each PR it closes (number, branch, head, patch) in the chain state and the fresh ledger and names it in its comment; a chain retried at the spec or design stage holds that stage's branch at the closed PR's head, restored from the local repository or `refs/pull/<pr>/head`, and is told whose work it is; a closed implementation PR is pointed to, not restored; marks on spec 006 AC-5 and AC-7, spec 011 section 2, AC-4 and AC-5, spec 040 AC-4 and spec 085 AC-1 and AC-2)
- `specs/114-full-state-volume-does-not-stop-scheduler/spec.md` (issue #509; a state volume under the write floor (64 MiB, 100 inodes) pauses the scheduler as spec 100 does, read at the start of each tick, and the pause holds when `host.json` cannot be saved; the service log never throws: an unwritten record goes to stderr and is appended, with its own time, when the volume takes writes again; the pause notice and the sweep's alarm send the Telegram message first and retry each other part by itself; a scheduler started on a full state volume waits before its first write, sends one message, and records `start-waited` and a finding afterwards; a space failure during start exits 75; `withStateLock` leaves no lock or handle behind when its write fails; marks on spec 100 AC-2 and AC-5 and spec 064 AC-2)
- `specs/118-expired-harness-login-pauses-scheduler/spec.md` (issue #548; a run the Claude harness could not authenticate is the host's failure, not the issue's: it is rejected as a transient step with the label `HARNESS_AUTH`, a harness probe run confirms it, the scheduler pauses as spec 100 does with the sign-in steps sent at once, and it resumes when a probe run authenticates; the login joins the credential catalogue as `claude-login` with the expiry `claude auth status` reports, so the warning comes before the login ends)
- `specs/117-design-text-records-row-e-split/spec.md` (issue #103; section 10 says row E was split into spec 029, the design stage, and spec 051, the console, and its breakdown sentence is agents' to keep current by the maintainer's answer on that issue; section 11's Order paragraph names the order it read from the removed table; the implementation PR edits both paragraphs)
- `specs/121-protected-statement-answer-is-recorded/spec.md` (issue #264; the question check marks a `send` that asks to change a recorded maintainer decision with `protected_change`, the scheduler carries that on the paused question and takes it from the check only, and the answer is then a decision whatever kind the asking stage gave the question: it is recorded as a product answer is, in a spec PR that may edit the top design holding the statement; the check's list of earlier answers shows it as a decision; marks on spec 006 AC-12, AC-18 and AC-21 and spec 062 AC-1)
- `specs/122-design-stage-typecheck-runs-in-ci/spec.md` (issue #265; one step in `ci.yml` runs `pnpm -F @panelator/design-stage typecheck` directly after the package's lint, leaving the job's first ten steps as spec 115 AC-18 pins them; a test in `workspace-config.test.ts` guards the step, the script and the `strict` setting and `include` globs of the package's `tsconfig.json`; the spec records that the script covers the package's own files and not the stories under `specs/*/design/`)
- `specs/120-loop-tests-wait-on-scheduler-state/spec.md` (issue #263; the loop tests stop waiting a fixed time for the runs a tick starts: the harness's 100 ms `settle()` and the 10, 20 and 100 ms sleeps become waits on `Scheduler.active` reaching the count the test holds, bounded at 20 s and failing by name, and the three 5 s polls get spec 101's 20 s bound; test files only, no assertion changes)
- `specs/124-refused-or-postponed-resume-keeps-asking-session/spec.md` (issue #269; the asking session leaves the claim only when a run is taken as the stage's result or its failure: a resumed run the host refused, a resumed run or its quota fallback run postponed on a limit, and a step that rejects before the run is taken leave `resumeSession` as it was, so the retry resumes the session that asked with a resumed run's preparation; a quota fallback run stays fresh; marks on spec 059 AC-4 and spec 007 AC-14)
- `specs/125-paths-block-ends-by-age/spec.md` (issue #270; a blocked record whose `paths` condition was named by a fix verdict also resumes once it is 24 hours of scheduler running time old, marked `by: "age"`, so a wrong guess of the file ends in a re-verify and the existing `MAX_BLOCKS` ends the sequence; the condition gains `source` (`fix` or `gate`), the HIL-workflow block is not aged, and the next fix run is told the earlier paths did not change; marks on spec 060 AC-4 to AC-8 and spec 070 AC-3)
- `specs/126-main-red-block-bound-and-pending-main-read/spec.md` (issue #271; spec 060's main-red block checks `MAX_BLOCKS`, so at the bound a check that also fails on main takes the one re-run and the fix instead of a fourth block; a `main_green` record reads a head of main at once, then at most once per 300 s (`BLOCK_PENDING_RECHECK_S`) while its check is pending or has no run there and once per `BLOCK_RECHECK_S` once it failed, the record keeping the head of the last read and `check_pending`; the end-to-end test of the main-red block holds a second issue and asserts its claim in the freed slot; marks on spec 060 AC-2 and AC-7)
- `specs/127-result-in-text-doc-comment-on-its-method/spec.md` (issue #272; in `tools/scheduler/src/adapters/types.ts` the doc comment of `Adapter.resultInText` moves from above the `hostRefusal` comment to directly above `resultInText`, so each of the two members carries its own comment and no other; four comment lines move, no declaration, wording or test changes)
- `specs/129-console-deploy/spec.md` (issue #463; the console of spec 051 is deployed at its CloudFront URL: the implement stage deploys it and asks the maintainer, as capability questions in two sittings, for the pipeline's permissions and then the GitHub OAuth app, with no "built and untested" outcome; the permissions asked for are one policy file checked against the stack by a test; `console deploy` reports a failed create, releases the reservation it made and clears a `ROLLBACK_COMPLETE` stack; `console check` verifies a deployed console without exposing the API key; the credential catalogue gains the console's permissions under `aws-sso` and a `console-github-oauth` entry probed by the sign-in redirect; the domain path leaves the stack, a domain being a later spec with its certificate in us-east-1; marks on spec 051 AC-2, AC-6, AC-7 and sections 2, 5, 6 and 9)
- `specs/131-spec-064-matches-its-tests-and-sweep/spec.md` (issue #273; spec 064's AC-7, section 5 and section 6 are marked as amended: the run postponed in the sweep's alarm case is the infra health agent with its `standing-outage` line, a chain stage due on a low volume is spec 100's world, two spec 059 tests were edited for the sweep, and section 5 lists every git command the sweep runs; the two end-to-end tests gain the assertions that verify the amended text)
- `specs/132-unreadable-state-file-is-named-and-reported/spec.md` (issue #274; one whole-file JSON reader, `readJsonFile` in `src/state/json-file.ts`, behind `readAgentState`, `readDiskSweep` and the AWS book, throws a `StateFileError` that names the file and why it is unreadable; the infra health input leaves an unreadable `disk-sweep.json`, `aws/cost.json` or `aws/ledger.json` empty, lists it in a new `unreadable_files` field and logs `state-file-unreadable`, and the prompt makes each entry a finding with its repair; agent state files only gain the named error, because the tick reads them before any standing agent runs)
- `specs/133-freed-adr-number-is-reused/spec.md` (issue #275; `nextFree` reserves the smallest ADR number no holder holds instead of one more than the largest, so an ADR reservation freed while another chain holds a larger one is reused and `docs/decisions/` has no gaps from reservations alone, as spec 065 AC-2 and ADR 0011 say; spec numbers keep the largest-plus-one rule; spec 065 AC-2 is marked as amended)
- `specs/134-two-slot-number-test-takes-either-order/spec.md` (issue #276; spec 065's two-slot end-to-end test in `e2e-5.test.ts` stops fixing which concurrent chain reserves first: each scripted spec run writes the number its own input carries, and the test asserts the two runs were given 065 and 066 in either order, with each `number-reserved` record, claim and `Spec:` line matching its own run's number; test file only, the scheduler unchanged)
- `specs/135-filer-crash-path-filters-its-block/spec.md` (issue #286; the filer's crash path of spec 066 AC-5 uses the same filtered block as a fresh filing: its comment names only the issues still worth waiting for, the triage row carries `blocked_by` or `blocked_until`, and when every number is dropped it removes `blocked` instead of commenting, since the scan lifts only a block with a marker comment; the schema test's escalate case gets a valid question so it fails for the block rule; spec 066 AC-5 is marked as amended)
- `specs/136-design-stage-is-told-the-request-rule/spec.md` (issue #287; `agents/stages/design.md` gains spec 067 AC-4's paragraph on the `request` object of a credential, funds or first-contact question, word for word as the other five asking stages carry it, and `stages.test.ts`'s AC-4 pin covers design beside plan, implement, fix, review and spec; spec 067 AC-4 is marked as amended)
- `specs/137-spec-067-matches-its-machine/spec.md` (issue #288; spec 067's text is brought in line with its machine and tests: AC-5's third case fails implement attempt 1, not 2, since the rerun of a first incomplete request starts at attempt 1; section 5 places `Question.request?` in `tools/scheduler/src/types.ts` and names `requestLines` in `question.ts`, the rendering the question check sees; AC-3 records that an `incomplete` verdict on verify's question escalates as `decide_yourself` does for verify; one chain test pins the spec stage's retry after a second incomplete request; spec 067 AC-3, AC-5 and section 5 are marked as amended)
- `specs/139-question-check-keeps-asking-attempt/spec.md` (issue #290; the question check hands the asking stage back its own attempt: `ask()` keeps it as `askingAttempt`, and the check's `incomplete`, `decide_yourself` and second failure apply the asking stage's rule with it, so a check that failed once no longer makes review, spec or design escalate on a second incomplete request)
- `specs/140-console-reserves-scalable-parts/spec.md` (issue #291; the console deploy reserves the console as three parts, the API function, the table and the distribution, each with its spec 068 scale descriptor so infra health can scale it down, the distribution's attached after the launch by a new `describeScale`; a deploy refuses while a part is scaled down, the earlier single reservation is replaced, and destroy releases every part; marks on spec 051 AC-7 and its dependency header, spec 068 AC-6 and spec 129 AC-2 and AC-3; built on spec 051's deploy as it is on `main`, without waiting for spec 129's implementation)
- `specs/138-worded-question-keeps-the-request/spec.md` (issue #289; on the question check's `send` with its own wording, the paused question is the asking stage's question with only `question`, `options` and `recommendation` replaced, so its `request`, `kind`, `follow_up`, `reply_quote` and `new_blocker` reach the paused record, the question comment and the questions log; `protected_change` stays the check's own field; spec 006 AC-12 is marked as amended)
- `specs/141-mark-on-unbuilt-spec-says-when-it-applies/spec.md` (issue #292; a mark on a spec not yet built, whose amendment the new spec's own build carries out, adds `, applying once NNN is built` after `AC-k`, so the marked spec's build builds its text as written; the spec review's criterion 5, the spec stage's prompt and `specs/README.md` carry the rule and a stages test pins it; spec 022's two marks from spec 068 stay as they are, both specs being built; spec 039 AC-5, AC-6 and AC-9 are marked as amended)
- `specs/143-aws-scale-cloudfront-scope/spec.md` (issue #293; spec 068 AC-9's "resources whose names start `panelator-`" is read per service: Lambda and DynamoDB by the name prefix, the two CloudFront actions on the delivery account's distributions, since a distribution's ARN carries an id and no name; ADR 0020 keeps that scope over a tag condition or the descriptor's distribution id; `tools/README.md`'s sentence above the policy says so and a credentials test holds the policy's three resources; spec 068 AC-9 is marked as amended)
- `specs/144-scheduler-used-by-in-the-marks/spec.md` (issue #305; spec 069 AC-8's rule that `scheduler` is a valid `used_by` only for a `wrapper: none` entry the scheduler uses itself is carried by a mark on spec 030 AC-2 and on spec 069 section 4, and spec 068 AC-1 gives it as the reason `aws-sso`'s `used_by` does not name the scheduler; the catalogue test's "scheduler on a wrapped entry" case matches the loader's own reason; spec 030 AC-2, spec 069 section 4 and spec 068 AC-1 are marked as amended)
- `specs/145-rewrite-keeps-answered-questions/spec.md` (issue #316; a cited maintainer answer given on an issue the filer's `rewrite` replaced, directly or through a chain of rewrites, verifies for the replacement: the lineage is read only from the scheduler's own rewrite rows in `findings/triage.jsonl`, malformed, ambiguous or circular lineage and answers given after the rewrite are refused, and an unrelated issue's answer stays unverified; `answeredQuestions` and `verifiedDecisionFiles` share the rule, and the review input names where the answer was asked and the rewrites that carried it)
- `specs/146-request-paragraph-names-type-and-shapes/spec.md` (issue #317; the request paragraph the six asking-stage prompts share names the request's required `type` key and its three values, gives `access` and `setup` as arrays of strings and `amount_usd` as a number, says a request of another shape fails the attempt, and shows one example credential request; a test pins the six copies and checks the example against `question.json` and `checkRequest`; spec 067 AC-4 is marked as amended)
- `specs/147-metric-query-reads-only-events/spec.md` (issue #318; the metrics loader checks the tables a definition's prepared query reads, through an SQLite authorizer on its in-memory check database, and rejects any read outside `events`, `json_each` and `json_tree` naming the table, so `pragma_table_list`, `pragma_table_info(...)` and `dbstat` no longer pass spec 027 AC-1's events-only rule; the text checks stay; spec 027 AC-1 is marked as amended)
- `specs/149-fix-run-starts-on-pushed-rebase/spec.md` (issue #320; when the driver's rebase before a fix run moves the PR branch onto a newer `origin/main`, the driver pushes it with a lease on the head it rebased from and records it as the PR's head before the run, as `rebasePush` does, so the fix stage's plain `git push` fast-forwards and an unchanged head binds; a refused push resets the worktree and runs no stage; the fix prompt says so; review runs keep spec 015's undone rebase; spec 015 AC-1 is marked as amended)
- `specs/148-result-spec-path-matches-spec-line/spec.md` (issue #319; the spec, design and fix results' `spec_path` refers to one new `schemas/scheduler/spec-path.json` whose slug must start with `[a-z0-9]`, as the issue's `Spec:` line parser requires, so a moved or new spec's line is always one the scheduler reads back; `link.ts` builds `SPEC_LINE` from an exported `SPEC_PATH_PATTERN` and a test holds the two equal; a slug starting with `-` fails as `result: invalid` without touching the issue)
- `specs/150-plain-files-reminder-through-the-outbox/spec.md` (issue #321; spec 072's plain-credential-file reminder is one notification through the notifier and no direct Telegram send, so a reminder made before Telegram connects waits in the outbox and reaches the chat once, and an attached channel gets one message, not two; the state file is written only when the notifier sent or queued the reminder, a `log` or `suppressed` result or a throwing notify leaving the next hourly check to try again; spec 072 AC-4, section 5 and section 6 are marked as amended)
- `specs/151-telegram-start-takes-the-store/spec.md` (issue #322; `telegramCredentials`, `startTelegram` and `telegramCheck` take the credential store as a required argument in spec 072 section 5's order, so no caller can leave it out and read the plain Telegram file once the store holds `telegram-bot`; every caller in `bin/scheduler.ts`, `telegram.test.ts` and `service-helpers.test.ts` passes it, the last through an empty store; spec 072 section 5 is marked as amended)
- `specs/152-spec-006-ui-design-gate-runs-design-stage/spec.md` (issue #336; spec 006 section 2, AC-4, AC-20 and its section 4 chain table row for a UI design missing after a spec merge are marked as amended or superseded by the design stage of spec 029 AC-1, which runs on `design-<issue>` with the claim kept where spec 006 parked the issue with `needs-design-stage`; the implementation PR renames the one recorded chain test whose title still says the issue is parked)
- `specs/153-capability-closed-marker-from-the-app/spec.md` (issue #337; the two capability-closing guards, the filer's `closeCapability` and the loop's `#answerCapability`, count the `panelator-capability-closed` marker only in a comment by the App's bot login, through one predicate `hasCapabilityClosedComment` in `filer/input.ts`, so another account's comment cannot suppress the closing comment; spec 014 AC-6 is marked as amended)
- `specs/154-plan-domain-schema-refuses-stage-profiles/spec.md` (issue #338; spec 077 AC-4's driver test of a `spec` domain expects `result: invalid`, since `plan-result.json`'s `domain` enum refuses a stage profile before the I4 check, and a schema test holds the enum free of `STAGE_PROFILES` and covering every implementation profile; `infra` stays in the enum as spec 001 section 9's reserved profile and the I4 test's domain; spec 077 AC-4 is marked as amended; tests only)
- `specs/155-design-escalation-keeps-issue-hold/spec.md` (issue #339; the design-track rescue removes only the `design-<n>` hold and the design track's spec revision, from `escalate` or `designMerged`, keeps only the `issue-<n>` holds, so implement's work held while an answer was recorded survives a design-track escalation; specs 085 section 2 and AC-2, 040 AC-4, 011 AC-7, 053 AC-3 and 113 AC-5 are marked as amended)
- `specs/156-filer-resting-discard-rows-checked/spec.md` (issue #340; the findings filer's second triage-log writer, `discardsToReoffer` in `filer/input.ts`, checks its final resting-discard rows (`rests_on_pr_state` `merged` or `reoffer_limit`) against `triage-entry` before appending them, through one `checkTriageRows` that `apply.ts` also calls, and throws `invalid triage entry <ref>: ...` on a failure; spec 086 AC-9 and AC-11 are marked as amended)
- `specs/157-four-specs-schemas-not-a-sensitive-path/spec.md` (issue #341; the section 5 sentence on sensitive paths in specs 060, 063, 066 and 083 names `tools/scheduler/` and `agents/` only, since `agents/sensitive-paths.txt` lists no glob under `schemas/`; a direct one-line correction of each landed text, as spec 087 made to spec 041)
- `specs/159-redact-attached-short-flag-values/spec.md` (issue #342; `redactCommand` in `contacts/log.ts` also omits the value of a content-carrying short flag attached to it (`-bVALUE`, `-b=VALUE`) or to a group of short flags (`-wbVALUE`, `-wb VALUE`), erring toward omitting too much; spec 083 AC-1 is marked as amended)
- `specs/160-telegram-probe-unauthorized-only-from-bot-api/spec.md` (issue #343; the credential store's `telegram-get-me` probe reports `unauthorized` only for a Bot API error object with code 401, and a failed status whose body is not a Bot API error object as `connection failed (HTTP <status>, not a Bot API response)`, as spec 089 does for the poller; spec 069 AC-4 is marked as amended)
- `specs/161-action-loader-rejections-tested/spec.md` (issue #344; a direct test in `actions.test.ts` of each way `loadActionLevels` and `registryActionsCheck` refuse an `actions.yaml`: a file that is not a map, an entry with a bad level, a missing or empty description, an extra key or a non-mapping value, a file entry with no code and a kind in code with no entry, each with its exact message; tests only)
- `specs/162-infra-health-counts-unclean-restarts/spec.md` (issue #345; each service start writes a `started` line saying how the previous process ended (`restart`, a signal, `once`, or `unclean` when it never stopped), from `started_at` and `last_stop` in `host.json`; infra health's input counts the starts as `restarts: {unclean, self_update, other}` and the restart finding fires on more than three unclean ends in 24 hours, never on the self-update restarts after merges; the post-merge drain stays; marks spec 064 AC-5 and AC-6)
- `specs/163-fetch-origin-serialised/spec.md` (issue #350; `fetchOrigin` in `service/git.ts` runs one `git fetch -q origin main` at a time per repository within the process, each call after the earlier ones settle and with its own outcome, so the tick's freshness fetch, a chain step's fetch and the firmware release read no longer fail each other on the `refs/remotes/origin/main` lock and a chain is not charged a failure for the race; the transient classifier is unchanged)
- `specs/164-wake-detection-covers-the-tick/spec.md` (issue #351; `Scheduler.run()` compares the wall and monotonic clocks across the tick as well as the sleep, so a suspend during a tick writes `resumed` with `during: "tick"`, a tick that runs longer than the poll interval writes `tick-overran` with its running time, and infra health reads both; spec 064 AC-5 is marked as amended)
- `specs/165-transient-run-holds-only-its-own-commits/spec.md` (issue #352; a transient implement run with no PR bound holds work only when it moved `HEAD` from where it started, so a conversation turn that lost the API, or a resumed run that committed nothing, leaves the question's `heldWork` entry as it was and the retried run is told its work is from before the question; spec 092 AC-3 is marked as amended)
- `specs/166-loop-tests-carry-their-timeouts/spec.md` (issue #359; the three loop tests the issue names keep the repairs they have on `main` (the spec 076 AC-2 reminder test's 30 s, the spec 043 AC-4 test's `getMe` failure count of `Infinity`, the spec 072 plain-files test's 60 s), and the two loop tests still under vitest's 5 s default, in `loop-6.test.ts` and `loop-7.test.ts`, get 30 s, so every loop test carries an explicit timeout; tests only)
- `specs/167-docs-only-diff-runs-docs-checks/spec.md` (issue #360; a session whose diff touches only `.md` files under `specs/`, `docs/designs/` or `docs/decisions/` and the top designs runs `pnpm test:docs`, the design-tree and spec checks, instead of the whole `pnpm test`, which CI's required `test` check still runs on every pull request; `AGENTS.md` carries the rule and the fix and implement prompts point to it; `pnpm test` and every stage bound are unchanged)
- `specs/168-manual-work-beside-the-scheduler/spec.md` (issue #367; the shortlist skips an open issue with an assignee, with an `assigned` decision, while a claim already held stands; `IssueData` carries the assignees; `AGENTS.md` gains a section on manual work beside the scheduler: claim by assigning, never use the chains' branch names, live branches or state directory, open a manual spec or ADR PR early, and that a manual PR skips the review stage, the security review and the merge record, with only the `test` check required of non-admins; a manual merge is not recorded; spec 001 section 7 is marked as amended)
- `specs/169-stage-timeout-retried-before-it-counts/spec.md` (issue #369; a stage run killed at its wall-clock budget is run again once at the same attempt without spending anything, and only a second timeout in a row counts as the attempt's failure, so two timeouts caused by host load cannot spend a rescue on their own, in line with ADR 0015's two kinds of failure; outcome `bounds` and every other failure count as before; conflict rounds already have their own budget (spec 024 as amended); spec 006 AC-1 and AC-6 are marked as amended)
- `specs/170-pending-restart-stops-chain-at-stage-boundary/spec.md` (issue #370; with a self-restart pending, the service loop's `isStopping` callback to `driveChain` is also true, so each active chain drive stops after the stage it is running, as SIGTERM's graceful stop already does, and the restart waits at most one stage instead of until the chain reaches a wait; the hand-off is logged as `restart-handoff` and the restarted process resumes the chain at its next stage; brings the loop in line with spec 001 AC-17, marks nothing)
- `specs/171-mismatched-result-pr-is-closed/spec.md` (issue #372; when an implement, spec or design result fails with `result: pr mismatch` and names an open PR authored by the App on a branch and with a number that no claim, paused record or blocked record names (chain branch, held branch, bound or parked PR), the driver saves its commits as a `stray-pr` patch, closes it with a comment and deletes its branch, as T2 does for the chain's own branch; any other named PR is left and logged; the failure reason is unchanged; spec 006 AC-21 is marked as amended)
- `specs/172-aws-access-notice-rearmed-on-change/spec.md` (issue #373; `checkIdentity` re-arms the `aws-access` notice through `Notifier.clear` on a change to on and on any change of a state known since the service started, so a second change to off within `notify_repeat_hours` reaches the maintainer, while a restart that finds AWS off still sends nothing inside the window; the forecast's recovery notice was already re-armed by spec 068 AC-7; spec 022 AC-2 is marked as amended)
- `specs/173-aws-commands-check-identity-quietly/spec.md` (issue #374; the maintainer's `aws-check`, `aws` and `aws pull` commands check the AWS identity quietly: no `aws-on`/`aws-off` service-log line, no `aws-access` notification, no Telegram outbox entry, no `maintainer.contact` event and no re-arm of the notice, while the service's check stays as spec 022 AC-2 gives it; spec 022 AC-2 and spec 172 AC-1 are marked as amended)
- `specs/174-spec-095-text-follows-what-landed/spec.md` (issue #375; a text correction to spec 095, carried by its implementation PR: the section 3 preamble and section 5 name the split `loop-*.test.ts` files and spec 096's stale-claim tests that record `{}`, AC-4's grep output lists the open-claim query of `events/claimed.ts` and the reflection input's `claimed_at`, AC-5 names `agents/metrics/` and asserts that no reader selects a field named `slot`, and AC-6 places spec 095's mark on spec 026 AC-2 after spec 096's; no code changes)
- `specs/175-mentions-are-first-contact/spec.md` (issue #380; an `@mention` of a GitHub account other than the maintainer and the App is first contact (ADR 0022): every stage and standing prompt carries a `**Mentions.**` paragraph, a stage reaches another account through a `first_contact` request on the `github-mention` channel, an approval tells the resumed stage it may mention the account and later stage prompts list it through `{{mention_accounts}}`, and a test fails a prompt without the paragraph; spec 099 AC-5 is marked as amended)
- `specs/176-review-cites-profile-criteria-as-a-rule/spec.md` (issue #381; `resolveProfile` puts a paragraph before a profile's review criteria naming the file's path and the citation form `rule:agents/profiles/<profile>/<file> criterion N`, and the review prompt states it, so a reviewer citing a numbered criterion writes a `criterion` the unchanged result schema accepts)
- `specs/177-spec-028-names-event-kinds-test/spec.md` (issue #382; spec 028 section 5 names `tools/scheduler/test/e2e-event-kinds.test.ts`, not `events.test.ts`, as the file holding spec 026 AC-2's empty not-yet-produced constant; a direct one-line correction of the landed text, as spec 047 made to spec 017)
- `specs/178-unreadable-agent-state-skips-the-agent/spec.md` (issue #719; an unreadable `agents/<name>.json` makes the tick, the event fan-out and the infra health input skip that agent without touching its file, reported once per episode in the service log, listed in infra health's `unreadable_files` with its repair, and notified to the maintainer when it is infra health's own; spec 132 section 1, AC-3, AC-4 and AC-5 are marked as amended)
- `specs/180-reflection-plan-filed-excludes-existing-issues/spec.md` (issue #389; the `filed` of `reflection.plan` and of `applyReflectionResult` holds only the item issues the plan filed, never an `existing_issue` it only commented on, and each plan in the reflection input's `previous_plans` and `all_plans` reports the fate of the issues it pointed at under `pointed_at`, apart from `filed`, reading events recorded before the fix the same way; amends spec 028 AC-5 and AC-6)
- `specs/181-infra-health-input-summarises-ticks/spec.md` (issue #747; the infra health input keeps every service-log line of the other kinds and only the ticks that say something (errors, a silence over twice the poll interval, the tick before a `started` line, the first and last), each group capped at 20 lines and each line at 2 KiB, with tick counts per hour and the distinct tick errors in `service_log_summary`, so the input no longer grows with the tick rate; a standing attempt refused as "Prompt is too long" is not retried but reported at once; the agent state counts failed runs in `failed_runs`, which the pause limit reads; spec 064 AC-5 and spec 008 AC-3 are marked as amended)
- `specs/184-reflection-retry-links-earlier-items/spec.md` (issue #390; a retried reflection whose result differs from the crashed attempt's links in the rewritten plan body, and holds in `filed`, every open App-authored item issue of the plan key, including one at an index the new result lacks or defers, rendered as from an earlier attempt; amends spec 028 AC-6)
- `specs/185-command-checks-run-through-the-shim/spec.md` (issue #391; `runCheck` runs a non-`aws` command check through the entry's shim with `runThroughShim` and a 60 s timeout, `ok` on exit 0 and otherwise `failed` with a redacted last line of output; `CheckContext` gains the shim options, set by both contexts `bin/scheduler.ts` builds; `renew_credential` writes the expiry only after `ok` and fails the row on a `skipped` check; spec 069 AC-5, spec 068 AC-1's "How the check runs" and spec 099 AC-13 are marked as amended)
- `specs/186-credentialed-run-gets-its-shims/spec.md` (issue #392; `runStage` throws before anything runs when a request lists a wrapped credential and its context lacks `configPath` or `cataloguePath`, `bin/scheduler.ts` sets `cataloguePath` and the chain and standing runner contexts pass it on, and a chain-stage test and a standing-run test drive a fixture credential from the profile or definition to the wrapped child's environment)
- `specs/187-one-schema-registry-from-the-directory/spec.md` (issue #393; `schema/validate.ts` registers every `*.json` file under `schemas/scheduler/` by reading the directory through an exported `loadSchemas(dir)`, with no `NAMES` list and `SchemaName` a plain `string`, so adding a schema file is enough; the second Ajv instance and `validateSchema` in `credentials/catalogue.ts` are removed and their callers call `validate`; spec 148 AC-1 is marked as amended)
- `specs/188-spec-099-text-follows-what-landed/spec.md` (issue #394; a text correction to spec 099, carried by its implementation PR: AC-8 and section 6 name `checkContact`'s test as its only caller, the `contacts` commands calling no gate, AC-1 and section 5 say `schemas/scheduler/profile.json` is new with spec 099, and AC-13 is left as spec 185's mark has it; no code changes)
- `specs/189-design-section-4-points-to-adr-0015/spec.md` (issue #395; the implementation PR adds one sentence to section 4, after the "Bounds still apply" paragraph, pointing to ADR 0015, the maintainer's direction that a host that cannot work pauses the scheduler and only an issue's own failures spend its bounds; the sentence is marked as the author's call for the pointer only, the paragraph before it is unchanged, and the spec-scope gate gains no case for a direction recorded in an ADR)
- `specs/193-spec-101-ac5-test-reads-bounds-line/spec.md` (issue #405; the spec 101 AC-5 chain test titled for the abandonment comment's bounds line drives the chain from the out-of-scope block, through the resume and three fix failures, to abandonment, and asserts the comment's `Bounds hit:` line (spec-track rescue at its bound, one block) and the abandoned notification's matching text, as spec 101 section 6 promises; test only, no marks)
- `specs/194-spec-100-ac10-world-fails-github-calls/spec.md` (issue #406; spec 100 AC-10's first end-to-end world fails its GitHub calls with `EAI_AGAIN` through the `network` helper instead of a transient run result, asserts the pause came from a failed GitHub call and that no GitHub request is made on the paused ticks, and the implementation PR corrects spec 100 section 5's two garbled `spe../` paths in place; no marks)
- `specs/190-model-limit-cutoff-relaunches-on-fallback/spec.md` (issue #400; a strong-tier chain stage or standing agent whose run is cut off by a model-scope limit after spending over `retry_cost_limit_usd`, with the model-limit fallback on and its model unblocked, gets no in-run retry but is postponed only until the next tick, where the launch decision moves it to `quota.model_limit_fallback_model` and logs `quota-fallback`; `retryDecision` gains a `relaunch` kind; session and weekly limits, a disabled or blocked fallback and `fallbackWrongKind` still wait for the reset; spec 013 AC-5, AC-7 and AC-9 are marked as amended)
- `specs/192-pending-check-rerun-cancels-then-reruns/spec.md` (issue #404; spec 006 AC-17's pending-check re-run stops calling the check-run rerequest the App cannot make: for each workflow run that produced a pending required check the driver cancels it, waits up to 120 s for it to complete, and re-runs it, both through `actions: write`; refusals and errors are logged and the fix stage still runs; `rerequestCheckRun` is removed; a mark on spec 101 section 5)
- `specs/195-remaining-jsonl-readers-skip-torn-lines/spec.md` (issue #414; `recentMerges` (the shortlist), the AWS cap-hit finding's `monthEvents` and `readContactLog` read through spec 103's `readJsonLines`, so a torn line is skipped, a NUL-prefixed record recovered and the skip reported as `jsonl-skipped-lines`; the shortlist's reports go through a new `throttleSkipReports`, at most once an hour per unchanged report; no marks)
- `specs/198-spec-103-action-log-settle-drops-torn-lines/spec.md` (issue #417; spec 103's text says that `ActionLog.settle` rewrites the action log from its tolerant read, so the next settle drops the lines the read skipped and writes a recovered row back clean, that the action log's reports therefore point at a line only until that settle and normally recur once before it, and that the one-time backfill already skips a line it cannot parse; one test pins the settle's rewrite; no production change; marks on spec 103 section 1 ("The fix"), section 2, AC-2 and AC-4)
- `specs/196-spec-names-sensitive-paths-in-section-4/spec.md` (issue #415; the spec stage prompt, the spec review criteria (a new criterion 9), the plan stage prompt and `specs/README.md` state that the scope gate admits a changed sensitive file only when the spec's interfaces and files section names it, or a directory above it ending in `/`, as a backticked repo-relative path, so a bare file name does not count; the plan stage returns a spec gap naming such a path before any implement run; two tests pin the wording and the gate's behaviour; `scopeGate` and `parseSpec` are unchanged; no marks)
- `specs/199-drive-end-wakes-only-for-a-waiting-answer/spec.md` (issue #418; with Telegram connected, the end of a chain's drive wakes the loop only when the last tick left an answered question waiting for a running slot, so a chain waiting on CI no longer makes the loop re-tick every few seconds and the loop sleeps `poll_interval_s`; the wake of a Telegram answer and of `stop()` is unchanged; no marks)
- `specs/197-reflection-pending-count-skips-torn-queue-lines/spec.md` (issue #416; the reflections' `findings_pending.queued` becomes `pendingCount` in `src/filer/input.ts`: the present findings-queue records after the settled cursor that have no triage row, read positionally, so a torn queue line that stops the cursor for good (spec 103 section 2) no longer makes every later settled record pending; the cursor rule, the filer's input and its apply are unchanged; no marks)
- `specs/202-reflection-design-tree-finds-spec-issues/spec.md` (issue #423; the delivery reflection's `design_tree` takes a spec's `issue` from its adding commit's `(issue #<n>) (#<pr>)` subject, then a `merge` event for the adding PR, then the status line's `for issue #<n>`, since a spec PR's own merge writes no `merge` event; `implemented` is also `true` when the adding commit changed paths outside `specs/` and `docs/` or GitHub shows the issue closed as completed by another merged PR, read through `IssueState.stateReason`; amends spec 028 AC-5)
- `specs/200-correction-track-one-pr/spec.md` (issue #420; a correction track beside the spec-first one, decided in ADR 0025: an issue whose whole fix is a correction to a landed spec's text or to the tests and code it covers carries `Spec:` naming that spec and `Track: correction`, set by the findings filer's `corrects` or by a spec stage `correction` verdict with no spec PR; plan confirms it or returns `spec_first`, which sends the issue to the spec stage once; implement edits the spec in place with the code in one PR; review requests changes for behaviour no spec describes; the merge record carries `track: "correction"`; the implementation adds an author's-call paragraph to section 4; marks on spec 001 section 6, spec 006 section 4, AC-19 and AC-21, spec 008 AC-16 and AC-18)
- `specs/201-children-appends-merge-during-rebase/spec.md` (issue #421; when git stops a scheduler rebase or merge of `origin/main` on a conflict whose every hunk adds whole bullets on both sides at the same point of a design's `## Children` section (diff3 markers, empty base part), `rebaseOntoMain` keeps main's bullets then the branch's, continues, and returns the resolved paths, which the driver logs as `rebase-children-resolved`; any other conflict aborts and goes to the fix stage as spec 024 says; marks on spec 001 AC-16 and spec 024 AC-2)
- `specs/203-spec-102-suppressed-repeat-writes-no-log-line/spec.md` (issue #449; spec 102 AC-5 says a repeat the rate limiter collapses resolves `notify` to `{ channel: "suppressed" }` and writes no service-log line or contact event, as its build does, instead of saying the log holds `channel: "suppressed"`; a test on the full chain pins it; mark on spec 102 AC-5)
- `specs/204-action-log-torn-finding-needs-current-read/spec.md` (issue #450; infra health's torn-line limit counts reports of `actions/log.jsonl` only while its own build's `skipped_lines` names the same offsets, since the action log's next settle rewrites it without the line, so service start over a torn log with a pending row, which reports the line twice and then drops it, files no finding for a line already gone; two input tests pin that state; prompt and tests only; marks on spec 103 AC-4 and spec 198 section 1 and AC-3)
- `specs/205-resumed-run-sees-moved-main/spec.md` (issue #451; a run resumed after an answer, or a conversation turn, fetches and fast-forwards the chain's branch to `origin/main` when it holds no commits of its own, no PR is bound and the tree is clean, and otherwise keeps the tree as it is (spec 011) and tells the stage in its prompt that `origin/main` moved, where its tree stands and which paths differ; held work is never rebased before a resume; marks on spec 124 section 3 and spec 007 AC-13)
- `specs/206-refused-alert-does-not-block-outbox/spec.md` (issue #453; the `TelegramNotifier` cuts every message to Telegram's 4096-character limit, leaving the full text in the service log, and treats a Bot API 400 not naming the chat as a refusal of that message: the flush drops the refused entry with a `telegram-outbox-refused` line and goes on, and a refused fresh notice is logged, not queued, so one refused notice no longer holds back every later alert; every other failure stays an outage; marks on spec 102 AC-2 and AC-3 and spec 099 AC-6)
- `specs/207-sent-notice-not-resent-when-outbox-unwritable/spec.md` (issue #454; a notice the flush sent, or that Telegram refused, whose removal from `telegram/outbox.json` fails is remembered in memory by identity and `queued_at` and not sent again; the flush goes on, `notify` sends a fresh notice directly when every filed entry is already handled, every later write of the outbox leaves handled entries out and forgets them once it succeeds, and a restart repeats a handled entry at most once; marks on spec 102 AC-3 and spec 206 AC-2)
- `specs/208-catalogue-steps-numbered-once/spec.md` (issue #455; the `setup` steps of `agents/credentials.yaml` lose their leading numbers, so a `credential-expiry` notification numbers each step once; the `cred set` and `cred check` failure output numbers the steps it prints, and `loadCatalogue` refuses a `setup` or `renew_steps` step that begins with its own number; marks on spec 030 AC-2 and spec 069 AC-3)
- `specs/209-split-child-done-with-its-design/spec.md` (issue #460; a child whose work moved into a sub-design, by a file child that is a design or by the issue a design's bullet records, is done only when every child of that design is done, recursively, so a sibling's `after:` holds until the split's work exists; one judgement for the children scan and the design-tree report; the split instructions keep `(issue #<n>)` on the sub-design's bullet; ADR 0026; marks on spec 031 section 3, AC-5, AC-9 and AC-10)
- `specs/212-sibling-after-follows-the-file-bullet/spec.md` (issue #462; the spec stage's instructions say that a planned child's spec PR rewrites each sibling's `after: <slug>` to the spec's path and that `(issue #<n>)` on the file bullet keeps the waiting siblings blocked; the design-tree check names the path when an `after:` slug became a file bullet and refuses an `after:` reference to a spec bullet that records no issue; marks on spec 031 AC-1, AC-2 and AC-5)
- `specs/214-sensitive-paths-cover-firmware-networking-and-hil/spec.md` (issue #478; `agents/sensitive-paths.txt` gains globs for the firmware's networking and relay code (`net` and `relay` directories, the flat files `net.*`, `relay.*`, `pc_net*` and `pc_cbor*`) and for the HIL harness `tools/hil/`, which handles the rig's WiFi passphrase and the stub's TLS key, so their PRs get the security review; no line leaves the list; a test fails when a firmware source that includes a network or TLS header is on no listed path; the firmware review criterion 7 and `firmware/README.md` name the list; mark on spec 109 AC-3)
- `specs/215-console-colours-come-from-tokens/spec.md` (issue #479; the design kit and `tokens.html` of spec 051 and the console stylesheet gain `--color-on-solid`, `--color-warn-border` and `--color-danger-border` with the values of the literals they replace, the GitHub button takes `--color-text`, and a console test refuses a colour literal outside a token declaration in either stylesheet; one implementation PR, no render changes; mark on spec 051 section 7)
- `specs/220-yanked-crate-warns-in-pr-checks/spec.md` (issue #884; a crate version yanked upstream is a warning in the required `test` check, since `deny.toml` sets `yanked = "warn"`, while every other advisory still fails it; a daily `yanked` workflow on `main` runs `tools/check-yanked.sh`, the scheduler's `main` check watcher also watches the checks of `watched_checks`, and infra health files a finding for a failed `yanked` check without a re-run, so the lockfile is updated by one PR on `main`; mark on spec 064 AC-5)
- `specs/219-console-snapshot-fits-one-item/spec.md` (issue #481; the console snapshot always fits the one DynamoDB item that holds it: `questions` carries every unanswered question and the 50 answered last, and `fitSnapshot` cuts a snapshot over 300000 bytes, oldest answered questions, then actions, then changes, then the metrics report, marking it `trimmed`; the pusher logs a cut once, sends nothing still over the bound and puts a refused push's answer in its log line; `PUT /state` answers 413 over 390000 bytes instead of failing in the table; marks on spec 051 AC-2, AC-3 and AC-6)
- `specs/221-console-running-stage-and-first-snapshot/spec.md` (issue #489; the snapshot marks a stage before the running one `failed`, `pending` or `done` from the claim's `chain.transition` events and runs, so a red verify reads failed and a stage not run reads pending; Home's caption and accessible name give the running stage; and a signed-in console whose API holds no snapshot yet says so on every screen in place of the loading skeleton, with the new state and stories designed in the spec's own `design/`)
- `specs/222-fix-brings-pr-description-up-to-date/spec.md` (issue #490; the fix prompt asks a fix run, after its push, to read the pull request's description and bring it in line with the head it returns: statements the head contradicts corrected or removed, the output of commands it re-ran replaced, a line added for each item it addressed, the first line and a `Track: correction` line kept and no closing keyword added; nothing is edited when there is nothing to bring up to date, on an escalation or after a rejected push; prompt text and its test only)
- `specs/223-bottleneck-items-rank-ahead-of-age/spec.md` (issue #495; the delivery reflection's apply step puts the configured `bottleneck` label on the issues of its plan's items of kind `bottleneck`, new or existing, in the plan's order, while fewer than `reflection_bottleneck.max_open` (default 3) open issues carry it, and never re-adds a label removed by hand; `rankIssues` puts a labelled issue ahead of unlabelled ones of the same kind of work, after `priority`, `stops-pipeline` and the work share and before oldest first; the plan issue says which items are ranked ahead and `issue.eligible` records the label; marks on spec 008 AC-14, spec 028 AC-8 and spec 026 AC-2)
- `specs/229-block-cause-and-end-recorded/spec.md` (issue #562; the 2026-12-03 spec-PR failures were `cargo deny check` rejecting yanked `wasmi` 2.0.2, the cause spec 220 has since fixed; a `chain.transition` on a failed check carries `failed_checks` and `failed_step`, `block.started` carries the block's `reason`, check, paths, the fix's cause and `ends_when`, the loop tests a block's condition on every tick and records `block.ended` when it first holds, slots full or not, then claims the issue when a slot is free, and the reflection input's timelines carry each block's blocked hours and slot wait; marks on spec 026 AC-2, spec 028 AC-5 and spec 060 AC-7)
- `docs/designs/plan-waits-for-predecessor-issues.md` (issue #464; spec 213 split: the plan stage gains a `waiting` result that blocks the chain as spec 060 blocks, on a new `issues` condition with no PR, no label and no marker, until the named issues are done; two planned children, `chain-blocks-on-issues` marking spec 060 AC-4, AC-7 and AC-8 and spec 006 AC-1 and AC-6, then `plan-waiting-result` marking spec 001 section 6 and spec 077 AC-2)
- `specs/228-re-review-reuses-first-review-record/spec.md` (issue #520; a re-review after a fix costs less with the criteria unchanged: the normal review returns a `criteria` record (per acceptance criterion and numbered review criterion: judged, the evidence lines, carried), the driver keeps it on the claim and hands it to the next normal review of the same pull request and profile with the diff since the reviewed head, which re-judges every criterion the diff or an earlier finding bears on and carries forward only the others; the driver refuses a re-review that leaves out a recorded criterion or carries one it may not; every review is still a fresh session (section 6.3), so the reviewer's session is not resumed; the security pass gets no record and is unchanged)
- `specs/218-filer-block-never-waits-on-a-closed-issue/spec.md` (issue #480; a filer block never waits on a closed issue: the unfailed `rewrite` rows of the triage log are the supersession record, which a filing follows across batches and the children scan follows when it judges a block; a number closed with `abandoned` and not superseded is dropped as closed without being built, and an issue with nothing left to wait for loses `blocked` with a comment saying why; a rewrite re-points the waiting issues before it closes the old one; the filer's prompt says what a close does to the issues that wait; marks on spec 066 section 2, AC-2, AC-3, AC-6 and AC-7)
- `specs/234-review-reports-every-finding-in-one-pass/spec.md` (issue #496; review rounds converge without touching the criteria: the review prompt asks for every acceptance criterion, numbered review criterion and rule to be judged and every finding reported in one result; a re-review says in `earlier_findings` whether each earlier finding is settled, and the driver refuses an incomplete or contradictory list; the scheduler classifies each re-review finding as repeated, introduced (on or within 3 lines of a line the diff since the reviewed head changed), late or unclassified and puts the counts on the `review.result` event and the reflection's issue timelines)
- `specs/238-plan-items-built-share/spec.md` (issue #774; the metric `plan_items_built_share`: of the issues each reflection plan filed or pointed at, counted once per plan, the share with a `merge` event within 14 days of the plan, bucketed 14 days after the plan's week; and the state `previous_plans` and `all_plans` report for an issue is its current state, `abandoned` only while it carries the label, with its latest abandonment as `last_abandoned_at`)
- `specs/239-delivery-reflection-runs-at-most-daily/spec.md` (issue #775; a standing trigger gains `min_interval`, which every event waits out after the last run while the schedule and the retry do not; the delivery reflection sets `min_events: 30` and `min_interval: 24h`; each `open_bot_issues` entry of the reflection input lists under `pointed_by` the last 30 days' plan items that pointed at it, and the delivery prompt skips an issue a delivery plan pointed at in the last 7 days unless a figure crossed that item's own success test or its cause changed, deferring it with one line; marks on spec 008 AC-3, spec 025 AC-13 and spec 028 AC-1, AC-4 and AC-5)
- `specs/240-every-reflection-ranks-its-plan-items/spec.md` (issue #1041; every reflection gets its plan built without the maintainer: `reflection_ranking` gives each reflection its own label, plan-item kinds and cap (delivery `bottleneck` on kind `bottleneck`, meta `ranked:meta` and charter `ranked:charter` on every kind, 3 each); `rankIssues` ranks every such label where spec 223 ranks `bottleneck`, inside the kind of work; the apply step ranks the plan's items in order, ranks an earlier plan's item named with `existing_issue`, and when the cap is reached passes a place the App gave, on an issue the plan does not name and no chain holds, once the later of the App's labelling and the agent's latest plan that named the issue is at least `hold_days` (7) old, to the plan's item; the maintainer overrides either way; `issue.eligible` gains `ranked_by`; no other standing agent has such a gap; marks on spec 223 section 1, section 2 and AC-1 to AC-8, spec 028 AC-8, spec 026 AC-2 and spec 008 AC-14)
- `specs/245-timed-out-run-recorded-and-not-held/spec.md` (issue #859; a timed-out run's `run.ended` carries `timeout`: the kill time, the last event's arrival and the minutes to the kill, the last tool call and whether its result came, whether a background task was running and when the model last answered, all from the events received before the kill; a Claude run without a result event, or with messages after its last one, records a cost estimated per message at the model's prices with `cost_estimated: true`; the background-wait ceiling is five minutes; every run gets `PANELATOR_STAGE_DEADLINE`, and the implement and fix prompts fit their waits to it, do not wait for the PR's own checks and stop their background processes; the reflection timelines show both; marks on spec 001 AC-24 and section 13 and spec 028 AC-5)
- `specs/244-ci-checks-run-in-parallel-jobs/spec.md` (issue #619; CI's checks run as parallel jobs: `node-e2e` runs the e2e chains and the `after` group of `pnpm test` with the scheduler typecheck and the design-stage lint and typecheck, `node-rest` the rest of the suite in two vitest shards, and `sdk-rust`, `backend`, `firmware-host` and `firmware-build` the Rust, backend and firmware steps; the job `test` needs them all and fails unless every one succeeded, so the required check keeps its name and meaning and no step is removed or skipped; verify reads the failed job's log for the fix stage)
- `specs/250-docs-only-pr-runs-docs-checks-in-ci/spec.md` (issue #1006; CI's job `changes` decides whether a pull request's diff is documentation only by `AGENTS.md`'s definition, failing closed; such a pull request runs only the job `docs`, `pnpm test:docs`, and the six jobs of spec 244 are skipped, while a push to `main` and every other pull request run exactly what they ran; the gate `test` accepts only those two patterns; the audit adds `stages.test.ts`, which reads `specs/README.md`, to `test:docs`; `AGENTS.md` says what CI runs; marks on spec 167 section 1 and AC-3, spec 244 AC-1, AC-8, AC-11, AC-12 and AC-14, spec 106 AC-7 and spec 054 AC-1)
- `specs/251-held-reservation-is-replaced/spec.md` (issue #497; a paused or blocked chain's spec or ADR reservation is a holder, so no other chain takes it, and before every run a reservation that `main`, another open PR or another chain now holds is replaced by the next free number, logged as `number-reserved` with the replaced number, so a chain never asks the maintainer to clear a reservation)
- `specs/252-where-the-waiting-is-metrics/spec.md` (issue #498; eleven metric definitions that split `issue_to_merge_days` into its parts: `eligible_to_claimed_days` (first `issue.eligible` to first claim), `chain_hours` (first claim to final merge less maintainer pauses), `stage_minutes_<stage>` for spec, plan, implement, verify, review and fix (median over merged issues that entered the stage), `maintainer_wait_hours` (a question's `sent` to its `answered`), `postponed_hours` (mean time in `waiting` per merged issue) and `scheduler_idle_hours` (gaps over ten minutes between `slots.sample` events, in the week the gap ends); no code change)
- `specs/253-every-merge-recorded-run-cost-and-rework-corrected/spec.md` (issue #499; the event store records every merge into `main` as a `merge` event, with `pr_type` `spec`, `design` or `outside` on those that do not complete an issue, and every metric reads only completing merges; a merge outside a chain is found by a poll on each new `main` head; a `run.cost_corrected` event, written once, gives the cost each resumed run recorded before PR #1038 actually added, and the cost readers use it; `rework_per_merge` counts a rescue once per rescue run and leaves out chain errors and postponements)
- `specs/254-cited-answer-shows-reply-as-it-stands/spec.md` (issue #504; the review's cited-answers list shows, for a verified id, the maintainer's reply comment as it stands on the issue when it was edited and every edit is the maintainer's, read at review time through the REST comment and its GraphQL edit history, with a note instead when an edit is another account's, the comment is gone or the read fails; which ids are verified is unchanged; the review prompt says what the appended text is; a credential `done` with more words keeps the whole reply after the check's answer; marks on spec 006 AC-10, spec 145 AC-3 and spec 099 AC-5)
- `specs/255-soak-reset-count-survives-reflash/spec.md` (issue #508; a soaking firmware build's reset count survives the reflash of other HIL runs: the harness reads the board before every flash, keeps a carried count for the last-good image in its cache and reports the image's count across flash-backs, -1 when unknown, and a flashing run's result carries that read as `before`; the restore command takes the board lock and reads first; the scheduler's `soak.resets` is the largest count read for the release's image, `before` reads included, null when any is unknown; marks on spec 070 AC-9 and section 8 and spec 106 AC-10, AC-12, AC-13 and AC-15; built in two builds, the schema and scheduler under issue #508, then the harness as a correction issue of this spec that build 1 records as a finding)
- `specs/257-retried-telegram-send-is-one-contact/spec.md` (issue #511; a pause whose first Telegram send failed and whose retry succeeds logs a `delivered` entry carrying the channel and the Telegram message id instead of a second `sent`, recorded as a `question` event and not as a `maintainer.contact`, so one question is one contact, listed once in `open_questions` and counted once in question outcomes; marks on spec 007 AC-5 and spec 026 AC-2)
- `specs/258-hil-check-completed-when-patch-fails/spec.md` (issue #512; the HIL harness retries the request that completes the `hil` check run on a network error, a 429 or a 5xx, cuts the result's log so `output.text` fits GitHub's 65,535 characters, and records a completed check in its state file; the workflow's last step `complete-failed` acts unless that record exists, completing the check from the written `hil-result.json`, or with a harness failure when there is none, it is invalid or GitHub refuses it; marks on spec 106 AC-10 and AC-11)
- `specs/262-hil-log-keeps-image-under-test-console/spec.md` (issue #878; a HIL result's `log` keeps the image under test's console: a flash back of the last-good image that succeeded writes one line naming the restored commit instead of its console, one that failed keeps at most 8 KiB of its tail; the harness marks where the image under test's console starts, and `cutLog` keeps that marker and the lines after it up to three eighths of the limit, a cut line and the tail; marks on spec 106 AC-10, spec 258 AC-2 and spec 070 section 8)
- `specs/259-hil-flasher-reads-board-timeouts/spec.md` (issue #513; the HIL harness's real flasher bounds its chip query by `timeouts_s.download_mode` and its flashes, the `storage` erase and single-image writes by `timeouts_s.flash` of `tools/hil/board.json`, which the command loads and passes through `dockerHardware`; the flasher keeps no timeout constants; mark on spec 106 AC-17)
- `specs/260-quota-cut-runs-resume-and-are-recorded/spec.md` (issue #519; the window plan counts the estimates of every Claude run in flight, written by the launch decision and the runner and removed when the run ends; a limited window's capacity sample is its spend after every run the limit cut, a window closed without a limit replaces only the lowest sample, and samples written under the old rule are dropped once; a chain stage postponed on a session-scope 429 keeps the cut run's session and resumes it after the reset with a continue prompt, dropping it under a model limit and running fresh when it cannot be resumed; `quota.limit` and `quota.deferred` events, `quota: true` on a transition into `waiting` for a quota, and the metric `quota_hours`; marks on spec 013 AC-4 to AC-8, spec 026 AC-2 and spec 252 AC-1)
- `specs/261-own-repository-read-is-not-first-contact/spec.md` (issue #523; the five asking stages' paragraph **Reach of the App's token.** tells a repository under the maintainer's own account `adam26davidson` from an outside party's: a read of one is a capability question with no `request`, whose options (the files pushed to the branch `ref/<repository>` of the public panelator, the repository made public, the work going ahead without them) are the buttons that resume the work, never a grant of the App's access, and a write needs a `credential` request only; any other owner keeps the `first_contact` request; the question check does not ask such a question for a request; a test pins the wording; mark on spec 099 AC-14)
- `specs/263-stages-run-affected-tests/spec.md` (issue #1131; implement and fix runs check what their diff reaches with the new root script `pnpm test:affected`, once and in the foreground: a table of path rules and vitest's `--changed` import graph pick the test files and the package checks, the e2e chain files are left to CI unless the diff changes one, and a shared or unlisted path runs the whole `pnpm test`; `pnpm test`, `vitest.config.ts` and CI are unchanged; spec 167 AC-3 and AC-4 are marked as amended)
- `specs/264-section-4-backticks-only-paths-it-changes/spec.md` (issue #524; the spec stage's paragraph **Sensitive paths in section 4.**, a spec review criterion 10, the plan stage and `specs/README.md` state how the scope gate reads section 4: every backticked path counts as listed whatever its sentence says and is read from the repository root, so a section 4 backticks only what its implementation changes, each path in full, and a glob lists nothing; tests pin the wording and the reading; the parser and the gate are unchanged)
- `specs/265-hung-test-fails-in-minutes/spec.md` (issue #527; a hung test fails in minutes, not at GitHub's six-hour job limit: `backend/.config/nextest.toml` ends a backend test after 300 s (`slow-timeout` 60 s, `terminate-after` 5), every job of `ci.yml` gets `timeout-minutes` (10 for `changes`, `docs` and the gate, 45 for the work jobs, 120 for `firmware-build`), pinned by `tools/hil/test/workflows.test.ts`, and the relay binary test `every_stdout_line_is_an_event_and_secrets_stay_out_of_the_streams` awaits its first line and its exit at most 20 s each and kills its child on drop; the gate and verify are unchanged; mark on spec 250 AC-2)
- `specs/267-torn-line-is-no-finding/spec.md` (issue #529; infra health files no finding for a torn line in a JSONL state file and asks for no repair by hand, since every reader of those files already returns what the repair would leave (the record after a NUL prefix, nothing for the rest) and the tear's cause has its own limit; the prompt's two-reports limit, its repair rule and spec 204's action-log clause are replaced by one sentence, and the summary names the build's `skipped_lines`; prompt and test only; marks on spec 103 AC-2 and AC-4, spec 198 AC-3 and spec 204 AC-1)
- `specs/268-held-work-drops-diverged-remote-branch/spec.md` (issue #530; when the preparation keeps a hold on the chain's branch and that branch on origin is at a head the kept head does not build on (a failed attempt rebased the restored work and pushed it), the driver drops it as a failed attempt's branch: patch saved, open PRs closed with a comment, branch deleted, `stale-branch-dropped` logged with `held`; the hold and worktree are kept, and the next attempt's ordinary push succeeds; marks on spec 113 AC-3 and spec 011 AC-2)
- `specs/273-ui-domain-spec-declares-no-screens/spec.md` (issue #542; a `web-ui` or `widget` spec that needs no design decision says `Screens: none` in its UI design section, with the reason: `parseSpec` reads it as `uiNoScreens` and asks for a reason, the UI design gate passes it with no `design/`, so its chain has no design stage, and a spec review criterion 11 checks that the reason holds and that no `Domain:` line avoids a UI domain for want of a screen; `specs/README.md` and the spec stage's prompt say so; marks on spec 001 section 10 and spec 029 AC-7)
- `specs/275-spec-stage-finds-the-tests-that-pin-its-changes/spec.md` (issue #544; the spec stage's prompt gains the paragraph **The tests that pin what the spec changes.**: before it writes the interfaces and files section, the stage searches the tests for the number of every earlier spec and criterion it amends, for the name of every existing file its implementation changes and the tests that import it, and for a literal a criterion changes, reads each hit and lists there the test files the change makes fail or that must gain an assertion; a test pins the wording; the rest of the prompt, the review criteria, the plan stage and the scope gate are unchanged)
- `specs/276-hil-degraded-link-is-the-rigs/spec.md` (issue #1141; the HIL harness samples the host kernel's figures for the relay stub's TCP connection, `relay-traffic` and `relay-reconnect` judge only a span the rig's link carried, a run whose only failures the link explains ends with outcome `rig` and records the link's figures, and verify re-runs a `rig` result up to `bounds.rig_reruns` times instead of starting the fix stage)
- `specs/278-web-checks-run-in-their-own-group/spec.md` (issue #545; the whole `pnpm test` runs `web/checks.test.ts` in a vitest project of its own, `web`, in a group after the `tests` and `after` groups, so the web package's builds and browser tests no longer take the cores from the scheduler's timed tests in the same run; `suiteProjects` in `tools/scheduler/test/helpers/suite-projects.ts` builds the projects of every part and a test pins them; CI's parts `e2e-chains` and `rest` are unchanged, because a one-file group cannot be sharded; `pnpm test:affected` names the project `web` when it selects the checks file)
- `docs/designs/strong-tier-spend-per-merged-issue.md` (issue #1176; spec 277 split: what each stage and model used of the session windows of 2026-12-14 and 2026-12-15, where Fable took 89 to 98% of a window and review alone 48 to 59%, and four planned children that cut strong-tier spend per merged issue with no tier changed and no review removed: `re-review-judges-only-what-the-diff-touches`, `plan-of-a-small-spec-reads-only-its-files`, `window-plan-keeps-a-margin` and `no-fix-or-rescue-for-a-check-failing-on-main`)
- `specs/282-notices-that-ask-nothing-are-records/spec.md` (issue #575; three notices that ask nothing of the maintainer stop: a block returns no `notify` action and the console snapshot carries the blocked issues as `blocked`, a liveness release is a service log line and, when a second one falls within 7 days, a finding, and the plain-credential-file notice is sent once instead of weekly, the service deleting no file; the three liveness releases of November are traced to a host suspend inside a tick (#133, #190; specs 100 and 164, issue #756) and a pending self-restart (#254; spec 104); spec 060 AC-4, spec 126 AC-6, spec 051 AC-2, spec 001 AC-15 and AC-27 and spec 072 AC-4 and AC-7 are marked as amended)
- `specs/283-aws-sso-unused-scale-actions/spec.md` (issue #605; remove the unused explicit `lambda:DeleteFunctionConcurrency` and `dynamodb:DescribeTable` scaling grants from the catalogue and README policy, update both credentials-test assertions, and require a credential request for the maintainer to narrow and provision the live permission set; keep the existing resource scopes and separate console-deployment grants)
- `specs/281-contact-scope-asked-once-and-answer-recorded/spec.md` (issue #574; a wider App installation scope is asked about once per distinct scope, as a question with Telegram buttons that takes a reply, in place of the daily `contact-scope` notice: the maintainer narrows it or keeps it until a date or until an issue closes, the answer is recorded in the scheduler's state by the chat or by `contacts scope keep`, shown in the credential check's input and in `--check-auth`, and the question returns only when the scope changes or the term ends; `checkInstallationScope` reports what it found and its verdict never reads the record (ADR 0030))
- `specs/284-dropped-work-and-earlier-answers-reach-the-next-run/spec.md` (issue #606; the stale-branch cleanup records each branch it drops in the chain state and the ledger, the next spec, design, plan or implement run on that branch is pointed to the patch and the closed PR, also in a chain retried after abandonment, and those stages are given the issue's earlier answered questions from the questions log)
- `specs/285-board-alert-through-the-notifier/spec.md` (issue #622; spec 070 section 4's follow-up: the test board's bricked or absent alert and its 24-hour reminder are one notification each through the Notifier, gate `firmware` and label `board-<status>`, so a chat that is down queues them in the outbox and the Notifier writes the log line and the contact event; the board step keeps its record of what was sent, so the rules stay one message per change and one reminder, and it clears the condition when the board leaves that state, so a second brick is told at once and a queued alert says the board is back; the promotion message is not moved; marks on spec 070 AC-7 and sections 2, 4 and 6)
- `specs/291-firmware-paths-match-the-hil-workflow/spec.md` (issue #624; the deployed `firmware.paths` holds the five path globs of the HIL workflow's `pull_request` and `push` triggers, and a test fails when the two lists differ, so a PR that changes only the harness, the workflow, the relay crate or the backend's lock file has its HIL check required and read and waits while the board is held; amends spec 070 AC-1)
- `specs/292-test-ticks-sweep-a-directory-of-their-own/spec.md` (issue #625; the vitest global setup gives each run a directory `harness-tmp` inside its root and sets `CLAUDE_CODE_TMPDIR` to it, so a scheduler tick in a test sweeps that directory and never the root holding every test's fixtures, which a tick under a clock ahead of the real one emptied of other test files' live `panelator-test-*` directories)
- `specs/293-firmware-pr-behind-main-rebases-for-the-hil-workflow/spec.md` (issue #626; a firmware PR whose head lacks the HIL workflow while `main` has it, because its branch was cut before the workflow landed, is rebased onto `main` in verify and verified again, with no block, finding or count; the board gate reads main's head once and tells that case by the merge base, and still blocks when `main` lacks the workflow or the PR removes it; amends spec 070 AC-3)
- `specs/295-board-follows-hil-results-in-completion-order/spec.md` (issue #627; `board.json` records `as_of`, the time of the observation its status rests on, and a HIL result changes the board only when its run completed later, so a `bricked` or `absent` result read after the maintainer's `board back` or after a later result no longer puts the board back on hold; such a result on a PR's head has its run re-run, and a `bricked` result counts in `board_bricks` only when it turned a board held as working; amends spec 070 AC-4 and AC-5 and spec 290 AC-4)
- `specs/298-design-stories-are-type-checked/spec.md` (issue #635; the design package's `typecheck` script gains a second project, `tsconfig.designs.json` with bundler resolution, that holds every `.ts` and `.tsx` file under `specs/*/design/`, so the CI step of spec 122 fails on a type error in a story or a kit; the three errors on `main` are fixed by changing types only, with no render changed; a test in `workspace-config.test.ts` guards the script and the project, and the design stage's prompt tells it to run the script before it pushes; marks on spec 122 AC-1 and AC-5)
- `specs/297-outside-pr-holds-no-issue-and-no-number/spec.md` (issue #634; the scheduler counts an open pull request only when the App or the maintainer opened it: an outside PR, such as a fork PR with an `issue-<n>` branch name, keeps no issue off the shortlist while the board is held, for which the head must also be a branch of this repository, and holds no spec or ADR number, and its files are not read; amends spec 070 AC-5 and spec 065 section 3)
- `specs/299-hil-and-hardware-check-typechecks-run-in-ci/spec.md` (issue #636; two steps at the end of `ci.yml`'s `node-e2e` job run `pnpm -F @panelator/hil typecheck` and `pnpm -F @panelator/hardware-check typecheck`, so the required `test` check fails on a type error in the HIL harness or the hardware check; both scripts are clean on `main` and neither package's manifest or `tsconfig.json` changes; a test in `workspace-config.test.ts` guards each step, script, `strict` setting and `include` glob, and `tools/hil/test/workflows.test.ts` expects the two steps; a mark on spec 244 AC-2)
- `specs/300-read-only-stages-have-no-shell/spec.md` (issue #637; the claude adapter passes `--tools Read,Glob,Grep,Write,Edit` for the plan, review and question-check stages as it does for a conversation turn, so these sessions have no Bash tool instead of one whose commands the harness approves or refuses by its own classification; since a review then cannot run `git diff`, the scheduler writes the pull request's diff against its merge base with `origin/main` to `pr.diff` in the run's directory and lists the changed files in the review prompt; marks on spec 007 AC-13, spec 205 AC-4 and spec 260 AC-6)
- `specs/301-tools-readme-lists-every-shipped-profile/spec.md` (issue #638; the paragraph of `tools/README.md` that lists the shipped profiles names all seven directories under `agents/profiles/`, says which four are implementation profiles and what the three stage profiles are for, and drops the stale sentences saying that any other domain fails and that the HIL check has no owner; one new test in `tools/scheduler/test/profiles.test.ts` holds both lists to the profile directory)
- `specs/302-biome-configs-use-preset/spec.md` (issue #639; the three Biome configs, `tools/design-stage/biome.json`, `console/biome.json` and `web/biome.json`, select the recommended rules with `linter.rules.preset: "recommended"` in place of the deprecated `linter.rules.recommended: true`, edited by hand because `biome migrate` 2.6.4 writes `"preset": "none"` for two of them, which switches every rule off while the lint still exits 0; a test in `workspace-config.test.ts` holds the three files to the preset; a mark on spec 055 AC-2)
- `specs/303-protected-change-answer-on-capability-issue-and-verify/spec.md` (issue #640; on a capability issue, spec 014 AC-8's closing path is taken only for an unmarked capability question the spec stage asks while the chain holds no pull request and no answer not yet merged; any other answer resumes the chain; the scheduler's own never-reported question, asked from verify, pauses without the mark whatever the check returns, and its answer only starts verify's window again, so nothing is recorded and the top designs do not open; marks on spec 014 AC-8 and spec 121 AC-2 and AC-3)
- `specs/304-design-prompt-says-commit-before-question-once/spec.md` (issue #641; `agents/stages/design.md` holds the sentence "Commit your work before you return a question: it is kept, and your resumed run continues from it." once, at the end of the question-rules paragraph as `agents/stages/spec.md` holds it, instead of twice one blank line apart; one new test in `tools/scheduler/test/stages.test.ts` holds the spec and design prompts to exactly one copy)
- `specs/306-deferred-stage-runs-on-its-fallback/spec.md` (issue #1309; a strong-tier Claude launch that the window plan of specs 013 and 289 would defer runs on the model a known session-scope limit on Claude would move it to, by the same function and under the same conditions, namely the stage's approved OpenAI peer when no limit blocks it, instead of waiting 2.5 to 4.2 hours for the window's end; a rescue, a standing agent and a stage whose peers are limited still wait, the last only until the earlier of the window's end and a peer's reset; the move is a `quota-fallback` line with `cause: "window"`; no model, tier, stage definition or parameter changes; recorded as ADR 0023; amends spec 013 AC-8 and spec 289 AC-4)
- `specs/308-spec-gives-the-review-no-command-to-run/spec.md` (issue #643; `agents/stages/spec.md` gains the paragraph **Who carries out a verification.**, between the field-set paragraph and the one on sensitive paths: the plan, review and question-check stages have no shell, so a spec's verification section gives the review no command to run; a check that needs a command is a test, a CI step or a command named as the implement stage's, whose report the review reads as a claim, and a check given to the review is one it does by reading the worktree, the changed-file list and diff it is handed, the description and the required checks' conclusions; one new test in `tools/scheduler/test/stages.test.ts` holds the paragraph; no landed spec is rewritten)
- `specs/307-spec-run-is-handed-what-the-issue-cites/spec.md` (issue #1310; a spec run's input carries `cited_paths`, the files, directories and specs its issue's title and body name that exist in the worktree, each with its size, and the `sensitive_globs` spec 305 gave the plan, which amends spec 305 AC-4; `agents/stages/spec.md` shows both and says that the reserved number is settled, that the form of a spec is whole in the prompt, and how to add the parent's Children line without printing the section; the spec's `reading.md` lists what sixteen Fable spec runs read and finds that none of their fifteen issues met spec 200 AC-2's definition of a correction)
- `specs/311-auth-outage-alarm-names-the-login/spec.md` (issue #645; the two-hour outage alarm of a chain and of a standing agent, when the failure that raises it is a run that could not authenticate the harness while the harness probe did not confirm an ended login, says so in its finding and notification and emits `infra_alarm` with the new kind `harness_auth_outage` instead of calling it a network outage, which amends specs 015 AC-8, 045 AC-5, 050 AC-1 and AC-2 and 092 AC-5; infra health's definition gains the kind; every other cause alarms as before)
- `specs/313-rate-limited-conversation-turn-waits/spec.md` (issue #661; a Telegram conversation turn that ends on a 429 is postponed to the limit's reset like a work-mode run instead of failing: the chain goes to `waiting` with the conversation, its unspent retry and the asking session kept, sends nothing to the thread, and runs the same turn again after the wait; the machine's conversation rule leaves every postponed event to the ordinary rule; a turn still takes no quota fallback; marks on spec 007 AC-13 and spec 124 section 2)
- `specs/314-home-lists-blocked-prs/spec.md` (issue #662; the console's Home lists the snapshot's `blocked` entries of spec 282 as "Blocked PRs": the issue, its PR and track, what it waits for, since when, the count of blocks on main and whether the block has ended, the first three with a button for the rest, and nothing when none is blocked; marks on spec 051 AC-8 and section 7)
- `specs/315-scheduler-doc-comments-on-their-declarations/spec.md` (issue #664; repairs the five reported stacked doc-comment sites in the scheduler by moving sweep, resume and held-work documentation to their declarations, joining the held-work explanations, and removing the older ENDED and remote-lookup comments; declarations and behaviour stay unchanged, with no new lint rule or test)
- `specs/318-firmware-format-version-pinned/spec.md` (issue #684; local firmware checks and CI use clang-format 18.1.3 from one shared pin, installed in an isolated Python environment and guarded against patch-version mismatches before formatting or building; keeps the file set, formatting policy, clang-tidy and required-check coverage unchanged; amends spec 106 AC-6/AC-7 and spec 244 AC-7)
- `specs/319-december-5-fast-tick-investigation/spec.md` (issue #685; records the pending drives behind the December 5 fast ticks, already fixed by spec 199, and adds real-driver cadence/restart integration coverage with endpoint-counted mock GitHub costs; no production scheduling change)
- `specs/320-console-deploy-client-id-precedence/spec.md` (issue #703; console deploy prefers an explicit client-id flag over the console block, preserves configuration and empty-string defaults, and gains CLI-level regression coverage; amends spec 129 AC-3)
- `specs/321-wamrc-edit-check-can-fail/spec.md` (issue #704; `firmware/scripts/build-wamrc.sh` stops with a message, before the LLVM build, when its edit of WAMR's `aot_emit_control.c` leaves `is_shared_memory` behind, in place of an inverted `grep` that `set -e` ignores; a host test runs the script with stand-ins for git and Python)
- `specs/322-console-deploy-releases-before-launch/spec.md` (issue #705; a `console deploy` that stops after reserving and before `cloudformation deploy`, on a refused `describe-stacks`, a failed delete of a `ROLLBACK_COMPLETE` stack or any other error, releases the parts it reserved and no others, and the earlier single reservation is released only just before the launch so a running stack is never unreserved; marks on spec 129 AC-3 and spec 140 AC-4)
- `specs/323-disk-sweep-names-what-holds-the-bytes/spec.md` (issue #972; the disk sweep measures bytes as well as inodes, ranks holders by whichever is short, names the state directory's largest worktrees, build outputs, runs and files with what holds each worktree, reports what the rest of the volume uses and what changed since the last measurement, and measures when a volume first runs low; infra health judges by these; records that the sweep may remove the Cargo build output of a kept worktree with no run in it; marks on spec 064 AC-1 to AC-5)
- `specs/324-reflection-sees-the-deployed-console/spec.md` (issue #1023; the charter reflection's input carries `console`, with the URL, the deployed and main commits, whether `main` has a different console and the result of a `console check` run for the input, and derives `console_available` from the console block and that check; `console deploy` records the commit it deployed, `null` until the next deploy; the prompt judges the console from this data; deploying or reporting the lag stays with issue #894; marks on spec 028 AC-2 and AC-5 and spec 051 AC-7)
- `specs/325-meta-reflection-bounded-input-and-cost-stop/spec.md` (issue #1290; meta initial prompts use a bounded overview with complete local evidence rather than bulk historical input, keeping the 8 USD bound; a standing cost-bound wake reports failure without an unchanged retry and preserves the reflection period; marks on spec 008 AC-3, spec 028 AC-3, AC-5 and AC-10, and spec 181 AC-6)
- `specs/328-unreadable-disk-sweep-report-is-rebuilt/spec.md` (issue #720; the sweep logs an unreadable previous report and treats it as missing, keeps cleanup and disk-space alarms working with process-local alarm progress, and replaces the report on a successful write; infra health no longer prescribes manual removal of corrupt report content; marks on spec 132 section 2, AC-2 and AC-5)
- `specs/329-design-stage-is-told-the-app-token-reach/spec.md` (issue #721; the design stage gains the current ownership-aware token-reach paragraph, and both contact-prompt pins cover all six asking stages; amends spec 099 AC-14 and spec 261 AC-1 and AC-3)
- `specs/330-conversation-keeps-asking-attempt/spec.md` (issue #723; the question check's send exit restores the saved asking attempt before pausing, and conversation entry keeps that attempt in both state and action so its retry carries the same label, without changing deferred work-mode attempts or failure budgets; amends spec 139 section 2)
- `specs/331-question-check-inherits-rewrite-answers/spec.md` (issue #740; C8 receives the maintainer's answers on scheduler-recorded rewrite predecessors as well as its own issue, with the existing lineage and rewrite-time cutoff, decision/reported-action split and inherited provenance; the prompt explains the wider source without changing judgement; citation verification, answer recording and asking stages' earlier answers stay unchanged; amends spec 062 AC-1 and spec 145 section 2)
- `specs/332-asking-stage-field-list-includes-request/spec.md` (issue #741; the six asking-stage prompts explicitly permit request alongside follow_up, reply_quote and new_blocker in the result field-list sentence while keeping the closed list and existing request paragraph, schemas and behavior unchanged; a six-stage regression test pins that sentence)
- `specs/333-filer-reuses-only-unrecorded-issues/spec.md` (issue #742; the filer reuses an open issue carrying a ref's finding marker only when no triage row for that ref names it, so a rewrite or second escalation of an abandoned issue files its own issue while a batch interrupted before its row still files nothing twice; amends spec 008 AC-18 and spec 037 AC-4)
- `specs/334-conflict-fix-always-merges-main/spec.md` (issue #743; the conflict fix's guidance asks for a merge of origin/main and a plain push on every branch, and forbids a rebase, which could only be force-pushed; the fix prompt, the driver's own rebase and the conflict rounds stay unchanged; amends spec 024 AC-3)
- `specs/335-five-specs-schemas-not-a-sensitive-path/spec.md` (issue #754; the sentence on sensitive paths in specs 101, 103, 125, 126 and 132 no longer names `schemas/`, which `agents/sensitive-paths.txt` does not list; a direct text correction by the implementation PR, as specs 087 and 157 made)
- `specs/336-liveness-counts-a-suspend-in-its-tick/spec.md` (issue #756; liveness compares the wall and monotonic clocks just before it judges each claim, records a suspend it finds and judges the claim as of that reading, so a suspend earlier in the same tick is not counted as idle time; amends spec 164 section 2, AC-1, AC-3 and AC-4 and spec 100 AC-6)
- `specs/337-schedule-change-moves-next-run/spec.md` (issue #771; setting a `schedule.<agent>` parameter recomputes that agent's pending `next_run` at once, as the earlier of its current value and the last run plus the new duration, or now for an agent that has never run unless the schedule was lengthened; amends spec 008 AC-8 and AC-13)
- `specs/338-review-rework-per-merge/spec.md` (issue #773; the metric `review_rework_per_merge` replaces `rework_per_merge` and runs beside it for 28 days: per merged issue it counts the fix rounds a review's `changes_requested` led to and the rescue runs that succeeded at a cost, and leaves out conflict, check and outage transitions)
- `specs/339-every-command-checks-aws-identity-quietly/spec.md` (issue #788; every command of the scheduler's bin, `console deploy` and `action undo` among them, checks the AWS identity quietly as `aws-check` and `aws` do: AWS off is reported in the command's output only, and only the service logs, notifies and re-arms the `aws-access` notice; amends spec 173 AC-2, spec 022 AC-2 and spec 068 AC-7)
- `specs/340-specs-name-the-split-e2e-files/spec.md` (issue #789; the 23 specs and two plans that name the removed `tools/scheduler/test/e2e.test.ts` name the split file that holds each test, or the `e2e-*.test.ts` files together where every recorded chain is meant; a direct text correction by the implementation PR, as specs 087 and 177 made)
- `specs/341-done-chain-closes-its-issue/spec.md` (issue #792; when an implementation PR merges, the chain's end checks that the issue is closed and, when GitHub did not close it, closes it and queues a finding; the remaining actions of a chain that ends `done` are kept in the claim, so a failed one is retried without recording the merge again; amends spec 001 section 5, spec 006 AC-7, spec 015 AC-13 and spec 093 AC-2)
- `specs/342-reflection-sees-tick-gaps/spec.md` (issue #805; the reflection and infra health inputs gain `tick_gaps`, the stretches of 15 minutes or more with no `slots.sample`, with the claims held and the recorded cause, and `idle_windows`, those of an hour or more in which the scheduler ticked but no chain moved; amends spec 028 AC-5, spec 064 AC-5 and spec 096 AC-1 and AC-2)
- `specs/343-tick-cost-does-not-grow-with-open-issues/spec.md` (issue #898; the tick's open-issue listing reads no timeline per issue, and the shortlist reads one only for an issue whose label events decide something; the event index gains an index on `(kind, issue, at)`, so the console snapshot's metric queries take about 2 s instead of 19; a `tick-overran` line names the tick's slowest steps; supersedes spec 082 AC-2 and amends spec 319 AC-3, spec 026 AC-3 and spec 164 AC-4)
- `specs/344-limited-or-unstarted-run-costs-nothing/spec.md` (issue #1408; the pi adapter passes the prompt on stdin, ChatGPT's subscription usage limit is recorded under the key `pi:openai` that covers every OpenAI model, and a chain run of any tier that met a limit or never started spends no attempt, rescue, re-plan or spec revision; amends spec 001 AC-25, spec 013 section 2 and AC-2, spec 015 AC-8 and AC-13, spec 092 AC-4 and spec 190 AC-5)
- `specs/345-batched-scheduler-self-restarts/spec.md` (issue #1409; ordinary scheduler updates coalesce for four to six hours, test-only scheduler changes queue none, and deadline handoff fences new writing stages while existing claims continue verify, review and merge until the writers finish; stops-pipeline or unknown-urgency updates start full graceful drain immediately; downtime begins at the admission fence and both selective and full handoffs remain observable; ADR 0033; amends spec 001 AC-17 and section 14, spec 170 sections 1 and 2, AC-1, AC-3 and AC-4, and spec 104 sections 1 and 2, AC-1 and AC-3)
- `specs/346-verify-and-merge-without-running-slots/spec.md` (issue #827; bounded verify and merge steps advance on each eligible tick without a free running slot, while agent admission, held claims, turn-taking, checks, reviews and merge rules stay intact; amends spec 009 section 4, spec 016 section 3 terms, AC-8 and section 4, spec 199 AC-5 and spec 319 AC-2 and AC-3)
- `specs/350-approval-answer-mentions-nobody/spec.md` (issue #833; the answer a stage receives after an approved `github-mention` first contact reads "you may mention <name>" with no at-sign, so quoting it on GitHub notifies nobody; amends spec 175 AC-4)
- `specs/351-github-outage-during-scheduler-start/spec.md` (issue #834; a service starting while GitHub is unreachable waits in-process through the existing host probe, backoff and alarm before `started`, logs startup progress and genuine bootstrap failures, and attributes measured outage time to host rather than restart downtime without changing the discounted union; amends spec 100 AC-2, AC-4, AC-5 and AC-6, spec 104 AC-2 and spec 114 AC-7)
- `specs/352-unchanged-head-merge-refusals/spec.md` (issue #842; a refused merge retains completed approvals of the unchanged PR head, waits for changed main or GitHub mergeability with a two-refusal and pending-time bound, and records merge.refused with the cause in reflection input; moving heads and real conflicts keep fresh verification and review)
- `specs/353-spec-change-escalation-keeps-the-pr/spec.md` (issue #848; a review escalation of kind `other` that names units of the issue's own spec in `spec_change` parks the implementation PR, sends the objection to the spec agent in `revise` mode, and after that spec PR merges updates the plan and fixes, verifies and reviews the same PR, spending the issue's one spec revision; marks on specs 006, 024, 075, 234 and 355)
- `specs/354-verification-results-match-the-completed-tree/spec.md` (issue #861; the spec prompt and spec review check stated verification results against the completed implementation tree, counting the spec's own Children bullet, required tests and every criterion; corrects the verification text of specs 187, 189 and 201 without changing their acceptance criteria)
- `specs/355-kept-commits-reach-the-pull-request/spec.md` (issue #862; when a conflict is gone only on a worktree head that was never pushed, the driver pushes that head and judges it as the fix's result instead of reporting the conflict gone, the driver's rebase pushes take their lease on the head origin holds, and `rebase_push` starts from the PR's head; amends spec 024 AC-4 and spec 149 AC-1)
- `specs/357-filer-removes-track-lines-from-reason/spec.md` (issue #876; the findings filer removes `Spec:` and `Track:` lines from a decision's reason as from its body, so only its own checked `corrects` lines can put a filed issue on the correction track; amends spec 200 AC-4)
- `specs/358-hil-dispatches-do-not-cancel-each-other/spec.md` (issue #877; each `workflow_dispatch` run of the HIL workflow gets a concurrency group of its own by its run id, so dispatches on one commit queue on the runner instead of cancelling each other, while pull request, push and schedule runs keep their groups; amends spec 106 AC-8 and section 4)
- `specs/359-waited-on-design-specs-record-their-issues/spec.md` (issue #879; the design-tree check requires issue numbers on every spec file bullet recursively beneath a sub-design named by a sibling's `after:`, keeping the runtime unknown-as-done fallback; ADR 0038; amends spec 212 section 2, AC-2, AC-5 and section 6)
- `specs/360-landed-design-changes-through-a-new-spec/spec.md` (issue #881; a change to what a design on `main` draws is a new spec with its own `design/`, as specs 115, 221, 249 and 314 did it, and an implementation edits a landed design's sources only when no render changes; the web-ui, widget, design and spec profiles, the spec prompt and `specs/README.md` say so, and no gate changes; ADR 0037; amends spec 098 AC-2 and AC-3 and spec 109 AC-3)
- `specs/361-refused-hil-rerun-is-tried-again/spec.md` (issue #1291; the `hil-read.json` entry records when GitHub accepted the chain's re-run of a `rig`, `bricked` or `absent` HIL result, verify asks again until it did, and a refusal that lasts is named at the six-hour bound; amends spec 070 AC-6 and AC-9, spec 276 AC-8 and spec 295 AC-4)
- `specs/363-window-capacity-keeps-its-evidence/spec.md` (issue #1465; the window plan distinguishes dated real hits from unhit lower bounds, raises recent hit guards only after two later model-mix-compatible windows above them, migrates evidence from local history, and retains maximum-cost reservations; December 14–20 wait and cut-risk replay; ADR 0041; supersedes spec 289 AC-1 and AC-3 and spec 260 AC-3 and AC-4, and amends spec 289 AC-4)
- `specs/364-console-breakpoints-and-measurements/spec.md` (issue #882; the console's breakpoint metadata records its existing 720px/1200px transitions and 1199px upper bound, named measurement tokens cover its fixed sizes and radii, and the web-ui profile admits exact token-value measurements and literal named query bounds without changing a render; ADR 0042; amends spec 051 section 7, spec 098 AC-2 and AC-3, and spec 360 AC-1)
- `specs/362-build-space-admission/spec.md` (issue #1385; a spec, design, implement or fix stage is launched only when the worktrees' volume has room for what it may still write, beside what the builds already running may still write and a 2 GiB floor; a stage that does not fit is postponed for five minutes without a failed attempt, its wait starts the urgent sweep, and a build that no sweep makes room for while nothing builds raises the disk alarm; the floors of specs 059, 064 and 114 stay; amends spec 059 AC-3 and spec 064 AC-2)
- `specs/366-rerun-workflow-run-id-and-failed-requests/spec.md` (issue #893; the `ci_failure_main` payload's `run_id` is the workflow run's id, or null for a check with none, as `main` has emitted since #902; a `rerun_workflow` request that failed is not the day's re-run, and a third request after two that failed is refused; infra health files a finding for an event without a run id, asks once more after a failed request only while its new `main_checks` input shows `main` still failing on that sha, and the end-to-end test uses different ids for the check run and the workflow run; amends spec 008 AC-4 and AC-8, spec 064 AC-5 and spec 220 AC-6)
- `specs/367-console-deploys-itself-from-main/spec.md` (issue #894; the scheduler's service deploys the console itself: on each tick it compares the console tree of `origin/main` with the deploy record of spec 324 and, when they differ, builds that commit's console in a worktree of its own and runs `deployConsole`, only while the three parts are reserved and none is scaled down, AWS is on and no self-update restart is pending; it checks the new console and puts the earlier one back when the check fails, takes up each console tree of `main` once, retries a failed deploy twice and then appends a finding; the parameter `console.auto_deploy` turns it off; ADR 0043; no marks)
- `specs/368-console-current-chain-totals/spec.md` (issue #896; Home's current summaries retain the chain's recorded cost and latest model across answers and unblocks, and report its start and wall-clock age including waits, oldest chain first, with claim-local fallback when history is unavailable; retained chain usage is not cut to the standing agents' unchanged 30-day window; amends spec 051 AC-2 and spec 221 AC-3)
- `specs/369-console-stage-labels-fit/spec.md` (issue #897; Home's full stage labels and status marks fit on one line without overlap or overflow, retaining the existing responsive modes and stage meaning, with a new design and browser geometry regressions; amends spec 051 AC-8 and section 7 and spec 221 section 6)
- `specs/370-pipeline-stop-runs-first/spec.md` (issue #965; an active stops-pipeline chain fences new claims and gets its ready launches first, protects estimated remaining Claude work before competing strong-tier launches, and holds event-subscribing standing agents except infra health; limits, model routing and both reviews stay unchanged; amends spec 016 sections 3 and 4, spec 013 AC-8, spec 289 AC-2 and AC-4, and spec 363 AC-2 and AC-5)
- `specs/371-chain-starts-at-the-claim-that-merged/spec.md` (issue #1177; the metrics `final_chain_hours` and `eligible_to_final_chain_days` replace `chain_hours` and `eligible_to_claimed_days` and run beside them for 28 days: the chain starts, and the queue wait ends, at the first claim after the issue's last release with reason `abandoned` before its final merge, or at the first claim when there is none, so an issue abandoned and claimed again weeks later no longer reads as a chain of hundreds of hours; marks on spec 252 AC-1)
- `specs/365-spec-review-allows-sensitive-path-additions/spec.md` (issue #883; spec review criterion 7 explicitly allows adding sensitive-path globs while every existing line remains unchanged and in order, without relaxing its other prohibitions; ADR 0039; amends spec 006 AC-10's enforcement paragraph and AC-21's review paragraph)
- `specs/373-quota-book-checks-reported-utilisation/spec.md` (issue #1040; the claude adapter records the last five-hour and seven-day utilisation and reset a run reports, on its usage record; the quota book ends its window at the reported reset when that is earlier, and when its spend over its capacity is more than 25 points above the reported five-hour utilisation on two runs in a row it corrects the spend from the utilisation, records a `quota.drift` event with the runs behind the booked spend, tells the maintainer once per window, and records no capacity observation for that window; amends spec 013 AC-8 and spec 363 AC-1)
- `docs/designs/quota-from-reported-usage.md` (issue #1529; spec 377 split: the quota is planned from the usage the providers report, by the maintainer's direction of 2026-12-22, which replaces spec 373's decision that the reported utilisation only corrects the dollar book; the dollar book stays as the fallback when a source is missing, stale or changes format; three planned children: `claude-window-plan-measures-reported-utilisation`, then `claude-usage-probe-while-limited`, and independently `openai-usage-read-through-codex`)
- `specs/385-filer-runs-again-while-a-full-batch-waits/spec.md` (issue #1495; the findings filer is due again, whatever `standing.event_debounce`, while at least `filer.backlog_wake` batch entries (default 20, one full batch) are waiting in its queue, so its runs follow the queue; a failed run is retried once and a run that settled nothing is not repeated; the batch size and the agent's bounds stay; the reflections' `findings_pending` gains `oldest_queued_at` and `oldest_age_days`; amends spec 025 AC-12 and spec 028 AC-5)
- `specs/386-quota-wait-follows-the-book/spec.md` (issue #1514; a claim waiting on a limit is judged on every tick against the current quota book and starts as soon as its stage's launch decision would run, where it used to wait to the reset recorded when the wait began; the claim record marks such a wait; the claim keeps its place, with no bound; amends spec 013 AC-5)
- `specs/387-draft-pr-ready-before-merge/spec.md` (issue #1515; verify and merge mark the chain's own draft PR ready with the App token and continue without a draft-caused poll or fix, a draft merge refusal permits one immediate repair and retry, inability to make ready raises a capability question, and spec/design/implement/fix prompts forbid draft PRs including resumed work; confirms PR #1470 was opened draft before the answer and left draft by the resumed run; amends spec 352 AC-2 through AC-4, AC-6 and AC-8)
- `specs/388-split-form-follows-the-parent-design/spec.md` (issue #967; the spec stage's split instructions give two forms and the parent design says which: a sub-design listed in the parent, or, where a parent under `docs/designs/` rules a nested sub-design out for its children as `docs/designs/product-v0-build.md` section 4 does, sibling planned bullets in that parent that do not record the split issue; spec review criterion 8 and `specs/README.md` name both forms; the split gate, the scope gate and the design-tree check accept both unchanged, pinned by a test; amends spec 031 AC-9 and spec 209 AC-4)
- `specs/389-fix-result-checks-pr-body/spec.md` (issue #971; after a fix run on the spec or design track the scheduler applies the body rules of the spec and design results to the pull request's description, and a description that closes an issue, or a design description that does not start with its Refs line, sends the pull request back to the fix stage with the failure named instead of reaching the merge)
- `specs/393-no-change-result-closes-an-overtaken-issue/spec.md` (issue #987; the spec stage and the plan stage may return `no_change`, a claim with evidence on `main` that the issue needs no change, because the issue names a condition for its own closing that now holds or because what it asks for already holds on `main`; the scheduler checks the claim's form, a new read-only independent stage `no-change-check` confirms or refuses it, a confirmed claim closes the issue with a comment carrying the claim, the evidence and the check's reasoning, and a refused claim returns the issue to the stage, once per chain; abandonment and the bounds are unchanged; ADR 0047; amends spec 001 section 6 and spec 006 AC-21 and section 4)
- `specs/394-hil-triggers-follow-image-and-stub-sources/spec.md` (issue #988; the path filter of the HIL workflow's `pull_request` and `push` triggers and the deployed `firmware.paths` gain eleven globs naming the other sources of the rig's image and relay stub (the widget crates, the widget SDK crate and its build script, the conformance suite, the wire crate, the stub's build script and the Cargo and toolchain files they are built with), so a PR that changes only one of them is flashed, tested and held to its HIL result)
- `specs/395-issue-body-names-a-maintainer-answer/spec.md` (issue #992; a maintainer answer given on another issue is verified for an issue whose body names the question and that issue, while the maintainer's reply comment still stands there as their own: the cited-answers list, the ADR scope rule and the question check read it by one rule, and the spec, design, plan and implement stages are shown it before they ask; an answer that cannot be read stays unverified)
- `specs/396-aws-cost-pull-records-services/spec.md` (issue #1008; the daily cost pull's one Cost Explorer call is grouped by service, the total is the sum of the groups over every page, and `aws/cost.json` and the `aws.cost` event gain `by_service`, the month's amount per service; the infra health prompt's finding for a cost the ledger cannot explain lists those services and says which of them no open reservation names; specs 022 AC-4 and 068 AC-8 are marked as amended)
- `specs/397-product-answer-adds-its-design-tree-entry/spec.md` (issue #1009; a spec PR that records a maintainer's product answer, or an answer that changes a protected statement, also writes the answer's entry under "Later decisions" in `docs/design-tree.md`: the spec stage's prompt says so, the spec PR's scope gate admits the design tree while the chain records such an answer, a fix that records one on a spec PR is told the same, and the spec review reports a missing entry)
- `specs/398-stale-main-result-is-retested/spec.md` (issue #1011; when a spec- or design-track PR's required check fails and the check's last result on main's head is more than 24 hours old, the chain re-runs main's workflow run once and waits for it, at most two hours, before it re-runs the PR's failed jobs: a failure on main blocks on `main_green` with no fix run, a green result goes on as spec 060 AC-3 has it)
- `specs/401-review-names-its-rebased-tree/spec.md` (issue #1026; review input and fresh/resumed prompts name the PR head, actual worktree head and comparison main, explain the deliberately unpushed rebase, and take newly judged source evidence from the readable worktree; rebase, CI, approval and security policy stay unchanged; amends spec 228 AC-1 and spec 300 AC-6 and AC-7)
- `specs/400-resumed-spec-prompt-carries-reservations/spec.md` (issue #1025; short writing-stage continuations carry the scheduler's current reservations and move instructions, so an answered spec session sees a replacement number without another counted failure; prompt-driven tests cover single-run advancement and preserve gate reasons, quota fallback and per-run costs; amends spec 251 AC-3 and AC-5)
- `specs/405-failed-hil-result-is-judged-once/spec.md` (issue #1516; a failed HIL result sends the chain to the fix stage once: when a later verify finds the same check run still the latest on the head, as after a fix that pushed nothing, the chain re-runs its workflow run and waits for the new result, and the transition names the failed tests in `failed_step`)
- `specs/406-chain-waits-for-board-runs/spec.md` (issue #1627; an implement or fix result may name dispatched `hil` runs it needs on its head; the scheduler waits for the head's checks, dispatches and awaits the runs between stages, starts an evidence-only fix run without a rebase, and tells later stages whether a measured input changed since the measured commit; amends spec 375 AC-13 and section 5; ADR 0049)
- `specs/404-main-red-blocks-implementation-pr/spec.md` (issue #1047; an implementation PR whose failed required check is failed on main's head too blocks on `main_green` within one verify, held to `MAX_BLOCKS`, instead of spending fixes, a re-plan and a spec revision; the chain of an issue labelled `stops-pipeline` is never compared with main and a blocked one that gains the label is released, since that chain is the work that clears main; with main green the fix runs as today, with no re-run of the PR's jobs; spec 398's re-test of a stale result on main and its wait for a run in progress there cover the issue track too; amends spec 001 AC-14, spec 060 AC-1, AC-2, AC-4, AC-7 and AC-8, spec 126 AC-2 and spec 398 AC-1, AC-3, AC-4 and AC-5)
- `specs/407-review-result-repaired-in-session/spec.md` (issue #1658; a review handed no re-review record has `carried: false` filled into the `criteria` entries that lack it before validation, and a review run that ends `result: invalid` gets one repair turn in its own session, of at most 5 turns, before the attempt counts as failed)
- `specs/409-stage-build-output-stays-in-worktree/spec.md` (issue #1596; `AGENTS.md` tells every session with a shell to keep build output in its worktree, not to build elsewhere when disk space is low, and to remove what it created outside the worktree; the disk sweep's closed list gains a directory at the top of the temporary directory that carries Cargo's `CACHEDIR.TAG` and `.rustc_info.json`, belongs to the scheduler's user and was not written to for the sweep's age; amends spec 064 section 2, AC-3 and AC-4)
- `docs/designs/security-fix-paths.md` (issue #1024; spec 399 split: a security advisory is kept in a private ledger and reported in one daily notice with a next step; an independent check judges each, merging duplicates, and a finding safe to disclose is fixed by the public chain; every other finding is fixed by the same chain in a private repository lane, one at a time and ahead of ordinary work, and lands on the public `main` as one commit once the public `test` check passes; targets by severity, a report when one is missed, and the advisory closed or published after the merge and deployment; records the maintainer's answer that changes design tree R8.Q5 to "private while exploitable"; ADR 0051)
- `specs/403-verified-head-contains-main/spec.md` (issue #1046; before each merge request the scheduler fetches `origin` and merges a pull request only on a head that contains `main`'s head, otherwise it merges `main` into the branch, pushes without force and returns to verify, one merge step at a time; a documentation-only pull request is not updated when `main` brought in only product code; approvals stay bound to the head, and the reviews after such an update get a `main_update` context and, with an unchanged patch, start from their own earlier record, the security pass from a record the scheduler now keeps for it; records the maintainer's answer to question #8003529078 and ADR 0045; amends spec 228 section 2, AC-1, AC-3, AC-5, AC-6 and AC-8 and spec 352 AC-1)
- `specs/412-design-review-holds-web-designs-to-the-token-set/spec.md` (issue #1087; design review criterion 5 holds the design of a `web-ui` spec to the test of web-ui review criterion 5, so a design cannot pass with a colour, size, radius or breakpoint its implementation may not copy; the nine literals of spec 241's design outside its token record get named tokens in that record and in the web app's stylesheet, and its two literal colours become token references, without changing a render; amends spec 029 AC-3)
- `specs/413-python-bytecode-git-ignored/spec.md` (issue #1088; the root `.gitignore` gains `__pycache__/` and `*.pyc`, so that a stage that runs a Python script by hand no longer stages its bytecode for the scope gate to refuse; a test asks git that bytecode paths are ignored by the root file and that Python source is not, and fails when any bytecode file is tracked)
- `specs/414-retried-apply-keeps-places-passed-on/spec.md` (issue #1089; the reflection apply writes each place it passes on to the plan file under `released`, as it keeps `applied`, and every attempt renders the plan issue's `Places passed on` line from the file's pairs, so a retry after a failure no longer writes the body without the line or removes it; the `reflection-ranking` log entry stays one attempt's account)
- `specs/415-saved-patches-keep-git-bytes/spec.md` (issue #1090; every patch file the scheduler saves holds the bytes git printed: `commitsPatch`, `uncommittedPatch`, the `held-diverged` patch, the sweep's patch and the conversation turn's restore read git's output as a `Buffer` and write it without decoding, so a file that git diffs as text and that is not valid UTF-8 comes back unchanged; a root `.gitattributes` marks `*.cbor` binary, and a test fails when a tracked file would be diffed as text while it is not valid UTF-8)
- `specs/417-ci-prints-changed-paths-with-commands-stopped/spec.md` (issue #1114; the `changes` job of `ci.yml` prints a pull request's changed paths between `::stop-commands::` with a random token and the line that resumes commands, so a file named like a workflow command is not executed by the runner; the decision and its output are unchanged; a test runs the step on such names and reads its standard output; marks on spec 250 AC-3 and AC-10)
- `specs/418-agents-md-names-the-docs-tests/spec.md` (issue #1116; the documentation-only paragraph of `AGENTS.md` says that `pnpm test:docs` runs the design-tree, spec and stages tests, which read those files, in place of naming two of the three and calling them the only ones; a test builds the sentence from the `test:docs` script's file list, so a file added to the script fails the suite until the sentence names it; mark on spec 167 AC-3)
- `specs/419-first-contact-approval-keeps-the-reply/spec.md` (issue #1135; a `first_contact` approval whose reply has words after its first keeps the maintainer's whole reply after the scheduler's `approved (recorded; ...)` text, as spec 254 AC-6 does for a credential `done`, so a condition or a note reaches the resumed stage, the questions log and the cited-answers list; what the approval records and a bare approval's answer are unchanged; marks on spec 099 AC-5, spec 175 AC-4 and spec 350 AC-1)
- `specs/420-soak-clean-reads-only-its-own-image/spec.md` (issue #1136; a beta release's `soak.clean` reads the outcome only of a HIL result that judged the release's image, a soak run or a run of the release's own commit, so a `pr` or `main` run on another commit that fails its own tests and flashes the release's image back no longer makes the soak unclean and blocks the promotion; its board fields still count for `results`, `last_at` and `resets`; the harness and the promotion criteria are unchanged; mark on spec 070 AC-9)
- `specs/421-soak-with-no-status-line-names-last-good/spec.md` (issue #1137; a soak run, or a run whose build failed, that reads the board and sees no status line names the commit of the harness's last-good image as `board.firmware_sha` in place of null, so a hung board's failed read is in that release's soak, makes it unclean with an unknown reset count, and the scheduler does not promote the build; the scheduler's rules, the schemas and the promotion criteria are unchanged; mark on spec 106 AC-15)
- `specs/422-outside-merge-watch-survives-a-missing-issue/spec.md` (issue #1139; the outside-merge watch of spec 253 AC-5 records a merged PR whose head branch or body names an issue that does not exist, a lookup answering 404 or 410, as a merge with no issue (`issue: null`, `cls: "none"`, `work: "system"`), logs `merge-watch-issue-missing` with the PR and the number, and goes on, so one such PR no longer keeps `merge-watch.json` at its old head and every later outside merge unrecorded; any other failed call is retried on the next tick as before)
- `specs/423-hil-result-read-drops-unknown-properties/spec.md` (issue #1140; the scheduler's read of a HIL result drops a property that `schemas/scheduler/hil-result.json` does not name, in the result or an object inside it, before it validates the rest as before, and names what it dropped in the `hil.result` event's `unread`, so a PR whose harness adds an optional property no longer fails its own `hil` check against `main`'s schema; the schema file and the harness's own check stay closed, and `tools/README.md` gains the rule for the growth that still lands in the scheduler first; marks on spec 070 AC-2 and section 8)
- `specs/432-spike-load-rate-faults-by-the-link/spec.md` (issue #1225; the HIL test `spike-load` fails with `cause: "link"` when the only failed conditions of its window are the rises of `rx` and `tx` and the window's span is link-degraded by spec 276's rule, so the run is outcome `rig` and is re-run instead of fixed; the pass rule, the leasts and the one window are unchanged, and a window with such a fault carries one line with the span's figures; marks on spec 191 AC-8 and spec 276 section 6)
- `specs/433-affected-tests-named-by-path/spec.md` (issue #1226; for a changed `.ts` file under a package of `tools/`, `pnpm test:affected` also runs every test file under `tools/` whose text names that file by path, as one literal or as segments given to `join`, so a test that starts or reads the changed file without importing it, such as `tools/test-affected/test/cli.test.ts` for `tools/test-affected/src/cli.ts`, runs before CI; the files a started file imports and paths named by helpers are left to CI's whole suite)
- `specs/435-unreadable-state-file-notifies-the-maintainer/spec.md` (issue #1227; the tick itself notifies the maintainer, `gate: "infra"`, once per episode and under a label per file, of an unreadable `aws/ledger.json`, `aws/cost.json` or standing-agent state file, with the error, what stops and the repair by hand, sends a failed notice again and re-arms it on repair; infra health files no finding for these files and names them in its summary, since no chain can repair host state; amends spec 132 AC-5, spec 178 AC-6 and AC-7 and spec 328 AC-5)
- `specs/437-firmware-build-owned-container/spec.md` (issue #1235; firmware builds receive unique CID files and purpose/worktree labels, a checked helper stops only the explicitly identified local build container, and firmware instructions prohibit host-wide Docker mutations; stubbed-script and profile tests cover ownership and unrelated-container safety; marks on spec 106 AC-1 and spec 109 AC-2)
- `specs/439-updated-chain-holds-next-merge/spec.md` (issue #1774; a chain whose merge step updated its branch from `main` holds the next merge for at most 120 minutes of running time: until its updated head merges, fails or leaves the path, every other merge step waits at `merge` and starts no update, request or run; with no hold a merge that needs no update is sent at once and the chain approved first updates next; the holder's review is tried first for a running slot, a waiting chain is not judged stalled, and each ended hold is a `merge.hold` event)
- `specs/440-board-failure-after-main-update-is-run-again/spec.md` (issue #1775; on a head that differs from an approved head only by the scheduler's update from `main` with the patch unchanged, a second HIL failure that fails none of the tests the first failed is run once more without a fix or a block, a repeated test or a third failed run is judged as spec 424 has it, and each failure left uncounted is filed as a finding naming its tests)
- `specs/451-web-ui-profile-covers-a-spec-with-no-design/spec.md` (issue #1253; the web-ui instructions and review criteria say themselves what a spec with no `design/` is built and judged against: what is on `main` and the spec's own text, with criteria 1, 2, 5 and 6 recorded `not_applicable` and a criterion 9 that holds what a person sees, the design the spec names and the token rules; marks on spec 098 AC-2 and AC-3 and spec 273 section 2)
- `specs/453-hil-failure-history-entry-names-the-failed-tests/spec.md` (issue #1255; the history entry of a failed HIL check begins with the lines that say what failed, one per failed test with its message and the result's reason when no test repeats it, handed from the board gate to the machine as the excerpt's lead, and gives the console's end the room that is left; the fix input and the entry of every other failed check are unchanged; marks on spec 056 AC-2 and AC-3 and spec 070 AC-2)
- `specs/455-tools-readme-design-stage-screens-none/spec.md` (issue #1270; the section "The design stage" of `tools/README.md` says that a `web-ui` or `widget` spec that names screens and lacks its design artifacts starts the design stage, and that one whose UI design section says `Screens: none` passes the UI design gate with no `design/` and has no design stage in its chain, as spec 273 built it; one document, no behaviour and no test changes, no marks)
- `specs/454-children-of-a-split-ranked-item-take-its-place/spec.md` (issue #1258; the children scan passes a reflection's ranking label from a closed issue that was split into a sub-design to that sub-design's children, one open child at a time within the agent's cap and never back onto a child it was removed from; a split's `merge` record names its sub-designs in `split_into`, and `plan_items_built_share` counts a split item built by a child's implementation merge instead of by the split)
- `specs/460-one-whole-suite-per-host/spec.md` (issue #1272; measure post-278 contention in bounded pre-admission windows, then route whole-suite commands through one Linux-host kernel lease held by the Vitest coordinator; affected/docs checks, CI parts, worker counts, test timeouts and scheduler slots stay unchanged)
- `specs/461-rustc-crash-on-the-pipeline-host/spec.md` (issue #1273; the record of the compiler's crashes of December 2026 on the pipeline host, the removal of the Cargo override a stage left in the host's home directory with a test that refuses one, a read-only command that summarizes the compiler's faults in the kernel log and compares the toolchain's libraries in memory and on disk, and the rule in `AGENTS.md` for a compiler that dies with a signal)
- `specs/462-parity-test-removes-its-temp-directory/spec.md` (issue #1289; `web/e2e/parity.spec.ts` removes its `panelator-parity-<random>` directory in a teardown Playwright runs after a pass, a failure and a timeout, so a run of the web package's `e2e` script by itself leaves none in the system temp directory, and the `e2e` test of `web/checks.test.ts` fails when the script leaves one in the run's root; marks on spec 230 AC-21 and spec 278 AC-10)
- `specs/463-split-design-is-the-one-that-gained-children/spec.md` (issue #1306; a split is read from the design under `docs/designs/` whose `## Children` gained at least two entries in the spec PR, chosen among several by the `README.md` pointer and then by path, in both places that read it: the parent given to the spec-scope gate and the design named in the comment that closes the split issue; a `README.md` with no such design is refused by the scope with a line that says so; marks on spec 031 AC-9, spec 052 section 3 and spec 388 section 1)
- `specs/464-whole-run-fits-the-command-limit/spec.md` (issue #1307; a stage's whole test run is given a command limit that holds it: the Claude adapter sets `BASH_MAX_TIMEOUT_MS` to the run's whole time, and the implement and fix prompts and `AGENTS.md` say to give `pnpm test:affected` an explicit limit that ends 15 minutes before the deadline, to keep its output in a file, to let a run the harness moves to the background go on as the only one, and to report a run a limit ended as stopped; marks on spec 263 AC-12 and AC-13)
- `specs/466-spec-282-text-follow-ups/spec.md` (issue #1319; two texts spec 282 left behind: the credential-check prompt calls the plain-credential-file notice the scheduler's own notice, sent once, where it said a weekly reminder, and the bullet of spec 282 above names the mark on spec 126 AC-6, written by the spec PR; no behaviour, test or criterion changes and no mark is written)
- `specs/467-web-check-limit-stops-its-processes/spec.md` (issue #1320; the helper that runs the web package's scripts in `web/checks.test.ts` moves to `web/checks-run.ts`: a script that reaches its 580 s limit, or the 32 MiB limit of a stream, has every process it started found by descent, suspended, ended with `SIGKILL` and waited for before its test ends, without leaving the process group of the test run; a failing check's message says how the script ended, lists the stopped processes and shows the end of standard output and of standard error under separate headings; six tests of the helper in the same file; marks on spec 112 AC-14 and spec 115 AC-17)
- `specs/468-console-check-message-names-failed-tests/spec.md` (issue #1839; a failed script of the console package fails `tools/scheduler/test/console-package.test.ts` with a message that gives how the script ended, then the name and first error line of up to ten failed tests, then the last 25 lines of standard error and the last 15 of standard output, so the names fit in what a retried stage's history keeps of a failed check; the console's test harness replaces `window.scrollTo`, so jsdom writes no `Not implemented` line, and the test of the `test` script fails when one returns; the scripts, their limits and the scheduler's own cut of a check's log are unchanged)
- `specs/471-stage-stops-only-its-own-processes/spec.md` (issue #1338; a stage stops only its own processes: the command `tools/scheduler/src/runner/own-processes.ts` lists and stops the processes in the stage's own systemd scope, never its own shell, the harness or another worktree's run, and refuses outside a stage's scope; the spec, design, implement and fix prompts and `AGENTS.md` say never to stop a process by a match on a name or a command line, and to use a pid, the harness's handle or that command)
- `specs/474-abandonment-drops-the-issues-branches/spec.md` (issue #1340; when a chain is abandoned the driver runs the stale-branch cleanup for each of the issue's branches `spec-<n>`, `design-<n>` and `issue-<n>` before the ledger is archived, so a branch and an open PR that an attempt left on origin without the PR being bound are saved as a patch, closed with a comment that names the abandonment, deleted and recorded for a retried chain; a failure of the cleanup is logged and does not hold up the abandonment)
- `docs/designs/stacked-merge-updates.md` (issue #1879; spec 469 split: while one pull request holds the next merge, the approved chains behind it are stacked on the head ahead of them, in the order of their first approval and at most three deep, and are verified and reviewed in the same time, by the maintainer's answer to question #8076934194; a stacked head merges only when `main` holds exactly the tree it was stacked on, the merge gives the tree that was checked and reviewed and the files that differ from `main` are those the scope gate judged, per ADR 0048; the gates and the reviews read a stacked head's own patch, the reviews are told how the head moved and are scoped as after an update from `main`, and a broken stack returns the branch to its approved head with its approvals; four children)
