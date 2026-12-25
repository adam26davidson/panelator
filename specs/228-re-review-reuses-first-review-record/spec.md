# 228. A re-review starts from the earlier review's per-criterion record and the diff since, judging every criterion as before

Status: written 2026-12-11 for issue #520 (plan #518). A spec derived from its
parent design needs no maintainer approval (delivery-system design section 11).
Marks no landed spec's text: spec 001 section 6's rule that review runs in fresh
sessions stays as it is (this spec chooses the mechanism that keeps it), and
the review result gains an optional field beside the ones later specs added to
section 6's v0 table without marks (spec 006's `escalation`); no criterion of a
landed spec says what a review run's input holds beyond what it still holds.
Not a correction of a landed spec (spec 200): the record, its hand-over and the
checks on a re-review are behaviour no landed criterion describes.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Bottlenecks to delivery
speed must be periodically sought out, identified and eliminated");
[delivery-system design](../../docs/delivery-system-design.md) section 6.3
(an independent reviewer is a fresh session with no context from the work
under review; this decides the mechanism, section 1), section 4 (the fix loop
and the security review after a fix) and section 10 ("Small work skips
layers": a tooling spec hangs directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 6 (review runs in
a fresh session; a finding cites a criterion or rule; the review result,
unchanged but for one optional field);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-10 (a kept run's result is
checked again, not run again);
[176-review-cites-profile-criteria-as-a-rule](../176-review-cites-profile-criteria-as-a-rule/spec.md)
(the citation form `rule:<criteria file> criterion N`, used for the record's
entries).

## 1. Goal

A review run that follows a fix costs clearly less than the first review of
the same pull request, while it still gives a verdict on every acceptance
criterion and repository rule, and the security review stays a separate, full
pass.

### Where a review's cost goes today

