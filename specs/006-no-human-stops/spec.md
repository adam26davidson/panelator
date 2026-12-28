# 006. The chain runs to merge with no human stops

Status: written 2026-10-27 from the delivery-system design; specs derived from
that design need no maintainer approval (design section 11). Built by hand in a
supervised session, because under the gates it replaces it would stop for the
maintainer.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3, 4, 5, 6.3, 10 and 11 (spec B);
[charter](../../docs/charter.md); amends
[001-scheduler-core](../001-scheduler-core/spec.md) sections 3, 5, 6, 8 and 10.

## 1. Goal

Remove every place where the scheduler stops for the maintainer, other than
the questions the design keeps for the maintainer (design section 3).
Specifically:

- Every `needs-human` outcome becomes an escalation path run by agents: rescue,
  then re-plan, then spec revision, then a recorded abandonment. The counts
  are kept per issue and survive a release.
- A new **spec** agent stage writes missing or incomplete specs, answers the
  plan's spec gaps, revises specs, and records the maintainer's answers. Its
  changes reach `main` through their own pull request, whose diff is gated
  like any other.
- A new **question check** stage, an independent reviewer, decides whether a
  question really belongs to the maintainer before it is sent. Any agent stage
  can raise a question, including "I cannot do this" (design section 3, item
  3). Until spec A (Telegram) exists, questions are issue comments that
  @-mention the maintainer, and the maintainer's reply comment resumes the
  work; a reply that asks something back gets a follow-up question. Every
  question and answer is logged, and every answer is recorded before the work
  continues: a product answer in `docs/product-spec.md` or the top design it
  belongs to, a technical answer in the spec or an ADR, each marked with the
  question it answers.
- Security findings go through the fix loop instead of blocking.
- The automation-change gate is removed. `docs/charter.md` becomes a sensitive
  path, and the security review rejects any change to it. The two top designs
  and `docs/design-tree.md` become sensitive paths too, so the maintainer's
  recorded decisions in them, as design section 5 defines them, are
  protected. A PR that cites a maintainer answer to change one is accepted
  only when the scheduler has verified the answer.
- The design hierarchy (design section 10) gets a `Parent:` line on every spec,
  a `Children` list on every design, and checks for both.
- The documents that describe the old gates are updated.

## 2. Out of scope

> Amended by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-3: spec E's first part, spec 029, runs the design stage instead of the park in the bullet on producing UI design artifacts, so spec 006 parks no issue and spec 029 AC-8 removed `needs-design-stage` from the issues it had parked.

- Telegram, session resume on reply, and question reply buttons (spec A).
  Here the resumed stage is a fresh session that gets the question and the
  answer as input.
- Producing UI design artifacts (spec E). Until E lands, a `web-ui` or `widget`
  issue without design artifacts is parked (AC-20). No human is asked. Spec E
  re-evaluates every issue labelled `needs-design-stage` and removes the label
  once it can run the design stage; this spec only applies it.
- Standing agents, the findings filer, the action log, and re-triaging
  abandoned issues (spec C). Abandonment appends a finding to the existing
  queue (spec 001 AC-28); nothing consumes it yet.
- Metrics (spec D). The records this spec writes (the escalation ledger, the
  questions log) are the raw events D will read.
- Intake and grilling. The authority and validated gates are unchanged.
- Firmware release (spec G).

## 3. Acceptance criteria

"Given" states use the fake harness and a mocked GitHub API, as in spec 001.
Each criterion names the spec 001 criterion it replaces where there is one.
Section 4 is the single source for the chain's transitions; the criteria
below say what each path must do.

**Escalation path** (replaces the `needs-human` rows of spec 001 section 5,
AC-10 second sentence, AC-13)

- AC-1. Amended by [516-owed-check-fix-verifies-a-moved-head](../516-owed-check-fix-verifies-a-moved-head/spec.md) AC-3: a rescue of a fix that owes a required check's failure read on a head the pull request no longer has is spent, and the chain goes to verify instead of running the fix. Amended by [407-review-result-repaired-in-session](../407-review-result-repaired-in-session/spec.md) AC-5: a review run that ends `result: invalid` counts as a failure of review only when the one repair turn in its session returns no valid result either. Amended by [390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) AC-2: a stage that asks to wait for other issues when the issue has already waited `MAX_WAITS` (3) times has hit a bound, and its stuck stage is the asking stage. Amended by [169-stage-timeout-retried-before-it-counts](../169-stage-timeout-retried-before-it-counts/spec.md) AC-1: a stage timeout counts as a failure only after the stage has been run again once without counting and has timed out again. Amended 2026-11-22 by the maintainer's direction ("Things should never be escalated to me; can we allow for more rounds of review at later escalation stages? 2 seems a little tight."): the rescue stays in effect for the PR. The stuck stage runs once more on the rescue model as below; the PR's fix count starts again at 0 and it gets `RESCUE_FIXES` (3) fix rounds, each a rescue run on the rescue model, until the PR merges or the chain escalates further. When the stuck stage is not fix, the PR the rescued stage opens gets those rounds. Reviews between the rounds run on their own model. The rescue is bound to a branch (`rescueOn`, the branch of the track the rescue runs on): it is in effect only while the chain works on that branch's PR, so a spec PR opened after a rescued plan's spec gap, or a record PR opened while an issue PR is parked (AC-18), runs its fixes on the spec agent's model under its own bound; a parked issue PR comes back with its rescue, and a rescued plan's issue branch keeps it after the spec PR merges. It ends when its PR merges (a merged spec or design PR ends a rescue on its branch), at a re-plan, a spec revision or abandonment, and when spec 101 AC-5 hands it back; only the rescue's own first run (`rescueFirstRun`, the rerun of the stuck stage) hands it back, and a block on a later round hands back that round's fixes only. A rescue in effect is kept in the escalation ledger (`rescueOn`, written only while one is), so a release and re-claim keeps it. **First bound triggers a rescue.** Given any of these:
  - plan has failed twice;
  - implement has failed twice;
  - review has failed twice;
  - a fix run has failed;
  - scope was violated twice;
  - the fix loop has reached its bound;
  - the question check has failed twice (the stuck stage is the one that
    asked);
  - plan returned `spec_gap` after its spec gap had already been answered
    (AC-19; the stuck stage is plan);
  - the question check returned `decide_yourself` a second time (AC-14);

  when the event is processed, then the chain runs a **rescue**. The stuck
  stage (a fix stage when the fix loop is exhausted) runs once more on the
  rescue model from chain configuration (or spec 013 AC-9's fallback model
  when the rescue model is limited), in a fresh session. Its input is the
  history (AC-7). No `needs-human` label is applied. A bound hit by the spec
  stage or on a spec PR follows AC-5's spec-track rule instead.
- AC-2. **A second bound triggers a re-plan.** Given a rescue has run on the
  issue, when a bound from AC-1 is hit again, then:
  - the PR is closed with a comment saying why, and its branch is deleted on
    GitHub;
  - its branch's commits are saved as a patch (as in spec 005);
  - the worktree is put on a fresh `issue-<issue>` branch from `origin/main`;
  - the stage counters (fixes, failures, scope violations) reset to zero;
  - plan runs again, with the history as input.
- AC-3. Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-3: a spec revision that a review's `spec_change` has already spent is not run again here, and the issue is abandoned instead. **A third bound triggers a spec revision.** Given a re-plan has run,
  when a bound from AC-1 is hit again, then the spec stage runs in `revise`
  mode with the history as input.
