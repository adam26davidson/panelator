# 223. The delivery reflection's bottleneck items rank ahead of older issues of the same kind of work

Status: written 2026-12-11 for issue #495. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks three units of landed specs:
[008-agent-registry](../008-agent-registry/spec.md) AC-14 (by AC-1),
[028-reflection-agents](../028-reflection-agents/spec.md) AC-8 (by AC-7) and
[026-event-store](../026-event-store/spec.md) AC-2 (by AC-6). All three
specs are built (their code is on `main`: `rankIssues`,
`applyReflectionResult` and the `issue.eligible` event), so the marks are
plain and this spec's build carries out the amendments.
Not a correction of a landed spec (spec 200): the label, its cap and its
place in the ranking are behaviour no landed criterion describes.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Bottlenecks to delivery
speed must be periodically sought out, identified and eliminated");
[delivery-system design](../../docs/delivery-system-design.md) section 6.1
(the reflections produce plans whose items are issues), section 6.2 (a
reflection acts only at level 1), section 7 (queue and shortlist wait time
are recorded as raw events) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[design-tree](../../docs/design-tree.md) R8.Q6 ("priority label wins, else
2:1 feature to debt, ratio measured": both parts stay as they are, section 1
says how);
[008-agent-registry](../008-agent-registry/spec.md) AC-14 (the ranking by
the work share, amended);
[063-pipeline-stopping-finding-ranks-first](../063-pipeline-stopping-finding-ranks-first/spec.md)
AC-4 (the `stops-pipeline` tier, unchanged, and the precedent of an
agent-set label beside the maintainer's `priority`);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-7 (how a plan
item becomes an issue, unchanged) and AC-8 (the GitHub operations a
reflection's apply may call, amended);
[026-event-store](../026-event-store/spec.md) AC-2 (the `issue.eligible`
payload, amended).

## 1. Goal

> Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) section 1: the charter and meta reflections' items are ranked too, each agent with its own label and cap, and a stale place passes to a newer item.

An issue that a delivery-reflection plan names as a bottleneck is claimed
before the older issues of the same kind of work, so a fix for the queue does
not wait in the queue. The reflection's apply step puts a label on the first
such issues of a plan, at most three open at a time, and the shortlist ranks
a labelled issue ahead of unlabelled ones of its kind (system or product),
where today only age decides.

### What is wrong today

`rankIssues` (`tools/scheduler/src/shortlist/rank.ts`) orders the eligible
issues by the maintainer's `priority` label, then the `stops-pipeline` label,
then the kind of work the `system_work_share` parameter prefers, then oldest
first. A plan item is filed when the plan is applied, so it is the youngest
issue in the backlog and the last to be claimed. The 2026-11-21 delivery plan
filed or pointed at #420, #421, #360, #404 and #423. Five later plans
(2026-11-24 to 2026-12-07) each recorded on issue #495 that these, and by
then twelve bottleneck issues from four plans, were still unclaimed while
17-day-old spec follow-ups were. About 90 system issues are older, and the
pipeline finishes three to four issues a day. The loss each item targets
continues meanwhile: #428 spent $11.83 and five hours on spec runs that timed
out or failed, which is #360's defect.

### The fix

1. A label, `bottleneck` by default, configured beside `priority` and
   `stops_pipeline`.
2. `rankIssues` orders by `priority`, then `stops-pipeline`, then the
   preferred kind of work, then the bottleneck label, then oldest first.
3. When a reflection listed in the configuration (by default only
   `delivery-reflection`) applies a plan, the apply step adds the label to
   the issues of the plan's items of kind `bottleneck`, new or existing, in
   the plan's order, while fewer than `max_open` (default 3) open issues
   carry it.
4. The `issue.eligible` event records whether the issue carried the label,
   so the wait of such issues can be measured.

