# 345. Batch scheduler self-updates without draining ready reviews behind writing stages

Status: written 2026-12-20 for issue #1409. Amends built
[001-scheduler-core](../001-scheduler-core/spec.md) AC-17 and section 14;
built [170-pending-restart-stops-chain-at-stage-boundary](../170-pending-restart-stops-chain-at-stage-boundary/spec.md)
sections 1 and 2, AC-1, AC-3 and AC-4; and built
[104-pending-restart-is-downtime](../104-pending-restart-is-downtime/spec.md)
sections 1 and 2, AC-1 and AC-3. Their building issues #370 and #412 are closed.
Class: tooling.
Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 2 and 4 (delivery speed with every available slot working),
and [ADR 0033](../../docs/decisions/0033-batch-self-updates-with-a-serving-drain.md).

## 1. Goal

The 28 self-restarts reported by issue #1409 spent about 200 minutes between
first handoff and restart in a day. The current boolean conflates noticing an
update with refusing all further work. Keep those separate: ordinary changes
coalesce while the running process keeps serving; an eventual handoff first
fences new writing stages but continues verify, review and merge beside the
writing stages already in flight. Only after those finish does a full drain
begin. A pipeline-stopping fix bypasses batching and uses the existing
immediate graceful drain.

This is one local scheduling policy, not live migration of a runner. A stage's
pipes, timeout watchdog, result validation and transition are currently owned
by the service process. A systemd scope alone does not let a new process adopt
that work safely. No process takeover is needed for this change.

### Loading facts and policy

Inspection of bin/scheduler.ts and its loaders finds scheduler config, stage
definitions including their prompts, standing definitions including their
prompts, action levels, parameter definitions, credential catalogue and metric
definitions loaded at process start. Profiles are also inspected at startup
for credential validation. The chain driver resolves a profile and reads its
instructions and review criteria for each stage; the standing runner resolves
its profile for each wake. Profile skills are linked at use. The sensitive
path list is read by the driver at use. Reflection also reads some agent files
as evidence at use. Thus not all agents files are startup-only, but none of
these overlapping responsibilities is safely excluded just because one reader
is fresh. Keep all agents changes restart-relevant; do not hot-reload policy,
change review enforcement or change credential authority.

The running process retains its loaded modules and startup definitions while
batching; per-use readers continue seeing the fast-forwarded checkout as they
do today. This does not promise an immutable whole-repository version or reload
already-rendered prompts. The bound below limits how long retained code and
definitions can remain in service.

## 2. Out of scope

- Adopting live stage runs across processes, changing systemd units or killing
  a run to update the coordinator. Existing run timeouts still apply.
- Changing slots, rank, quota/fallback policy, stage failure budgets, review
  order, sensitive-path detection or the requirement for both reviews.
- New console screens, auto-tuned parameters or changing the public config
  schema. The two batching durations are internal named policy constants.
- Expanding restart detection to unrelated dependencies or schemas outside
  tools/scheduler/ and agents/; this issue narrows the existing predicate.
- Changing SIGTERM's full graceful stop, or spec 162's clean self-update versus
  unclean-start accounting.

## 3. Acceptance criteria

- AC-1. **Only potentially loaded scheduler changes queue an update.** Given
  a successful fast-forward, when all changed paths under tools/scheduler/ are
  under tools/scheduler/test/ and there is no agents change, then no update is
  queued solely for those paths. Given any agents path or any other path under
  tools/scheduler/, including an unknown new path or a deleted runtime file,
  when it changes, then it is restart-relevant. Mixed runtime/test diffs queue
  an update; unrelated paths do not. Tests and their fixtures are the only
  excluded scheduler subtree: do not infer irrelevance from an extension.

- AC-2. **A fixed batch window keeps serving.** Given the first ordinary
  relevant update observed at time S, when it is queued, then record S once,
  an earliest idle restart at S + 4 hours and a forced-handoff deadline at
  S + 6 hours. Before the earliest time, even an empty active set does not
  restart. Until handoff actually begins, normal claiming, all resumes,
  standing wakes, liveness and stage-to-stage drives continue unchanged.
  Subsequent relevant updates join that batch without moving either time;
  test-only/unrelated changes neither create a batch nor reset one.
  These are wall-clock times; after a suspend or an overlong tick, the next
  admission decision observes a passed deadline rather than granting another
  window. No busy loop or extra GitHub poll is introduced to wait for it.

