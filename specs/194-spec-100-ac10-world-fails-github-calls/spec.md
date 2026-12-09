# 194. Spec 100 AC-10's first world fails its GitHub calls, and section 5 names spec 045 and spec 059 by their paths

Status: written 2026-12-09 from the delivery-system design for issue #406;
specs derived from that design need no maintainer approval (design section 11).
It marks no text. Spec 100 AC-10 already says what its first recorded world
must be, and this spec only makes the test build that world. Its
implementation PR also corrects two garbled paths in
[spec 100](../100-host-outage-pauses-scheduler/spec.md) section 5 in place
(section 4 gives both lines). This is a correction of landed text that says
what spec 100 meant, as [spec 188](../188-spec-099-text-follows-what-landed/spec.md)
made to spec 099. It is not an amendment (spec 039 section 2). Spec 100 is
built (issue #251 closed, PR #387), and nothing it promises changes.
Class: debt. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a host that cannot work pauses the scheduler and spends no issue's
bounds) and section 10 ("Small work skips layers": a debt spec hangs directly
off a top design);
[ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md) (the two
kinds of failure);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-2 (a transient driver step with a failing probe pauses), AC-3 (a paused tick
does only the probe, the sweep, the stop and restart handling and the usage
prune: no token refresh, no fetch, no claim, no run), AC-10's first bullet (the
world this spec builds) and section 5 (the two paths corrected);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-12 (the
`network` helper of the recorded worlds, which fails every GitHub request with
`EAI_AGAIN`);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (an implementation PR may edit a spec that its own spec lists in
"Interfaces and files"; stale text that no newer spec changes is not a mark);
[188-spec-099-text-follows-what-landed](../188-spec-099-text-follows-what-landed/spec.md)
and [193-spec-101-ac5-test-reads-bounds-line](../193-spec-101-ac5-test-reads-bounds-line/spec.md)
(the form of a text correction and of a test-only debt spec).

## 1. Goal

### What is wrong today

On `main` (01e0ebf):

**1. AC-10's first world never fails a GitHub call.** Spec 100 AC-10's first
bullet describes "an issue-track chain at `implement` whose GitHub calls fail
with `EAI_AGAIN` and whose `host` option fails the probe for ten ticks spanning
30 h". The test that records it is the first case of the `describe` block "end
to end: a host outage pauses the scheduler (spec 100 AC-10)" in
`tools/scheduler/test/e2e-10.test.ts` (the file `e2e.test.ts` was later split
into `e2e-1` to `e2e-11`). Its world is
`chainWorld({ files: repoFiles(), host: (tick) => (tick <= 10 ? "EAI_AGAIN" : null), results: { plan: [PLAN], implement: [NETWORK_DOWN, a.implement(9)], review: [APPROVE] } })`.
The pause is triggered by a transient stage result (`NETWORK_DOWN`, spec 092
AC-1), and the world's mock GitHub answers every request throughout. So the
case tests spec 100 AC-2's transient-run trigger, not the step whose GitHub
calls fail. It also cannot see a GitHub request made by a paused tick: such a
request would succeed against the mock and change nothing the case reads. A
regression that made a paused tick refresh the token, fetch origin, read
comments or list issues (all of which spec 100 AC-3 forbids) would pass.

The seam the case needs already exists. `network(w)` in
`tools/scheduler/test/helpers/e2e-chain.ts` replaces the world's client with
one whose fetch throws a DNS failure (`getaddrinfo EAI_AGAIN api.github.com`)
while its `down` flag is set, and moves the world's clock by its `offset`.
Spec 015 AC-12's case "a chain whose GitHub calls fail with EAI_AGAIN for four
steps" (`e2e-5.test.ts`) uses it.

The behaviour itself holds. The spec agent ran the world of section 3 once
against `main`: with `down` set when the plan run returns, the first tick
runs `plan` only and logs one `host-paused` with cause `EAI_AGAIN` and error
`getaddrinfo EAI_AGAIN api.github.com`. The claim waits at `implement` with no
`outage` through nine paused ticks, and a count of the requests reaching the
helper's fetch was unchanged across them. On the tick after `down` is cleared and
the probe passes, implement runs with `attempt` 1, review runs, and PR 9
merges. Only the test is missing.

