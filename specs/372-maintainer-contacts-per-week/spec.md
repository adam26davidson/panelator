# 372. Maintainer contacts per week

Status: written for issue #1494. Adds an autonomy metric beside the question metric;
amends [028-reflection-agents](../028-reflection-agents/spec.md) AC-2 and AC-5 and
[371-chain-starts-at-the-claim-that-merged](../371-chain-starts-at-the-claim-that-merged/spec.md)
AC-1 (the registry total only). Both earlier specs are built.
Class: tooling. Domain: backend.
Parent: docs/designs/metrics-reflection.md
Derives from: [metrics and reflection design](../../docs/designs/metrics-reflection.md)
sections 1–3; [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (charter reflection), 6.2 and 7 (raw events, derived metrics and
reflection choosing metrics); [design-tree](../../docs/design-tree.md) R7.Q2.
Builds on [027-metrics](../027-metrics/spec.md) AC-1, AC-4, AC-5 and AC-6.

## 1. Goal

Measure the recorded contacts that reached a maintainer-facing channel, not
only the questions that paused an issue. The issue reports 39 and 32
`maintainer.contact` events in the weeks of 2026-12-07 and 2026-12-14, against
5 and 4 questions. These are reported raw counts, not newly measured filtered
values. A notification, reminder or capability request also costs attention.
Weekly counts by label let charter reflection judge its `automate_contact`
items from data instead of hand-counting contacts in each plan.

This is an additional metric, not a replacement: questions and total contacts
answer different questions about autonomy.

## 2. Out of scope

- Changing, retiring or replacing `questions_per_week`, its query, or any
  other existing metric definition.
- Changing notification delivery, suppression, retry, deduplication, question
  recording, or the contact producers. In particular, fixing the log-only
  records described in issue #1355 is separate work. This metric is correct
  with those records still present, or with that issue built first.
- Changing charter reflection's existing period-wide `maintainer_contacts`
  groups, their examples or their recurrence threshold. They remain the raw
  period view; the new weekly view explicitly has a non-log filter.
- New event kinds or fields, rewriting history, new parameters, and changes
  to the charter, maintainer-contact authority or security-review routing.
- Console source or screen changes. The existing generic metrics report and
  History rendering consume the new active definition without a new UI design.

## 3. Acceptance criteria

All bounds are UTC and half-open: `at >= :from AND at < :to`. A week is
labelled with its Monday, as in the other definitions. A **counted contact**
is one event whose envelope `kind` is `maintainer.contact` and whose payload
`channel` is not exactly `log`. Do not additionally filter by payload `kind`,
label, issue, request outcome or presence of a question comment id. Counts
measure recorded non-log contact events, not unique issues, questions or
people, and do not certify delivery beyond what the recorder reports.

- AC-1. **The additional definition ships.** Given the repository's metric
  definitions, when the registry loads, then
  `agents/metrics/maintainer_contacts_per_week.yaml` loads with
  `name: maintainer_contacts_per_week`, `goal: autonomy`, `unit: contacts`,
  `direction: lower`, and `introduced` equal to the UTC implementation date.
  It has no `replaces` or `retired`. Its description names weekly non-log
  maintainer contacts and its rationale of at least 200 characters explains
  the attention cost, the distinction from questions, the log exclusion and
  how it evaluates contact automation. Both this metric and
  `questions_per_week` are active. All existing definition files are unchanged.
  The sorted registry-name assertion gains this name, its title describes
  twenty-six definitions, and the two report-size assertions in the metrics
  tests become 26. The count of merge-reading definitions stays 20.

- AC-2. **Count every recorded non-log contact once.** Given contact events
  across the six currently valid payload kinds (`notification`, `question`,
  `reminder`, `credential`, `funds`, `first_contact`), when the metric query
  runs, then it returns one row per week containing counted contacts, with
  `value` and `n` both the number of counted events. Telegram and issue
  channels count alike. Notifications with no issue count; repeated labels
  count once per event; a request's recorded answer (label `answer`) counts
  as well as its request. No extra inference about inbound versus outbound
  records is made. Log-only events of any kind do not count. Other envelope
  kinds, including `question` events with payload event `sent`, do not count
  again. The query in section 5 defines the predicate and bucket expression.
  Given a week with only log contacts, or no contacts, when the ordinary
  report fills weekly buckets, then it retains spec 027's gap convention:
  `value: null, n: 0`, not a fabricated measured zero.

- AC-3. Amended by [475-log-only-notices-are-not-contacts](../475-log-only-notices-are-not-contacts/spec.md) AC-4: the period-wide `maintainer_contacts` groups leave out the log records too, and only `events_summary` still counts them. **Charter reflection receives weekly label counts.** Given a charter
  reflection input, when it is built, then it additionally carries
  `maintainer_contacts_by_week`, an array in ascending bucket order. Its
  bounds and bucket labels are exactly those of that input's `metrics`
  report (the reflection period plus the previous 12 weeks), not just its
  `period` or the new metric's introduction date. Each entry is
  `{ bucket, count, by_label: [{ label, count }] }`. The outer `count` is the
  number of counted contacts in that bucket; each inner count groups those
  same events by their exact payload label, across kinds and channels.
  Inner counts are positive integers and labels are unique and sorted in
  ascending code-point order. Their sum equals the outer count, which equals
  the new metric bucket's `n` and its `value` when non-null. An empty bucket
  has `count: 0, by_label: []`; this means no qualifying records, not proof
  that the maintainer received nothing. No weekly label group is truncated.
  The existing raw `events_summary` and period-wide `maintainer_contacts`
  remain unchanged, so their counts can include log records and need not
  equal this filtered view. Delivery and meta inputs gain the metric through
  the normal report but need not gain this charter-only field.

  Given the input schema, when a charter input lacks the new field, or the
  field contains malformed entries (including a negative/fractional count,
  a missing label or non-array `by_label`), then validation fails. A complete
  input validates. The schema describes both levels of counts and rejects
  unknown properties in the new entry objects.

- AC-4. **Existing history appears on the next input.** Given contacts in
  the week of 2026-10-26 and a reflection at 2026-12-22 whose normal metrics
  range includes that week, when the input is built after this definition
  is added, then its metrics include those historical contacts even though
  they predate `introduced`. The charter's weekly label counts include them
  too. Each reflection's normal `metrics.snapshot` includes the new metric;
  the existing CLI report and full-history command load it without special
  registration. Deleting and rebuilding the derived index does not change
  its results. No special 2026-10-26 cutoff is added to the query: an earlier
  requested range may include earlier contacts.

- AC-5. Amended by [475-log-only-notices-are-not-contacts](../475-log-only-notices-are-not-contacts/spec.md) AC-5: the prompt says the period groups leave out the log records like the metric and the weekly view, and no longer explains a difference from raw period groups. **The charter prompt uses the metric as evidence.** Given the charter
  agent definition, when its prompt is rendered, then it asks the reflection
  to cite `maintainer_contacts_per_week` in the autonomy assessment and to
  use `maintainer_contacts_by_week` for weekly contact totals and label
  trends, rather than hand-counting raw summaries. When evaluating an earlier
  `automate_contact` item that has merged, it asks for the relevant label's
  before/after buckets, or the total when no single label applies, and the
  item/merge evidence from the input or repository. It distinguishes complete
  weeks from the current partial week, records absent evidence as a limitation,
  and does not infer a causal improvement from a partial bucket or a gap.
  It explains the log exclusion and the difference from the raw period groups.
  The existing requirement to file or defer each recurring group's automation
  item, and the question metric's separate meaning, are retained. The next
  live charter reflection is expected to cite the metric; implementation
  acceptance tests the input and instruction, not a future model's compliance
  or a guaranteed fall in contacts after any particular merge.

- AC-6. **Regression coverage holds the definitions and consumers together.**
  Given tests run by the required test check, when this implementation is
  tested, then coverage includes all six payload kinds, Telegram and issue
  channels, log-only and empty weeks, multiple kinds sharing a label,
  request answers, contacts without issues, non-contact events and exact
  range/week boundaries. A synthetic history has 39 raw contacts in the
  2026-12-07 week, 9 of them log-only, and 32 in the 2026-12-14 week, 6 of
  them log-only: the metric yields 30 and 26 respectively. The second week
  also contains four `question`/`sent` events, and the unchanged question
  metric yields 4 independently. Weekly label sums equal the filtered total.
  Reflection tests exercise the October history of AC-4, schema rejection
  cases and all three agents' metric reports/snapshots. A recorded charter
  run verifies that the rendered prompt and input carry the metric and label
  data; its scripted plan cites them and the posted plan preserves the
  citation. This checks transport and application, not model reasoning.

## 4. Interfaces and files

Implementation may add or change only these files for this work:

- `agents/metrics/maintainer_contacts_per_week.yaml`: new definition (AC-1,
  AC-2). This and the prompt below are sensitive agent content.
- `agents/standing/charter-reflection.md`: the data-driven autonomy and
  contact-automation instructions (AC-5); no trigger, action or bound change.
- `tools/scheduler/src/reflection/input.ts`: construct the charter-only weekly
  label view with the metric's bounds and predicate (AC-3, AC-4).
- `schemas/scheduler/reflection-input.json`: the new field and charter input
  validation (AC-3). The metrics report schema does not need changing.
- `tools/scheduler/test/metrics.test.ts`: update the registry name/title and
  both report counts (AC-1); add filtered counts, history, boundary, index
  rebuild and CLI coverage (AC-2, AC-4, AC-6).
- `tools/scheduler/test/fixtures/events/expected.json`: add expected buckets
  for the new metric without changing any old metric expectations (AC-1,
  AC-2). In the existing six-week fixture range, only the 2026-09-21 bucket
  is non-null: `value: 2, n: 2`; the other five are `null, 0`. Its other
  contact records are log-only. No event fixture edits are needed.
- `tools/scheduler/test/reflection.test.ts`: weekly label counts, matching
  ranges/totals, historical input, all-agent report/snapshot and schema
  assertions (AC-3, AC-4, AC-6). Existing raw-group expectations stay valid.
- `tools/scheduler/test/standing.test.ts`: prompt regression assertions
  (AC-5), keeping existing standing-agent requirements intact.
- `tools/scheduler/test/reflection-e2e.test.ts`: extend the recorded charter
  run with metric/label evidence in the input, prompt and scripted plan
  (AC-6).

Searches for the earlier spec numbers, the changed source/definition/prompt
names and the asserted registry totals found the tests listed above. Other
contact-recording, raw-group, reflection-apply and meta-overview tests need no
change: no producer or existing input field changes, and the new label field
is charter-only. Scheduler sources/tests and agents/ are sensitive; this
spec does not change the path list or the reviews that enforce it.

The four producer files cited by the issue are unchanged. Inspection confirms:
notify/recorded.ts writes the reported channel (default `log`), the contact
kind (default `notification`), and label with a gate fallback; state/questions.ts
writes channel (default `issue`), kind and label on sent/reminded contacts and
request answers. The scope-decision and firmware-promotion producers also
supply all three fields. The maintainer.contact payload schema in
schemas/scheduler/event.json requires channel, kind, label and text. Thus the
label view needs no producer change or heuristic classification of text.

## 5. Query and reasoning (agent's calls)

The definition's query is:

```sql
SELECT date(at, 'weekday 0', '-6 days') AS bucket,
       count(*) AS value, count(*) AS n
FROM events
WHERE kind = 'maintainer.contact'
  AND coalesce(json_extract(payload, '$.channel'), '') <> 'log'
  AND at >= :from AND at < :to
GROUP BY bucket
```

The defensive `coalesce` excludes only an explicit `log`, rather than
silently dropping an older record missing a channel. Current valid producers
always supply it. The weekly label aggregation uses this same selection and
bucket expression and groups by the recorded label; every current producer
and the payload schema supply the label. It does not derive groups from text.

*(agent's call)* Keep the existing metric and the existing raw contact groups.
The added metric measures recorded attention across contact kinds, while the
question metric measures sends that pause work. The new weekly diagnostic
view serves comparisons across plans; the existing groups still supply the
period's kinds, examples and recurring-item workflow. Adding a separately
named filtered view avoids silently changing that interface or taking on
issue #1355's producer/delivery work. A log-only record never contributes to
the new metric or its weekly label diagnostic, before or after that fix.

## 6. Verification

- CI's required test check runs the tests in section 4 through the repository
  test suite. Assertions cover the exact inclusion predicate, bucket/range
  boundaries, fixture expectations, registry growth, schema and consumers;
  no test needs production credentials, notification delivery or a live LLM.
- The implement stage runs the relevant changed test files while working and
  the repository-prescribed final test command, reporting its output in the
  PR description. These reports do not substitute for the assertions or the
  required check's conclusion.
- Review reads the complete implementation diff and tests: the new definition
  has no replacement or retirement, existing definitions and producers are
  unchanged, both aggregations use the same event selection and interval,
  every implementation path is listed in section 4, and the prompt calls for
  data-backed contact comparisons without claiming causal certainty. The
  generic metric consumers already surface new active definitions; no
  console source change is required.
- The live observations requested by the issue are a later charter-reflection
  check, not a gate requiring a human contact: with the same event cutoff as
  the issue's figures, the filtered December buckets cannot exceed 39 and 32,
  and their difference is precisely the log-only records. Later new events
  can change these values, so tests use AC-6's fixed synthetic cutoff instead
  of asserting those live upper bounds indefinitely. A later plan can cite
  the relevant label's next completed bucket after an automation merge; a
  fall is an outcome to assess, not something this implementation fabricates.

## 7. Open decisions

None.