- AC-3. **Natural idle wins after the minimum window.** Given a batch at or
  past S + 4 hours, when there are no active chain steps or standing wakes,
  then request the restart before granting another run, even if saved claims,
  pending CI or a backlog remain. Idle means no work executing in this process,
  not no claims on disk. Check this both at tick admission and when the last
  active drive/wake completes outside a tick; recheck after asynchronous reads
  before any grant. Request once, never mid-tick while that tick can still
  grant work. Given a fresh process, when it starts from the updated checkout,
  then no old in-memory batch survives: it resumes saved claims normally.

- AC-4. **At the deadline, drain writers while still serving ready steps.**
  Given a non-idle ordinary batch reaches S + 6 hours, when the next tick or
  stage-boundary admission check observes it, then enter `serving-drain` once.
  Start no new claims or standing wakes. Admit only existing claims' verify,
  review (normal and security, including rescue review) and merge steps, plus
  bookkeeping-only transitions needed to reach those steps or to finish saved
  pending actions. Fence every other model stage, including spec, design,
  plan, implement, fix and question-check, regardless of track, rescue or
  conversation mode. Recheck the *current* claim before each step, including
  after waiting/answered/unblocked transitions; a bookkeeping step must not
  smuggle a fenced model stage through in the same drive.

  A step/wake already admitted finishes its normal finite work, including any
  existing in-step fallback/repair and durable result application; fencing is
  at step boundaries, not a new run cancellation or failure. While any such
  non-serving step or standing wake remains in flight, ready verify/review/
  merge claims may use free running slots under the existing slot limit and
  answered-resume priority. They must not be excluded by a generic
  restart-pending early return, or by the presence of fenced held claims.
  A review that requests fix leaves that fix fenced. No attempt, failure,
  rescue, quota postponement or history entry is spent for a fenced start.

- AC-5. **Full drain has no writing stage left to wait for.** Given
  `serving-drain`, when the last non-serving step and standing wake admitted
  before its fence has finished, then enter `draining` before admitting any
  further step. If none existed on entry, enter `draining` immediately.
  Existing serving steps finish and save their transitions; all drives then
  stop at their next boundary as in spec 170. Request one restart when active
  work and the tick have finished. Thus an ordinary update does not make a
  ready review or merge wait for another chain's implement or fix: those
  ready steps continue during that wait. It can still wait for a review
  already in flight during full drain, and for ordinary slot contention.

  The old version's intentional unrestricted serving delay is at most six
  hours after observation, checked before each new step/grant. Its total
  retirement bound is **6 hours + L + R + scheduler I/O/cleanup and restart
  overhead**: L is the maximum remaining finite step/wake envelope already
  admitted when serving-drain starts, R the maximum remaining serving-step
  envelope at full-drain entry. These envelopes include the configured run
  timeouts and existing bounded in-step fallback/repair/resume-fresh paths,
  not just one harness run's timeout. They are maxima across concurrent work,
  not sums across chains. No later merge, retry as a new step, backlog or
  standing schedule extends either fence. Existing timeouts remain unchanged;
  an unresponsive external I/O operation or host outage is not a promise of
  instant retirement, and is not concealed as a six-hour completed restart.

