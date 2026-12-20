# 290. HIL results survive main advancing

Status: written for issue #623. Amends [070-test-board](../070-test-board/spec.md)
AC-9 (the commits whose HIL checks the release poll reads); spec 070 is built
(issue #132 closed). This spec's implementation carries out the amendment.
The rest of AC-9, including spec 255's reset-count amendment, stays in force.
*(agent's call)*
Class: tooling.
Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 (firmware and the test board), section 13 (promotion criteria left
to the builder); [spec 070](../070-test-board/spec.md) AC-4, AC-7 to AC-10;
[spec 106](../106-firmware-project-and-hil/spec.md) AC-10 (a soak check is
posted on the workflow's starting SHA, not necessarily the image's SHA);
[spec 255](../255-soak-reset-count-survives-reflash/spec.md) AC-5.

## 1. Goal

Read the HIL evidence a main-branch workflow actually produced even when
another merge advances main before the workflow finishes or before the
scheduler polls it. A pass must contribute to the image it measured, and a
board failure must reach the existing board-state and alert path without
waiting for a later run on an unchanged main head.

## 2. Out of scope

- Moving checks to a different commit, changing the HIL workflow, harness,
  schedule, result schema or firmware; changing PR verification.
- Changing promotion thresholds, soak derivation, board-state transitions,
  recovery authority, notification routing or reminder rules.
- Recovering evidence GitHub has deleted or no longer exposes, or adding an
  independent archive of workflow/check history.
- A new polling parameter, event kind, database, cursor or state-file format.
- Changing the charter, protected decisions, sensitive-path list or review
  requirements.

## 3. Acceptance criteria

- AC-1. **Discover the workflow's historical main heads.** Given firmware
  handling is enabled and the existing 600-second release-read throttle is
  due, when the release step discovers HIL results, then it fully paginates
  `GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs`, using
  the configured `firmware.hil_workflow` filename as the workflow identifier
  and `per_page: 100`. It sends no branch, event, status, conclusion,
  creation-time or head-SHA search filter: selection happens locally, so
  filtered-search limits cannot truncate discovery. From all available
  pages it selects runs whose `head_branch` is `main` and whose `event` is
  `push`, `schedule` or `workflow_dispatch`, regardless of run status or
  conclusion. The distinct selected `head_sha` values are added to, not
  substituted for, the existing set containing the fetched origin/main
  head and every recorded beta release SHA. For the current head and each beta release SHA, and for each other
  discovered SHA that AC-2 says is due, the step lists all check runs named `firmware.hil_check`, with output and full
  pagination as today. A SHA is queried once per read step even if several
  workflow runs, the head and a beta release all name it. PR runs and
  dispatches of other branches do not add their SHAs to this discovery
  set. No test of the current head's equality to a run's SHA, or of whether
  the run's SHA belongs to a release, excludes a selected run. This replaces
  only spec 070 AC-9's restriction to the current head and beta SHAs.

- AC-2. **Revisit until evidence completes, including old reruns.** Given
  a selected workflow has not posted its check yet, its check is pending,
  or a previously read workflow is later rerun with a new check-run ID,
  when subsequent due reads occur, including after process restart and
  after main advances again, then AC-1 enumerates the available workflow
  history again. A discovered SHA other than the current head and the beta
  SHAs (which are always queried) has its checks listed only while it is
  due. This scheduler process keeps, for each SHA it has listed
  successfully, the `id`, `status`, `updated_at` and `run_attempt` of each
  selected run of that SHA as the run listing showed them when the checks
  were listed (taken from that read's own run pages, never from a local
  clock). A SHA is due when one of its selected runs has a `status` other
  than `completed`, or is not in that record, or differs from it in
  `status`, `updated_at` or `run_attempt`. A run seen in progress at the
  last listing and completed now therefore always makes its SHA due once
  more, however close the two reads are, and a rerun (new `run_attempt`,
  reset status, bumped `updated_at`) does too. A failed listing is not
  recorded, so a later due read retries it. A SHA whose selected runs are
  all completed and unchanged since its last successful listing costs no
  request.

  After a restart the in-memory record is empty, and the first read seeds
  each completed SHA's baseline from `firmware/hil-read.json`, the existing
  state, instead of listing every historical head. A workflow run's
  `updated_at` cannot serve as that comparison: the run finishes (upload,
  cleanup) after the check it posted completes, so every read SHA would
  look changed. The comparison uses each run's `run_started_at`, the start
  of its current attempt, which a rerun moves forward. A SHA with consumed
  entries is due only if one of its selected runs has a `run_started_at`
  later than the latest `completed_at` among that SHA's entries: a run or
  rerun that started after the newest result read from that SHA. A SHA
  whose latest attempt's check was read has an entry completed after that
  attempt started, so it is not due, and a fully read history costs no
  check listing on restart. A SHA with no entry is due only if a selected
  run's `updated_at` is later than the latest `completed_at` among all
  entries (with no entries at all, every such SHA is due); this set is
  limited to runs that finished after the newest recorded result, and it
  empties as their checks are read or a later result is recorded. A SHA
  with a run that is not completed is due as above. A SHA the seeding finds
  not due is recorded with its runs' current values, so later reads in the
  process compare as in the first paragraph. The post-restart read
  therefore lists the head, beta SHAs, SHAs with unfinished runs, SHAs
  with a run started after their newest read result, and unread SHAs whose
  runs finished after the newest recorded result, not one listing per
  historical main head. Two cases are not recovered after a restart and
  are accepted to keep a restart's request count independent of history
  length: a check that completed unread on a SHA with no entry whose runs
  all finished before the newest recorded result; and a check that
  completed unread on a SHA with entries when its run's current attempt
  started before the newest result read from that SHA (two runs of one
  SHA overlapping, with a restart between their results). Both need a
  restart in the at most 600 seconds between a check completing and the
  next due read. No new persisted state is added (section 2). The
  steady-state and restart cost of a read is the workflow-run pages plus the
  checks of the head, beta SHAs and SHAs with changed runs. Only
  completed checks are ingested. A workflow's age, completion or run ID
  does not by itself retire a SHA from the history enumeration.
  There is no fixed recent-time window or last-main-head watermark. An
  empty workflow listing leaves the existing head and beta lookups intact;
  a workflow-list 404 (workflow not yet present) adds no SHAs. Other listing
  failures propagate through the existing release-read error handling, not
  as successful empty histories. A failed page or check lookup must not
  make any unconsumed result permanently ineligible: a later due read
  retries discovery. The existing throttle and error/promotion handling are
  otherwise unchanged. Given firmware handling is off, then none of the
  workflow discovery calls is made.

- AC-3. **Use the existing result consumer once per check.** Given the
  candidate SHAs include completed checks not in `firmware/hil-read.json`,
  when they are consumed, then the step gathers them across the candidate
  SHAs and processes them oldest `completed_at` first, breaking ties by
  check-run ID (a missing completion time uses the read step's time).
  This makes a batch's board updates independent of workflow page order or
  SHA iteration order. Each check is passed to the existing `takeResult`
  consumer with the SHA the check was queried on and no PR association,
  preserving its validation, board-first application, event and read-entry
  rules. Already consumed check-run IDs, including ones a PR gate consumed,
  are not applied or recorded again. An invalid completed output is still
  recorded as the existing null-valued invalid read, not retried as a new
  result on every poll. Repeated polls, overlapping discovery sources and
  a process restart add no duplicate read entries, result events or board
  transitions for a consumed ID. This adds no new crash-transaction guarantee
  to the existing consumer.

- AC-4. Amended by [295-board-follows-hil-results-in-completion-order](../295-board-follows-hil-results-in-completion-order/spec.md) AC-1: an `absent` or `bricked` result found on a former main head changes the board only when its run completed later than the observation the board's status rests on; it is read and recorded either way. **Account for the image, not the check's former main head.** Given
  a successful main HIL result for beta image R and a later soak check on
  commit A whose `board.firmware_sha` is R, with origin/main now at B and
  A neither the current head nor a beta release SHA, when a due read finds
  A through AC-1, then the persisted read records `sha: A` and
  `firmware_sha: R`, and the existing derivation counts it toward R's soak.
  It counts equally if R's release is published only on a later tick.
  Soak start, result count, latest time, cleanliness and the maximum/unknown
  reset count remain as specified by spec 070 AC-9 and spec 255 AC-5;
  no release is promoted merely because another result was discovered.
  Given a valid `absent` or `bricked` result is discovered on such an old
  main head, then it is applied even with no beta releases, and the normal
  board hold and alert path sees it on that tick. A repeated read does not
  create a second alert; a pass never clears `bricked` without maintainer
  confirmation, as spec 070 AC-4 requires. A synthetic bricked result tests
  consumption; this does not change spec 106 AC-15's rule that a soak
  harness itself never declares bricked.

### Technical choice *(agent's call)*

Use the configured workflow's available run history as an index of check
commits, rather than scanning every main commit since the last poll. A
commit cursor alone misses checks completing after the cursor passes their
commit, and a bounded overlap assumes a limit on queueing, outage or rerun
age. Re-enumeration needs no migration or durable pending set, works from
existing state, and catches late checks and old reruns. Run-history pages grow with history (100 runs a page, one request each),
but check listings do not: the run record's status, `run_attempt` and `updated_at`, compared with the
values seen at the SHA's last listing, show whether a SHA's checks can
have changed, so unchanged completed SHAs cost nothing. After a restart
the run's `run_started_at` is compared with the results in
`hil-read.json` instead: a run's `updated_at` is always later than its
own check's completion, but its current attempt's start is earlier, so a
SHA whose latest attempt was read is not listed again. The per-read
request count, restart included, stays bounded by the history pages plus
the changed SHAs, far under the installation's hourly request limit.
A future optimization must preserve late-completion and rerun coverage, not
silently add an age cutoff. This is a local, reversible discovery change, not a new release
policy or large architectural decision.

## 4. Interfaces and files

Implementation scope (all paths are repository-relative):

- `tools/scheduler/src/firmware/releases.ts`: extend `ReleaseDeps` and the
  read step's candidate discovery and batch ordering (AC-1 to AC-4);
  continue using the existing result consumer and derivation.
- `tools/scheduler/src/github/client.ts`: fully paginated workflow-run
  listing, configurable workflow identifier, missing-workflow handling and
  normal error propagation (AC-1, AC-2).
- `tools/scheduler/src/github/types.ts`: the workflow-run discovery record,
  carrying at least ID, head SHA, head branch, event, status, `run_attempt`, `run_started_at` and updated_at (AC-1, AC-2).
- `tools/scheduler/test/firmware.test.ts`: extend the existing firmware
  GitHub API tests with multi-page workflow listing, request filters,
  configured workflow name and errors; keep the named-check pagination
  contract (AC-1 to AC-3).
- `tools/scheduler/test/firmware-releases.test.ts`: new focused read-step
  tests with fake time and GitHub, temporary state and a local repository
  for historical heads, late results, reruns, deduplication, ordering,
  restart, throttle, failures and delayed publication (AC-1 to AC-4).
- `tools/scheduler/test/firmware-loop.test.ts`: extend the existing release
  and soak integration tests to advance main while checks are pending and
  assert old-head board transitions, alerts and image attribution (AC-4).
- `tools/scheduler/test/helpers/firmware.ts`: supply workflow-list routes
  and controllable run history alongside the existing named-check routes
  for firmware test worlds (AC-1, AC-2).
- `tools/scheduler/test/e2e-firmware.test.ts`: adapt its firmware workflow
  fixtures to the new read call and extend its existing soak/board chain
  coverage to a check on a former main head (AC-4).

Searches for spec 070/AC-9, the changed source filenames, their imports,
`checkRunsNamed` and `hilRoutes` found the tests above. The action, config,
PR-driver and general client tests also inspected assert unchanged
contracts and need no changes. The workflow and harness are unchanged, so
their static and serial tests need no amendment. All implementation source,
tests and helpers above are under the sensitive tools/scheduler/ path.
This spec PR alone adds the mark to spec 070 and the parent child entry;
the implementation does not edit either document.

## 5. Verification

- Run the repository-prescribed affected/full test command for the
  implementation diff, plus `pnpm -F @panelator/scheduler typecheck`.
- API tests serve multiple pages (including more than 1,000 workflow runs),
  with the only relevant old head on a later page. Assert the configured
  workflow path, no server-side search filters, all selected events and
  statuses, no extra candidate from a PR or other-branch dispatch, and
  complete named-check listing. Test empty, 404, and a failed later page.
- Focused tests model R (image/release), A (workflow start) and B (new main
  head), with A distinct from R and B. Poll before a check exists, while
  pending, and after completion; advance main during each gap, recreate
  the dependencies from the same state, then assert consumption once.
  After a restart with many fully read old heads, each with a run whose
  `updated_at` is later than its recorded check's `completed_at`, assert
  no check listing for any of them, and one for a head whose run was
  rerun (`run_started_at` after its newest entry).
  Add a new check ID from a rerun of an old workflow, repeat a consumed ID
  through multiple sources, and inject a check-list failure followed by a
  successful due read. Assert no call before 600 seconds and no discovery
  when firmware handling is off.
- Test pass, fail, invalid output, absent and synthetic bricked results on
  old heads; chronological consumption across SHAs; no duplicate events or
  reads after another poll/restart; delayed publication; R's unchanged
  soak criteria and reset accounting. Loop/chain tests assert that an
  old-head board failure follows the existing hold/notification path once
  and non-firmware work can still proceed.
- All evidence is from fakes and local repositories. No flashing, serial
  access, workflow dispatch or physical rig check is required for this
  scheduler-only change; no real board or optical result is claimed.

## 6. Open decisions

None.
