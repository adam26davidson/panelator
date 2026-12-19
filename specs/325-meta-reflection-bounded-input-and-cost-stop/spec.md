# 325. Bounded meta-reflection input and no unchanged cost-bound retry

Status: written for issue #1290. Amends built [008-agent-registry](../008-agent-registry/spec.md) AC-3 by AC-4; built [028-reflection-agents](../028-reflection-agents/spec.md) AC-3 by AC-3, AC-5 by AC-1 and AC-2, and AC-10 by AC-4 and AC-5; and built [181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md) AC-6 by AC-4. The implementation of this spec carries out these amendments.
Class: tooling.
Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) sections 6.1 (standing agents and actionable reflection), 6.2 (reviewed repository changes) and 7 (raw evidence and judging metrics); [008-agent-registry](../008-agent-registry/spec.md) AC-3; [028-reflection-agents](../028-reflection-agents/spec.md) AC-3, AC-5, AC-6 and AC-10; [181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md) AC-6 and AC-7.

## 1. Goal

Let the meta-reflection investigate the metrics and previous reflections without paying to load every issue timeline, old plan and overlapping metric report into its initial context. Keep all that evidence available. Stop a standing wake after a cost-bound result instead of immediately paying for the same work under the same bound again.

### Investigation of December 8 and December 15

The spec stage read the three runs' saved input, prompt, command, outcome, usage and harness events. These are historical observations, not fixtures that CI must obtain from the scheduler host:

| Run id | Model | Prompt bytes (UTF-8) | Definitions / snapshots / plans | Outcome | Reported cost, USD |
| --- | --- | ---: | --- | --- | ---: |
| standing-meta-reflection-1-1796720560321-fallback | claude-opus-5-5 | 1,368,469 | 9 / 22 / 17 | ok | 5.3222868 |
| standing-meta-reflection-1-1797327365699 | claude-fable-5-2 | 2,001,608 | 22 / 39 / 33 | bounds, max budget reached | 14.4200114 |
| standing-meta-reflection-2-1797327677682 | claude-fable-5-2 | 2,033,331 | 22 / 40 / 33 | bounds, max budget reached | 14.4585114 |

All three commands passed `--max-budget-usd 8`. The two December 15 result events have subtype `error_max_budget_usd` and terminal reason `budget_exhausted`. Their model usage reports 874,339 and 884,541 cache-creation input tokens; their assistant messages contain only three and four tool calls respectively, not a long investigation. The successful run used the cheaper quota fallback. The total reported cost of the failed pair is **28.8785228 USD**, not a verified ceiling of 16 USD. The harness's budget termination is not a guarantee that its reported cost cannot exceed the configured threshold; this spec does not change the provider's enforcement or reinterpret recorded costs.

The first failed input's compact reflection object was 1,995,218 bytes, against 1,362,706 on December 8. Its largest sections were `all_plans` (696,365 bytes, formerly 370,440), `issues` (571,436, formerly 619,592) and `snapshots` (530,387, formerly 271,175). There were fewer qualifying issue timelines, 109 against 198: growth was principally historical plans, overlapping snapshots and the expanded metric set, not simply more issues in the current week.

The retry kept the period start, the model and the bound, but rebuilt the input at a later end time. It was not byte-identical: it included one more snapshot, and was slightly larger. It still made no plan. The saved parameter value was `schedule.meta-reflection = 7d`; the definition's default remains `30d`.

