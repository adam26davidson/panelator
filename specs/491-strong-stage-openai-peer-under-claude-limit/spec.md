# 491. A strong-tier stage with an approved OpenAI peer runs on it under a Claude limit: the rule of PR #1232, written down

Status: written 2026-12-26 for issue #1501 (a possible design flaw, settled by
[ADR 0044](../../docs/decisions/0044-strong-stage-runs-on-its-openai-peer-under-a-claude-limit.md)).
Amends [013-quota-planning](../013-quota-planning/spec.md) AC-9 (AC-1 here)
and [001-scheduler-core](../001-scheduler-core/spec.md) AC-25 (AC-3 here).
Both are built (spec 013's issue #24 is closed, and spec 001 is the scheduler
core that runs this chain), so the marks are plain. This is not a correction:
it changes what those two criteria ask, and it marks spec 001, a sensitive
path that neither names for this.
Class: debt. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0044](../../docs/decisions/0044-strong-stage-runs-on-its-openai-peer-under-a-claude-limit.md)
(the record this spec carries: the maintainer's pull request #1232 of
2026-12-17 and its description);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (the
Claude fallback under a model-only limit, and its amendments of 2026-11-17 and
2026-12-17);
[ADR 0023](../../docs/decisions/0023-window-plan-deferral-routed-as-known-session-limit.md)
(which first described the rule and left ADR 0003 alone);
[delivery-system design](../../docs/delivery-system-design.md) section 8
(token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions);
[306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md)
AC-2 (a full window is routed by the same rule).

## 1. Goal

