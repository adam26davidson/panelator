# 454. The children of a split ranked item take its place in the ranking, and the metric counts the item built by a child

Status: written 2026-12-25 for issue #1258 (an `agent_change` item of
delivery-reflection plan #1257). A spec derived from its parent design needs
no maintainer approval (delivery-system design section 11). It marks units of
two landed specs. Of
[238-plan-items-built-share](../238-plan-items-built-share/spec.md): AC-4 (by
AC-6). Of
[253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md):
AC-4 (by AC-5). Both are built (issues #774 and #499 are closed, and the
metric's definition and `recordMergeEvent` are on `main`), so the marks are
plain and this spec's build carries out the amendments.
Not a correction of a landed spec (spec 200): passing a ranking label from a
split issue to its children, and counting a split item by its children, are
behaviour that no landed criterion describes.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Each reflection must
produce an actionable plan, together with a mechanism by which that plan is
implemented"); [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the reflections produce plans whose items are issues) and
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md)
AC-1, AC-3 and AC-5 (the ranking labels, the cap, the hold and the
maintainer's override, all unchanged);
[031-design-files-children](../031-design-files-children/spec.md) AC-4 to
AC-9 (the children scan and the split);
[209-split-child-done-with-its-design](../209-split-child-done-with-its-design/spec.md)
AC-1 (the file bullet of a sub-design records the split issue's number);
[238-plan-items-built-share](../238-plan-items-built-share/spec.md) AC-4 and
[253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
AC-4 (what a split's merge records, and what the metric reads of it).

## 1. Goal

A ranked reflection item that the spec stage splits into a design keeps its
place in the ranking: the place passes to the design's children, one child at
a time, until the last child is closed. And `plan_items_built_share` counts
such an item as built when one of its children merges an implementation, not
when the design merges.

### What is wrong today

The shortlist ranks an issue ahead of age only when the issue itself carries
a reflection's ranking label (`rankIssues` in
tools/scheduler/src/shortlist/rank.ts, spec 240 AC-1). When the spec stage
splits a ranked issue, the split's PR closes the issue (spec 031 AC-9) and the
children scan files the design's planned children with their class label and
`validated` only. The label stays on the closed issue, where it ranks
nothing.

The delivery reflection's first bottleneck item of 2026-12-15, #1176, was
split into docs/designs/strong-tier-spend-per-merged-issue.md by PR 1182. Its
four children (#1191 to #1194) were open, unclaimed and unlabelled three days
later, while claims went to older issues in number order. The split's merge
is also recorded as a completing `merge` event of #1176 (spec 253 AC-4), so
`plan_items_built_share` counted the item as built when nothing had changed.

### The fix

1. The children scan gains a step. For every closed issue that carries a
   ranking label and that a sub-design's file bullet records, the step adds
   that label to the first open child of the sub-design, when no open child
   carries it. When that child closes, the next scan labels the next one.
2. The shortlist, the apply step of spec 240 and `issue.eligible` are
   unchanged: the child carries the label itself, so it is ranked, counted
   against the cap, recorded with `ranked_by`, held and passed on as any
   other carrier is.
3. The merge event of a split names the sub-designs the issue was split
   into. `plan_items_built_share` no longer counts that event as a build of
   the issue, and counts the item built when a child of one of those
   sub-designs merges an implementation inside the plan's 14 days.

*(agent's call)* **One child at a time, in the design's order.** The issue
offers this rule, and it is the one that keeps spec 240's cap true without
changing how the cap is counted: the cap counts the open issues that carry
the label, the split closed one carrier, and one child replaces it. Labelling
every child at once would let one split take all three of an agent's places.
The cost is that the children are ranked one after another, each when the
one before it has closed. A reflection that wants a second child ranked at
the same time points at it with `existing_issue`, which spends a second place
by its own choice (spec 240 AC-4).

*(agent's call)* **The label on GitHub is the record.** The step reads the
design tree on `main` and the labels in the scan's own listing, as spec 240
reads labels and no state file. A repeated scan finds the child labelled and
does nothing, and the maintainer sees and overrides each place on the issue.
This spec adds no persistent data store: no file, no event kind and no
dataset. The existing `merge` event and its `merges.jsonl` line gain one
field, and the service log, which the catalog under tools/recovery/ already
excludes as disposable, gains two kinds of line.

*(agent's call)* **The step keeps the cap, and a removed label stays
removed.** The step adds a label only while fewer open issues carry it than
the agent's `max_open`. A plan applied between the split's merge and the next
scan can fill the freed place; the children then wait for the next free
place and take it at the first scan that finds one. A child from which the
label was removed, by the apply step passing its place on (spec 240 AC-3) or
by the maintainer (spec 240 AC-5), is not labelled again by the scan, so the
scan undoes neither. The next child is labelled once that one has closed.

*(agent's call)* **The scan's own cadence.** The step runs with the children
scan: at the first tick after a start and at every move of `main` (spec 031
AC-3). A place therefore passes on at the first scan after the holder
closed, which is at the latest the next merge. `main` moves several times a
day, and a scan of its own on every tick would read the whole issue listing
each time.

*(agent's call)* **The metric follows one level, and history is not
rewritten.** A child that is itself split is not a build, and its own
children are not followed for the first item: the reflection that reads the
share is told so in the metric's rationale. A split merged before this spec
is built has no `split_into` and keeps counting as built, as every closed
bucket already reports it.

## 2. Out of scope

- The flat form of a split (sibling planned bullets in an existing design,
  none recording the split issue's number). Nothing on `main` links those
  bullets to the issue that was split, so the scan cannot find the family.
  Their issue's merge event carries an empty `split_into` (AC-5), so the
  metric does not count the split as a build (AC-6). A reflection ranks such
  a child by pointing at it.
- The `priority` and `stops-pipeline` labels: a child inherits neither.
- `rankIssues`, `rankLabels`, the `issue.eligible` payload, the apply step,
  the caps, `hold_days` and every other part of spec 240: unchanged.
- How the scan files, blocks and unblocks a child (spec 031 AC-4 to AC-7,
  spec 078) and how a child is judged done (spec 209): unchanged.
- The work share: a split's merge still writes its `merges.jsonl` line as a
  `debt`, `system` merge and still counts there.
- Every other reader of a `merge` event: the state `merged` that
  `previous_plans` gives a split issue (spec 238 AC-6), the timeline, and
  the other metrics that read completing merges (spec 253 AC-7) are
  unchanged. They still read a split's merge as the end of that issue.
- The reflection prompts under agents/standing/: unchanged.
- Labelling by hand the children that exist when this spec lands. The first
  scan after the build applies AC-2 to them as to any family.

## 3. Acceptance criteria

- AC-1. **The families the step reads.** `fileDesignChildren`
  (`tools/scheduler/src/children/scan.ts`) gains a ranking step. It runs
  after the scan's filing pass and its unblocking pass, over the same issue
  listing (with the issues this scan filed and the `blocked` labels it
  removed), and only when its deps carry `ranking`, a list of `{ agent,
  label, maxOpen }` (AC-4). For each entry with `maxOpen` above 0, in the
  list's order, with `L` its label:
  - A *ranked split* is an issue in the listing that is closed, carries `L`,
    is not labelled `abandoned`, and whose number a file bullet naming a
    sub-design (`docs/designs/<name>.md`) records as `(issue #<n>)` in the
    `## Children` of any design (the link `childJudge` reads, spec 209
    AC-1).
  - Its *members* are the child entries of those sub-designs, in bullet
    order (the sub-designs in path order when there are several), each
    resolved to its issue: a planned bullet as `resolveChildIssue` resolves
    it, a spec's file bullet by its `(issue #<n>)`. A file bullet that names
    a sub-design stands for that sub-design's own members, in its place; a
    sub-design already visited is not visited again. An entry with no issue
    (not filed yet, dead, or a file bullet without a number) is left out.
  - A ranked split whose sub-design is visited among the members of another
    ranked split of `L` forms no family of its own: its sub-design's
    children are members of the outer family.
  - Given no `ranking` in the deps, or an entry with `maxOpen` 0, then the
    step reads and writes nothing for it.
- AC-2. **One member holds the place.** For each ranked split of `L`, in
  ascending issue number:
  - Given a member whose issue is open and carries `L`, then nothing
    changes.
  - Otherwise the *candidate* is the first member whose issue is open and
    carries neither `blocked` nor `abandoned`. Given no candidate, then
    nothing changes.
  - Given the number of open issues in the listing that carry `L` and are
    not labelled `abandoned` (labels this scan added included) has reached
    `maxOpen`, then nothing changes.
  - Given AC-3 holds for the candidate, then it is not labelled.
  - Otherwise the step adds `L` to the candidate with `addLabels`, counts it
    as a carrier for the rest of the scan, and writes the log line `{ kind:
    "child-ranked", agent, label, issue, parent, design }`, where `parent`
    is the ranked split's number and `design` the design whose bullet lists
    the candidate.

  Children tests assert, with `maxOpen` 3 and a closed issue 10 labelled
  `bottleneck` whose sub-design has the planned children `a`, `b` and `c`:
  - (a) one scan files the three children and labels only `a`'s issue;
  - (b) a second scan with the same state adds no label;
  - (c) with `a`'s issue closed, the scan labels `b`'s issue;
  - (d) with `a`'s issue open and labelled `blocked`, the scan labels `b`'s
    issue, and with `b`'s issue then carrying the label a later scan in
    which `a` is unblocked adds none;
  - (e) with three other open issues carrying `bottleneck`, no child is
    labelled, and once one of the three is closed the scan labels `a`'s
    issue;
  - (f) issue 10 open, or closed and labelled `abandoned`, or closed without
    the label: no child is labelled;
  - (g) a closed issue labelled `ranked:meta`, with the entry of the
    meta-reflection in `ranking`, gets its first child labelled
    `ranked:meta`, and a full `bottleneck` cap does not prevent it;
  - (h) with `b` replaced by the file bullet of a spec that records `b`'s
    issue number, the order and the result of (c) are the same;
  - (i) with `a`'s bullet replaced by the file bullet of a second
    sub-design that records `a`'s issue, that issue closed and carrying
    `bottleneck`, and the second sub-design holding the planned children
    `a1` and `a2`, the scan labels `a1`'s issue and neither `a2`'s nor
    `b`'s: it adds one label, not two;
  - (j) without `ranking` in the deps, no label is added in any of these
    states.
- AC-3. **A label that was removed is not put back.** The step reads the
  candidate's label events (`labelEvents`) only at the point where it would
  otherwise label it, and never for an issue this scan filed.
  - Given they hold an `unlabeled` event for `L`, by the App or by any other
    account, then the candidate is not labelled, the step writes `{ kind:
    "child-rank-skipped", agent, label, issue, parent, reason: "label
    removed" }`, and it adds `<issue>:<label>` to the set `rankRemoved` of
    its deps.
  - Given `rankRemoved` already holds the candidate's key, then its events
    are not read and nothing is logged.
  - The family gets no label while that issue is its candidate. When it
    closes, the next member is the candidate.
  - Given `addLabels` or `labelEvents` fails for a family, then the scan's
    result gains the error `<design>: rank: <message>`, the other families
    are still handled, and the next scan tries again.
  - Children tests assert: a candidate with an `unlabeled` event for
    `bottleneck` by the App is not labelled and its events are read once
    over two scans that share one set; the same with the event by another
    account; an `unlabeled` event for another label does not prevent the
    labelling; a failing `addLabels` is reported in `errors` and a second
    family in the same scan is labelled.
- AC-4. **The service passes the configuration.** `ChildrenDeps` gains
  `ranking?: { agent: string; label: string; maxOpen: number }[]` and
  `rankRemoved?: Set<string>`. The service loop
  (`tools/scheduler/src/service/loop.ts`) passes, to the default scan, every
  entry of `cfg.reflection_ranking.agents` in the configuration's order and
  one set kept for the life of the process. A `scanChildren` given in the
  deps is called as before. A loop test asserts that the default scan,
  given a closed issue labelled `bottleneck` with a sub-design of two
  planned children on `main`, files both and labels the first.
  `tools/README.md` says, where it describes the ranking labels, that the
  children of a split ranked issue hold its place one at a time.
- AC-5. **A split's merge names its sub-designs.** Given the merge step
  merges the spec PR of a split (spec 031 AC-9; the branch of
  `mergeEventExclusive` in `tools/scheduler/src/chain/driver.ts` that calls
  `appendMerge`), then the record it appends, in the `merge` event and in
  the `merges.jsonl` line alike, also carries `split_into`: the paths
  `docs/designs/<name>.md` that a file bullet of any design on `origin/main`
  records with the claim's issue number, sorted, read after the fetch the
  spec gate makes. Given no bullet records the number (a flat split), then
  `split_into` is `[]`. No other merge record carries the key.
  `MergeRecord` (`tools/scheduler/src/state/merges.ts`) gains `split_into?:
  string[]`, and `schemas/scheduler/event.json` lists `split_into` (an array
  of strings) in the `merge` payload without adding it to `required`.
  The record has no `pr_type`, as today, and `recentMerges` reads it as
  today. Driver tests assert: the split test of spec 031 AC-9, whose parent
  design records no issue, stores `split_into: []` in the event and in the
  line; the same split with a design on `main` whose `## Children` holds
  `` - `docs/designs/split.md` (issue #7) `` stores `split_into:
  ["docs/designs/split.md"]`; the spec merge, the design merge and the
  implementation merge that spec 253 AC-4's tests record have no
  `split_into` key. An events test asserts that a `merge` payload with
  `split_into: ["docs/designs/x.md"]` is accepted and one with `split_into:
  "x"` is refused.
- AC-6. **The metric counts a split item by its children.** In
  `agents/metrics/plan_items_built_share.yaml`, an item of a plan at time
  `T` (spec 238 AC-3) is built when the events hold, at or after `T`, at or
  before `T` plus 14 days and before `:to`, one of:
  - a `merge` event of the item's issue with no `pr_type` and no
    `split_into` key (spec 238 AC-4 without the split);
  - a `merge` event with no `pr_type` and no `split_into` key of a *child*:
    an issue with an `issue.filed` event whose `marker` begins with
    `<!-- panelator-child:<design>:` for a `<design>` listed in the
    `split_into` of any `merge` event of the item's issue, whenever that
    split merged.

  A `merge` event that carries `split_into`, empty or not, never builds its
  own issue. One level is followed: the children of a child that was split
  do not build the first item. Everything else of spec 238 AC-2 to AC-5
  holds as it is, and so does the bucket, `n` and the 14 days. The query
  still reads only the `events` table and `json_each` (spec 147 AC-2) and
  still holds the text `'$.pr_type') IS NULL` that spec 253 AC-7's test
  reads. The definition's `description` is unchanged, and its `rationale`
  gains a statement that a split item is built by a child's implementation
  merge, one level deep, and that a split whose merge was recorded without
  `split_into`, before this spec was built, counts as built.
  Metrics tests in the `plan_items_built_share` block assert, for one plan
  at `2026-11-10T00:00:00.000Z` that filed issue 1, with a `merge` of issue
  1 at `2026-11-11T00:00:00.000Z` carrying `split_into:
  ["docs/designs/x.md"]`:
  - (a) with nothing else, `n` 1 and `value` 0;
  - (b) with an `issue.filed` of issue 11 whose marker is
    `<!-- panelator-child:docs/designs/x.md:a -->` and a `merge` of 11 at
    `2026-11-20T00:00:00.000Z`, `value` 1;
  - (c) the same with 11's merge at `2026-11-24T00:00:00.001Z`, `value` 0;
  - (d) the same as (b) with 11's merge carrying `pr_type: "spec"`, or
    carrying `split_into: ["docs/designs/y.md"]`, `value` 0;
  - (e) the same as (b) with 11's marker
    `<!-- panelator-child:docs/designs/xy.md:a -->`, `value` 0;
  - (f) issue 1's merge carrying `split_into: []` and (b)'s events for 11,
    `value` 0;
  - (g) issue 1's merge without the `split_into` key, `value` 1, as today.

  The existing tests of the block (spec 238 AC-2 to AC-5) pass unchanged,
  and `tools/scheduler/test/fixtures/events/expected.json` needs no change:
  the fixture events hold no `split_into`.

## 4. Interfaces and files

- `tools/scheduler/src/children/scan.ts`, or a new file beside it under
  `tools/scheduler/src/children/` that it calls: the step of AC-1 to AC-3,
  and `ranking` and `rankRemoved` in `ChildrenDeps` (AC-4). `ChildrenGh` and
  `ChildrenResult` keep their shape; `addLabels` and `labelEvents` are
  already there.
- `tools/scheduler/src/service/loop.ts`: the default scan's `ranking` and
  the process's `rankRemoved` set (AC-4).
- `tools/scheduler/src/chain/driver.ts`: `split_into` on the split's merge
  record (AC-5).
- `tools/scheduler/src/state/merges.ts`: `MergeRecord.split_into` (AC-5).
- `tools/scheduler/src/events/`: as the `merge` payload's type needs (AC-5).
- `schemas/scheduler/event.json`: the `split_into` property (AC-5).
- `agents/metrics/plan_items_built_share.yaml`: the query and the rationale
  (AC-6).
- `tools/README.md`: the sentence of AC-4.
- `tools/scheduler/test/`: the tests of section 5, with the fixtures and
  helpers they need. They live in `tools/scheduler/test/children.test.ts`
  (AC-1 to AC-3), a loop test file there (AC-4),
  `tools/scheduler/test/driver-1.test.ts` (AC-5: the split test "comments,
  closes the issue, removes the claim label, records a debt system merge and
  ends done" gains the `split_into` assertion, and its neighbours the new
  cases), `tools/scheduler/test/driver-2.test.ts` (AC-5: the implementation
  merge has no `split_into`), `tools/scheduler/test/events.test.ts` (AC-5)
  and `tools/scheduler/test/metrics.test.ts` (AC-6: the block
  `plan_items_built_share (spec 238)`, whose `run` helper learns to record a
  merge's extra payload and `issue.filed` events).
- Marks, written by this spec's PR, on
  [238-plan-items-built-share](../238-plan-items-built-share/spec.md) AC-4
  and
  [253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
  AC-4.

The searches for tests that pin the change found no assertion that the
change makes false. The split test of driver-1 compares the stored event with
`objectContaining`, the metrics tests of spec 238 record merges without
`split_into`, the registry test of spec 253 AC-7 reads a text the query
keeps, and no children test passes `ranking`. The files above gain
assertions.

No persistent data store is added, moved or reclassified, so nothing under
tools/recovery/ changes. tools/scheduler/src/shortlist/rank.ts,
tools/scheduler/src/reflection/apply.ts, tools/scheduler/src/config.ts and
agents/scheduler.yaml are read and not changed. Nothing under docs/ or
specs/ changes in the implementation PR.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:
- the children tests of AC-2, cases (a) to (j), and of AC-3;
- the loop test of AC-4;
- the driver tests and the events test of AC-5;
- the metrics tests of AC-6, cases (a) to (g), beside the unchanged tests of
  spec 238 and the registry tests (the rationale check of spec 027 AC-4, the
  completing-merge check of spec 253 AC-7).

The review, by reading the pull request's head and its diff:
- the diff changes no line of `rankIssues`, `rankLabels` or
  `#recordEligible`, and nothing in tools/scheduler/src/reflection/apply.ts;
- the step calls `addLabels` only with one configured ranking label, and
  calls `removeLabel` nowhere;
- the list of changed files holds nothing under tools/recovery/, and the
  diff adds no file under the state directory and no event kind.

After the build is live (the maintainer's or the next delivery reflection's
to read, not a test and not the review's):
- at the first move of `main`, the service log holds a `child-ranked` line
  for each closed ranked issue with an open, unblocked child and a free
  place, or the family already has a labelled open child;
- that child's next `issue.eligible` event carries `ranked_by`, and its
  `issue.claimed` follows ahead of older issues of the same kind of work;
- the next split of a ranked item leaves `plan_items_built_share` unmoved
  until a child's implementation merges.

## 6. Open decisions

None.