**2. Two garbled paths in section 5.** Spec 100 section 5's bullet "Marks of
section 4 on ..." names five files. Lines 375 and 376 read
`` `spe../045-standing-agent-waits-out-network-outage/spec.md` `` and
`` `spe../059-full-disk-postpones-runs/spec.md` ``. Neither path exists. The
marks themselves are on the right files (specs 045 and 059 carry spec 100's
marks), so nothing is misdirected. The sibling entries on lines 374 and 377
show the intended form, `specs/NNN-<slug>/spec.md`.

### The fix

- The first case's world fails its GitHub calls through `network(w)` from the
  moment the plan run returns. The case asserts that the pause came from a
  failed GitHub call, and that no GitHub request is made on the nine paused
  ticks. It keeps every other assertion of AC-10's first bullet.
- `network(w)` counts the requests its fetch receives, so a case can assert
  that none was made.
- Lines 375 and 376 of spec 100 read `specs/045-...` and `specs/059-...`. The
  implementation PR corrects them in place.

## 2. Out of scope

- Any change to a source file under `tools/scheduler/src/`. Spec 100's
  paused branch (`#pausedTick` in `tools/scheduler/src/service/loop.ts`) is
  believed to make no GitHub request (section 1). If AC-3 below fails on the
  implementation branch, that is a breach of spec 100 AC-3, which the
  implementation stage reports as a finding rather than fixing here.
- The other cases of the spec 100 `describe` block in `e2e-10.test.ts`, the
  spec 015 AC-12 cases in `e2e-5.test.ts`, and the `NETWORK_DOWN` result,
  which other cases still use.
- Any change to spec 100's text other than the two paths: its AC-10 already
  describes the world this spec builds. Section 5's other stale name
  (`e2e.test.ts`, since split into `e2e-1` to `e2e-11`) is left as it is, as
  are its status line, its marks on other specs, and every criterion.
- Writing a mark on spec 100. The corrections say what spec 100 meant, not
  something a newer spec changes. A mark naming spec 194 would send a reader
  to a spec that only repeats spec 100.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`, are not touched.

## 3. Acceptance criteria

- AC-1. **The world fails its GitHub calls, not a run.** Given the first case
  of the `describe` block "end to end: a host outage pauses the scheduler
  (spec 100 AC-10)" in `tools/scheduler/test/e2e-10.test.ts`, when it builds
  its world, then the world is
  `chainWorld({ files: repoFiles(), host: (tick) => (tick <= 10 ? "EAI_AGAIN" : null), results: { plan: [() => { n.down = true; atDown = n.requests; return PLAN; }], implement: [a.implement(9)], review: [APPROVE] } })`
  with `n = network(w)` called right after it, where `atDown` is a number
  the case declares. No result in the world is
  `NETWORK_DOWN` or any other transient run result. The world's clock is
  moved by `n.offset` (the case's `clock(w)` helper is not used for this
  world, since `network` already sets `w.deps.now`). The credential-check
  agent is paused as today. The case's title becomes "ten ticks over 30 h
  with GitHub calls failing with EAI_AGAIN and the probe failing release
  nothing, spend nothing, and the chain merges once the host is back".
- AC-2. **The pause comes from a failed GitHub call.** Given the world of
  AC-1, when the first tick ends, then: `w.adapter.ran` is `["plan"]`;
  `n.requests` is greater than `atDown` (at least one GitHub request was
  made, and failed, while `down` was set); the
  service log has exactly one `host-paused` record, with `cause`
  `"EAI_AGAIN"` and an `error` containing `api.github.com`; and the claim's
  `state.stage` is `"implement"`.
- AC-3. **A paused tick makes no GitHub request.** Given the count
  `n.requests` read after the first tick, when ticks 2 to 10 run, each 3 h
  of fake clock after the last (`n.offset` is 27 h after them, as today),
  then `n.requests` is unchanged after tick 10, and `w.adapter.ran` is still
  `["plan"]`.
- AC-4. **AC-10's other expectations stay.** Given the state after tick 10,
  then the case asserts, as today: the claim carries no `outage`;
  `state.chainFailures` is null; `ledgerOf(claim.state)` equals the ledger
  read after the first tick; the service log has no `chain-error`,
  `transient-outage`, `transient-outage-ceiling` or `stale-claim` record,
  one `host-paused` and one `host-paused-notice`; one `infra` notification
  (`issue` 0, `label` `"host"`); one `infra_alarm` with kind `host_outage`
  and cause `EAI_AGAIN` on infra health's pending events; `host.json`'s
  `paused` has cause `EAI_AGAIN` and `notified` true; and no escalation file
  for issue 7.
- AC-5. **The chain resumes and merges once the host is back.** Given the
  state after tick 10, when the case clears `n.down`, adds 3 h to
  `n.offset` and ticks once more, then the chain settles (`expectSettled`)
  and: one `host-resumed` record; `host.json` has `paused` null and a
  downtime interval with reason `host`; `w.adapter.ran` is
  `["plan", "implement", "review"]`; the last `stage` record for `implement`
  has outcome `ok` and `attempt` 1; no `chain-error` record; and
  `w.mergeRequests` is `[9]`. `n.requests` is greater than its count after
  tick 10, so the counter sees the client the scheduler uses.
- AC-6. **The helper counts requests.** Given `network(w)` in
  `tools/scheduler/test/helpers/e2e-chain.ts`, then the object it returns
  carries `requests`, starting at 0. Its fetch adds one on every call, before
  it checks `down`, so a failed request is counted too. Its doc comment says
  so. Its other behaviour (`down`, `genuine`, `offset`, the replaced client,
  the clock) is unchanged, and the cases that already use it pass unchanged.
- AC-7. **The assertion catches a regression.** Given a GitHub request added
  to the paused branch (for example `await d.gh.listComments(7).catch(() => {})`
  at the top of `#pausedTick` in `tools/scheduler/src/service/loop.ts`), when
  `e2e-10.test.ts` runs, then the first case fails on AC-3's expectation.