- AC-6. **A stops-pipeline update bypasses every window.** Given a relevant
  update is associated with a merged PR whose originating issue carries the
  configured stops-pipeline label, when observed, then enter full `draining`
  immediately, whether clean, batching or serving-drain. No new step, claim
  or standing wake is admitted; already admitted work finishes as today.
  At once means begin the graceful drain now, not kill a live run. This
  exception may make a review wait behind a writing stage; ordinary updates
  may not. Relevance still applies: a tests-only fix needs no runtime restart.

  Classify every newly fast-forwarded commit range, not just its last commit
  or the currently open shortlist. Resolve the merged PRs associated with the
  new commits through GitHub (paginated), and their originating issues using
  the existing branch/body rule in events/merge-watch.ts. Read issue labels
  even for closed issues; also accept the configured label directly on a
  merged PR. A match anywhere promotes the whole batch. Deduplicate PR/issue
  lookups within that range. A relevant direct commit, unresolved association,
  missing issue or failed metadata read is `unknown`: conservatively begin
  full drain and log the cause, rather than silently delaying a possible
  pipeline fix. Do not change eligibility, label authority or the meaning of
  stops-pipeline. Unchanged/test-only heads cause no metadata lookups.

- AC-7. **Only admission-restricted time is downtime.** Given batching is
  serving normally, when a tick runs, then it neither writes
  restart_pending_since nor suppresses liveness solely for that batch. Given
  serving-drain or full drain first begins, when it restricts admissions,
  then markRestartPending records that instant once, before the tick's
  liveness work. Skip expiry and stale-claim dropping throughout either drain.
  The next process records the interval as restart downtime and clears it
  under spec 104 AC-2 unchanged. The batch's preceding four-to-six hours must
  not be discounted. The existing conservative allowance for discounting
  active work also applies to the serving lane: the global interval can delay
  a timeout, never charge a chain for a scheduler-imposed wait. Retain the
  existing failed-write error handling and overlapping-downtime union.

- AC-8. **Handoff is durable and never duplicates work.** Given either drain
  fences a continuing drive, when it returns, then its claim is already saved
  at the next stage and exactly one restart-handoff line names that issue and
  stage. Include its phase, distinguishing selective from full handoff; do
  not omit selective handoffs to make drain time look shorter. A wait or end
  still emits no handoff line. Given SIGTERM, when it arrives in any phase,
  then the existing full graceful-stop behavior takes precedence and logs no
  self-update handoff for a boundary stopped only by that signal. Given a new
  process after handoff, when it ticks, then it resumes the saved next stage,
  not the completed run. Keep systemd run identities and claim write ordering.

- AC-9. **The policy is inspectable without redefining success.** Given a
  relevant batch, when queued, extended, promoted or phase-changed, then the
  service log records its first-observed time, fixed earliest/deadline,
  latest observed main SHA, phase and reason (`idle`, `deadline`,
  `stops-pipeline` or `unknown` as applicable), and PR/issue identifiers when
  available. Tick records expose the current phase and batch times;
  restartPending retains the meaning of the full admission stop, not merely
  a queued update. Log one transition per actual phase change, not per tick.
  Keep the existing final restart and spec 162 started/stopped records and
  reason classification. The first restart-handoff to restart interval stays
  measurable including serving-drain, alongside the full-drain interval;
  useful work during selective drain is not reported as full idle time.

- AC-10. **Regression scenarios exercise the real boundaries.** Given the
  automated suite, when it tests this policy, then it covers AC-1's path
  matrix; empty-active batching before/after four hours; a continuous stream
  of merges not moving the six-hour deadline; a clock jump past it; last
  completion mid-tick and outside it; and a held writing step beside another
  chain progressing verify, both reviews and merge during serving-drain.
  Release the held writer and prove full drain admits no further step, calls
  restart once, and the next Scheduler continues at the saved stage. Also
  cover a standing wake held open, review-to-fix fencing, answered/waiting
  transitions, urgent promotion from each phase, an urgent merge hidden
  earlier in a multi-commit range, metadata failure, and SIGTERM. Use the real
  driveChain in multi-stage handoff tests; injected clocks and finite gates
  replace hours of sleep. Cover the downtime boundary and normal batching's
  continuing liveness with an aged claim control.

## 4. Interfaces and files

Implementation scope (all paths below may change; tools/scheduler/ is sensitive):

- `tools/scheduler/src/service/git.ts`: AC-1 predicate and exact before/after
  SHA range supplied with a successful fast-forward for AC-6. Keep ff-only and
  the fetch serialization intact.
- `tools/scheduler/src/service/restart.ts`: new internal policy/urgency helper
  for the AC-2 to AC-6 phase machine and constants, using the existing
  originating-issue resolver. No new on-disk queue is needed: starting the new
  process already loads the fast-forwarded version.
