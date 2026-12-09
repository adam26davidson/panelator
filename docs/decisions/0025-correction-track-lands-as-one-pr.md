# 0025. A correction to a landed spec lands as one reviewed PR

Status: accepted
Date: 2026-12-09
Relates to: [ADR 0009](0009-spec-pr-marks-superseded-text.md) (a spec PR
marks the text of an earlier spec it supersedes);
[specs/006-no-human-stops](../../specs/006-no-human-stops/spec.md) AC-19
and AC-21 (missing specs go to the spec stage; the spec stage's contract);
[specs/008-agent-registry](../../specs/008-agent-registry/spec.md) AC-16 and
AC-18 (the filer's decisions and the issues it files)
Decided by: the spec stage of issue #420 (an agent's call: a structural
change to the system's own chain with one clearly right answer, delivery-system
design section 3 item 2 and process-spec 4.2 step 3); carried by
[specs/200-correction-track-one-pr](../../specs/200-correction-track-one-pr/spec.md)

## Context

Every issue the findings filer files has no `Spec:` line (spec 008 AC-18;
`filer/apply.ts` strips one), so every chain starts at the spec stage, which
writes a new spec and opens a spec PR. The issue then needs two merges: the
spec PR and the implementation PR. That is right for new behaviour. It is
wasteful for a follow-up whose whole fix is a correction to a spec that has
already landed: a wrong path in its section 5, a sentence that misdescribes
what `main` does, a mark its own PR should have written, a test that does not
pin what a criterion already asks. Specs 174, 177, 188, 193, 194 and 198 are
such specs: each is a new spec whose only content is "the implementation PR
corrects spec NNN's text" or "the test of AC-k checks what AC-k already says".

Issue #420 (delivery reflection, plan #419) measured the cost: issue-to-merge
is 12.7 days, almost all of it queue wait; issues are filed faster than they
merge (66 filed against 34 merged in the week of 2026-11-16), and each needs
two merges. Small follow-ups (#141, #143, #171, #174, #186) took 65 to 80
minutes of chain time each for a few lines, with two verify waits and four
review runs. About half of the 70 open bot issues are follow-ups of this kind.

The question the issue raises first is whether "a spec PR before the
implementation PR" is a maintainer decision (delivery-system design section
5). It is not one:

- **Section 10** (the maintainer's) says designs split into specs, specs into
  plans, plans into PRs, every artifact with one parent. A correction keeps
  that: the issue's `Spec:` line names the landed spec, the plan derives from
  it, the PR from the plan. Nothing in it requires a spec's text to change only
  in a PR of its own.
- **Section 4**'s `needs-spec` row says a missing spec is work for the spec
  agent. A correction issue has its spec: the one it corrects, on `main`,
  passing spec-present.
- **Design tree R6.Q12** ("automation changes need a human-approved spec") was
  replaced by design section 5; the correction track still runs every change
  against a spec that went through the spec stage and its review.
- The rule that an issue without a `Spec:` line goes to the spec stage is
  spec 006 AC-19; the filer's "no `Spec:` line" is spec 008 AC-18; the
  in-place correction of landed text by an implementation PR is already done
  (specs 157 and 174, spec 039 section 2). All are agents' specs.

## Decision

Add a **correction track** beside the spec-first track.

- An issue is on it when its body carries the line `Track: correction` beside a
  `Spec:` line naming the landed spec it corrects. Two stages put it there:
  the findings filer, when it files the issue (a `corrects` field the scheduler
  turns into the two lines), and the spec stage, when it runs on an issue with
  no `Spec:` line and finds the whole fix is a correction (a `correction`
  verdict, with no spec PR). The second covers the follow-ups already filed.
- On the track the chain runs plan, implement, verify, review, security review
  where the diff is sensitive, and merge: one PR. The implement stage edits the
  landed spec's text in place, with the code and tests, in that PR.
- The plan stage confirms the track or refuses it: a `spec_first` verdict,
  with its reason, removes the two lines and sends the issue to the spec stage
  to write a new spec, as today. A refused issue does not return to the
  correction track in that chain.
- The review stage judges a correction-track PR with its unchanged criteria
  and one added rule: it requests changes for a change that adds behaviour no
  spec describes, or for a spec edit that adds, removes or changes what an
  acceptance criterion asks instead of correcting how the text says it. The
  security review, the scope gate, CI and the bounds are unchanged.
- A merge on the track is recorded with `track: "correction"`, so reflection
  can compare its merges per issue, chain time, rework and post-merge defects
  with the spec-first track's.
- The implementation PR adds an *(author's call)* paragraph to design section
  4 pointing here, so the design says so.

## Reasons

- **A correction decides nothing new.** The spec stage's work on a follow-up
  is to restate the earlier spec and say "the PR edits this". The plan stage
  reads the same spec and the issue, and the review sees the spec's text change
  beside the code it describes, which is where a wrong path or a stale sentence
  is easiest to judge.
- **The guard is where the risk is.** The risk is new behaviour slipping in
  without a spec. Three stages can stop it: the stage that chose the track (by
  its prompt), the plan stage (`spec_first`) and the review (the added rule,
  with the fix loop and its bounds behind it). The security review still sees
  every sensitive diff, and the scope gate still reads the spec on `main`, so a
  sensitive path the landed spec does not list still needs a spec PR first.
- **It is cheap to reverse.** The track is one issue-body line read by the
  scheduler, one verdict per stage and one prompt paragraph per stage. Removing
  it returns every issue to the spec-first track.
- **Measured, not assumed.** The merge record carries the track, so
  reflection sees whether rework and post-merge defects rise on it, which the
  issue names as the condition for keeping it.
- **Other options were weaker.** Batching several follow-ups into one spec
  keeps two merges per batch and couples unrelated fixes; speeding up the
  verify and review waits leaves the second merge in place; letting only the
  plan stage choose the track misses every follow-up already filed, which
  starts at the spec stage.
