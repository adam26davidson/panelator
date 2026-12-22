# 366. `rerun_workflow` gets a workflow run id, and a request that failed is not the day's re-run

Status: written 2026-12-22 from the delivery-system design for issue #893;
specs derived from that design need no maintainer approval (design section 11).
It marks as amended [spec 008](../008-agent-registry/spec.md) AC-4 (the
`ci_failure_main` payload; AC-1 here) and AC-8 (the `rerun_workflow` limit;
AC-2 here), [spec 064](../064-disk-sweep-and-infra-health/spec.md) AC-5 (the
infra health limits and input; AC-3 and AC-4 here) and
[spec 220](../220-yanked-crate-warns-in-pr-checks/spec.md) AC-6 (the `yanked`
limit's `run_id`; AC-3 here). Specs 008, 064 and 220 are built; the marks are
plain, and this spec's build carries them out.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health: "alarms, plus a periodic sweep", producing "direct
actions, findings") and section 4 (the chain has no human stops);
[ADR 0006](../../docs/decisions/0006-app-actions-write-for-rerun-workflow.md)
(the App's `actions: write` permission, which `rerun_workflow` uses);
[spec 008](../008-agent-registry/spec.md) AC-4, AC-8 and AC-9 (the event, the
action kind and the action log);
[spec 036](../036-main-checks-watcher-needs-subscriber/spec.md) (the watcher
of `main`'s checks); [spec 064](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the infra health agent); [spec 220](../220-yanked-crate-warns-in-pr-checks/spec.md)
AC-5 and AC-6 (the watched `yanked` check).

## 1. Goal

On 2026-12-10 the infra health agent asked for `rerun_workflow` with the
`run_id` of a `ci_failure_main` event. That id was the check run's (the job's),
GitHub's re-run endpoint takes a workflow run's, the request failed with "Not
Found", and `main` stayed red. The failed request also counted as that id's
re-run of the day.

A manual pull request (#902, merged 2026-12-11) changed the watcher: the
payload's `run_id` is now the workflow run's id, read from the check run's
`details_url`, and null when the URL holds none. No spec says so, the infra
health prompt does not say what a null `run_id` means, and a request that
failed still counts as the day's re-run, so nothing ever tries again.

This spec:

1. records what the payload carries (AC-1), which `main` already does;
2. makes a request that failed not count as the day's re-run, and bounds the
   failed requests themselves (AC-2);
3. tells infra health what to do with a null `run_id` and with a request of
   its own that failed (AC-3), and gives it the watcher's last reading of
   `main`'s checks so that it can tell whether a second request still has a
   purpose (AC-4);
4. makes the end-to-end test use different ids for the check run and the
   workflow run, against a mock that refuses the wrong one (AC-5).

## 2. Out of scope

- The watcher's rule for when it emits `ci_failure_main` (once per failed
  check and sha), which checks it reads, and `main-checks.json`'s format on
  disk (specs 008, 036 and 220). tools/scheduler/src/standing/events.ts is not
  changed.
- The chain's own re-runs in the driver (specs 070, 101, 192 and 361), which
  never used the check run's id.
- The undo of `rerun_workflow` (the cancel), the kind's level and its entry in
  agents/actions.yaml.
- Waking infra health early after a request failed. It sees the failed entry
  at its next run, by its schedule or an event.
- Resolving a workflow run id inside the action from a check run id. The
  action takes a workflow run id only *(agent's call: the payload already
  carries the right id, and one place that maps a check run to its workflow
  run is enough)*.
- Retrying inside `rerunWorkflowRun`. The request keeps `retries: 0`.

## 3. Acceptance criteria

- AC-1. **The event carries the workflow run's id, or null.** The `run_id` of
  a `ci_failure_main` payload is the id of the GitHub Actions workflow run
  that produced the failed check run: the number after `/actions/runs/` in
  the check run's `details_url`. It is never the check run's own id. A failed
  check run whose `details_url` is absent or holds no such number (a check
  that GitHub Actions did not make) still emits the event, by the same rule,
  with `run_id: null` *(agent's call: the failure is still news for the
  subscriber, which can file a finding; dropping the event would hide it)*.
  `main` has done this since #902; this criterion records it and no source
  file changes for it.
  - Given a failed required check run on `main`'s head with id
    `149122008046` and `details_url`
    `https://github.com/o/r/actions/runs/48537898333/job/149122008046`, when
    the watcher runs, then the event's payload is
    `{ check, run_id: 48537898333, sha }`.
  - Given a failed watched check run whose `details_url` is null, when the
    watcher runs, then the event's payload has `run_id: null`.
  - Given a `rerun_workflow` request whose `run_id` is null, when the
    scheduler applies it, then it is refused with the reason
    `run_id must be positive integer`, as now, and nothing is sent to GitHub.

- AC-2. **A request that failed is not the day's re-run.** The check of
  `rerun_workflow` reads the action log's entries of kind `rerun_workflow`
  with the same `run_id` and an `at` within the last 24 hours, as now, and
  sorts them in two groups:
  - *may have run*: status `applied`, `undone` or `pending`, and status
    `failed` with the reason `interrupted before settlement` (the line a
    crash left `pending`, which the next start marks failed: the request may
    have reached GitHub);
  - *did not run*: status `failed` with any other reason. GitHub or the
    transport answered with an error, so no re-run was started.

  A `refused` entry is in neither group, as now.
  - Given one or more entries that may have run, when the request is checked,
    then it is refused with `workflow already rerun today`, as now.
  - Given no entry that may have run and exactly one that did not run, when
    the request is checked, then it passes, and the request is sent to
    GitHub.
  - Given no entry that may have run and two or more that did not run, when
    the request is checked, then it is refused with
    `workflow rerun failed twice today`.

  So within a day one run id gets at most one accepted re-run and at most two
  failed requests, whoever asks. *(agent's call: the limit of spec 008 AC-8
  is on re-runs, "at most once per run id per day", and a request GitHub
  refused re-ran nothing; counting it left `main` red for a day after one
  transient error. The bound of two keeps a request that always fails, such
  as one with a lost permission, from being repeated at every run. A request
  that failed in transit after GitHub accepted it can lead to a second
  re-run of one workflow run, which costs one CI run and is accepted.)* The
  reversing path (the cancel) is unchanged.

- AC-3. **Infra health's limits say what to do.** In
  `agents/standing/infra-health.md` the failed `main` workflow limit becomes
  the text below, and the `yanked` limit that follows it gains one sentence.
  Line breaks are free; the words are these.

  > - A failed `main` workflow (event `ci_failure_main`, any check but `yanked`):
  >   request `rerun_workflow` with the event's `run_id`, which is the workflow
  >   run's id, once per run id, never twice for the same run id. The `why`
  >   names the check, the run id and the sha. An event whose `run_id` is null
  >   names no workflow run: request nothing for it and file one finding
  >   naming the check and the sha. A second event for a run id that `actions`
  >   shows you re-ran is a `main` failure a re-run did not clear: a finding,
  >   not an action.
  > - A `rerun_workflow` request of yours that `actions` shows as `failed`
  >   re-ran nothing, and is not that once. Request it once more only when all
  >   of these hold: the entry is less than a day old; it is the only
  >   `rerun_workflow` entry for its run id in `actions`; and `main_checks`
  >   shows the check its `why` names as `failed` on the sha it names. When
  >   `main_checks` is null, names another sha or shows the check `passing` or
  >   `pending`, request nothing: `main` has moved on. When the second request
  >   failed too (an entry newer than {{since}}), file one finding quoting
  >   both reasons; the scheduler refuses a third.

  The `yanked` limit keeps every word it has, and after "the log of the run
  (`run_id`) says which, and names the workspace and the crate." it gains:
  "When `run_id` is null, say in the finding that the event named no run."

  The paragraph at the top of the prompt that lists what the input holds
  gains a description of `main_checks` (AC-4): the watcher's last reading of
  the checks on `main`'s head, `sha` and `checks` (each watched check
  `failed`, `passing` or `pending`), or null when there is none.

  Nothing else in the prompt or its front matter changes. The sentences that
  `tools/scheduler/test/yanked.test.ts` asserts stay as they are and in their
  order, so that file needs no change.
  - Given the prompt at the pull request's head, read with every run of
    whitespace as one space, then it contains each of: "request
    `rerun_workflow` with the event's `run_id`, which is the workflow run's
    id", "An event whose `run_id` is null names no workflow run", "re-ran
    nothing, and is not that once", "the scheduler refuses a third" and "When
    `run_id` is null, say in the finding that the event named no run."

- AC-4. **The input carries the watcher's reading of `main`.** The infra
  health input gains `main_checks`, built from `main-checks.json` in the
  state directory (the file the watcher of spec 036 rewrites each time it
  runs): `{ sha, checks }`, where `sha` is the file's `$sha` and `checks`
  maps each other key (a check's name) to its value, `failed`, `passing` or
  `pending`. It is null when the file is absent, cannot be read or parsed, or
  has no `$sha` string. `schemas/scheduler/infra-health-input.json` requires
  the key, as it requires `tick_gaps`, and admits that object or null.
  *(agent's call: without it the agent cannot tell a `main` still red on the
  failed sha from one that has moved on, and a second request would re-run a
  workflow run of a commit nobody waits for.)*
  - Given `main-checks.json` holding
    `{"$sha":"abc","test":"failed","yanked":"passing"}`, when the input is
    built, then `main_checks` is
    `{ sha: "abc", checks: { test: "failed", yanked: "passing" } }` and the
    input validates against the schema.
  - Given no `main-checks.json`, or one that is not JSON, when the input is
    built, then `main_checks` is null, the build does not throw and the input
    validates.

- AC-5. **The end-to-end test tells the two ids apart.** In
  `tools/scheduler/test/e2e-sweep.test.ts` the case "re-runs a failed main
  workflow once" uses two different numbers for the failed check run's id
  and its workflow run's id, and the mock GitHub answers the re-run route
  with 404 and the message `Not Found` for every run id but the workflow
  run's.
  - Given a `ci_failure_main` event whose `run_id` is the workflow run's id
    and an infra health result that requests `rerun_workflow` with it, when
    the scheduler applies the result, then exactly one request reaches
    `/actions/runs/<workflow run id>/rerun`, none reaches
    `/actions/runs/<check run id>/rerun`, and the action log's entry is
    `applied`.
  - Given a result that requests `rerun_workflow` with the check run's id,
    when the scheduler applies it, then the entry is `failed` and its reason
    contains `Not Found`. This case is what the test of spec 064 AC-7 could
    not see while one number served as both ids.

## 4. Interfaces and files

Changed by the implementation:

- `tools/scheduler/src/actions/rerun-workflow.ts`: the check of AC-2.
- `tools/scheduler/src/actions/log.ts`: may export the reason
  `interrupted before settlement` as a constant, so the check and
  `markStalePending` share one literal. The reason's text does not change.
- `agents/standing/infra-health.md`: the limits and the input's description
  (AC-3).
- `tools/scheduler/src/standing/infra-health-input.ts`: `main_checks` (AC-4).
- `schemas/scheduler/infra-health-input.json`: `main_checks` (AC-4).
- `tools/scheduler/test/actions.test.ts`: the case "enforces maintainer
  pauses, run marks, levels, rerun limits and inverse policy" keeps its
  assertions (an applied request, then a refused one), and the file gains the
  cases of AC-2 and the null `run_id` case of AC-1.
- `tools/scheduler/test/infra-health-input.test.ts`: the cases of AC-4, and
  the prompt's sentences of AC-3 beside the phrases the file already asserts.
- `tools/scheduler/test/e2e-sweep.test.ts`: AC-5.
- `tools/scheduler/test/helpers/`: the mock's re-run route of AC-5, where
  the route is a helper's, and any hand-built infra health input a helper
  holds, which needs the new required key.
- `tools/scheduler/test/state-file-unreadable.test.ts` and
  `tools/scheduler/test/jsonl-torn-line.test.ts`: only where an assertion
  there lists the input's keys or validates a hand-built input, which the new
  required key makes false.
- `specs/008-agent-registry/spec.md`,
  `specs/064-disk-sweep-and-infra-health/spec.md` and
  `specs/220-yanked-crate-warns-in-pr-checks/spec.md`: the marks only,
  written by this spec's pull request, not by the implementation.

Not changed: tools/scheduler/src/standing/events.ts and
tools/scheduler/src/github/client.ts, and the tests that already hold AC-1's
first two cases, which are in tools/scheduler/test/loop-6.test.ts ("the event
carries the workflow run id from details_url, not the check run id, and null
without one") and tools/scheduler/test/standing.test.ts. The sentences that
tools/scheduler/test/yanked.test.ts asserts of the prompt stay true.
tools/scheduler/ and agents/ are sensitive paths, so the implementation pull
request gets the security review.

## 5. Verification

Tests that `pnpm test` runs, carried by CI's required `test` check:

- AC-1: the two existing watcher cases named in section 4 stay as they are
  and pass. A new case in `actions.test.ts` requests `rerun_workflow` with
  `run_id: null` and expects `refused` with `run_id must be positive integer`
  and no call to the mock's `rerunWorkflowRun`.
- AC-2: cases in `actions.test.ts` on a context whose `rerunWorkflowRun`
  throws on demand: a failed request followed by a request for the same run
  id that is `applied`; two failed requests followed by a third that is
  `refused` with `workflow rerun failed twice today`, with the mock called
  twice and not a third time; an entry settled `failed` with
  `interrupted before settlement` followed by a request that is `refused`
  with `workflow already rerun today`; and failed entries older than 24 hours
  (the context's clock moved forward) that no longer count.
- AC-3: a case in `infra-health-input.test.ts` reads the prompt with
  whitespace collapsed and expects the five sentences of AC-3's case. The
  existing case of `yanked.test.ts` passes unchanged.
- AC-4: the two cases of AC-4 in `infra-health-input.test.ts`, each
  validating the built input against the schema, and one that the schema
  refuses an input without the `main_checks` key.
- AC-5: the two cases of AC-5 in `e2e-sweep.test.ts`.

The implement stage runs the new AC-2 case "a failed request followed by a
request for the same run id that is applied" against `main` before its change
and reports that it fails there with `workflow already rerun today`. The
review reads that report as a claim; the case itself, passing at the head,
is the evidence.

The review checks by reading: that the prompt's two limits and the added
`yanked` sentence are word for word those of AC-3; that
tools/scheduler/src/standing/events.ts and
tools/scheduler/src/github/client.ts are not in the list of changed files;
and that the check of `rerun_workflow` still refuses on an `applied`,
`undone` or `pending` entry of the last day.

## 6. Open decisions

None.