- AC-8. **Spec 100 section 5 names the two specs by their paths.** Given
  `specs/100-host-outage-pauses-scheduler/spec.md` on the implementation
  branch, when an agent reads section 5's bullet "Marks of section 4 on
  ...", then it names
  `` `specs/045-standing-agent-waits-out-network-outage/spec.md` `` and
  `` `specs/059-full-disk-postpones-runs/spec.md` ``. No line of the file
  contains `spe../`. Every other line of the file reads as on `main`.
- AC-9. **The test suite passes.** Given the change, when `pnpm test` runs
  from the repository root, then it passes, including
  `e2e-event-kinds.test.ts` (spec 026 AC-2), which reads the worlds `e2e-10`
  records, and the design-tree check for specs 100 and 194.

## 4. Interfaces and files

The implementation PR edits exactly these files:

- `tools/scheduler/test/e2e-10.test.ts`: the first case of the spec 100
  AC-10 `describe` block, as AC-1 to AC-5 describe. `network` is imported
  from `./helpers/e2e-chain.ts`. `NETWORK_DOWN` stays imported, because other
  cases in the file use it.
- `tools/scheduler/test/helpers/e2e-chain.ts`: `network(w)` gains the
  `requests` counter and one sentence in its doc comment (AC-6).
- `specs/100-host-outage-pauses-scheduler/spec.md`: lines 375 and 376 of
  `main` (01e0ebf), which read

  ```
    `spe../045-standing-agent-waits-out-network-outage/spec.md`,
    `spe../059-full-disk-postpones-runs/spec.md`,
  ```

  become

  ```
    `specs/045-standing-agent-waits-out-network-outage/spec.md`,
    `specs/059-full-disk-postpones-runs/spec.md`,
  ```

  keeping the two-space indentation (AC-8). No other line of the file
  changes.

No source file, schema, prompt, stage definition or parameter changes.
`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`), so the
security review runs on the implementation PR (spec 006 AC-9). The only
sensitive paths this spec's implementation touches are the two test files
above. Nothing here changes the charter, a protected maintainer decision, the
sensitive-path list, the security criteria, or what decides that a sensitive
diff gets the security review, that both reviews must approve, or that a
sensitive path must be listed in the spec. Spec 100 has no text marked
`(maintainer answer, question #<id>)` on the lines corrected.

## 5. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass (AC-9).
- `git diff --stat origin/main` on the implementation branch lists only the
  three files of section 4.
- `grep -n "NETWORK_DOWN" tools/scheduler/test/e2e-10.test.ts` finds no use
  in the first case of the spec 100 AC-10 `describe` block, and
  `grep -n "n.requests" tools/scheduler/test/e2e-10.test.ts` finds the
  assertions of AC-2, AC-3 and AC-5.
- `grep -n "spe\.\./" specs/100-host-outage-pauses-scheduler/spec.md` finds
  nothing (AC-8).
- Check of AC-7, once, by the implementer, reported in the PR body: with the
  request of AC-7 temporarily added to `#pausedTick`, the first case fails on
  the `n.requests` expectation of AC-3. The change is reverted before commit.

## 6. Open decisions

None.