- AC-4. Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-5: a parked issue PR with an owed spec change returns at plan, not at a fix. Amended by [075-spec-006-split-closes-issue](../075-spec-006-split-closes-issue/spec.md) AC-1: when spec-present fails after a split of spec 031 AC-9, the issue is closed `done` instead of the bound hit. Amended by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-1: when the UI-design gate fails after the merge, the design stage of spec 029 AC-1 runs with the claim kept, instead of `needs-design-stage` and a release. **A merged spec PR is checked again, then the work goes on.** Given
  the spec stage returns `revised` with a PR, then that PR goes through the
  scope check of AC-22, verify, review and merge. Review uses the `spec`
  profile; when the diff touches a sensitive path, the `security` review
  follows it (AC-9).
  The PR has its own fix counter, bounded like the issue's fix loop. After the
  merge:
  - `spec-<issue>` is deleted in the worktree and on GitHub;
  - the merge is not recorded in the shortlist's feature-to-debt merge record;
  - the scheduler runs spec-present (with the parent checks of AC-23) and the
    UI-design gate again, on `origin/main`.

  Given both pass, then the chain continues with fresh stage counters,
  reading the spec from `origin/main`: at a fix on the parked issue PR when
  there is one (AC-18), otherwise at plan. Given spec-present fails, then it
  is a bound hit with the spec stage as the stuck stage, under the spec-track
  rule of AC-5: the spec stage runs again in `write` mode with the reason, or
  the issue is abandoned. Given the UI-design gate fails, then the issue
  receives `needs-design-stage` as in AC-20 and the claim is released; the
  escalation ledger is kept.
- AC-5. Amended by [474-abandonment-drops-the-issues-branches](../474-abandonment-drops-the-issues-branches/spec.md) AC-1: the abandonment also drops each branch of the issue still on origin with no PR bound, saving its commits as a patch and closing the open PRs from it. Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-3: after a spec revision that a review's `spec_change` spent, an unused rescue and an unused re-plan still come before abandonment. Amended by [113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md) AC-1: each PR the abandonment closes is recorded (number, branch, head, patch) in the state and the fresh ledger for a retried chain, and the comment names it. **After a revision, the next bound ends in abandonment.** Given a spec
  revision has merged for the issue, when a bound from AC-1 is hit again,
  then:
  - the issue's PR (and a parked issue PR, AC-18) is closed, its branch saved
    as a patch and deleted;
  - the issue receives the `abandoned` label before `in-progress` is removed,
    and an informational comment that names the bounds hit and links the run
    records. The comment does not @-mention the maintainer and asks nothing
    of them;
  - the issue stays open; the shortlist skips any issue labelled `abandoned`.
    The recovery path is spec C's re-triage (design section 11). The
    maintainer may remove the label, but is not asked to;
  - one finding naming the issue and the bounds hit (from the ledger of AC-7)
    is appended to the findings queue;
  - one notification is sent.

  Given the scheduler stops partway through an abandonment, then the next
  tick finishes it from the first step not yet done; no step is repeated other
  than the one in flight when it stopped.

  **Spec track.** Amended 2026-11-22 by the maintainer's direction ("Things should never be escalated to me; can we allow for more rounds of review at later escalation stages? 2 seems a little tight."): the spec track has two rescues (`MAX_SPEC_RESCUES`), each a rescue as AC-1 amended; the bound hit after the second abandons. Amended by [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md) AC-6: a fix verdict that the failure's cause is outside the PR's scope is not a bound hit while the block bound holds; the chain blocks and waits for main. A bound hit by the spec stage itself, or on a spec PR (its
  fix loop, its scope, its review), runs one rescue of the stuck stage if the
  issue's spec-track rescue is unused; otherwise the issue is abandoned as
  above. Re-plan and spec revision do not apply on the spec track.
- AC-6. Amended by [406-chain-waits-for-board-runs](../406-chain-waits-for-board-runs/spec.md) AC-8: `MAX_BOARD_WAITS` (4) is a bound of the same kind, counted per pull request. Amended by [390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) AC-2: `MAX_WAITS` (3) is a bound of the same kind. Amended by [169-stage-timeout-retried-before-it-counts](../169-stage-timeout-retried-before-it-counts/spec.md) AC-4: `MAX_TIMEOUT_RETRIES` (1) is a bound fixed in code like these, counted per stage run rather than per issue. Amended 2026-11-22 by the maintainer's direction ("Things should never be escalated to me; can we allow for more rounds of review at later escalation stages? 2 seems a little tight."): the fix bound grows with the ladder and is computed from the chain state by one function, `fixBound` in the fix-loop gate: `MAX_FIXES` (2) on a first attempt, `RESCUE_FIXES` (3) while a rescue is in effect, `REPLAN_FIXES` (3) after a re-plan, `SPEC_REVISION_FIXES` (4) after a spec revision, the largest that applies (a later step never lowers it); the spec track has two rescues (`MAX_SPEC_RESCUES`). Conflict fixes are bounded apart, by `MAX_CONFLICT_ROUNDS` (20) per PR ([spec 024](../024-rebase-respects-merged-main/spec.md) AC-3, AC-4 as amended). Amended by [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md) AC-6: MAX_BLOCKS (3) is a bound of the same kind. **The escalation bounds are fixed in code.** The bounds are named
  constants of the chain module (`MAX_FIXES` stays in the fix-loop gate):
  - one rescue on the issue track and one on the spec track;
  - one re-plan;
  - one spec revision;
  - one answered spec gap (`MAX_SPEC_ANSWERS`); a `spec_gap` after it is a
    bound hit;
  - one `decide_yourself` return;
  - one release for repeated chain errors (`MAX_CHAIN_ERRORS`, AC-7); the
    next is a bound hit that abandons the issue;
  - six hours of pending required checks (`VERIFY_PENDING_MAX_H`), before the
    re-run of AC-17 and again after it.

  All are counted per issue. A test asserts their values. No stage definition
  or prompt can change them.
- AC-7. Amended by [113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md) AC-2: the fresh ledger written at abandonment also carries the closed PRs' pointers, and a retried chain starts with fresh counts and, at the spec or design stage, a hold on that stage's branch from them. **Escalation state is per issue and survives a release.** Given an
  issue whose chain has used any escalation bound and was then released (for
  example by liveness) and claimed again, then the new chain starts with the
  same counters and history. They are kept in `escalations/<issue>.json` in
  the state directory, written whenever a counter or the history changes, and
  read when the issue is claimed and when it is abandoned. At abandonment the
  ledger is archived, so an issue whose `abandoned` label is later removed
  starts with fresh counts. The history gains an entry on every failed run,
  scope violation, `changes_requested` and check failure, not only when a
  bound is hit. Each entry is capped in length, and the last 20 are kept.
  Given a claim file written before this spec (with `securityFinding` and
  without the new fields), when it is read, then it loads with defaults and
  its chain continues.

  **An answer not yet recorded survives a release.** Given a product or
  technical answer (AC-18) that is not yet on `main`, then the ledger holds
  it (the answered question ids, the kind and the reply text) until the PR
  that records it merges. Given such an issue is released (liveness, or
  repeated chain errors) and claimed again, or re-planned, then the chain
  does not start at plan: the spec stage runs in `record` mode with that
  answer (or in `write` mode with it, when the spec is missing), and its spec
  PR must carry the mark; plan runs after it merges.

  **Repeated chain errors.** Amended by [514-done-chain-leaves-no-failure-count](../514-done-chain-leaves-no-failure-count/spec.md) AC-1: a new claim of the issue never starts with the count its ledger holds, and AC-2 clears the count from the ledger when a merged chain ends. Amended by [341-done-chain-closes-its-issue](../341-done-chain-closes-its-issue/spec.md) AC-4: the remaining actions of a chain that ends `done` are also work the driver must finish. Given the scheduler's driver fails on a chain
  three times in a row (`MAX_CHAIN_FAILURES`), then the claim is released
  with an issue comment quoting the last error (with no @-mention), one
  finding, a history entry and one notification, and the release is counted
  in the ledger (AC-6); the next such release abandons the issue (AC-5). The
  consecutive failure count and the last error are kept in the claim and the
  ledger, so a restart does not reset them. When a pending event (including
  `chain_error`) or remaining actions fail, the scheduler keeps the claim
  until the driver can finish them. On the third consecutive driver error
  it records one finding with the last error and sends one notification
  describing the retry schedule. It waits at least 1, 2, 4, 8, 16, then 30
  minutes after successive failures, continuing at 30 minutes. The loop
  uses the claim's failure count and `last_activity_at` across restarts.
  Waiting uses no running slot. Transient outages follow spec 015 instead.
  An agent returning a failed stage result does not increment this counter.
  Any transition that goes through resets the count. At abandonment, an
  answer not yet recorded is carried into the fresh ledger, so a later
  claim records it first. *(Amended by spec 015 section 4: only genuine
  errors count; a transient network failure postpones the chain until its
  outage passes a 24-hour ceiling, and earlier releases for a transient
  cause are not counted.)*