**Decision (agent's call).** Keep the existing model, tier, schedule mechanism and 8 USD bound. Replace bulk initial injection with a bounded overview and complete, locally readable evidence. Raising the bound alone would leave the growing six-month input problem intact, and changing the cadence would not fix it. Treat a cost-bound judgement as terminal for that standing wake, not as a transient outage or a request for a more expensive retry. This is a reversible implementation choice, not a new spending allowance or a product decision.

## 2. Out of scope

- Changing the delivery or charter reflection's prompt presentation, canonical reflection data, metric definitions, metric queries, snapshot recording or six-month history window.
- Dropping raw events, shortening the reflection period, capping the canonical issue list, deleting old plans or deduplicating historical reports in a way that loses what a run saw.
- Raising any cost bound, changing models, altering schedule parameters or locks, forcing a live run, or changing the issue-chain retry rules.
- New console screens, new tool permissions, direct GitHub access for standing agents, live paid harness tests, or provider-side hard-cap enforcement.

## 3. Acceptance criteria

- AC-1. **Complete evidence remains available without bulk prompt injection.** Given a meta-reflection standing run with a validated canonical reflection input, when the runner prepares its actual run directory, then it saves the full standing envelope in `input.json` as today, unchanged by the presentation step. Before launching the harness, it also writes readable evidence under that run directory and builds an overview with `format: "meta-reflection-overview-v1"`, the agent, period, canonical input path and a section manifest. Each canonical reflection field has a manifest entry identifying its absolute local path and whether it is an array or a single value; an array entry gives its exact total count and the deterministic mapping from its zero-based index to its evidence file. Array elements are stored individually as pretty-printed JSON; single values are pretty-printed JSON files. All fields, array elements, long strings, nulls and original array order can be recovered exactly, including retired definitions and every historical snapshot and plan. Filenames are made from scheduler-owned field names and numeric indexes, never model-written titles or paths. No external service or additional tool is needed to read the files.

  Given a quota fallback or a fresh run after a lost repair session, then evidence references in its overview name files in its own actual run directory, not the directory of a removed standing worktree or an assumed original run. Evidence and the canonical input are written before the adapter starts. An evidence-write failure starts no harness. Existing run retention applies; no new cleanup exemption is added. A repair reply still uses its short repair prompt rather than re-injecting the evidence.

  The full canonical object continues to be validated as `reflection-input` and supplied to reflection application, notably its complete `open_questions`. Delivery and charter rendering, and the canonical `buildReflectionInput` result for every reflection, remain unchanged. The overview is a runner-owned presentation, not a replacement for the canonical input schema.

- AC-2. **The overview has an enforced size limit and honest coverage.** Given a canonical meta input of any size that can be built, when its overview is serialized as compact JSON, then it is at most **96 KiB** in UTF-8. The complete rendered initial meta prompt, including the standing prompt and final-response instruction, is at most **128 KiB**. These are named constants, not prompt advice. The renderer does not expand the canonical envelope, pending events, parameter store or historical arrays elsewhere in that prompt. If even the mandatory manifest and fixed prompt cannot fit, preparation fails before a paid launch rather than truncating JSON or silently violating the bound.

  The overview contains deterministic, scheduler-computed previews, prioritized as follows: current metric report (including goal, rationale, bucket values, sample counts and gaps); latest plans with their item identities and filed/pointed-at fates; open questions; metric-definition inventory; historical plan index; snapshot inventory; open bot issue index; and the remaining small context fields. The historical inventories identify their times and agents and link to the original entries; plan previews identify plan issues and item issues. It also reports qualifying issue count and aggregate run outcomes and cost over those timelines, with their full timelines available through the manifest. No LLM is used to summarize evidence.

  Previews admit whole JSON entries within the byte budget in a stable order, latest first for histories, with each entry linked to its canonical index. Preview prose may be shortened to at most 240 Unicode code points, explicitly marked as shortened; identifiers, metric values, counts and timestamps are not shortened or fabricated. Each preview reports its total and shown entry counts and whether it is complete. A section or oversized record that cannot fit is represented by its manifest and explicit incomplete coverage, never by an apparently complete empty list or a statement that there is no data. The manifest always covers the entire input, independently of preview admission. Identical canonical data and run paths give identical overview JSON. Full evidence is never shortened by these preview limits.

- AC-3. **The meta prompt works from the overview.** Given the meta definition, when its prompt is rendered, then it explains the overview and evidence manifest, tells the agent to read the current metrics and its previous plan before choosing work, and to read targeted definition, historical report, plan or timeline files when a conclusion needs them. It says not to bulk-read every evidence file or reconstruct the entire historical input in context. A preview's incomplete coverage is not evidence that omitted work, questions or data do not exist; a conclusion depending on omitted detail must read it, or state the limitation and defer the item. The agent should return a small actionable plan from verified evidence rather than exhaust the budget trying to investigate everything. It may return valid JSON as its final response as today.

  The existing metric-validity, gaming, plan-follow-through, evidence-adequacy and cadence questions remain. So do the ranking, duplication, rationale and no-direct-action rules, the read-only tool boundary, and scheduler filing of issues. The definition retains `timeout_min: 45`, `max_turns: 80`, `max_cost_usd: 8`, its existing model and tier, and its `30d` default trigger; the parameter store remains authoritative for the effective interval.

- AC-4. **A standing cost-bound result gets no unchanged retry.** Given any standing agent, on its first attempt or with a retry already owed, when the final harness judgement is outcome `bounds` and reason exactly `max budget reached`, then `costBoundReached(judgement)` in the retry helpers returns true and the wake is settled as failed immediately. It gets no fresh next-tick retry, repair turn or automatic fallback because of that result. This also applies when that judgement ends an already-started quota fallback or JSON repair. A result file present beside the cost-bound judgement does not make the run successful and is not applied.

  The scheduler records that attempt's `agent.run` as failed and keeps its actual usage record, writes failed `last_run`, advances `next_run` using the current schedule parameter, resets `failures` to zero, increments `failed_runs` once, clears only events that attempt received and clears `running` and quota in-flight state as usual. Concurrently received events survive. A reflection keeps its saved period start and plan key, cleared only on success, so the next scheduled run still covers the unsuccessful period. An ordinary tick before the next schedule with no new triggering event launches nothing. No new durable state field is needed.

  Given a turn bound, timeout, invalid result, other ordinary failure, prompt-too-long refusal, rate limit, authentication failure, network outage or successful result (even one reporting a cost above its threshold), then this cost-bound rule does not reclassify it. Existing handling, including the separate no-retry prompt-too-long case, quota postponement, repair rules, transient backoff and chain-stage retries, remains unchanged. The predicate requires both the outcome and reason; it does not guess from cost, a substring in an error or the generic `bounds` outcome.

- AC-5. **The single failure is reported truthfully.** Given AC-4, when the standing wake is settled, then it logs one `standing-no-retry` record with agent, reason `max budget reached`, actual run id, configured `max_cost_usd` and reported `cost_usd` (null when unknown). It appends one finding whose `what` is `standing agent <name> failed without retry: max budget reached`, `where` is `agents/standing/<name>.md`, and `noticed_how` is `standing run cost bound`. Its evidence names the error, actual run id, configured threshold and reported cost, without claiming the threshold was the exact spend. One notification is submitted through the existing standing notifier with text saying `failed without retry`, keyed as `<name>:failed:max budget reached`; normal suppression still applies. The finding excludes its originating agent as existing failure findings do. A later successful wake clears failure/outage notification conditions as today. Other failure findings keep their existing wording.

- AC-6. **Offline regressions demonstrate both halves.** Given the unit and fake-harness worlds below, when CI's tests run, then they cover:
  1. Lossless reconstruction from evidence for empty arrays, nulls, repeated snapshots with differing values, old plans, long multilingual prose and every canonical field; original ordering and unchanged canonical input/application data; stable preview serialization and explicit shortened/incomplete flags.
  2. A synthetic input shaped like December 15: at least 22 definitions, 40 overlapping snapshots, 33 complete plans, 109 qualifying timelines and 190 open issues, with canonical compact input at least 2,000,000 bytes. Also a larger case with at least ten times the historical snapshots, plans and timelines and a single record too large for a preview. Both obey the same overview and rendered-prompt bounds, preserve every evidence entry, and do not inline a sentinel found only in a historical body or timeline. Fixtures are generated in temporary directories, not read from the scheduler's state or copied wholesale from private run records.
  3. The real runner preparing an initial meta run, a fallback run id and a fresh repair fallback: all references exist before the fake adapter is invoked, live under the actual run directory, and are readable there; the initial prompt is bounded and the short repair prompt stays short. The canonical `input.json` remains complete. Non-meta prompts are unchanged. Existing standing tool restrictions remain in force.
  4. The exact cost-bound predicate and Claude's existing `error_max_budget_usd` mapping. A first cost-bound failure and one with `failures: 1` each settle with one actual launch, one failed-run increment, truthful finding/notification and no second launch on a subsequent ordinary tick. Include an unknown cost and a reported cost exceeding the configured threshold.
  5. A repair or quota fallback ending on the cost bound settles without another attempt. An otherwise-valid result file is not applied. The next scheduled reflection run retains the unsuccessful period/key and can file a valid plan, then clears the reflection state and failed-run count. An event delivered during the failed attempt remains pending.
  6. Negative cases for max turns, timeout, other failure and the same reason with a different outcome; and existing prompt-too-long, rate-limit, transient-error, repair, complete-timeline and reflection-application regressions.

## 4. Interfaces and files

Implementation may change or add only the following sensitive files:

- `agents/standing/meta-reflection.md`: overview/evidence reading instructions and removal of redundant full parameter interpolation (AC-3); bounds, model, trigger and tool authority stay as they are.
- `tools/scheduler/src/reflection/meta-input.ts` (new): bounded deterministic presentation and complete evidence materialization, with the size constants and preview rules (AC-1, AC-2).
- `tools/scheduler/src/runner/run.ts`: prepare the meta presentation in the actual run directory before rendering/spawn, preserve the canonical saved input, and enforce the final prompt bound; non-meta and reply rendering stay as they are (AC-1, AC-2).
- `tools/scheduler/src/runner/retry.ts`: export the narrowly matched cost-bound predicate, without changing chain retry decisions (AC-4).
- `tools/scheduler/src/standing/run.ts`: settle cost-bound wakes once and report them accurately, retaining normal cleanup and reflection-period handling (AC-4, AC-5).
- `tools/scheduler/test/meta-reflection-input.test.ts` (new): reconstruction, large generated inputs, deterministic previews and byte limits (AC-6.1, AC-6.2).
- `tools/scheduler/test/run.test.ts`: runner presentation, artifact-before-spawn and actual-run-directory/fresh-repair coverage, non-meta and reply isolation (AC-6.3).
- `tools/scheduler/test/standing.test.ts`: definition/prompt assertions and single-wake cost-bound lifecycle, received-event preservation and negative cases (AC-6.4, AC-6.6).
- `tools/scheduler/test/retry.test.ts`: predicate truth table (AC-6.4, AC-6.6).
- `tools/scheduler/test/adapters-claude.test.ts`: pin the existing budget-error mapping; no adapter production change is needed (AC-6.4).
- `tools/scheduler/test/standing-wakes.test.ts`: repair ending at its cost bound, with no later retry (AC-6.5).
- `tools/scheduler/test/reflection-recovery-e2e.test.ts`: meta overview plus complete canonical input, cost-bound fallback, retained period/key and later successful plan application (AC-6.3, AC-6.5).

The spec PR adds this directory, the parent's child bullet and the amendment marks on specs 008, 028 and 181. Those marks are not implementation edits. No new input schema, event schema, agent-state field or parameter is introduced. Runtime evidence is under each run's existing state directory, outside the repository. The canonical reflection builder in tools/scheduler/src/reflection/input.ts and its complete-timeline tests in tools/scheduler/test/reflection.test.ts remain unchanged.

Searches covered the earlier specs' numbers and changed criteria, meta-reflection definition references, imports of the retry/standing/runner sources, budget-error and failure-report literals, and test files across the repository. The existing definition assertions in standing.test.ts pin the unchanged bound. The meta recovery test inspects canonical metric definitions and must continue to do so while gaining prompt-presentation assertions. Existing failed-twice tests describe other failures and remain valid; new cost-bound assertions belong to the files listed above. No existing test requires bulk meta history in the rendered prompt.

## 5. Verification

- Implementation adds the offline tests of AC-6. They run through the repository's `pnpm test` and CI's required `test` check; no paid run, host-state access, credential, physical check or GitHub mutation is needed to prove the criteria.
- The implement stage runs the prescribed affected/full repository verification and reports its output in the PR description. The claims do not replace the tests.
- Review reads the diff and tests to check that canonical completeness, raw history, maintainer questions, read-only authority, budget and effective schedule are preserved; that only meta initial rendering is compacted; and that the cost-bound exception cannot alter chain-stage or unrelated standing retry decisions. Review reads required-check conclusions rather than running commands.
- A later live meta plan is operational follow-up, not a condition that forces a paid run during implementation or review. These bounds reduce initial context; they do not promise every provider/model investigation will finish under 8 USD.

## 6. Open decisions

None.