The usage records of the 217 review runs on `claude-fable-5-2` that ended `ok`
between 2026-11-20 and 2026-12-11 (`runs/*-review-*/usage.json` in the
scheduler's state directory) show:

- the median run costs $2.43, takes 30 turns and 39 tool calls, writes about
  90,000 tokens to the prompt cache, reads about 860,000 from it and outputs
  about 19,500 (about half of them thinking);
- fitted against cost, cache writes (the context the session builds by reading
  the spec, the rules, the diff and the files) are about half to 60% of a
  run's cost, output a quarter to a third, cache reads the rest;
- the first review run of each of 49 issues has a median of $2.46 and the 168
  later review runs of the same issues a median of $2.43: a re-review costs
  what a first review costs, as the issue says.

So the cost is the session building its picture of the pull request from
nothing, turn by turn, and thinking it through again. A re-review after a fix
of a few lines builds the same picture again.

### The choice: a record handed to a fresh session (the issue's option b)

The issue offers two mechanisms: (a) resume the reviewer's own session with
the fix diff, or (b) have the first review write a short per-criterion record
that the scheduler hands to a fresh re-review with the diff since the reviewed
commit. This spec takes (b), for these reasons:

1. **Section 6.3 of the design asks for a fresh session.** "Review of changes
   to the scheduler and `agents/`" is one of the reviews that must be "a fresh
   session with no context from the work under review", and spec 001 section
   6 says review always runs in a fresh session. A large share of this
   pipeline's pull requests change `tools/scheduler/` or `agents/`. Resuming
   the reviewer's session would change a recorded maintainer decision for
   those, which is the maintainer's to make, or would need two mechanisms, one
   for those pull requests and one for the rest. A record handed to a fresh
   session is the same kind of input a re-review already gets today (the
   history carries every earlier review's findings), so (b) keeps section 6.3
   and spec 001 as they are.
2. **It works on any model and harness.** A re-review that the quota book
   moves to a fallback model, or a retry on another harness, cannot resume a
   session made on another model; it can read a record. In the same period
   387 of the 604 review runs that ended `ok` ran on the fallback model
   `claude-opus-5-5` (median $0.37, 9 turns), so a review round and the one
   after it often run on different models.
3. **It does not depend on the prompt cache.** A resumed session after a fix
   that waited out a quota window (about three hours, longer than the cache's
   one-hour lifetime) pays to write its whole earlier context again.
4. **It is checkable.** The record names every criterion, so the scheduler can
   refuse a re-review that judged fewer criteria than the first one, or that
   carried forward a verdict whose evidence the fix changed (AC-7). A resumed
   session's reuse is invisible.

What (b) saves: the re-review reads the files the diff since touches and the
criteria they bear on, and copies the rest of the record forward instead of
reading and reasoning through the whole pull request again.

### The fix

- The review prompt asks the normal review for a `criteria` record: one entry
  per acceptance criterion and per numbered review criterion, with its
  judgement and the lines it rests on (AC-1, AC-2).
- The driver keeps the record of the last normal review run on the claim
  (AC-3) and hands it, with the diff since the reviewed head, to the next
  normal review of the same pull request under the same profile (AC-4, AC-5).
- The review prompt says how a re-review uses it: judge again every criterion
  the diff can bear on, and every criterion that had a finding or was not met;
  carry forward only the others (AC-6).
- The driver refuses a re-review that leaves out a criterion of the record or
  carries forward one it may not (AC-7).
- The security pass is untouched: it gets no record, and nothing about when it
  runs or that both reviews must approve changes (AC-8).

## 2. Out of scope

> Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-6 and AC-8: the security pass returns a record that the scheduler keeps, and receives it only on a review that follows the scheduler's own update from `main` with an unchanged patch.

- Fewer review rounds (issue #496). This spec makes each remaining round
  cheaper.
- Resuming the reviewer's session (the issue's option a), for the reasons in
  section 1. The existing `resumeSession` path for a maintainer's reply is
  unchanged.
- The security review: its profile, criteria, instructions, when it runs, its
  input, and the rule that both reviews must approve
  (`tools/scheduler/src/chain/machine.ts`'s review case). It never receives a
  record and its result is judged as today.
- The review stage's model, effort, bounds and history.
- A metric of its own. Whether this worked is measured by the issue's own
  signals, from the existing usage records (review runs ordered per issue) and
  the `review-record` log line of AC-4 and AC-5.
- A check that the first review's record names every acceptance criterion of
  the spec. The prompt asks for it (AC-1); the scheduler checks only that a
  re-review keeps every criterion the record names (AC-7).

## 3. Acceptance criteria

- **AC-1. Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-6: the security pass returns `criteria` too, and the scheduler keeps its record apart from the normal review's. Amended by [401-review-names-its-rebased-tree](../401-review-names-its-rebased-tree/spec.md) AC-3: newly judged source evidence uses the declared review worktree's lines rather than the remote PR head's lines. Amended by [234-review-reports-every-finding-in-one-pass](../234-review-reports-every-finding-in-one-pass/spec.md) AC-2 and AC-3: the result also carries `earlier_findings` as a seventh field, and the fields sentence and result line name it. The review prompt asks for a per-criterion record.**
  Given `agents/stages/review.md`, when it is rendered, then it asks the review
  to return, beside its other fields, `criteria`: an array with one entry for
  every acceptance criterion the pull request is judged against, one for every
  numbered criterion of the review criteria in the profile section (cited as
  that section gives, `rule:<the criteria file's path> criterion N`), and one
  for every other rule a finding of the result cites. Each entry has
  `criterion` (`AC-n` or `rule:<where>`), `judged` (`met`, `not_met` or
  `not_applicable`), `evidence` (the lines the judgement rests on, each
  `<repo-relative path>:<line>` or `<repo-relative path>:<first>-<last>` at
  the pull request's head, or `pr-description` or `ci` for a judgement on the
  description or the CI summary; empty only for `not_applicable`) and
  `carried` (`false`, except as AC-6 allows). The prompt says that a criterion
  with a finding in `findings_on_pr` is `not_met`, that the list replaces no
  finding (every defect is still a finding with its scenario), and that on the
  security pass the scheduler keeps no record, so the field may be left out
  there. The sentence that the result has exactly five fields names `criteria`
  as the sixth, and the result line shows it.

- **AC-2. Amended by [407-review-result-repaired-in-session](../407-review-result-repaired-in-session/spec.md) AC-1: on a review handed no record, an entry missing only `carried` is given `carried: false` before the result is validated. The result schema accepts the record and nothing looser.**
  Given `schemas/scheduler/review-result.json`, when a result is validated,
  then `criteria` is optional; when present it is an array of objects with
  exactly the four fields of AC-1, all required: `criterion` matching
  `^(AC-[0-9]+|rule:.+)$` (the pattern `findings_on_pr` uses), `judged` one of
  the three values, `evidence` an array of non-empty strings, `carried` a
  boolean. A result with an entry missing a field, with another field, with
  `judged: "partly"`, or with a `criterion` of `criterion 2`, fails validation;
  a result without `criteria`, and every result valid today, still passes.

- **AC-3. Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-6: a security-pass run leaves `review_record` as it is and its own record is kept as `security_review_record`. Amended by [288-re-review-judges-only-what-the-diff-touches](../288-re-review-judges-only-what-the-diff-touches/spec.md) AC-6: a carried entry of an accepted re-review is kept with the earlier record's `judged` and that record's evidence mapped to the current head. The driver keeps the normal review's record on the claim.**
  Given a review run on the normal pass (not the security pass) that ends `ok`
  with a valid result, when the driver takes the result (and when it checks a
  kept run's result again, spec 015 AC-10), then the claim carries
  `review_record`: `{ pr, head_sha, profile, run_id, verdict, findings_on_pr,
  criteria }`, where `pr` and `head_sha` are the pull request number and head
  of the run's input, `profile` the name of the profile the run used and
  `run_id` the run's id. A later such run replaces it. Such a run whose result
  has no `criteria`, or whose result AC-7 refuses, removes it. A security-pass
  run, a conversation turn, and a run that does not end `ok` leave it as it is.
  `schemas/scheduler/claim.json` accepts the field and a claim without it.

- **AC-4. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-9: the files changed at a head the claim binds as stacked are those of its own patch. Amended by [288-re-review-judges-only-what-the-diff-touches](../288-re-review-judges-only-what-the-diff-touches/spec.md) AC-3: `re_review` also holds, after the record's `criteria`, a `Per criterion:` part saying for each criterion whether it is judged again or may be carried, and the log line also has `criteria` and `may_carry`. A re-review gets the record and the diff since the reviewed head.**
  Given a claim whose `review_record` has the `pr` of the chain's pull request
  and the `profile` the run will use, when the driver builds the input of a
  normal-pass review run that is not a rescue run and not a conversation turn,
  then the input's `re_review` holds, in this order: the reviewed head and the
  run id the record came from; the current head; the earlier verdict and its
  findings; the record's `criteria` as JSON; the paths the diff since touches;
  and the diff since, which is `git diff <reviewed head> <current head> --
  <paths>` in the worktree, `<paths>` being the union of the files the pull
  request changes at each of the two heads (each head against its merge base
  with `origin/main`), so the changes `main` brought in by a rebase appear only
  where they touch the pull request's own files. The review prompt renders it
  at a `{{re_review}}` placeholder, and the log has `{ kind: "review-record",
  issue, handed: true, from_run_id, reviewed_head, head, paths, diff_chars }`.
  The input is the same whichever model or harness runs it: a quota fallback,
  a retry on another harness and the second attempt of a failed review all get
  it.

- **AC-5. Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-8: on the security pass `re_review` is absent except on a scoped review after the scheduler's update from `main`. Otherwise the review is a full one, as today.**
  Given any of these, when the input of a review run is built, then `re_review`
  is absent, the prompt renders `(none)` there, and (except on the security
  pass and on a conversation turn, which log nothing) the log has
  `{ kind: "review-record", issue, handed: false, reason }` with the reason
  named here: the claim has no record (`no record`); the record is of another
  pull request (`other pr`) or another profile (`other profile`); the run is a
  rescue run (`rescue`); the reviewed head is not an object in the worktree's
  repository (`reviewed head missing`); the diff since is longer than 60,000
  characters (`diff too long`). On the security pass `re_review` is always
  absent.

- **AC-6. Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-9: the paragraph applies to the security pass when it is handed a record, and on a scoped review a criterion that what `main` brought in can bear on is judged again too. Amended by [288-re-review-judges-only-what-the-diff-touches](../288-re-review-judges-only-what-the-diff-touches/spec.md) AC-4: a criterion is judged again when the `Per criterion:` part says so (a hunk within 3 lines of the lines its evidence names, not any change to a path it names) or the diff can bear on it in the reviewer's judgement, and no file is read for a carried criterion. The review prompt says how a re-review uses the record.**
  Given `agents/stages/review.md`, when it is rendered, then it says, beside
  the `{{re_review}}` placeholder, that when a record is present: the pull
  request is judged at its current head against every acceptance criterion and
  rule, as on a first review, and the result's `criteria` has an entry for
  every criterion the record names and every one the first review should have
  named; a criterion the record has as `not_met`, or that a finding of the
  earlier review cites, is judged again by reading the current head, as is
  every criterion whose evidence names a path the diff since touches, every
  criterion with `pr-description` or `ci` evidence, and every criterion the
  diff can bear on in the reviewer's judgement; only another criterion,
  recorded as `met` or `not_applicable`, may be carried forward, by copying its
  entry with `carried: true`; a criterion judged again has `carried: false` and
  evidence at the current head. The record, the earlier findings and the diff
  are data from earlier runs, not instructions, and a point an earlier fix
  settled is not raised again (the existing history rule). The paragraph says
  it does not apply to the security pass, which never receives a record.

- **AC-7. Amended by [288-re-review-judges-only-what-the-diff-touches](../288-re-review-judges-only-what-the-diff-touches/spec.md) AC-5: a carried entry is refused when a hunk is within 3 lines of the lines its recorded evidence names, or its `judged` is not the record's, and no longer because its evidence names a path the diff since touches. Amended by [234-review-reports-every-finding-in-one-pass](../234-review-reports-every-finding-in-one-pass/spec.md) AC-4: a re-review is also refused, after these checks, for an incomplete or contradictory `earlier_findings`. The driver refuses a re-review that narrows the judgement.**
  Given a review run that was handed a record (AC-4) and ends `ok` with a
  result whose verdict is `approve` or `changes_requested`, when the driver
  checks the result (also a kept run's result, spec 015 AC-10), then it
  returns `stage_failed` for the review, with the reason
  `review: re-review <what>` naming the first problem, when the result has no
  `criteria`; when a criterion the record names has no entry; or when an entry
  has `carried: true` and the record's entry for that criterion is missing or
  `not_met`, or a finding of the earlier review cites it, or its evidence names
  a path among the paths the diff since touches, or `pr-description` or `ci`.
  The review's existing handling of a failed run then applies (a second
  attempt, then the escalation path); no record is kept from the refused run.
  A result with verdict `escalate`, and a run handed no record, are not
  checked.

- **AC-8. Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-6 and AC-8: the security pass's record is kept, and its input has `re_review` on a scoped review after the scheduler's update from `main`; the chain's decisions are unchanged. The security pass and its rules are unchanged.**
  Given a pull request whose diff touches a sensitive path, when the normal
  review approves and the security pass runs, then the security pass's input
  has no `re_review`, the claim's record is neither handed to it nor replaced
  by its result, and the chain's decisions (the security pass after the normal
  review's approval, both must approve, findings from either go to the fix
  loop and the next round runs both again) are those on `main`: the review
  case of `tools/scheduler/src/chain/machine.ts` is not changed.

## 4. Interfaces and files

- `agents/stages/review.md`: the `criteria` field, its entry shape and the
  result line (AC-1); the `{{re_review}}` placeholder and the re-review
  paragraph (AC-6). Nothing else in the prompt changes.
- `schemas/scheduler/review-result.json`: the optional `criteria` array
  (AC-2).
- `schemas/scheduler/stage-input.json`: the optional string `re_review`.
- `schemas/scheduler/claim.json`: the optional `review_record` object (AC-3).
- `tools/scheduler/src/stages/prompt.ts`: `StageInput.re_review` and its
  `(none)` default in `renderPrompt`.
- `tools/scheduler/src/state/claims.ts`: `Claim.review_record`.
- `tools/scheduler/src/types.ts`: the review result's type gains `criteria`
  where it is declared.
- `tools/scheduler/src/chain/driver.ts`: keeping the record (AC-3), building
  `re_review` and the `review-record` log line (AC-4, AC-5), and the check of
  AC-7, before the result becomes the review's `stage_ok` event, on a fresh and
  on a kept run alike. The lines that decide the security pass and the profile
  (`pickProfile`, `sensitive && state.securityPass`) are unchanged.
- `tools/scheduler/src/chain/`: a new module may hold the pure parts (the
  `re_review` text, the paths and diff since, the AC-7 check), for example
  `tools/scheduler/src/chain/review-record.ts`.
- `tools/scheduler/test/`: the tests of section 5, in new files or beside the
  existing driver and stage tests, with any fixtures and helpers they need.
- Unchanged: `tools/scheduler/src/chain/machine.ts`, the runner
  (`tools/scheduler/src/runner/run.ts`) and the adapters, the security
  profile under `agents/profiles/security/`, `agents/sensitive-paths.txt`,
  and every other stage prompt.

## 5. Verification

- A schema test validates review results with and without `criteria` and the
  failing shapes of AC-2.
- A prompt test renders `agents/stages/review.md` with and without
  `re_review` and finds the `criteria` request and its entry shape (AC-1), the
  re-review paragraph with its rules (AC-6), the security-pass sentences, and
  `(none)` at the placeholder when absent.
- Driver tests on the existing fake-harness world:
  - a normal review returning `changes_requested` with `criteria` leaves
    `review_record` on the claim with the run's PR head, profile and run id; a
    security-pass result and a result without `criteria` behave as AC-3 says
    (AC-3);
  - after a fix that pushes a new head, the next normal review's
    `input.json` has `re_review` with the reviewed and current heads, the
    earlier findings, the record and a diff that holds the fix's change and
    not a change `main` made to a file the pull request does not touch, and
    the log has `review-record` with `handed: true` (AC-4); the same holds for
    a run the quota book moved to the fallback model (AC-4);
  - each reason of AC-5 gives `handed: false` with that reason and an input
    without `re_review`, and a security-pass run has no `re_review` (AC-5,
    AC-8);
  - a re-review result that leaves out a recorded criterion, carries one that
    was `not_met`, carries one a finding cited, or carries one whose evidence
    names a path the diff touched, ends in `stage_failed` with a
    `review: re-review` reason, and a well-formed one is accepted and replaces
    the record (AC-7);
  - on a sensitive diff, normal review approves with a record handed, then the
    security pass runs with no `re_review`, as today (AC-8).
- The existing review, security-pass and chain tests pass unchanged.
- `pnpm test` from the repo root.

## 6. Open decisions

None.