*(agent's call)* **A separate label, not `priority`.** Spec 001 section 7
calls `priority` the maintainer's label and design-tree R8.Q6 is the
maintainer's decision that it wins. Spec 063 gave agents their own label for
the same reason, and this spec does the same: the maintainer's label stays
first, the two signals can be told apart on the issue and in the events, and
the maintainer can override either way (set `priority` or `bottleneck` by
hand, or remove the label, AC-4).

*(agent's call)* **The label ranks inside the kind of work, after the
share.** The issue suggests a tier between `stops-pipeline` and the rest,
with a cap so that it cannot starve product work. This spec places the label
after the preferred kind instead, for two reasons. First, R8.Q6 says that
after the priority label a ratio between kinds of work decides, and spec 008
made that ratio the `system_work_share` parameter. Bottleneck items are
almost all system work and arrive with every plan, so a tier ahead of the
share would move the ratio the maintainer's decision sets; only the
maintainer may change that. Inside the kind, the label replaces only "oldest
first", which is an agent's detail. Second, product work then cannot be
starved by construction, whatever the cap is and however often plans run:
when product is the preferred kind, an eligible product issue is still
claimed first. What the issue measures is met either way: a labelled issue
passes every older issue of its kind, which is the backlog of about 90
issues it waits behind today. When product is preferred and a product issue
is eligible, a labelled system issue waits for it; that is the share doing
what the parameter says, and the parameter is set to auto, so the delivery
reflection can change it by a direct action if that wait proves long.

*(agent's call)* **The cap counts open issues, not issues per plan.** The
issue's example is at most three per plan. A count of the open issues that
carry the label is at least as strict (a plan adds no more than three, and
fewer while earlier ones are open), needs no record of which plan labelled
what, and makes a retry of the apply step safe: a labelled issue is counted,
not labelled twice. With the label ranking inside the kind, the cap no longer
protects product work; it keeps the label from covering the whole system
backlog, where it would mean nothing. An open issue labelled `abandoned` is
not counted, because nothing but the maintainer brings it back and it would
hold its place for ever. The cap is chain configuration
(`agents/scheduler.yaml`), not a parameter of the parameter store: an auto
parameter could be raised by the reflection the cap bounds.

*(agent's call)* **Only the delivery reflection, by configuration.** The
issue asks for the delivery reflection's items. The charter and meta
reflections may also return kind `bottleneck`; their items are filed as
before and are not labelled. The list of agents is configuration so that
adding one is a reviewed change to `agents/scheduler.yaml`, not to code.

## 2. Out of scope

> Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-3: the App removes an agent's label when a newer item of that agent's plan needs the place, and the charter and meta reflections' items are ranked.

- The order of `priority` and `stops-pipeline`, the work share and its
  parameter, the eligibility rules and the slot grant: unchanged.
- Preemption. A chain that is running keeps its slot.
- Labelling the bottleneck issues that earlier plans filed. They get the
  label when a later delivery plan points at them with kind `bottleneck`, or
  from the maintainer's hand.
- Removing the label. The scheduler never removes it: a closed issue is not
  counted, and the maintainer removes it by hand to give the place up.
- The charter and meta reflections' prompts and items.
- A metric definition for the wait of labelled issues. AC-6 records the
  data; a metric is a `metric_change` item for a reflection to propose.
- The findings filer: it does not set or read the label.

## 3. Acceptance criteria

- AC-1. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-1: the label is any label of `reflection_ranking`, not only `bottleneck`, and `rankIssues` reads the labels from `rankLabels(cfg)`. **The shortlist ranks the label inside the kind of work.** Given
  `rankIssues` with eligible issues, then the order is: issues with the
  `priority` label, then issues with the `stops-pipeline` label, then the
  rest; inside each of these three groups, issues of the preferred kind of
  work (spec 008 AC-14) before the other kind; inside each kind, issues that
  carry the configured bottleneck label before those that do not; then
  oldest first, then lowest number. Given two system issues, an older one
  without the label and a younger one with it, and system the preferred
  kind, then the younger one is first. Given product the preferred kind, an
  eligible product issue without the label and a system issue with it, then
  the product issue is first. Given an issue with `priority` or
  `stops-pipeline` and another with only the bottleneck label, then the
  first is ahead. A shortlist test asserts these orders and fails on `main`
  before the change.
- AC-2. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-2: `labels.bottleneck` and `reflection_bottleneck` are replaced by `reflection_ranking`, which gives each agent its own label, kinds and cap. **The label and the cap are configuration.** `Config.labels` gains
  `bottleneck: string`, read from `agents/scheduler.yaml`
  `labels.bottleneck`, default `bottleneck` when absent. `Config` gains
  `reflection_bottleneck: { agents: string[]; max_open: number }`, read from
  the block of that name, default `{ agents: ["delivery-reflection"],
  max_open: 3 }` when the block or a key is absent. Given `max_open` that is
  not an integer of 0 or more, or `agents` that is not a list of strings,
  then loading the configuration fails with a message naming the key, as it
  does for `reflection_max_issues`. `agents/scheduler.yaml` names the label
  and the block with their defaults and a comment citing this spec. A config
  test asserts the defaults, the read values and the two refusals.
- AC-3. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-3: the step runs for each agent of `reflection_ranking` with its own label, kinds and cap, and when the cap is reached it passes a stale place (an App label on an issue the plan does not name and no chain holds, where the later of the App's labelling and the agent's latest plan that named the issue is at least `hold_days` old) to the plan's item; AC-4 there ranks an earlier plan's item named with `existing_issue`. **The apply step labels the plan's bottleneck items, in order, up to
  the cap.** Given `applyReflectionResult` for an agent named in
  `reflection_bottleneck.agents`, when the plan's items have been linked
  (the item issues found or created and the existing issues commented on,
  spec 028 AC-6 and AC-7, with spec 184's items of an earlier attempt) and
  before the plan issue's body is rewritten, then the step lists the open
  issues that carry the bottleneck label, counts those not labelled
  `abandoned`, and goes through the linked items of kind `bottleneck` in
  index order. For each such item's issue:
  - given it already carries the label, then nothing is added and it is
    reported as ranked ahead;
  - given it is not open, or is labelled `abandoned`, then it is not
    labelled, with the reason `not open` or `abandoned`;
  - given the count has reached `max_open`, then it is not labelled, with
    the reason `cap of <max_open> reached`;
  - given AC-4 holds for it, then it is not labelled, with the reason
    `label removed by hand`;
  - otherwise the label is added with `addLabels`, the count rises by one,
    and it is reported as ranked ahead.

  An issue two items point at is handled once. An item of another kind, and
  an item that was deferred (spec 028 AC-7), is never labelled. Given an
  agent not named in `reflection_bottleneck.agents`, or `max_open` of 0,
  then the step lists nothing and labels nothing. Given a plan with five
  items of kind `bottleneck` (three new, two pointing at open existing
  issues) and no open issue carrying the label, then the first three in
  index order carry the label afterwards and the other two do not. Given the
  same plan while two open issues, neither of them an item of the plan,
  already carry the label, then only the first item is labelled; given one
  of those two is also labelled `abandoned`, then the first two are. Given
  the apply step is run again with the same plan key after it failed part
  way (spec 028 AC-6's retry), then no issue is labelled that the first run
  would not have labelled and the same three carry the label. Given a
  GitHub call of this step fails, then the apply fails as it does when a
  comment fails, and the retry completes it. Reflection tests assert each
  of these.
- AC-4. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-5: this holds for each agent's label, and a label added by another account is never removed by the App. **A label the maintainer removed stays removed.** Given an item's
  issue that is open, does not carry the label, and whose label events
  (`labelEvents`) hold an `unlabeled` event for the bottleneck label by an
  account other than the App, then the apply step does not add the label.
  The label events are read only for an issue the step would otherwise
  label, and never for an issue this attempt created. A reflection test
  asserts the label is not re-added, and that it is added to an issue whose
  only `unlabeled` event for it is the App's.
- AC-5. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-6: the lines of the agent's configured kinds are marked, a line lists the places passed on, and the log entry is `reflection-ranking` with `label` and `released`. **The plan issue and the log say what was ranked ahead.** Given an
  agent named in `reflection_bottleneck.agents` with `max_open` above 0,
  then in the plan issue's `## Items` list the line of an item of kind
  `bottleneck` gains `, ranked ahead` inside its parentheses when its issue
  carries the label after AC-3, and `, not ranked ahead: <reason>` with
  AC-3's reason when it does not; lines of other kinds, and every line of
  another agent's plan, are unchanged. The step writes one log entry through
  the apply's `log`, `{ kind: "reflection-bottleneck", agent, plan_key,
  labelled: [<issue>...], kept: [<issue>...], skipped: [{ issue, reason }] }`,
  where `labelled` are the issues it added the label to in this run and
  `kept` those that already carried it; no entry when the plan has no item
  of kind `bottleneck`. A reflection test asserts the rendered lines and the
  entry.
- AC-6. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-7: the payload also carries `ranked_by`, and `bottleneck` is true when the issue carries any reflection's ranking label. **The wait is measurable.** Given the `issue.eligible` event of spec
  026 AC-2, then its payload gains `bottleneck: boolean`, true when the
  issue carries the configured label at the time the event is recorded.
  `schemas/scheduler/event.json` lists the property in that payload without
  adding it to `required`, so events recorded before this spec stay valid.
  The loop test that asserts the payload (`loop-1.test.ts`, "records
  issue.eligible") asserts the field for an issue with and without the
  label.
- AC-7. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-8: the apply may also call `removeLabel`, and both label calls carry only the applying agent's own label. **The apply's GitHub operations grow by two reads and one write.**
  Given spec 028 AC-8's list of the GitHub operations `reflection/apply.ts`
  may call, then it also holds `listOpenIssuesByLabel`, `labelEvents` and
  `addLabels`, and `addLabels` is called only with the configured bottleneck
  label, only by AC-3's step. `ApplyGitHub` names them, and the test of spec
  028 AC-8 ("calls only the GitHub operations of AC-8 and writes only under
  the state directory") allows exactly the extended list and asserts that
  every `addLabels` call carries only that label. The step still acts at
  level 1 (design section 6.2): a label is removed by hand in one step and
  changes no repository content.
- AC-8. Amended by [240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md) AC-9: the delivery prompt also says that pointing an item at an earlier issue keeps its place and restarts its hold, and the charter and meta prompts gain the same statements. **The delivery reflection is told what the kind now does.**
  `agents/standing/delivery-reflection.md` gains, beside its description of
  `kind`, the statement that the first items of kind `bottleneck` in the
  plan's order, new or pointing at an existing issue, are ranked ahead of
  older issues of the same kind of work, that only a few open issues hold
  that place at a time, and that the agent therefore uses the kind only for
  a change that removes a measured delay or cost of delivery and puts the
  items that remove the most first. The text names no number (the cap is
  configuration). A test reads the file and asserts it contains `ranked
  ahead`. The charter and meta reflections' prompts are unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/shortlist/rank.ts`: `rankIssues` gains the label in
  its comparison (AC-1). Its signature is unchanged: the label is read from
  the `labels` argument.
- `tools/scheduler/src/config.ts` and `agents/scheduler.yaml`:
  `labels.bottleneck` and `reflection_bottleneck` (AC-2).
- `tools/scheduler/src/reflection/apply.ts`: `ApplyGitHub` gains
  `listOpenIssuesByLabel`, `labelEvents` and `addLabels`; `ApplyDeps` gains
  `bottleneck: { label: string; maxOpen: number } | null`, null when the
  agent is not listed or `max_open` is 0; the labelling step and the
  rendering of AC-5 (AC-3 to AC-5, AC-7).
- `tools/scheduler/src/standing/run.ts`: passes `bottleneck` to
  `applyReflectionResult` from the configuration and the definition's name.
- `tools/scheduler/src/github/client.ts`: `listOpenIssuesByLabel`,
  `labelEvents` and `addLabels` exist and need no change; named here in case
  a type needs widening. `addLabels` posts to the REST endpoint that creates
  a label the repository does not have yet, so no label is created by hand.
- `tools/scheduler/src/service/loop.ts`: `#recordEligible` writes
  `bottleneck` (AC-6). `tools/scheduler/src/types.ts` and
  `tools/scheduler/src/events/` as the payload's type needs.
- `schemas/scheduler/event.json`: the `issue.eligible` payload's
  `bottleneck` property (AC-6).
- `agents/standing/delivery-reflection.md`: the statement of AC-8.
- `tools/scheduler/test/`: the tests of section 5, in `shortlist.test.ts`,
  `config.test.ts`, `reflection.test.ts` and `loop-1.test.ts`, with the
  fixtures and helpers they need.
- Marks, written by this spec's PR: spec 008 AC-14, spec 028 AC-8, spec 026
  AC-2.

No new file, schema or event kind. Nothing under `docs/` changes in the
implementation PR.

## 5. Verification

`pnpm test` from the repository root, with:

- a shortlist test of AC-1's four orders, failing on `main` before the
  change;
- a config test of AC-2's defaults, read values and refusals;
- reflection tests of AC-3 (the first three of five labelled; open labelled
  issues counted; an `abandoned` one not counted; a closed and an
  `abandoned` item issue skipped with their reasons; an issue two items
  point at handled once; an unlisted agent and `max_open` 0 label nothing; a
  retry labels nothing more), of AC-4 (a label removed by another account is
  not re-added, one removed by the App is), of AC-5 (the item lines and the
  log entry) and of AC-7 (the extended operation list, and `addLabels` only
  with the bottleneck label);
- the loop test of AC-6;
- the prompt test of AC-8.

After the build is live, the next delivery plan's issue shows `ranked
ahead` on its first bottleneck items, and the `issue.eligible` and
`issue.claimed` events of those issues give their wait, which issue #495
expects to fall under two days.

## 6. Open decisions

None.