On 2026-12-17 the maintainer merged pull request #1232 by hand. Since then a
strong-tier Claude stage that names an approved OpenAI model as its `fallback`
runs on that model when a limit blocks its own, a session or weekly limit
included. Three binding texts still said the opposite: ADR 0003 ("A limit
shared by all Claude models (session, weekly) never triggers this", "a
strong-tier stage is still never moved to an OpenAI model"), spec 013 AC-9
("Given a session or weekly limit (key `claude`), then no Claude model is used
and AC-5 to AC-7 apply") and spec 001 AC-25 ("it is not retried on a weaker
model but postponed"). The rule itself was written nowhere but in the code. An
agent that reads one of the three texts, in a spec, a review or a security
review, is told that `main` breaks a maintainer decision.

This spec states the rule as acceptance criteria, exactly as `main` has it,
and the three texts point to it. The spec's pull request writes the documents:
ADR 0044, the amendment in ADR 0003 and the marks on spec 013 AC-9 and spec 001
AC-25. The implementation changes no behaviour. It corrects the one source
comment that still gives the old rule and adds the tests that hold the rule to
these criteria, so that a later change to it fails a test that names this
spec.

## 2. Out of scope

- Any change to what the scheduler does. Every criterion below describes
  `main` at commit 6a40c346. If the implementation finds a criterion that
  `main` does not meet, it changes no deciding line: the plan returns the
  difference as a spec gap.
- Which stage names which peer, and which models are peers. That is the
  maintainer's, set in the stage definitions under agents/stages/ and in
  tools/scheduler/src/types.ts. This spec fixes none of it and no test here
  reads the stage files (tools/scheduler/test/stages.test.ts already pins
  them).
- A peer for a rescue or a standing agent, a third peer, or another order of
  the models: each is a choice of model and a question for the maintainer
  (ADR 0044, consequences).
- A launch the window plan defers (spec 306 and spec 380), the forecast of the
  OpenAI windows that a launch on a peer passes (spec 381), the hold for a
  pipeline-stopping chain (spec 370), and the wait and its records when no
  model is free (spec 013 AC-5 to AC-7, spec 260 AC-9, spec 344). They apply
  as they do today.
- The text of tools/README.md on the rule (spec 306 AC-7; it already gives
  the rule), and `agents/parameters.yaml`, whose two `quota.model_limit_fallback`
  descriptions are still right about the Claude fallback.
- The predecessor's docs/process-spec.md section 6.5 and the other specs that
  cite spec 013 AC-9 for the Claude fallback (specs 190, 306, 344): none of
  them says a shared limit moves nothing to OpenAI.

## 3. Acceptance criteria

Terms. A stage's *request* is what the launch decision is given for it: tier,
harness, model, `fallback` and `independent`. *Astra* is
`openai/gpt-6.3-astra` and *Sol* is `openai/gpt-6.1-sol`; the two are the
*peers*. The *Claude fallback model* is the value of
`quota.model_limit_fallback_model` (default `claude-opus-5-5`). A model is
*blocked* when `blocking` in tools/scheduler/src/quota/book.ts returns a limit
for it at that time. A *model limit* is a blocking limit of scope `model` (the
Fable limit). Every other blocking limit is treated as a *shared limit*: scope
`session` or `weekly` under the key `claude`, which blocks every Claude model,
and scope `unknown`.

**The rule**

- AC-1. **Which model a blocked strong-tier Claude stage moves to.** Given a
  request with tier `strong` and harness `claude` whose model is blocked, when
  `modelLimitFallback` is asked for it, then it returns the first of these
  that applies, and `null` when none does:

  1. nothing, and the answer is `null`, when the blocking limit is a model
     limit and `quota.model_limit_fallback` is false;
  2. Astra, when the request is not independent, names Astra as its
     `fallback`, and Astra is not blocked;
  3. the Claude fallback model, when the blocking limit is a model limit and
     that model is set, is a Claude model, is not the request's own model and
     is not blocked;
  4. Sol, when the request is not independent, names Astra or Sol as its
     `fallback`, and Sol is not blocked.

  Given a request whose model is not blocked, whose tier is not `strong` or
  whose harness is not `claude`, then it returns `null`.

  So, with the default parameters (the model named in a row is the request's
  own; "all OpenAI" is a limit under the key `pi:openai`, which blocks both
  peers):

  | Request | Limit on its model | Also blocked | Result |
  | --- | --- | --- | --- |
  | Fable, `fallback` Astra | model | nothing | Astra |
  | Fable, `fallback` Astra | model | Astra alone | `claude-opus-5-5` |
  | Fable, `fallback` Astra | model | Astra alone and `claude-opus-5-5` | Sol |
  | Fable, `fallback` Astra | model | all OpenAI and `claude-opus-5-5` | `null` |
  | Fable, `fallback` Astra | session | nothing | Astra |
  | Fable, `fallback` Astra | session | Astra alone | Sol |
  | Fable, `fallback` Astra | weekly | all OpenAI | `null` |
  | Fable, `fallback` Sol | model | nothing | `claude-opus-5-5` |
  | Fable, `fallback` Sol | model | `claude-opus-5-5` | Sol |
  | Fable, `fallback` Sol | session | nothing | Sol |
  | Fable, `fallback` Sol | weekly | nothing | Sol |
  | Fable, `fallback` Sol | session | all OpenAI | `null` |
  | `claude-opus-5-5`, `fallback` Sol | model | nothing | Sol |
  | Fable, no `fallback` | model | nothing | `claude-opus-5-5` |
  | Fable, no `fallback` | session | nothing | `null` |
  | Fable, `fallback` Sol, independent | model | nothing | `claude-opus-5-5` |
  | Fable, `fallback` Sol, independent | session | nothing | `null` |

  and with `quota.model_limit_fallback` false, a request for Fable with
  `fallback` Astra gets `null` under a model limit and Astra under a session
  limit: the parameter governs the model limit only.

  Three things follow and are part of this criterion. A shared limit never
  gives a Claude model, since step 3 asks for a model limit. A shared limit
  gives a peer to a request that names one, which is what spec 013 AC-9's
  "then no Claude model is used and AC-5 to AC-7 apply" did not say: AC-5 to
  AC-7 of spec 013 now apply only when this rule gives `null`. And a request
  whose peer is Astra takes Astra before the Claude fallback model under a
  model limit, where spec 013 AC-9 named the Claude fallback model alone.

- AC-2. **Where the rule is applied.** The one function of AC-1 decides in
  each of these places, and nothing else moves a strong-tier Claude stage that
  is not independent to another model because of a limit (a launch the window
  plan defers is routed by the same function, spec 306 AC-2):

  - *Before a launch.* Given a launch decision (`planLaunch`) for a request
    whose model is blocked, when AC-1 gives a model, then the launch goes
    ahead as a launch on that model, on the `pi` harness for a peer and the
    `claude` harness for a Claude model, with the note `{ kind:
    "quota-fallback", from: <the request's model>, key: <the blocking limit's
    key> }`, and the checks the decision makes after that apply to it as to
    any launch. When AC-1 gives `null`, the decision is the wait of spec 013
    AC-5 to AC-7 to the blocking limit's reset.
  - *When a run meets the limit.* Given a run of such a stage that ends rate
    limited, when AC-1, asked with the book as it is after that run, gives a
    model, then the stage is retried once on it if the run cost at most
    `retry_cost_limit_usd` (spec 001 AC-25's capped retry), and is otherwise
    postponed to the next tick, where the launch decision moves it (spec 190
    AC-1 and AC-5, with the exceptions of spec 190 AC-4 and spec 306 AC-4).
    When AC-1 gives `null` the stage is postponed.
  - *A rescue.* Given a rescue run, then its request carries tier `strong`,
    no `fallback` and `independent` false, whatever its stage's definition
    says, so AC-1 can give it the Claude fallback model under a model limit
    and nothing under a shared limit (ADR 0003, amendment of 2026-11-17).
  - *A standing agent.* Given a standing agent's run that ends rate limited,
    then AC-1 is asked without a `fallback`, with the same result as for a
    rescue.

  An independent stage keeps its own rule: it runs on its own `fallback` when
  its model is blocked or its run is rate limited, whatever its tier (spec 006
  AC-26). A standard-tier stage keeps spec 001 AC-25 as spec 344 amended it.

- AC-3. **Which fallback a strong-tier stage may name.** Given a stage
  definition with tier `strong` that is not independent (`independent` absent
  or false), when it is parsed, then a `fallback` is accepted only when the
  definition's kind is `agent`, its harness is `claude` and the `fallback` is
  Astra or Sol; any other `fallback` on such a definition is refused with the
  error `a strong-tier stage may not name a fallback unless independent`, as
  before. A standing agent's definition (kind `standing`) passes the same
  check, so a strong-tier standing agent that is not independent names no
  `fallback` at all. A stage that names a peer is retried or
  launched on it as AC-1 and AC-2 say. This is what replaces spec 001 AC-25's
  "given the stage is tagged `tier: strong`, then it is not retried on a
  weaker model but postponed": a strong-tier stage is moved to another
  vendor's model only when its definition names that model and the model is
  one of the two the maintainer approved, and is postponed otherwise.

**The record**

- AC-4. **The three texts point to the rule.** Given `main` after this spec's
  pull request, then:

  - docs/decisions/0044-strong-stage-runs-on-its-openai-peer-under-a-claude-limit.md
    exists, attributes the rule to the maintainer's pull request #1232, quotes
    that pull request's description and says why no question was asked;
  - docs/decisions/0003-opus-fallback-on-model-limit.md keeps every sentence
    it had, carries an `Amended by:` line, a note after each of the two
    sentences that no longer hold, and a section "Amendment 2026-12-17" that
    gives the rule in short and points to ADR 0044;
  - spec 013 AC-9 and spec 001 AC-25 each begin with a mark `Amended by
    [491-strong-stage-openai-peer-under-claude-limit](...)`, naming AC-1 and
    AC-3 here, with their earlier text unchanged after it;
  - the last consequence of ADR 0023 says that this was done.

  These are written by the spec's pull request, and the implementation
  changes none of them.

- AC-5. **The source comment gives the rule.** Given
  tools/scheduler/src/runner/retry.ts, whose comment above `retryDecision`
  says for AC-25 "strong tier is postponed rather than moved to a weaker
  vendor's model" and for spec 013 AC-9 that `modelLimitFallback` is "the
  next-best Claude model when only the stage's model is limited", when the
  implementation is merged, then that comment says instead that a strong-tier
  stage is postponed unless `modelLimitFallback` gives a model, that this
  model is the Claude fallback model under a model limit or the stage's
  approved OpenAI peer under any limit, and names spec 491 AC-1; and the words
  `weaker vendor` appear in no file under tools/scheduler/src/. Only comment
  lines of that file change.

**The tests**

- AC-6. **Tests hold the rule to these criteria.** Given the suite after the
  implementation, then:

  - tools/scheduler/test/quota.test.ts has a group whose title names
    `modelLimitFallback` and `spec 491 AC-1`. It calls `modelLimitFallback`
    itself, with books it builds for the purpose, and asserts the result of
    every row of AC-1's table, the two results with
    `quota.model_limit_fallback` false, and `null` for a request whose model
    is not blocked, for a standard-tier request and for a request on the `pi`
    harness. Each row is told apart in the test's output (a case per row, or a
    message per assertion that names the row).
  - tools/scheduler/test/stages.test.ts has a case whose title names
    `spec 491 AC-3`. On a minimal strong-tier definition that is not
    independent it asserts that `fallback: openai/gpt-6.3-astra` and
    `fallback: openai/gpt-6.1-sol` each parse on the `claude` harness and
    give a definition with that `fallback`, and that another OpenAI model
    name as `fallback` is refused with the error of AC-3.

  The existing tests of the launch, the retry, the rescue and the standing
  agent (AC-2) stay as they are: no assertion of theirs is made false, and
  their titles that cite `AC-9` or `AC-25` are still true of what they assert.

- AC-7. **Nothing that decides changes.** Given the implementation's pull
  request, then the files it changes are tools/scheduler/src/runner/retry.ts
  (comment lines only), tools/scheduler/test/quota.test.ts and
  tools/scheduler/test/stages.test.ts (additions only), and no other file;
  and every case AC-6 adds passes against the sources of `main` as they were
  before it.

## 4. Interfaces and files

No interface changes: no function, parameter, record, log line or stored file
is added, removed or changed. No persistent data store is added, moved or
reclassified.

Files the implementation changes, all under the sensitive path
tools/scheduler/:

- `tools/scheduler/src/runner/retry.ts`: the comment above `retryDecision`
  (AC-5). No code line.
- `tools/scheduler/test/quota.test.ts`: the new group on `modelLimitFallback`
  (AC-6, AC-1).
- `tools/scheduler/test/stages.test.ts`: the new case on the peers a
  strong-tier stage may name (AC-6, AC-3).

Files the implementation reads and does not change, written here without
backticks for that reason: tools/scheduler/src/quota/book.ts
(`modelLimitFallback`, `limitRoute`, `blocking`, `planLaunch`),
tools/scheduler/src/stages/definition.ts (the check of AC-3),
tools/scheduler/src/types.ts (`ASTRA`, `STRONG_OPENAI_FALLBACK`),
tools/scheduler/src/chain/driver.ts and tools/scheduler/src/standing/run.ts
(the callers of AC-2), and the stage definitions under agents/stages/.

Files this spec's own pull request writes, and the implementation does not
touch: this spec; docs/decisions/0044-strong-stage-runs-on-its-openai-peer-under-a-claude-limit.md;
docs/decisions/0003-opus-fallback-on-model-limit.md;
docs/decisions/0023-window-plan-deferral-routed-as-known-session-limit.md;
the marks on specs/013-quota-planning/spec.md AC-9 and
specs/001-scheduler-core/spec.md AC-25; and this spec's bullet in the
`## Children` section of docs/delivery-system-design.md.

The tests that pin what is amended. The test files of the whole repository
were searched for spec 013's AC-9 and spec 001's AC-25, for
`modelLimitFallback` and for the two peers' names. The hits are in
tools/scheduler/test/quota.test.ts, tools/scheduler/test/driver-1.test.ts,
tools/scheduler/test/retry.test.ts, tools/scheduler/test/stages.test.ts,
tools/scheduler/test/standing.test.ts and tools/scheduler/test/e2e-8.test.ts.
Pull request #1232 changed their assertions when it changed the rule, so each
asserts what `main` does and none is made false by this spec, which changes no
behaviour. No test calls `modelLimitFallback` directly and none parses a
minimal definition with a peer; AC-6 adds both, in the two test files listed
above.

## 5. Verification

- CI's required `test` check runs the whole suite on the implementation's
  pull request, and with it the group and the case of AC-6. They hold AC-1 and
  AC-3. The existing tests it also runs hold AC-2: in
  tools/scheduler/test/quota.test.ts the cases "uses the strong OpenAI peer
  until Claude resets, waiting if both are limited" and "moves a strong stage
  to the fallback model on a model limit only, as the parameter allows
  (AC-9)"; in tools/scheduler/test/driver-1.test.ts the cases "moves a strong
  stage to the preferred Astra model on a model-only limit, then launches
  there directly (AC-9)", "moves a rescue to the next-best Claude model under
  a Fable limit, then launches there directly (AC-9; ADR 0003 amendment
  2026-11-17)", "never moves a strong stage to another Claude model on a
  weekly limit (AC-9)" and "judges a rescue by the Claude limits alone,
  whatever the state of pi:openai".
- The implement stage writes the tests of AC-6 first and runs the two test
  files alone, before it edits tools/scheduler/src/runner/retry.ts, and gives
  the output in the pull request's description. Every new case passes there,
  since the criteria describe `main`. A new case that fails is a difference
  between this spec and `main`: the implement stage reports it and changes no
  deciding line to make it pass (section 2). The review takes that report as a
  claim; what it rests on is the next two steps.
- The review reads, on the list of changed files it is handed, that the pull
  request changes the three files of section 4 and no other (AC-7), and reads
  in the diff that every changed line of tools/scheduler/src/runner/retry.ts
  is a comment line (AC-5, AC-7) and that the two test files only gain lines.
  With no deciding line changed, the passing `test` check on the pull request
  is the evidence that the new cases pass against `main`'s behaviour.
- The review reads the comment above `retryDecision` at the pull request's
  head against AC-5, and searches the files under tools/scheduler/src/ for
  `weaker vendor`: no hit. (On `main` the one hit there is the line AC-5
  replaces. The search is limited to tools/scheduler/src/; this spec and the
  test files are outside it, and AC-6 asks for no test that holds the words.)
- The review reads the group of AC-6 against AC-1's table, row by row: 17
  rows, the two results with the parameter false, and the three `null`
  requests.
- AC-4 is checked by the review of this spec's own pull request, by reading
  the four documents at its head. `pnpm test:docs` runs on that pull request,
  which is documentation only.

## 6. Open decisions

None.