- `tools/scheduler/src/service/loop.ts`: AC-2 to AC-10 admission, current-step
  tracking, active standing tracking, downtime mark, liveness guard and logs.
- `tools/scheduler/src/chain/driver.ts`: pass the current claim to the
  boundary callback before each step (a callback that ignores its argument
  remains usable); no change to step transitions, reviews or scope gates.
- `tools/scheduler/src/service/host.ts`: AC-7's documentation of when the
  existing restart marker begins; its persisted shape and readers are kept.
- `tools/scheduler/src/github/client.ts` and
  `tools/scheduler/src/github/types.ts`: paginated commit-associated PR
  metadata for AC-6, reusing existing issue-label reads.
- `tools/scheduler/test/service-helpers.test.ts`: change the exact
  fastForwardMain result assertions for the range and extend the predicate
  matrix (AC-1, AC-6). Stage/profile changes remain relevant.
- `tools/scheduler/test/client.test.ts`: associated-PR pagination and metadata
  read failures (AC-6).
- `tools/scheduler/test/loop-1.test.ts`: its immediate ordinary AC-17/spec 170
  pins gain ordinary batching and explicit urgent/deadline fixtures, with
  the real-driver handoff/resume coverage retained (AC-2 to AC-6, AC-8).
- `tools/scheduler/test/loop-4.test.ts`: its spec 104 fixture enters a real
  admission-restricted phase, and gains normal-batching liveness/downtime
  controls (AC-7); existing next-process downtime and no-marker controls stay.
- `tools/scheduler/test/loop-spec-162.test.ts`: make its restart fixtures
  explicitly urgent or reach a deadline instead of assuming every ordinary
  merge stops run immediately (AC-6, AC-9).
- `tools/scheduler/test/driver-2.test.ts`: assert the callback sees each
  updated claim, beside its unchanged AC-31 graceful-stop behavior (AC-4,
  AC-8).
- `tools/scheduler/test/restart-policy.test.ts` and
  `tools/scheduler/test/loop-restart-batching.test.ts`: new deterministic
  policy and multi-chain/standing integration cases (AC-2 to AC-10).
- `tools/scheduler/test/helpers/loop-harness.ts`: controllable commit-range
  metadata and gates for these cases; default no-change ticks stay unchanged.

Searches across repository test/spec files and Rust test sources found the
immediate-restart pins above, not a second implementation outside the
scheduler. Existing host.test.ts restart-marker/union tests remain valid:
the marker's meaning changes at its caller, not its storage. The spec 319
cadence integration has no moved-main fixture and needs no changed count;
the new urgency lookups must not add requests on unchanged-main ticks.

The implementation changes no agents file, schema, systemd unit or stage
prompt. The bin's existing idempotent restart callback and exit-75 path remain.

## 5. Verification

- CI's required test check runs the scheduler tests through the root suite,
  covering AC-10's policy and integration scenarios, the changed restart
  fixtures and the existing host, driver AC-31, cadence and spec 162 controls.
- The implement stage runs the affected test files during development and
  the repository-required final test selector, reporting its output in the PR.
  Tests, not that report alone, hold the acceptance criteria.
- Review reads the diff to confirm that admission uses the current step,
  that serving-drain cannot become an unbounded stream of new writing runs,
  that unknown urgency fails conservatively, and that no review/security or
  failure-budget condition was changed. Review reads required-check results;
  it has no command to run.
- Operational goals for the first complete 24-hour window after deployment
  are a few self-updates rather than 28, less than 30 minutes from first
  handoff to restart in aggregate, and lower stage_minutes_verify. These are
  workload-dependent outcomes, not permission to hide a selective handoff,
  alter the metric, shorten run bounds or call an unobserved day verified.
  The new log fields let the standing reflections compare total handoff and
  full admission-stop time and distinguish urgent exceptions. Deterministic
  tests establish the no-cross-chain-writer admission wait and fixed batch
  window independently of those production measurements.

## 6. Open decisions

None.