**Review escalation and security** (replaces AC-11)

- AC-8. Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-2: kind `other` with `spec_change` on an implementation PR parks the PR and runs the spec stage in `revise` mode while the issue's spec revision is unspent, instead of a bound hit. **An escalation must say why.** Given a review result with verdict
  `escalate`, then it validates only if it carries an `escalation` object:
  - `kind`: `product`, `technical`, `capability` or `other`;
  - `question`;
  - `options`: each with a label and a cost;
  - `recommendation`.

  Given kind `other` (and not a follow-up, AC-15), the chain treats it as a
  bound hit with the fix stage as the stuck stage and the escalation as input
  (a rescue fix, and the path continues as in AC-2 to AC-5). Given any other
  kind, the question goes to the question check (AC-12).
- AC-9. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-5: for a stacked head the diff is the pull request's own patch against the head it was stacked on. **Security findings go to the fix loop.** Given a diff touching a
  sensitive path, then review runs twice in sequence: the normal review
  (the domain profile, or the `spec` profile on a spec PR), and, after its
  approval, the review with the `security` profile. The security review does
  not replace the normal one. Given either returns findings, then:
  - a fix stage runs with those findings as input;
  - after verify, both reviews run again, fresh, in the same order;
  - the PR merges only when both approve with no findings.

  No `security-review` or `needs-human` label is applied. `merge_blocked` and
  the `securityFinding` hold on merge are removed.
