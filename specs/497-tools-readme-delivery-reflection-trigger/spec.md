# 497. The tools README gives the delivery reflection's trigger as registered: thirty merges, at most one event run in 24 hours

Status: written 2026-12-26 from the delivery-system design for issue #1531 (a
finding of the review of issue #1023). Specs derived from that design need no
maintainer approval (design section 11). Amends and supersedes no spec and
writes no mark: spec 239 asked for the trigger this spec has the README
describe, and named no README.
Class: tooling. Domain: backend *(agent's call: the work is one paragraph of
`tools/README.md` that documents the scheduler's standing agents; nothing under
`web/`, `widgets/` or `sdk/` changes and no screen does)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (standing agents, their event triggers and schedules) and section 10
("Small work skips layers": a tooling spec hangs directly off a top design);
[239-delivery-reflection-runs-at-most-daily](../239-delivery-reflection-runs-at-most-daily/spec.md)
AC-1 (`trigger.min_interval`), AC-2 (what the interval holds and what it does
not) and AC-3 (the delivery reflection's trigger);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-4 (`min_events`),
whose build wrote the README paragraph.

## 1. Goal

`tools/README.md` has a section "Reflection agents and plan issues (spec 028)".
Its first paragraph, which starts "Three standing agents in", says of
`delivery-reflection`: "(weekly, or after ten merges: `trigger.min_events: 10`)".
That was the trigger spec 028 registered. Spec 239 changed it: since its build,
line 4 of `agents/standing/delivery-reflection.md` reads
`trigger: {schedule: 7d, events: [merge], min_events: 30, min_interval: 24h}`,
and the registry test asserts that loaded trigger. Spec 239 did not name the
README, so its build left the paragraph as it was. A reader of the README now
expects a run after ten merges and does not learn that `min_interval` exists:
the key is explained nowhere in `tools/README.md`.

This spec has the paragraph say what is registered (AC-1) and explain
`min_interval` beside the existing explanation of `min_events` (AC-2), and
changes nothing else (AC-3).

## 2. Out of scope

- The delivery reflection's definition, its trigger, the registry, the wake
  rule and every test: unchanged. The README is brought in line with them, not
  the other way round.
- The title of the registry test that asserts the trigger, which still reads
  "delivery waits for ten merges" although the test asserts `min_events: 30`.
  The issue asks for documentation only; the title is recorded as a finding of
  this spec's run and is not changed here.
- The text of specs 028 and 239. Spec 028 AC-1 and AC-4 already carry spec
  239's marks.
- Every other paragraph of `tools/README.md`, including the section's heading
  and the paragraph on the standing agents near the top of the file (the
  findings filer's `standing.event_debounce` and `filer.backlog_wake`).
- A test that compares the README with the registered definition. None exists
  for this paragraph and the issue asks for none.

## 3. Acceptance criteria

"The paragraph" is the paragraph of `tools/README.md` that starts "Three
standing agents in", under the heading "Reflection agents and plan issues
(spec 028)".

- AC-1. **The paragraph gives the registered trigger.** Given `tools/README.md`
  at the implementation's head, when the paragraph is read, then the
  parenthesis after `delivery-reflection` says that the agent runs weekly, or
  after thirty merges, with at most one such event run in 24 hours, and names
  both `trigger.min_events: 30` and `trigger.min_interval: 24h`. The words
  "ten merges" and the literal `min_events: 10` are no longer in the
  paragraph, on one line or across a line break. What the paragraph says of
  `charter-reflection` (weekly) and `meta-reflection` (monthly), and of what
  each of the three agents does, is unchanged.
- AC-2. **The paragraph explains `min_interval`.** Given the same file, then
  the paragraph's sentence on `min_events` ("`min_events` is an optional
  integer (at least 1, default 1) on a trigger that has `events`: ...") is
  unchanged, and a sentence after it says of `min_interval`, in substance, all
  of this and nothing that `main` does not do:
  - it is an optional duration, between `1h` and `30d`, on a trigger that has
    `events`;
  - an agent that has run is due on events only once that long has passed
    since its last run ended, whatever started that run and however it ended;
  - a due schedule and the retry after a first failure are not held by it, and
    neither is an agent that has not run yet.

  The sentence may name spec 239. A text that meets AC-1 and AC-2, which the
  implementation may use as it is or reword:

  > Three standing agents in `agents/standing/` mirror the delivery system:
  > `delivery-reflection` (weekly, or after thirty merges, at most one such
  > event run in 24 hours: `trigger.min_events: 30`,
  > `trigger.min_interval: 24h`) looks for bottlenecks, metric trends and
  > design-tree gaps; `charter-reflection` (weekly) judges the system against
  > each charter clause and reviews every maintainer contact, filing one item
  > per recurring kind; `meta-reflection` (monthly) judges the metrics and the
  > reflections themselves. `min_events` is an optional integer (at least 1,
  > default 1) on a trigger that has `events`: the agent is due on events only
  > once that many are pending (a due schedule, or the retry after a first
  > failure, still runs it with what is pending). `min_interval` is an optional
  > duration (between `1h` and `30d`) on a trigger that has `events`: an agent
  > that has run is due on events only once that long has passed since its last
  > run ended, whatever started that run and however it ended (a due schedule,
  > or the retry after a first failure, still runs it; spec 239).

- AC-3. **Nothing else changes.** Given the implementation pull request, then
  the only file it changes is `tools/README.md`, and every changed line of
  that file lies in the paragraph. No agent definition, source file, test,
  schema or spec changes.

## 4. Interfaces and files

- `tools/README.md`: the paragraph that starts "Three standing agents in"
  (AC-1, AC-2). It matches no sensitive path.

The implementation changes no sensitive path. The delivery reflection's
definition under agents/standing/ and the scheduler's sources and tests under
tools/scheduler/ are read to check the paragraph and stay as they are.

No test changes. The searches for this spec found no test that reads this
paragraph: the tests that open the tools README (in the hardware-check,
recovery and scheduler packages) assert the unit-acceptance section, the
recovery entries and the `aws_scale` policy block, and none asserts a
`min_events` or `min_interval` literal of the README or the words "ten merges".

## 5. Verification

- The review stage, by reading: the paragraph at the pull request's head meets
  AC-1 and AC-2. It compares the paragraph's two trigger literals with the
  `trigger:` line of `agents/standing/delivery-reflection.md`, and the
  `min_interval` sentence with `eventsWake` in
  `tools/scheduler/src/standing/state.ts` and the `min_interval` check in
  `tools/scheduler/src/standing/registry.ts`.
- The review stage, by a search of the one file `tools/README.md` for
  `min_events` and for `min_interval`: every hit lies in the paragraph, and
  no hit of `min_events` is followed by `10`. Before the change `min_events`
  occurs in that file only in the paragraph and `min_interval` not at all, and
  this spec adds neither anywhere else in that file.
- The review stage, on the list of changed files and the diff it is handed:
  `tools/README.md` is the only changed file and every changed line lies in
  the paragraph (AC-3).
- The implement stage runs `pnpm test:affected` from the repository root, as
  `AGENTS.md` asks for a diff that is not documentation only (`tools/README.md`
  is not in its documentation set), and reports its output. No criterion rests
  on that report: CI's required `test` check runs the whole suite on the pull
  request, and its conclusion is what the review reads. The suite's result is
  expected to be as on `main`, since no test asserts the changed text
  (section 4).

## 6. Open decisions

None.
