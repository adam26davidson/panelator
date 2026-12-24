# 240. Every reflection ranks its plan items ahead of age, each with its own label and cap

Status: written 2026-12-13 for issue #1041. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks units of four landed specs. Of
[028-reflection-agents](../028-reflection-agents/spec.md): AC-8 (by AC-8).
Of [026-event-store](../026-event-store/spec.md): AC-2 (by AC-7). Of
[008-agent-registry](../008-agent-registry/spec.md): AC-14 (by AC-1). Of
[223-bottleneck-items-rank-ahead-of-age](../223-bottleneck-items-rank-ahead-of-age/spec.md):
section 1 (by section 1), section 2 (by AC-3), AC-1 (by AC-1), AC-2 (by
AC-2), AC-3 (by AC-3 and AC-4), AC-4 (by AC-5), AC-5 (by AC-6), AC-6 (by
AC-7), AC-7 (by AC-8) and AC-8 (by AC-9). Spec 223 is built (issue #495 is
closed, and `rankIssues`, `rankBottlenecks` and the `issue.eligible` field
are on `main`), so the marks are plain and this spec's build carries out the
amendments.
Not a correction of a landed spec (spec 200): ranking the charter and meta
reflections' items, a cap for each agent and giving up a place are behaviour
that no landed criterion describes.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Each reflection must
produce an actionable plan, together with a mechanism by which that plan is
implemented"; "so that no human action is needed for any activity other than
high-level product direction or design decisions");
[delivery-system design](../../docs/delivery-system-design.md) section 6.1
(the reflections produce plans whose items are issues), section 6.2 (a
reflection acts only at level 1) and section 10 ("Small work skips layers":
a tooling spec hangs directly off a top design);
[design-tree](../../docs/design-tree.md) R8.Q6 ("priority label wins, else
2:1 feature to debt, ratio measured": unchanged, section 1 says how);
[223-bottleneck-items-rank-ahead-of-age](../223-bottleneck-items-rank-ahead-of-age/spec.md)
(the label, its place in the ranking and the apply step, generalised here);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-6 and AC-7
(how a plan item becomes an issue or points at one, unchanged);
[239-delivery-reflection-runs-at-most-daily](../239-delivery-reflection-runs-at-most-daily/spec.md)
AC-5 (the delivery reflection does not point at the same issue again within
7 days, which sets the hold of AC-3);
[063-pipeline-stopping-finding-ranks-first](../063-pipeline-stopping-finding-ranks-first/spec.md)
AC-4 (the `stops-pipeline` tier, unchanged).

## 1. Goal

Every reflection's plan gets built without the maintainer. The charter and
meta reflections' items are ranked ahead of older issues of the same kind of
work, as spec 223 ranks the delivery reflection's bottleneck items. Each
reflection has its own label and its own cap, so one reflection cannot take
another's places. A plan can keep, or newly rank, an item of an earlier
plan by pointing at it with `existing_issue`. A place held by an item that
later plans no longer name passes to newer items after a week.

### What is wrong today

The charter requires each reflection to produce "an actionable plan,
together with a mechanism by which that plan is implemented". Only the
delivery reflection has such a mechanism (spec 223), and it covers only
items of kind `bottleneck`. The meta-reflection's items are `metric_change`
and `agent_change`. The charter reflection's are mostly `automate_contact`
and `charter`. All of them are filed and then wait, ordered by age, behind
about 90 older system issues. The meta-reflection's 2026-12-08 plan filed
#773, #774 and #775, and none had been claimed four days later. The charter
reflection's #574, #575 and #1023 to #1025 are in the same position. On
2026-12-12 the maintainer labelled #774 and #775 `priority` by hand so they
would be built. That is the maintainer doing an agent's duty.

Adding agents to `reflection_bottleneck.agents` would not fix this. Only kind
`bottleneck` is labelled. The cap `max_open: 3` is one count across all
listed agents, and #496, #859 and #1006 hold it today. Spec 223 also never
removes the label, so an item that cannot be built (blocked or waiting on a
question) keeps its place until it closes.

### The fix

1. Each reflection listed in a new configuration block,
   `reflection_ranking`, has its own label, the plan-item kinds it ranks and
   its own cap. The defaults are:
   - `delivery-reflection`: label `bottleneck`, kind `bottleneck`, cap 3,
     exactly as spec 223 has it today;
   - `meta-reflection`: label `ranked:meta`, every kind, cap 3;
   - `charter-reflection`: label `ranked:charter`, every kind, cap 3.
2. `rankIssues` gives every configured label the place spec 223 gave
   `bottleneck`: inside the kind of work, after `system_work_share`, before
   oldest first.
3. The apply step labels the agent's plan items in the plan's order up to the
   agent's cap, as spec 223 does, with one addition. When the cap is reached
   and the plan has an eligible item that does not yet carry the label, the
   step removes the agent's label from an issue that meets all of these
   conditions:
   - this plan does not name it;
   - the later of the App's labelling and the agent's latest plan that named it
     is at least `hold_days` (default 7) days ago;
   - it is not claimed.
   That place then goes to the plan's item.
4. `issue.eligible` records which reflections' labels an issue carries.
5. The charter and meta reflections' prompts say what the ranking does, and
   the delivery reflection's prompt gains how an earlier item is ranked and kept, and when a place passes on.

*(agent's call)* **One label per agent, not one shared label.** A cap for
each agent needs to know which agent ranked which issue. A label per agent
records that on the issue itself. It needs no state file, a retry stays safe,
and the maintainer can see and override each agent's places separately
(AC-5). The delivery reflection keeps the label `bottleneck`, so the issues
that carry it today stay counted against its cap. The two new labels follow
the existing `reflection:<agent>` naming of plan issues.

*(agent's call)* **The charter and meta reflections rank every kind.** The
issue asks for at least `metric_change`, `agent_change`, `automate_contact`
and `charter`. Both prompts allow all six kinds, and each reflection's whole
plan is the plan the charter says must be implemented. The kind does not mark
the items that matter. The plan's order does, together with the cap. The
delivery reflection keeps only `bottleneck`, because spec 223 and its prompt
make that kind its signal. An item whose text touches `docs/charter.md` is
ranked like any other: its chain reaches the maintainer sooner, and the
maintainer is the only way such an item is built.

*(agent's call)* **Three places each.** A plan of either reflection has
filed three to five items. Three places is the share spec 223 chose for the
delivery reflection. With three agents that makes at most nine labelled
issues out of about 90 system issues, so the label still means something.
The pipeline finishes three to four issues a day, so nine places clear in
two to three days. A cap is chain configuration, not a parameter, so that a
reflection cannot raise its own cap (as spec 223 reasons).

*(agent's call)* **The ranking stays inside the kind of work.** All labels
share one tier: after `priority`, `stops-pipeline` and the preferred kind of
work, before oldest first. This is spec 223's reasoning unchanged. R8.Q6's
ratio is the maintainer's, and the labels replace only "oldest first",
which is an agent's detail. Product work cannot be starved, however many
agents rank items.

*(agent's call)* **A place passes on only when needed, and only after a
week of not being named.** Spec 223 never removes the label. With a cap per
agent, an item that cannot be built would then hold one of its agent's three
places for ever. An alternative is to make each plan authoritative and remove
the label from every item the plan does not name. That would make a
reflection that skips an item for a run take its label off before the item is
built. The rule chosen here avoids both failures:
- the step removes a label only when the plan has an eligible item waiting
  for a place;
- it removes it only from an issue the plan does not name;
- it removes it only when the hold has run out: the later of the App's last
  `labeled` event and the agent's latest plan that named the issue is at
  least `hold_days` old;
- it never removes it from a claimed issue (`in-progress`), whose chain is
  building it;
- it never removes a label the maintainer added.

*(agent's call)* **Naming an issue keeps its place.** Pointing at an issue
with `existing_issue` protects it in that plan and restarts its hold. The
record is the agent's `reflection.plan` events (spec 239 AC-4 reads the same
events for `pointed_by`), so no new store is needed. The delivery reflection
may point at the same issue again every 7 days (spec 239 AC-5), which is the
default `hold_days`, so an item it keeps pointing at keeps its place, and one
it stops pointing at passes it on a week after the last plan that named it.

Removing a label is a level 1 action (design section 6.2), and the
maintainer can undo it in one step.

### Other standing agents

The issue asks whether another standing agent (`agents/standing/*.md`) has a
duty within the charter that today gets done only when the maintainer acts.
None does, so this spec files no follow-up:
- **findings-filer.** Its duty is to investigate findings and file them as
  issues ("report them in such a way that they can be autonomously
  resolved"). It does this alone. Its issues enter the shortlist like any
  other, and a finding whose recurrence stops the pipeline ranks first (spec
  063).
- **action-audit.** It returns findings, which reach the backlog through the
  filer as above. Moving an action kind to level 2 is a reviewed PR that the
  pipeline builds.
- **infra-health.** It acts directly at level 1 (re-running a failed `main`
  workflow, among others) and files findings for the rest. Nothing waits on
  the maintainer except what design section 3 reserves for the maintainer.
- **credential-check.** It renews by command every credential that can be
  renewed that way. A credential that only a person can renew is a
  credential matter, reserved to the maintainer by the charter ("the system
  must proactively contact the maintainer") and by design section 3 item 3.
  The agent's duty is that contact, and it makes it.

Only a reflection has a duty, implementing its plan, that waits behind the
backlog's age. This spec covers all three reflections.

## 2. Out of scope

- The order of `priority` and `stops-pipeline`, the work share and its
  parameter, eligibility and the slot grant: unchanged.
- Labelling the items of earlier plans when this spec lands. #773, #574,
  #575 and #1023 to #1025 are ranked when the next plan of their reflection
  points at them with `existing_issue` (AC-9 tells both prompts to). The
  maintainer can also label them by hand.
- Order among labelled issues: inside the tier it is still oldest first. The
  plan's order decides which items get a place, not the order among those
  that have one.
- Preemption. A running chain keeps its slot.
- The findings filer, and every standing agent that is not a reflection.
- The `plan_items_built_share` metric (spec 238). It already counts each
  reflection's plan items.
- The comment that an `existing_issue` item posts (spec 028 AC-6), and spec
  239's 7-day rule for the delivery reflection: unchanged.

## 3. Acceptance criteria

- AC-1. **The shortlist ranks every reflection's label inside the kind of
  work.** `rankIssues(issues, labels, recent, share, work)` takes, as
  `labels`, a `RankLabels` value: `{ priority: string; stops_pipeline:
  string; ranked: string[] }`. `rankLabels(cfg)`
  (`tools/scheduler/src/shortlist/rank.ts`) builds it from `cfg.labels` and
  every agent's label in `cfg.reflection_ranking.agents`. The order is spec
  223 AC-1's, with "carries the configured bottleneck label" read as
  "carries any label in `ranked`". All three tests below are shortlist tests.
  The first fails on `main` before the change. The other two keep the tier
  where spec 223 put it:
  - Given system the preferred kind, an older system issue without a label
    and a younger one labelled `ranked:meta`, then the younger one is first.
  - Given product the preferred kind, an eligible product issue without a
    label and a system issue labelled `ranked:charter`, then the product
    issue is first.
  - Given two system issues, one labelled `bottleneck` and a younger one
    labelled `ranked:meta`, then the older one is first.

  The service loop passes `rankLabels(d.cfg)`.
- AC-2. **Each agent's label, kinds and cap are configuration.** `Config`
  gains `reflection_ranking: { hold_days: number; agents: Record<string, {
  label: string; kinds: string[]; max_open: number }> }`, read from the
  `agents/scheduler.yaml` block of that name.
  - Defaults. When the block is absent, `hold_days` is 7 and `agents` holds
    the three entries of section 1 item 1. "Every kind" is the six kinds of
    `schemas/scheduler/reflection-result.json`: `bottleneck`, `charter`,
    `automate_contact`, `metric_change`, `agent_change` and `other`. When the
    block is present, an absent `hold_days` is 7, an absent `agents` is the
    three default entries, and an entry's absent `max_open` is 3.
  - Refusals. Loading fails with a message that names the key in each of
    these cases:
    - `hold_days` or a `max_open` is not an integer of 0 or more;
    - an entry has no `label`, or its `label` is not a non-empty string;
    - `kinds` is not a non-empty list of those six kinds;
    - two entries share a label;
    - a label equals `labels.priority` or `labels.stops_pipeline`;
    - the file still has `reflection_bottleneck` or `labels.bottleneck`
      (the message says `reflection_ranking` replaces it).
  - `Config.labels.bottleneck` and `Config.reflection_bottleneck` are
    removed. `agents/scheduler.yaml` replaces both with the
    `reflection_ranking` block, which writes out the three default entries
    and `hold_days: 7` and has a comment citing this spec.
  - A config test asserts the defaults, the values read, an entry without
    `max_open`, and each refusal.
- AC-3. Amended by [414-retried-apply-keeps-places-passed-on](../414-retried-apply-keeps-places-passed-on/spec.md) AC-1: each release is also recorded in the plan file, after the label is removed and before the item is labelled. **The apply step ranks the agent's items in plan order, up to its
  cap, and passes on stale places.**
  - When the step runs. `applyReflectionResult` runs this step for an agent
    with an entry in `reflection_ranking.agents` whose `max_open` is above 0.
    It runs where spec 223 AC-3's step runs: after the items are linked
    (spec 028 AC-6 and AC-7, with spec 184's items of an earlier attempt) and
    before the plan issue's body is rewritten. The step's items are the
    linked items whose kind is in the entry's `kinds`, in index order. An
    issue that two items point at is handled once. A deferred item is never
    labelled.
  - Setup. Let `L` be the entry's label. The step lists the open issues that
    carry `L`, and counts those not labelled `abandoned` (`count`).
  - The walk. It then goes through the items in index order. For each item's
    issue:
    - Given it carries `L`, then nothing changes and it is reported as
      ranked ahead (`kept`).
    - Given it is not open, or is labelled `abandoned`, then it is not
      labelled, with the reason `not open` or `abandoned`.
    - Given AC-5's removal by hand holds for it, then it is not labelled,
      with the reason `label removed by hand`.
    - Given `count` is below `max_open`, then `L` is added with `addLabels`,
      `count` rises by one, and the issue is reported as ranked ahead
      (`labelled`).
    - Given `count` has reached `max_open` and a releasable issue exists,
      then the step takes the place:
      - it removes `L` from the releasable issue whose hold started
        earliest (the later of its two dates above; lowest number on a tie)
        with `removeLabel`;
      - it adds `L` to the item's issue;
      - `count` is unchanged;
      - the item is reported as ranked ahead, and the released issue is
        reported as `released`, with the item's issue as `for`.

      A releasable issue meets all of these conditions:
      - it is open and carries `L`;
      - it is not labelled `abandoned` or `in-progress`;
      - this plan names no item for it, whatever the item's kind;
      - its label events (`labelEvents`) show that the last `labeled` event
        for `L` is by the App;
      - the later of that event and the latest `reflection.plan` event of
        the same agent that has an item whose `existing_issue` is the issue
        (read from the events index) is at least `hold_days` days before
        the apply's `now`.
    - Otherwise it is not labelled, with the reason `cap of <max_open>
      reached`.
  - Reading label events. Label events are read only for an issue the step
    would otherwise label (AC-5), and, when a place is needed, for the open
    issues carrying `L` that the plan does not name. They are never read for
    an issue this attempt created.
  - When the step does nothing. Given an agent without an entry, or with
    `max_open` of 0, then the step lists, labels and removes nothing. Given
    a plan with no item of the entry's kinds, then it removes nothing.
  - Reflection tests assert each case below, with `max_open` 3 and
    `hold_days` 7:
    - (a) A meta-reflection plan of a `metric_change`, an `agent_change` and
      two `other` items, with no open issue carrying `ranked:meta`, labels
      the first three in index order and not the fourth.
    - (b) A charter-reflection plan's `automate_contact` and `charter` items
      get `ranked:charter`, and the delivery reflection's `bottleneck` count
      does not limit them: three open issues carry `bottleneck` and none
      carries `ranked:charter`.
    - (c) A delivery-reflection plan labels only its `bottleneck` items, as
      spec 223 AC-3's tests assert.
    - (d) With three open issues that carry `ranked:meta`, a plan whose two
      items are new:
      - the plan names none of the three, and the App labelled them 8, 9 and
        10 days before `now`: then the 10- and 9-day ones are released and
        both new items are labelled;
      - the same three, but an earlier plan of the agent named the 10-day
        one 2 days before `now`: then it is not released, and the 9- and
        8-day ones are, so both new items are labelled;
      - one of them is labelled `in-progress`, another's last `labeled`
        event is by the maintainer, and the third was labelled 3 days
        before: then none is released and both items are skipped with `cap
        of 3 reached`;
      - the plan points at one of the three with `existing_issue`: then that
        one is kept and not released.
    - (e) Given the apply step is run again with the same plan key after it
      failed part way (spec 028 AC-6's retry), then no further issue is
      labelled or released, and the same issues carry `L`.
    - (f) Given a GitHub call of this step fails, then the apply fails as it
      does when a comment fails, and the retry completes it.
- AC-4. **An earlier plan's item is ranked by pointing at it.** Given a plan
  item with `existing_issue` naming an open issue that an earlier plan of
  the same agent filed, and whose kind is in the entry's `kinds`, then AC-3
  handles it like a new item:
  - it is labelled when a place is free, or when a stale place can be taken;
  - it is kept when it already carries `L`;
  - it is never released while a plan names it.

  A reflection test asserts that a meta-reflection plan whose only item
  points at an open issue filed by an earlier meta plan, with no
  `ranked:meta` carried, labels that issue.
- AC-5. **The maintainer overrides either way, for each label.**
  - Removal by hand. Spec 223 AC-4 applies to each agent's label `L`, not
    only to `bottleneck`: an issue whose label events hold an `unlabeled`
    event for `L` by an account other than the App is not labelled again.
  - Addition by hand. An issue whose last `labeled` event for `L` is by an
    account other than the App is never released. It counts against the cap
    while it is open and not `abandoned`, as every carrier of `L` does.
  - The maintainer's `priority` label still ranks first.
  - Reflection tests assert three things. A `ranked:charter` that another
    account removed is not added again. One that only the App removed is
    added again. One that another account added is not released (AC-3 case
    (d)).
- AC-6. Amended by [414-retried-apply-keeps-places-passed-on](../414-retried-apply-keeps-places-passed-on/spec.md) AC-2: the line also lists the places that an earlier attempt of the same plan key passed on, read from the plan file. **The plan issue and the log say what was ranked.**
  - Item lines. For an agent with an entry and `max_open` above 0, an
    `## Items` line whose kind is in the entry's `kinds` gains `, ranked
    ahead` inside its parentheses when its issue carries `L` after AC-3.
    Otherwise it gains `, not ranked ahead: <reason>` with AC-3's reason.
    Every other line is unchanged, as is every line of an agent without an
    entry.
  - Released issues. When AC-3 released an issue, the list is followed by
    the line `Places passed on: #<released> to #<item>` (comma-separated,
    one pair per release).
  - Log entry. The step writes one log entry through the apply's `log`:
    `{ kind: "reflection-ranking", agent, plan_key, label, labelled:
    [<issue>...], kept: [<issue>...], released: [{ issue, for }], skipped:
    [{ issue, reason }] }`. It replaces spec 223's `reflection-bottleneck`
    entry. There is no entry when the plan has no item of the entry's kinds.
  - A reflection test asserts the rendered lines, the released line and the
    entry.
- AC-7. **`issue.eligible` records which reflections ranked the issue.**
  - Payload. The payload of spec 026 AC-2 gains `ranked_by: string[]`, the
    names of the agents whose `reflection_ranking` label the issue carries
    at the time the event is recorded, in the configuration's order. Its
    `bottleneck: boolean` (spec 223 AC-6) is true when `ranked_by` is
    non-empty. Every event recorded before this spec was recorded while only
    `bottleneck` existed, so the field keeps its meaning for them.
  - Schema. `schemas/scheduler/event.json` lists `ranked_by` (an array of
    strings) in that payload without adding it to `required`.
  - Test. The loop test that asserts the payload (`loop-1.test.ts`, "records
    issue.eligible") asserts both fields for an issue labelled `ranked:meta`
    and for one without a label.
- AC-8. **The apply's GitHub operations grow by one write.** The list of
  operations `reflection/apply.ts` may call (spec 028 AC-8, as amended by
  spec 223 AC-7) also holds `removeLabel`. `addLabels` and `removeLabel`
  are called only with the agent's own label `L`, and only by AC-3's step.
  - `ApplyGitHub` names `removeLabel`.
  - The test of spec 028 AC-8 ("calls only the GitHub operations of AC-8 and
    writes only under the state directory") allows exactly the extended
    list. It asserts that every `addLabels` and `removeLabel` call carries
    only the applying agent's label.
- AC-9. **Each reflection is told how its items are ranked.**
  - Charter and meta reflections. `agents/standing/meta-reflection.md` and
    `agents/standing/charter-reflection.md` gain, beside the description of
    `kind`, statements of these points:
    - the first items of the plan, in the plan's order, new or pointing at
      an existing issue, are ranked ahead of older issues of the same kind
      of work;
    - only a few of the agent's open items hold that place at a time, so it
      puts first the items that matter most;
    - an item of an earlier plan that is still open is ranked, or kept in
      its place with its hold restarted, when the plan points at it with
      `existing_issue`;
    - one that later plans do not name gives its place to newer items a
      week after the last plan that named it, so the agent checks `previous_plans` for its own unbuilt
      items.
  - Delivery reflection. `agents/standing/delivery-reflection.md` keeps
    spec 223 AC-8's statement and gains the last two points.
  - None of these texts names a number: the caps and the hold are
    configuration.
  - A test reads the three files and asserts:
    - each contains `ranked ahead` and `existing_issue`;
    - no digit appears in the added statements;
    - the meta-reflection's text still says "Take no direct actions".

## 4. Interfaces and files

- `tools/scheduler/src/shortlist/rank.ts`: `RankLabels`, `rankLabels`, and
  `rankIssues` reading `labels.ranked` (AC-1).
- `tools/scheduler/src/service/loop.ts`: passes `rankLabels(d.cfg)` to
  `rankIssues`. `#recordEligible` writes `ranked_by` and `bottleneck` from
  the configured labels (AC-1, AC-7).
- `tools/scheduler/src/config.ts`: `reflection_ranking` with its defaults
  and refusals. `labels.bottleneck` and `reflection_bottleneck` are removed
  (AC-2).
- `agents/scheduler.yaml`: the `reflection_ranking` block replaces
  `reflection_bottleneck` and `labels.bottleneck` (AC-2).
- `tools/scheduler/src/reflection/apply.ts`:
  - `ApplyGitHub` gains `removeLabel`.
  - `ApplyDeps.bottleneck` becomes `ranking: { label: string; kinds:
    string[]; maxOpen: number; holdDays: number } | null`, built by
    `rankingOf(cfg, agent)`, which replaces `bottleneckOf`.
  - The step of AC-3 to AC-5 replaces `rankBottlenecks`, with the rendering
    and the log entry of AC-6 and the operations of AC-8.
- `tools/scheduler/src/standing/run.ts`: passes `ranking: rankingOf(d.cfg,
  def.name)` to `applyReflectionResult`.
- `tools/scheduler/src/github/client.ts`: `listOpenIssuesByLabel`,
  `labelEvents`, `addLabels` and `removeLabel` exist and need no change.
  They are named here in case a type needs widening. `addLabels` creates a
  label the repository does not have yet, so `ranked:meta` and
  `ranked:charter` need no manual setup.
- `tools/scheduler/src/types.ts` and `tools/scheduler/src/events/`: as the
  `issue.eligible` payload's type needs (AC-7).
- `schemas/scheduler/event.json`: the `ranked_by` property (AC-7).
- `agents/standing/meta-reflection.md`,
  `agents/standing/charter-reflection.md` and
  `agents/standing/delivery-reflection.md`: the statements of AC-9.
- `tools/scheduler/test/`: the tests of section 5, with the fixtures and
  helpers they need. They live in `shortlist.test.ts`, `config.test.ts`,
  `reflection.test.ts` and `loop-1.test.ts`. The existing spec 223 tests
  that read `labels.bottleneck`, `reflection_bottleneck`, `bottleneckOf` or
  the `reflection-bottleneck` log entry are rewritten to the new names.
- Marks, written by this spec's PR, on
  [028-reflection-agents](../028-reflection-agents/spec.md) AC-8,
  [026-event-store](../026-event-store/spec.md) AC-2,
  [008-agent-registry](../008-agent-registry/spec.md) AC-14 and
  [223-bottleneck-items-rank-ahead-of-age](../223-bottleneck-items-rank-ahead-of-age/spec.md):
  section 1, section 2 and AC-1 to AC-8.

No new event kind and no new file outside the tests. Nothing under `docs/`
changes in the implementation PR.

## 5. Verification

Run `pnpm test` from the repository root. It must include these tests:
- shortlist tests of AC-1's three orders, the first failing on `main`
  before the change;
- a config test of AC-2's defaults, read values and refusals;
- reflection tests of:
  - AC-3 cases (a) to (f);
  - AC-4: an earlier plan's item is ranked by pointing at it;
  - AC-5: removal by hand is respected, and an addition by hand is never
    released;
  - AC-6: the item lines, the released line and the log entry;
  - AC-8: the extended operation list, and labels only the agent's own;
- the loop test of AC-7;
- the prompt test of AC-9.

After the build is live, check these:
- the next meta-reflection plan issue shows `ranked ahead` on its first
  items;
- the `issue.eligible` events of those issues carry `ranked_by:
  ["meta-reflection"]`;
- their `issue.claimed` events follow within days, without a `priority`
  label set by hand;
- spec 238's `plan_items_built_share` rises for the charter and meta
  reflections.

## 6. Open decisions

None.