- AC-10. **The charter and the maintainer's recorded decisions are
  protected.** Given a diff touching `docs/charter.md`, then:
  - it is sensitive, because `agents/sensitive-paths.txt` lists it;
  - the security profile's review criteria include a rule that any change to
    `docs/charter.md` is a finding;
  - the fix stage's input from that finding says to revert the change.

  Given a diff touching `docs/product-spec.md`,
  `docs/delivery-system-design.md` or `docs/design-tree.md`, then it is
  sensitive (all three are listed), and the security criteria apply design
  section 5:
  - **Protected** are the maintainer's recorded decisions: the statements of
    the delivery design not marked *(author's call)*, including all of its
    section 3; the recorded product decisions in `docs/product-spec.md`; and
    the decision entries in `docs/design-tree.md`. Changing, removing or
    adding one is a finding unless the PR cites a verified maintainer answer
    that it carries out.
  - **Not protected** are statements marked *(author's call)* and the
    editorial and tracking parts: the delivery design's section 11 table, its
    section 12, and the `## Children` section of either top design. These
    change with the reviewed PR alone.
  - **A citation counts only if the scheduler verifies it.** Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-6: for a stacked head the ids the diff cites are those of the lines its own patch adds. Amended by [254-cited-answer-shows-reply-as-it-stands](../254-cited-answer-shows-reply-as-it-stands/spec.md) AC-1: a verified id's line also shows its reply comment as it stands when only the maintainer has edited it, and which ids are verified is unchanged. A citation has
    the form `(maintainer answer, question #<question comment id>)`. Before
    any review, the scheduler checks every id the diff cites: it is verified
    when `questions/log.jsonl` has an `answered` entry with that question
    comment id (the log is the only source, as design section 5 states). The
    review input lists each cited id as verified or
    not, with the question and the answer; the criteria accept only a
    verified id.
  - Text anywhere marked as a recorded answer (AC-18) is changed or removed
    only by a PR citing a verified answer to a newer question; otherwise
    that is a finding.

  Given a diff that removes any of these four entries from
  `agents/sensitive-paths.txt`, or removes or weakens these rules in the
  security criteria, then that is a finding too. A test asserts that both
  files contain these entries.

  **What enforces the protection is protected too.** Amended by [365-spec-review-allows-sensitive-path-additions](../365-spec-review-allows-sensitive-path-additions/spec.md) AC-1: the spec-review planning prohibition permits addition-only sensitive-path globs under AC-2's limits, without relaxing any other prohibition. The security criterion
  that lets a merged spec change a gate, a bound or a label rule does not
  cover anything that enforces the charter rule or the protected decisions:
  whatever decides that a sensitive diff gets the security review, that both
  reviews must approve (AC-9), and that a sensitive path must be listed in
  the spec (today `isSensitive`, the driver's sensitive-diff check and
  security-review selection, the machine's two-review pass, the issue-PR
  scope gate's listed-in-the-spec rule, and the security profile's
  instructions), the charter revert line of the fix input, the charter rule
  of the spec-PR scope gate, and the sensitive-path list. Weakening one is a finding unless the PR cites
  a verified maintainer answer that asks for it. Specs 001 and 006 are
  sensitive paths; a change to either, or to that code, that weakens the
  enforcement is a finding on the same terms. The spec review (AC-21)
  refuses a spec that plans a change to the charter, to a protected decision
  without a verified answer, or to how either is enforced.

  **The test wiring is sensitive.** `AGENTS.md`, the root `package.json`,
  `pnpm-workspace.yaml` and every `vitest.config.*` are sensitive paths, so
  a change to what `pnpm test` runs, the recorded end-to-end chains of
  AC-28 included, is reviewed by the security review; dropping, skipping or
  narrowing those tests is a finding.
- AC-11. **The automation-change gate is gone.** Given a bot-authored issue with
  `validated` set by the App, whose spec lists `tools/scheduler/` or
  `agents/`, when shortlisted, then it is eligible. The automation-change gate
  and its tests are removed.

**Questions for the maintainer**

- AC-12. Amended by [138-worded-question-keeps-the-request](../138-worded-question-keeps-the-request/spec.md) AC-2: on send with the check's wording only the question, options and recommendation are the check's, and every other field of the asking stage's question, its request included, is kept. Amended by [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md) AC-1: on send the check also says whether the question asks to change a recorded maintainer decision (protected_change); the kind is still the asking stage's, and that field, not the kind, routes the answer to such a question (AC-3). Amended by [067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md) AC-3: the check also returns incomplete, with the fields named, when a credential, funds or first-contact question carries no request of its type; the asking stage then runs again to complete it. Amended by [062-capability-answer-settles-nothing](../062-capability-answer-settles-nothing/spec.md) AC-1: the check's answered questions are the issue's product and technical answers; capability answers are listed apart as reported actions and settle a question only if their action was carried out (AC-2). **Every question is checked first.** Given a stage produces a question
  (a review escalation, the spec stage's `question` verdict, an escalation on a
  plan, implement or fix result, or the verify bound of AC-17), other than a
  follow-up (AC-15), then the question check stage runs first, in a fresh
  session, with:
  - the question;
  - the design's section 3 rules, including its narrowed product-decision
    rule (big-picture choices about what panelator is and promises; a detail
    a user could notice that keeps those promises is not one);
  - the design's section 5 rule that a request to change a recorded
    maintainer decision (AC-10) is a question for the maintainer;
  - the spec;
  - the history;
  - the questions already answered on the issue, each with its question
    comment id, question and answer, from `questions/log.jsonl`. When one
    already settles the question, the check returns `decide_yourself`
    citing it.

  It returns `send` or `decide_yourself`, with reasoning. A question that asks
  to change a recorded maintainer decision is always `send`. With `send` it
  may return a `question` (AC-8's shape): the question as the strong-tier
  check words it, which is what the maintainer is sent (its question, options
  and recommendation); the asking stage's kind is kept, since it routes the
  answer. Given the check
  fails, it is retried once (the fallback of AC-26 applies first); a second
  failure is a bound hit for the stage that asked (AC-1).
- AC-13. Amended by [011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md) section 4: the chain state written to the paused record includes the held work. **A sent question pauses the issue.** Given `send`, then, in this
  order:
  - the chain state, the asking stage, the question and a new random nonce
    are written to `paused/<issue>.json` in the state directory;
  - one issue comment headed "Question for the maintainer" is posted. It
    @-mentions the maintainer login from `agents/scheduler.yaml`, carries
    the options, the cost of each and the recommendation, and ends with the
    nonce as a hidden HTML comment (`<!-- panelator-question:<nonce> -->`).
    Its comment id and GitHub's creation time are stored in the paused
    record;
  - the issue receives `needs-decision`, then loses `in-progress`;
  - one notification is sent;
  - the claim is released.

  No stage of the issue runs until it is answered, and the shortlist treats an
  issue with a paused record as claimed. A crash between any two steps is
  completed on the next tick from the record, without a second question
  comment: recovery adopts a bot comment only when it carries the record's
  nonce, never an earlier question's comment.
- AC-14. Amended by [067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md) AC-2: a new_blocker question whose request is incomplete is sent back for completion before the check, and the stage stays in decide mode with the same sent-back question. **Anything else is sent back to decide.** Given `decide_yourself`, then
  the stage that asked runs again with the check's reasoning as input, and
  must decide the question it was sent back with:
  - a spec stage in `decide` mode must return `revised`;
  - a review must return `approve` or `changes_requested`;
  - a plan, implement or fix result must not carry an `escalation`.

  The one exception is a new blocker the decision does not settle: any
  question marked `new_blocker: true` goes to the question check, whose
  input then carries the question sent back and the reasoning given. Given
  it is the same question in other words, the check returns
  `decide_yourself`, which is the issue's second and a bound hit. Any other
  result counts as a failed run. An answer from the maintainer ends decide
  mode. Given the asking stage is verify
  (AC-17), `decide_yourself` is a bound hit with the fix stage as the stuck
  stage and the reasoning as its input. A spec stage `question` of kind
  `other` is not sent to the check: it counts as a `decide_yourself` with the
  reasoning "kind other is not a question for the maintainer". A second
  question from the same stage on the same issue goes to the check again. A
  second `decide_yourself` on the issue is a bound hit on the escalation path
  (AC-1 to AC-5).
- AC-15. Amended by [011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md) section 4: with held work the stage resumes in the worktree as the asking stage left it, with the held work as input. **The maintainer's reply resumes the issue.** Given an issue labelled
  `needs-decision` with a `paused/` record, when a poll finds a comment by the
  maintainer whose id is higher than the question comment's id and whose
  creation time is later, then, in this order:
  - the paused record is marked `resuming` with the reply, and `answered` is
    logged;
  - a claim is written holding the saved state and the `answered` event, not
    yet applied;
  - the issue receives `in-progress`, then loses `needs-decision`;
  - the paused record is removed;
  - the chain starts. Its first step applies the `answered` event like any
    other event (the section 4 transition, its actions and the ledger write),
    so the chain continues at the stage AC-18 names, in a fresh session with
    the question and the reply as input.

  Given the scheduler stops partway, then the next tick finishes the resume
  from the record before the chain starts, with no second claim and no second
  `answered` line. The resumed issue takes the next free slot before any
  shortlisted issue, including priority-labelled ones. A comment from anyone
  else, or one older than the question, does nothing. A record whose issue
  already has a running chain is not resumed again. A paused issue the
  maintainer closes has its record dropped.

  **Follow-ups.** Given a stage that runs with the maintainer's reply as input
  returns a question marked `follow_up: true` whose `reply_quote` is found in
  the maintainer's latest reply as written (without the scheduler's
  `Question #<id>: ` prefix), is at least 15 characters, and is itself a
  question or a request (it contains `?` or starts with a request word such
  as what, which, how, why, can, could, please or tell), and the stage is not
  in decide mode (AC-14 comes first), then it is a follow-up: the chain pauses again at
  once (AC-13), without the question check, and the question is logged as
  `asked`. A follow-up is not a failed run and counts toward no bound. Any
  other question from a stage with a reply as input goes to the question
  check as usual (AC-12); the question check returns `send` when the
  maintainer's latest reply asked something back. Given the follow-up is
  answered, then the second reply adds to the first: the stage gets both,
  each prefixed with its question id, and every answered id of the chain is
  kept. A follow-up's answer is to be recorded with the decision it
  completes; the strongest kind among the answers still to record
  (product, then technical) routes the answer as AC-18 says.
- AC-16. **One reminder, no timeout.** Given a question unanswered for 24
  hours, then one reminder is sent: an issue comment that @-mentions the
  maintainer, and one notification. No second reminder is sent. The issue is
  never abandoned or released for lack of an answer.
- AC-17. Amended by [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md) AC-7: the six hours of pending checks count only time the scheduler was running and not paused. Amended by [097-verify-rebases-conflicting-pr](../097-verify-rebases-conflicting-pr/spec.md) AC-1 and AC-3: a pending PR that GitHub reports not mergeable, with a required check that has no run, is not waited on; it is rebased and pushed at once, and a conflict goes to the fix as spec 024's rebase_conflict. The six-hour path applies to the other pending PRs. **Any stage can report what it cannot do.** Given a plan, implement or
  fix result that carries an `escalation` (kind `capability`, `product` or
  `technical`; `other` does not validate there), then the question goes to the
  question check (AC-12) with that stage as the asking stage. A result with an
  `escalation` need not carry the stage's other required fields, and the
  scheduler skips its PR, scope and plan-domain checks. Given a PR whose
  required checks have stayed pending for six hours since verify first saw
  them pending, then:
  - the scheduler re-runs, once, each pending required check that has a
    workflow run;
  - a fix stage runs with an investigation of the workflow as input: the
    pending check names, whether each has a run, and the workflow files
    that should produce them;
  - verify starts a new six-hour window.

  The fix input also says that a check found obsolete is reported as a
  finding naming its `required_checks` entry, for agents to remove in their
  own reviewed PR. Given the checks are still pending at the end of that
  window, then the chain raises a question of kind `capability` ("a required
  check never reported"), with verify as the asking stage, through the
  question check. Its only option is the one agents cannot take: the
  maintainer fixes the cause outside the repository.
- AC-18. Amended by [397-product-answer-adds-its-design-tree-entry](../397-product-answer-adds-its-design-tree-entry/spec.md) AC-1: an answer recorded as a product answer also gets its entry in docs/design-tree.md, written by the same spec PR. Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-7: while a spec change is owed, an answer from plan also parks the issue PR, and the parked PR returns at plan before its fix. Amended by [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md) AC-3: the answer to a question the check marked as asking to change a recorded maintainer decision is a decision whatever the question's kind, capability included, and is recorded as a product answer is. **Answers are recorded before the chain continues.** Every recorded
  answer is marked where it is written with
  `(maintainer answer, question #<question comment id>)`. Given the
  maintainer's answer to a `product` question, then it is written into
  `docs/product-spec.md`, or into the top design it belongs to, through a spec
  PR that carries the mark:
  - asked by the spec stage: the spec stage resumes in its mode and records
    it in its own spec PR;
  - asked by plan or implement: the spec stage runs in `record` mode; after
    that spec PR merges, plan runs;
  - asked by review or fix: the issue PR is parked, the spec stage runs in
    `record` mode, and after that spec PR merges, the parked PR is restored
    and a fix stage applies the decision. Verify and a fresh review follow.

  Given the answer to a `technical` question, then:
  - asked by the spec stage: the spec stage resumes in its mode and writes it
    into the spec, or into an ADR under `docs/decisions/`, in its spec PR;
  - asked by plan or implement: the spec stage runs in `record` mode and
    writes it the same way; after that spec PR merges, plan runs;
  - asked by review or fix: the fix stage runs with the answer as input,
    records it as an ADR under `docs/decisions/` in the issue PR, and applies
    it. A fix result whose diff adds no file there carrying the mark is a
    failed run. Verify and a fresh review follow.

  A spec PR that records an answer and whose diff does not carry the mark is
  a failed run. The scheduler keeps the answers still to record apart from
  the history of answers: a run that records them (the spec stage, or a
  fix) must add the mark of every one of them in its own commits (a mark an
  earlier commit of the PR carries does not count for a newer answer), and
  once it succeeds they are recorded. A later capability answer on the same
  PR is not a decision to record. On an issue PR, an ADR the diff adds under `docs/decisions/`
  is always in the plan's scope: an agent records its own large decision
  there (design section 3, item 2). An edit to an existing ADR is in scope
  only for a fix recording an answer, or when its added lines carry a
  verified mark. Given an answer to a `capability` question, the asking stage
  runs again with the answer as input (verify starts its six-hour window
  again); it is not a decision, so nothing beyond the log is recorded and no
  ADR is required. The answer stays an input only until the stage it resumed
  succeeds, or, for verify, until verify moves on to review or fix. Every
  question is logged in `questions/log.jsonl` in the state directory, one line
  per event, each with the issue, the asking stage, a timestamp and, once
  sent, the question comment id:
  - asked, with the question;
  - checked, with the verdict and reasoning;
  - sent;
  - reminded;
  - answered, with the reply's comment id and the answer.

**Spec stage** (replaces AC-7, AC-8 routing and AC-9)

- AC-19. Amended by [200-correction-track-one-pr](../200-correction-track-one-pr/spec.md) AC-3: a write-mode spec run may instead return correction, naming a landed spec, and plan then runs with no spec PR. **Missing specs and spec gaps go to the spec stage.** Given a
  bot-authored, validated issue whose spec is missing or incomplete (any
  spec-present failure, including the parent checks of AC-23), when
  shortlisted, then it is eligible and its chain starts at the spec stage in
  `write` mode, not at plan. No `needs-spec` label is applied. Given a plan
  result of `spec_gap`, then the spec stage runs in `answer` mode with the
  questions; no `needs-clarification` label is applied. Given a second
  `spec_gap` after an answered one, then it is a bound hit (AC-1). In each
  case the spec PR follows AC-4, then plan runs.
- AC-20. Superseded by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-2: **UI issues without designs wait for spec E.** Given a `web-ui` or
  `widget` spec without its design artifacts, when shortlisted, then the issue
  receives `needs-design-stage` with a comment that spec E will provide the
  design stage. It is not claimed. The label is applied once, with no repeat
  notification on later polls. Spec E removes it (section 2).
- AC-21. Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-3: in mode withdraw the verdict is withdrawn, a pull request that only withdraws the bullets a no-change check named, with no spec_path. Amended by [393-no-change-result-closes-an-overtaken-issue](../393-no-change-result-closes-an-overtaken-issue/spec.md) AC-1: the verdict may also be no_change, a claim that the issue needs no change, returned with no pull request and checked as AC-3 and AC-4 there say. Amended by [200-correction-track-one-pr](../200-correction-track-one-pr/spec.md) AC-3: in write mode on an issue without a Spec: line the verdict may also be correction, naming a landed spec, and the scheduler then appends the Spec: and Track: correction lines and runs plan with no spec PR. Amended by [071-spec-pr-moves-its-spec](../071-spec-pr-moves-its-spec/spec.md) AC-3: on the spec track a spec or fix result may name a spec_path other than the issue's Spec: line while the spec is not on main, and the scheduler then checks the move and rewrites the line. Amended by [065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md) AC-3: before the Spec: line is appended, the number of spec_path must be the one the scheduler reserved and no numbered path the PR adds may be held by main, another open PR or another claim; otherwise the result is a failed run. **The spec stage's contract.** Its result validates against
  `spec-result`:
  - `verdict`: `revised` or `question`;
  - `spec_path`, `pr_number` and `head_sha`, required for `revised`;
  - `question`, required for `question`, in the shape of AC-8's escalation;
  - optional `findings`.

  Given the issue body has a `Spec:` line, then `spec_path` must equal it, or
  the result is a failed run. Given it has none, then the scheduler appends
  `Spec: <spec_path>` to the issue body.

  **Branch.** Amended by [084-spec-006-branch-left-at-held-head](../084-spec-006-branch-left-at-held-head/spec.md) AC-1: when held work names spec-<issue>, the branch is left at the held head instead of being created from origin/main (spec 011 section 4). The PR is from branch `spec-<issue>` into `main`. Every entry
  into the spec stage puts the chain on the spec track, so the spec stage, a
  question check it asks and its spec PR all use `spec-<issue>`. The
  scheduler creates that branch from `origin/main` and checks it out in the
  issue's worktree before the spec stage runs; the stage commits on it and
  pushes it, and does not create or switch branches. The PR body refers to the
  issue as `Refs #<issue>`; a spec PR whose body contains a closing keyword
  for any issue is a failed run. Given a claim on the spec track is released
  (liveness, or repeated chain errors, AC-7), then its spec PR is closed and
  `spec-<issue>` is deleted, so the next claim starts the spec work again from
  `origin/main`.

  **A branch left by a failed attempt.** Amended by [171-mismatched-result-pr-is-closed](../171-mismatched-result-pr-is-closed/spec.md) AC-1: an open PR by the App that a result failing with result: pr mismatch names, on a branch no claim, paused issue or blocked issue works on or holds, is saved, closed with a comment and has its branch deleted in the same way when the stage fails. Amended by [053-incomplete-implement-run-keeps-its-work](../053-incomplete-implement-run-keeps-its-work/spec.md) AC-2: an implement retry or rescue that carries an incomplete run's work is not a failed attempt for this rule. Amended by [011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md) section 4: applies only when the chain holds no work on the branch; the question check and the stages the question path resumes are not retries. Given a stage is about to run with
  no PR bound (on either track: a retry, a rescue, a re-plan, a revision, or
  a claim after a release) and the chain's branch (`issue-<issue>` or
  `spec-<issue>`) exists on origin, then before the stage runs its commits
  are saved as a patch, every open PR from it is closed with a comment, and
  the branch is deleted on GitHub, so the stage's push and PR start clean.

  **Scope.** Amended by [397-product-answer-adds-its-design-tree-entry](../397-product-answer-adds-its-design-tree-entry/spec.md) AC-2: the list also allows docs/design-tree.md while the chain records a maintainer's product answer or a maintainer's answer that changes a protected statement. Amended by [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md) AC-4: the top designs are also allowed in full while the chain records a maintainer's answer that changes a protected statement. Amended by [052-spec-pr-lists-its-new-sub-design](../052-spec-pr-lists-its-new-sub-design/spec.md) AC-1: when the parent is under docs/designs/, the list also allows the Children section of the top design it descends from. Amended by [039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md) AC-1: the list also allows the spec.md of another spec the new spec links to, for the marks of its AC-5. The scope check of AC-22 holds the spec PR to:
  - the spec's directory;
  - `docs/designs/`;
  - `docs/decisions/`;
  - the `Children` section of the spec's parent design file. The parent must
    be one of the two top designs or a file under `docs/designs/`; the charter
    is never an allowed parent;
  - either top design in full, only while the chain records a maintainer's
    product answer (AC-18). Both are sensitive, so the security review checks
    the citation (AC-10).

  **Review.** Amended by [365-spec-review-allows-sensitive-path-additions](../365-spec-review-allows-sensitive-path-additions/spec.md) AC-1: criterion 7 permits addition-only sensitive-path globs under AC-2's limits, without relaxing any other prohibition. Review of a spec PR uses the `spec` profile; when the diff
  touches a sensitive path, the `security` review runs after it and both
  must approve (AC-9). The `spec`
  criteria: the spec fits its parent design and the issue body; it has the
  spec field set; it does not decide a section 3 question itself; it changes
  or removes no text marked as a recorded answer unless it cites a verified
  answer to a newer question (AC-10); it plans no change to the charter, to
  a protected decision without a verified answer, or to how either is
  enforced (AC-10).
- AC-22. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-4: for a stacked head the diff the gate judges is the pull request's own patch against the head it was stacked on. **The spec PR's own diff is gated.** Given a spec stage `revised`
  result, or a fix on a spec PR, then the scheduler checks the PR's diff
  against AC-21's scope. A violation is handled like implement's: one fix with
  the violations as input, then the spec-track rule of AC-5. Given a spec PR
  whose diff touches the charter, then it is never merged: a recorded
  end-to-end test drives a spec agent that keeps the edit to abandonment and
  asserts that no merge request was made.

**Design hierarchy** (design section 10)

- AC-23. **Specs must link to their parent, and the parent back.** Given a spec
  without a `Parent:` line, or whose parent file does not exist on `main`, or
  whose parent's `## Children` section does not list the spec's path, then
  spec-present fails with the reason, and routes as AC-19.
- AC-24. **The design tree is checked in `pnpm test`.** A design-tree check in
  `tools/scheduler` reads the repository's designs and specs and fails on:
  - a dangling `Parent:` or `Children` link;
  - a child that does not name its parent back;
  - a cycle;
  - a sub-design in `docs/designs/` with fewer than two children.

  The two top designs and the charter are exempt from the two-children rule;
  the charter has no `Children` section. The check runs as a vitest test over
  the real repository.
- AC-25. **The existing specs join the tree.**
  - Specs 001 to 006 carry `Parent: docs/delivery-system-design.md`.
  - That document has a `## Children` section listing them.
  - `docs/product-spec.md` has an empty `## Children` section.
  - Both top designs carry `Parent: docs/charter.md`.
  - The check in AC-24 passes on the repository.

**Independent reviewers** (design section 6.3)

- AC-26. **Strong-tier fallback for independent stages.** A stage definition may
  set `independent: true`, which lets a strong-tier stage name a `fallback`
  (an exception to spec 001 AC-25). The question check stage is defined
  `harness: pi` with an OpenAI model, `independent: true`, and a Claude
  `fallback`. Given its primary run fails with a quota or rate-limit error,
  then it is retried once on the fallback in a fresh session. Given the
  fallback run also fails with a quota or rate-limit error, then the stage is
  postponed, as any strong-tier stage is (spec 001 AC-25; amended by spec
  013 AC-5: the postponement ends at the limit's reset). The usage record
  names the model that produced the result, and accepts the `spec` and
  `question-check` stage names. On pi, plan, review and the question check
  run with read-only tools only, so none can write its result file: given
  the file is missing, the scheduler takes the result from the last JSON
  object in the run's final assistant message, validated like a file.

**No human stop is left**

- AC-27. **No path ends in `needs-human`.** The `NEEDS_HUMAN` constant and the
  `needs-human` chain stage no longer exist. The chain module has a
  table-driven test that feeds every event shape to every chain stage:
  - every pair section 4 marks valid must not throw;
  - every other pair must throw the machine's invalid-event error, and any
    other exception fails the test;
  - no valid pair leads to a state that waits on a human other than `paused`
    (AC-13);
  - a failure postponed for quota is handled before every other failure rule:
    in a rescue run it postpones the rescue, which stays a rescue and is not
    spent. (Amended by spec 013: the postponement ends at the limit's reset.
    A rescue takes spec 013's model-limit fallback under AC-9's conditions,
    like any strong-tier stage; otherwise it is postponed: ADR 0003
    amendment 2026-11-17.)

  The ended states are `done`, `released`, `abandoned` and `paused`.
- AC-28. **End-to-end chains are recorded.** Recorded end-to-end tests (fake
  adapter, mocked GitHub) drive these chains to their end and assert the label
  and comment sequence:
  - rescue then merge;
  - re-plan then merge;
  - spec revision then merge;
  - a question paused, answered, recorded and merged;
  - a reply that asks a question back, a follow-up, a second reply, recorded
    and merged;
  - a `decide_yourself` then merge;
  - a capability question from implement, paused and answered, then merged;
  - an abandonment;
  - a security finding fixed then merged;
  - a spec PR that touches the charter, never merged (AC-22).

## 4. Chain changes

> Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-2 and AC-6: a no-change check's `withdraw` runs the spec stage in mode withdraw, and after the withdrawal pull request merges the check runs again on the kept claim in place of the spec-present gate.

> Amended by [516-owed-check-fix-verifies-a-moved-head](../516-owed-check-fix-verifies-a-moved-head/spec.md) AC-2: after the row "any agent stage | failed, postponed for quota", a fix whose owed check failure was read on a head the pull request no longer has goes to verify at `start` instead of running.

> Amended by [393-no-change-result-closes-an-overtaken-issue](../393-no-change-result-closes-an-overtaken-issue/spec.md) AC-3 to AC-6: a row "spec or plan | `no_change`, checks pass" runs the no-change-check stage; its `confirm` comments on and closes the issue and ends the chain done, and its `refuse` returns the chain to the stage that claimed, once per chain.

> Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-2 to AC-8: a row "review | `escalate`, kind `other`, with `spec_change`, issue track, spec revision unspent" parks the issue PR and enters spec (`revise`) before the kind `other` row, and with that spec change owed a merged spec or design PR restores the parked PR at plan, whose `ready` enters fix.

> Amended by [352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md) AC-2 to AC-4: the merge / not mergeable row uses a separate bounded wait retaining approvals when the clean rebase leaves the head unchanged, while moving rebases and real conflicts keep their existing route and conflict budget.

> Amended by [200-correction-track-one-pr](../200-correction-track-one-pr/spec.md) AC-3: a row "spec | `correction`, checks pass" appends the Spec: and Track: correction lines and enters plan with no spec PR.

> Amended by [200-correction-track-one-pr](../200-correction-track-one-pr/spec.md) AC-6: a row "plan, correction track | `spec_first`" sets the body to withoutCorrectionTrack(body), removing the Spec: and Track: lines, sets `correctionRefused` and enters the spec stage in `write` mode with the plan's reason.

> Amended by [075-spec-006-split-closes-issue](../075-spec-006-split-closes-issue/spec.md) AC-2: before the row "merge, spec track | merged, spec-present fails on `origin/main`", a split of spec 031 AC-9 deletes `spec-<issue>`, comments, closes the issue, removes the claim label and ends `done`.

> Amended by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-4: the row "merge, spec track | merged, UI design missing on `origin/main`" reads "delete `spec-<issue>`; `design` stage on `design-<issue>` with the gate's reason, fresh design-revision count and stage counters; claim kept (spec 029 AC-1)".

The spec 001 section 5 table, as amended. Rows not listed are unchanged. This
table is the single source for the chain's transitions; the plan implements
it and adds only the state fields each row sets. Where several rows match, the
first wins.

| From | Event | To |
|---|---|---|
| claimed | start, an answer not yet recorded (AC-7) | spec (`record`, or `write` when the spec is missing), with the answer |
| claimed | start, spec ok | plan |
| claimed | start, spec missing or incomplete | spec (`write`) |
| any agent stage | failed, postponed for quota | waiting, then the same stage (spec keeps its mode; a rescue stays a rescue and is not spent) |
| any agent stage | failed, in a rescue run | escalate at once, no retry (amended 2026-11-22: not a conflict fix, which spends a conflict round and runs again below the cap, spec 024 AC-3) |
| plan, implement, review | failed, retry used | escalate |
| spec | failed, retry unused | spec, same mode, attempt 2 |
| spec | failed, retry used | escalate (stuck: spec) |
| question check | failed, retry unused | question check, attempt 2 |
| question check | failed, retry used | escalate (stuck: the asking stage; verify: fix) |
| plan | `spec_gap`, no gap answered yet | spec (`answer`) |
| plan | `spec_gap` after an answered gap | escalate (stuck: plan) |
| any agent stage run with a reply as input | result with a question marked `follow_up` quoting the reply (AC-15) | paused, without the question check |
| plan, implement, fix | result with an `escalation`, in decide mode, a new blocker (AC-14) | question check |
| plan, implement, fix | result with an `escalation`, in decide mode | failed run |
| plan, implement, fix | result with an `escalation` | question check |
| implement, fix | scope violation, second time | escalate |
| fix | failed | escalate |
| any route to fix but a conflict | fixes = `fixBound` (2; 3 under a rescue or after a re-plan; 4 after a spec revision; amended 2026-11-22) | escalate (stuck: fix) |
| `rebase_conflict` (spec 024, amended 2026-11-22) | conflict rounds = `MAX_CONFLICT_ROUNDS` (20) | escalate (stuck: fix); below it the conflict fix runs whatever `fixes` is |
| verify | checks pending 6 hours, not yet re-run | re-run the pending checks; fix (workflow investigation); a new 6-hour window |
| verify | checks pending 6 hours after the re-run | question check (kind `capability`, asking: verify) |
| verify | checks green or failed after a reply | review or fix, the reply no longer an input |
| review | `escalate`, kind `other` | escalate (stuck: fix, escalation as input) |
| review | `escalate`, other kinds, in decide mode, a new blocker | question check |
| review | `escalate`, other kinds, in decide mode | failed run |
| review | `escalate`, other kinds | question check |
| review | findings, sensitive diff (either review) | fix (findings as input); after verify both reviews again |
| review | `approve`, sensitive diff, normal review | review with the `security` profile |
| review | `approve` | merge (no security hold) |
| spec | `revised`, scope ok | spec track: verify, review (`spec` or `security` profile), merge |
| spec | `revised`, scope violated | spec track: fix with the violations; a second violation escalates |
| spec | `question`, in decide mode, a new blocker | question check |
| spec | `question`, in decide mode | failed run |
| spec | `question`, kind `other` | as `decide_yourself` from the check (counted) |
| spec | `question`, other kinds | question check |
| merge | not mergeable (amended 2026-11-22; spec 024 AC-3) | one conflict round; `rebase_push`, then verify (a real conflict returns as `rebase_conflict`); at `MAX_CONFLICT_ROUNDS`, escalate (stuck: fix) |
| merge, spec track | merged, spec-present and UI design pass on `origin/main`, a parked issue PR | delete `spec-<issue>`; the parked PR restored with its rescue (amended 2026-11-22); fix applying the answer, fresh stage counters |
| merge, spec track | merged, both pass, no parked PR | delete `spec-<issue>`; plan, fresh stage counters |
| merge, spec track | merged, spec-present fails on `origin/main` | delete `spec-<issue>`; escalate (stuck: spec, `write` mode with the reason) |
| merge, spec track | merged, UI design missing on `origin/main` | delete `spec-<issue>`; `needs-design-stage`; released, ledger kept |
| question check | `send` | paused, with the check's wording of the question |
| question check | `decide_yourself`, asking verify | escalate (stuck: fix, reasoning as input) |
| question check | `decide_yourself`, first on the issue | the asking stage, decide mode |
| question check | `decide_yourself`, second on the issue | escalate (stuck: the asking stage) |
| paused | any reply | the reply added to any answer not yet spent (AC-15); the strongest kind routes the rows below |
| paused | reply to a spec question | spec, same mode, with the answer |
| paused | reply to a capability question | the asking stage, with the answer (verify: a new 6-hour window) |
| paused | reply to a product question from plan or implement | spec (`record`) |
| paused | reply to a product question from review or fix | issue PR parked; spec (`record`) |
| paused | reply to a technical question from plan or implement | spec (`record`) |
| paused | reply to a technical question from review or fix | fix, recording an ADR |
| any stage but the ended ones | liveness expired | released; on the spec track the spec PR closed and `spec-<issue>` deleted; an unrecorded answer kept in the ledger |
| any stage but the ended ones | chain error, no chain-error release used (AC-7) | released as on liveness, with the error, a finding and a history entry |
| any stage but the ended ones | chain error, chain-error release used | abandoned |
| escalate | stuck spec or spec track, fewer than two spec-track rescues used (amended 2026-11-22) | rescue of the stuck stage |
| escalate | stuck spec or spec track, both spec-track rescues used | abandoned |
| escalate | issue track, no rescue used | rescue of the stuck stage |
| escalate | issue track, rescue used, no re-plan used, an answer not yet recorded | re-plan: spec (`record`) with the answer, then plan |
| escalate | issue track, rescue used, no re-plan used | re-plan |
| escalate | issue track, re-plan used, no spec revision used | spec (`revise`) |
| escalate | issue track, spec revision used | abandoned |

`escalate` is not a resting state: it is the transition rule the table names,
applied immediately. Every transition into the spec stage sets the spec
track.

**Valid events** (AC-27). An event is valid in a stage only as follows; every
other pair is invalid and throws:

- `start`: `claimed` and `waiting`;
- `stage_ok` and `stage_failed` (postponed or not) of a stage: only in that
  stage;
- `checks`: `verify`;
- `merge_result` and `head_moved`: `merge`;
- `rebase_conflict`: `plan`, `implement`, `review`, `fix`, `verify` and
  `merge` (the scheduler does not rebase for the spec stage or the question
  check);
- `conflict_gone`: `fix`, with a conflict pending
  ([spec 024](../024-rebase-respects-merged-main/spec.md) AC-4);
- `answered`: `paused`;
- `liveness_expired` and `chain_error`: every stage except `done`,
  `released`, `abandoned` and `paused`.

## 5. Interfaces and files

- `tools/scheduler/src/chain/`:
  - `types.ts`: new stages `spec`, `question-check`, `paused`, `abandoned`;
    `needs-human` removed; in `ChainState`, the escalation counters, the
    history, the track, the asking stage, the answer with its question ids and
    kind, the answer not yet recorded, the record-answer flag, the decided
    question's kind, the security-review pass, the chain-error counts, the
    parked issue PR, and the verify pending time and re-run flag; the
    `chain_error` event; the `close_pr`, `delete_branch`, `finding`, `pause`
    and `rerun_checks` actions; `merge_result` carries the post-merge gate
    result on the spec track.
  - `machine.ts`: the section 4 rows, the AC-6 constants, and the
    normalization of a stored chain state (AC-7).
  - `driver.ts`: rescue model selection from the state, PR close, the spec PR
    sub-chain and its scope check, branch preparation, the post-merge gates,
    citation checks for review, pause, the pending event of a resume and the
    pending actions of an abandonment, the escalation ledger and the
    questions log.
- `tools/scheduler/src/gates/`:
  - `automation-change.ts` and its tests removed;
  - `fix-loop.ts` and `ready.ts` no longer return a label;
  - `spec-present.ts` gains the parent checks and routes to the spec stage;
  - `ui-design.ts` returns `needs-design-stage`;
  - a new `spec-scope.ts` for AC-21 and AC-22;
  - a new `design-tree.ts` for AC-24.
- `tools/scheduler/src/spec/parse.ts`: the `Parent:` line and the `## Children`
  section.
- `tools/scheduler/src/shortlist/select.ts`: AC-11 and AC-19 eligibility; the
  `abandoned` skip; paused issues counted as claimed.
- `tools/scheduler/src/service/loop.ts`: resume of answered paused issues
  ahead of the shortlist (AC-15), reminders (AC-16), spec-start claims, and
  claims seeded from the escalation ledger.
- `tools/scheduler/src/github/client.ts` and `github/types.ts`: list an issue's
  comments with id, author and time; read one issue comment by id; `comment`
  returns the new comment's id and creation time; close a pull request; list
  the open pull requests from a branch; delete a branch; set an issue body; a pull request's body; re-run a workflow run.
- `tools/scheduler/src/runner/worktree.ts`: check out a named branch from a
  base, and delete a local branch.
- `tools/scheduler/src/runner/retry.ts`: the independent fallback and the
  postpone after it (AC-26).
- `tools/scheduler/src/config.ts`: `rescue_model`.
- `tools/scheduler/src/state/`: paused records, the escalation ledger, the
  questions log, and claim normalization on read; claims may carry a pending
  event or pending actions.
- `tools/scheduler/src/stages/definition.ts`, `src/stages/prompt.ts` and
  `src/types.ts`: stage names `spec` and `question-check`; `independent`;
  spec modes `write`, `answer`, `revise`, `decide` and `record` passed in the
  stage input; the `escalation` field on plan, implement and fix results;
  the answered-questions input of review.
- `tools/scheduler/test/`: the tests named in section 6.
- `agents/stages/spec.md` (strong tier, Claude) and
  `agents/stages/question-check.md` (strong tier, pi with an OpenAI model,
  `independent: true`, Claude fallback; design sections 3 and 5 rules).
- `agents/stages/plan.md`, `agents/stages/implement.md`,
  `agents/stages/fix.md` and `agents/stages/review.md`: the history, answer
  and decide inputs; the `escalation` object and when to use it; follow-ups;
  plan's spec questions go to the spec stage, not the maintainer; review's
  answered-questions input.
- `agents/profiles/spec/`: `profile.yaml`, `instructions.md`,
  `review-criteria.md` (AC-21), and an empty `skills/` directory, as the
  security profile has, so the skills link never dangles.
- `agents/profiles/security/review-criteria.md`: the rules of AC-10,
  including the protection of what enforces them and of the test wiring;
  `instructions.md`: "any finding blocks merge until the maintainer looks"
  replaced by "findings go to the fix loop", and the security review runs
  after the normal review (AC-9).
- `agents/sensitive-paths.txt`: add the charter's path, the two top designs
  and `docs/design-tree.md` (this spec does not list the charter itself, so
  the scope gate keeps it out of the diff); specs 001 and 006; and the test
  wiring of AC-10.
- `agents/scheduler.yaml`: `rescue_model`.
- `schemas/scheduler/`:
  - `question.json`, with the optional `follow_up` (requiring
    `reply_quote`) and `new_blocker`;
  - `spec-result.json`;
  - `question-check-result.json`, with the optional `question` of `send`;
  - `paused.json`, with the nonce;
  - `escalation-ledger.json`, with the answer not yet recorded and the
    chain-error counts;
  - `question-log-entry.json`, with the question comment id;
  - `review-result.json`, `plan-result.json`, `implement-result.json` and
    `fix-result.json` gain `escalation`; `plan-result.json`'s `spec_gap` rule
    applies only when a verdict is present;
  - `usage-record.json`: the `stage` enum gains `spec` and `question-check`;
  - `stage-input.json` gains `history`, `question`, `answer`, `mode`,
    `decide_input`, `spec_problem`, `answered_questions`;
  - `claim.json` follows `ChainState`, and gains the pending event and
    pending actions.
- `specs/001-*` to `specs/005-*`: `Parent:` line. Spec 001's status line gains
  "amended by spec 006". Its section 2 spec numbers for the shortlist,
  Telegram and filing agent are corrected to name design specs A and C.
- `docs/delivery-system-design.md`: `Parent:` line and `## Children` section.
- `docs/product-spec.md`: `Parent:` line and empty `## Children` section.
- `docs/process-spec.md`:
  - a link to the charter at the top, and the charter in section 1's piece
    table;
  - section 2: rewritten to the charter's goal, with the maintainer reached
    only for design section 3 questions;
  - section 3: the spec row;
  - section 4.2 step 3: design flaws go through the design section 3 question
    check;
  - sections 4.5 and 7: marked superseded by the design (specs C and D);
  - section 5: the automation rule, sensitive-path blocking, and firmware
    stable promotion (none until spec G, then automatic under G).
- `specs/README.md`: no maintainer approval; the `Parent:` line; the hierarchy
  rules.

## 6. Verification

- `pnpm test` passes, and `pnpm -F @panelator/scheduler typecheck` is clean,
  including:
  - the chain transition table test (AC-27);
  - the escalation constants (AC-6) and the ledger and claim normalization
    (AC-7);
  - the gates (AC-11, AC-19, AC-20, AC-21, AC-22, AC-23);
  - the design-tree check over the real repository (AC-24, AC-25);
  - the AC-10 file assertions;
  - the stage prompt files carry the new inputs (AC-1, AC-14, AC-15, AC-17);
  - the AC-26 fallback against recorded pi and Claude streams;
  - the recorded end-to-end chains of AC-28.
- After the service is restarted on the merged code, the first real issue
  that reaches any escalation step is written up in `dev-logs/` with its run
  records.

## 7. Open decisions

None.
