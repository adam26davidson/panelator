# 155. A design-track escalation keeps the issue branch's hold

Status: written 2026-12-07 from the delivery-system design for issue #339;
specs derived from that design need no maintainer approval (design section 11).
Amends [085-spec-rescue-keeps-issue-hold](../085-spec-rescue-keeps-issue-hold/spec.md)
section 2 and AC-2,
[040-held-work-per-branch](../040-held-work-per-branch/spec.md) AC-4,
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-7,
[053-incomplete-implement-run-keeps-its-work](../053-incomplete-implement-run-keeps-its-work/spec.md)
AC-3 and
[113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
AC-5, each marked in this spec's PR as section 4 records (spec 039). All
five are built, so the marks are plain.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": on a reply the work "resumes where
it stopped"), section 4 (the rescue is one more attempt of the stuck stage)
and section 10 ("Small work skips layers": a bug spec hangs directly off a
top design); [029-design-stage](../029-design-stage/spec.md) AC-4 (after
the design PR merges, `plan` runs "with fresh stage counters and the
issue's held work"); [085-spec-rescue-keeps-issue-hold](../085-spec-rescue-keeps-issue-hold/spec.md),
whose section 2 leaves this case "to its own issue" and whose rule this
spec carries to the design track; [040-held-work-per-branch](../040-held-work-per-branch/spec.md)
(holds per branch); consistent with
[057-design-stage-e2e-run-carries-held-work](../057-design-stage-e2e-run-carries-held-work/spec.md)
(the recorded run that carries held work across the design merge) and
[005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md) (every
discard still saves a patch).

## 1. Goal

When implement's question is recorded through the spec track, the UI-design
gate then sends the chain to the design stage, and the design track
escalates (its rescue, or its hand-over to a spec revision), the work
implement held on `issue-<n>` survives the escalation. The merged design or
spec PR hands it back to plan and implement as spec 040 AC-6 and spec 029
AC-4 say, instead of it being dropped as a stale branch.

### What is wrong today

Spec 006 AC-18 records a product or technical answer to an implement
question on `spec-<n>` in `record` mode while implement's pushed work waits
as a hold on `issue-<n>` (spec 011 AC-6, spec 040). When that spec PR
merges and the UI-design gate fails on `main`, `specMerged`
(`tools/scheduler/src/chain/machine.ts`) runs the design stage on
`design-<n>` (spec 029 AC-1). `FRESH` has no `heldWork` key, so the
`issue-<n>` hold comes along, as spec 029 AC-4 and spec 057 intend.

If the design stage then hits a bound (its second failure, the question
check's second failure for its question, or a bound on its PR's fix loop),
`escalate` sets `heldWork: []` before it branches on the track. Its
design-track branch then either reruns the stuck stage as a design-track
rescue keeping only a closed-PR hold on `design-<n>` (spec 113 AC-5), or,
the rescue used, calls `designToSpecRevise` with the emptied list. Either
way the `issue-<n>` hold is gone. When the next spec or design PR merges,
the `delete_branch` action finds no hold naming `issue-<n>` and checks it
out from `origin/main`; plan's preparation (`syncWorktree`) finds
`issue-<n>` on origin with no PR and no hold and applies spec 006 AC-21's
failed-attempt rule: a `stale-branch` patch, the branch deleted on GitHub,
implement starting over. This is the loss spec 085 fixed for the spec
track, reached through the design track.

The other route to the spec revision, `designMerged` at the
design-revision bound, passes `designToSpecRevise` the list unchanged, so
today the two routes to the same hand-over treat holds differently.

### The fix

The rule of spec 085, stated by the branch the next run works on, applied
to the design track:

- The design-track rescue reruns the stuck stage on `design-<n>`, so it
  removes the hold on `design-<n>` (keeping a closed-PR hold there, spec
  113 AC-5) and carries every other entry unchanged.
- The hand-over to a spec revision discards the design attempt (its PR, if
  any, is closed) and starts a fresh spec attempt on `spec-<n>`, so it
  removes the holds on `design-<n>` and `spec-<n>` and carries the
  `issue-<n>` entries unchanged. The same rule applies on both routes to
  it, `escalate` and `designMerged`.

The abandonment still empties the list. The driver needs no change: its
`delete_branch` action already reads the hold on `issue-<n>` whatever
branch it deletes, and spec 040 AC-5 and AC-6 already read holds by
branch.

*(agent's call)* The spec revision keeps only the `issue-<n>` entries,
rather than "every entry but `design-<n>`", because the revision is a new
attempt on `spec-<n>` and not a rescue of one: spec 113 AC-5 already has a
spec revision drop even a closed-PR hold on its own branch. On the design
track a `spec-<n>` hold is in practice never present (the spec PR that led
there bound and released it, spec 040 AC-2), so the choice only fixes what
the oracle says. Keeping `issue-<n>` after the UI design section is
revised is safe for the same reason it is after a `record`-mode merge:
plan receives the held work as `held_work` and decides what to keep. The
change is one transition's effect on one field and is reversible, so it is
not an ADR (design section 3, item 2).

## 2. Out of scope

- The spec track and the issue track: spec 085 AC-1 and spec 040 AC-4, as
  amended by specs 053 and 113, stand for them.
- The abandonment of a design-track issue (the rescue and the spec
  revisions used): it still empties the list (spec 040 AC-4).
- `specMerged`, `FRESH`, `proceedToPlan` and the other transitions that
  carry the list: unchanged.
- The driver's preparation, the `delete_branch` action, the `held_work`
  stage input and the `held-work*` log records: unchanged (spec 040 AC-5,
  AC-6).
- Spec 006 section 4's table and spec 029's bounds: no row or bound is
  added or removed.
- The stage prompts under `agents/` and the schemas under `schemas/`:
  unchanged.

## 3. Acceptance criteria

"Given" states use the fake harness and a mocked GitHub API, as in spec 001.
*Holds*, *the hold on a branch* and *the chain's branch* mean what spec 040
section 3 says; a *closed-PR hold* is what spec 113 section 3 says. A
*design-track escalation* is an `escalate` transition that takes the
design-track branch of spec 029 AC-4: the state's track is `design` or the
stuck stage is `design`, and neither the track nor the stuck stage is
`spec`. A *design-track rescue* is the design-track escalation that reruns
the stuck stage with `rescues` raised by one and the track `design`. *The
design track's spec revision* is the step `designToSpecRevise` takes: the
spec stage in `revise` mode with `specRevisions` raised by one, reached from
a design-track escalation with the rescue used or from `designMerged` with
the UI-design gate failing at the design-revision bound.

- AC-1. **A design-track rescue removes the `design-<n>` hold only.** Given
  any holds, when a design-track escalation reruns a stage as a
  design-track rescue (whatever led to it: the design stage's second
  failure, the question check's second failure for a question the design
  stage asked, or a failed review, fix or conflict round on the design PR),
  then the new state's `heldWork` is the list the transition started from
  with every `design-<n>` entry removed, every other entry unchanged and in
  its order (an `issue-<n>` entry, a carried entry on `issue-<n>` (spec
  053), a closed-PR entry on another branch included), followed by the
  starting list's closed-PR hold on `design-<n>`, if it had one (spec 113
  AC-5).
- AC-2. **The design track's spec revision keeps the `issue-<n>` holds
  only.** Given any holds, when the chain takes the design track's spec
  revision by either route, then the new state's `heldWork` is the starting
  list's entries on `issue-<n>` (a carried entry and a closed-PR entry
  included), unchanged and in their order; entries on `spec-<n>` and
  `design-<n>` are removed. The rest of the step is as today: the open
  design PR, if any, is closed with its comment, and the spec stage runs in
  `revise` mode with the design attempts as its problem.
- AC-3. **Every other escalation is unchanged.** Given any holds, when a
  design-track escalation finds the rescue and the spec revisions used, or
  `designMerged` finds the spec revisions used, then the issue is abandoned
  and `heldWork` is empty. The spec-track rescue keeps what spec 085 AC-1
  says, and every issue-track escalation leaves what spec 040 AC-4 says, as
  amended by specs 053 and 113.
- AC-4. **The table-driven test pins it.** The table-driven test of spec
  040 AC-4 ("held work is carried, set, replaced or removed per entry ...",
  spec 006 AC-27's pairs) also iterates the design track: for every stage
  but `spec`, a fixture on the `design` track with a PR bound, whose own
  branch is `design-1`. Its holds variants gain `[issue-1, design-1]` and
  `[carried issue-1, design-1]`. For every valid pair and every holds
  variant, it asserts that a transition which raises `rescues` and leaves
  the track `design` leaves what AC-1 says, that a transition which raises
  `specRevisions` from a state on the design track or in the `design` stage
  leaves what AC-2 says, and that an abandonment leaves `[]`; every other
  oracle of the test is unchanged and passes on the design track. The
  "held work" block gains machine cases with holds on `issue-1` and
  `design-1`: the design stage's second failure (the rescue) leaves
  `[issue-1]`; the rescued design run's one failure (the spec revision: a
  rescue run is not retried) leaves `[issue-1]`; a design PR merge with the UI-design gate
  failing at the design-revision bound leaves `[issue-1]`; with the spec
  revisions used, the abandonment leaves `[]`.
- AC-5. **The merged PR hands back the issue branch's hold.** Given a hold
  on `issue-<n>` kept by AC-1 or AC-2, when the rescued design stage's PR
  merges with the gates passing, or the revised spec PR merges with the
  gates passing, then spec 040 AC-6 applies: the `delete_branch` action
  puts the worktree on `issue-<n>` at the hold's head (`held-work-kept`),
  plan runs with `held_work` naming `issue-<n>`, and its preparation writes
  no `stale-branch-dropped` and no `recovered-commits` for `issue-<n>`.
  Given the revised spec PR merges with the UI-design gate failing again,
  then the design stage runs on `design-<n>` and the `issue-<n>` hold comes
  along, as `specMerged` does today. While a stage is prepared on
  `design-<n>` or `spec-<n>`, spec 040 AC-5 applies: `issue-<n>` is left
  alone locally and on origin.
- AC-6. **End to end.** Two recorded end-to-end chains (fake adapter,
  mocked GitHub), built on spec 057's chain ("an implement question
  recorded through the spec track changes the UI design section ..."),
  drive and assert:
  1. implement commits on and pushes `issue-<n>`, then asks a technical
     question; the maintainer answers; the spec stage in `record` mode
     returns `revised` with a PR whose spec adds a screen; the spec PR
     merges and the UI-design gate fails; the design stage fails twice; the
     design-track rescue returns a design PR; review approves and it
     merges; plan's input carries `held_work` naming `issue-<n>` at
     implement's head; implement's worktree `HEAD` is that head and the PR
     it opens merges;
  2. the same, except that the rescued design run also fails, once (a
     rescue run is not retried); the spec stage in `revise` mode returns `revised` with a PR whose spec
     passes the UI-design gate on `main` (for instance with the added
     screen taken out of its `Screens:` line); it merges; plan's input and
     implement's run are as in chain 1.

  In both, the log carries no `stale-branch-dropped` and no
  `recovered-commits` naming `issue-<n>` between implement's question and
  its resumed run's result, the `issue-<n>` branch on the mocked origin is
  never deleted before implement's PR merges, and the run sequence shows
  exactly one design-track rescue (one design run on the rescue model). The
  existing chains of spec 057, spec 085 AC-5 and spec 006 AC-28 pass
  unchanged.

## 4. Amendments to earlier specs

Each is marked in its `spec.md` in this spec's PR (spec 039, ADR 0009); the
marks point here. Every marked spec is built, so its marks are plain and
this spec's build carries out the amended behaviour.

- **Spec 085 section 2.** The first bullet's "the design track ... still
  clear[s] every hold; whether a design-track escalation should keep an
  `issue-<n>` hold is left to its own issue" is settled by AC-1 and AC-2.
- **Spec 085 AC-2.** "runs a design-track rescue or the design track's spec
  revision, then `heldWork` is as today: empty" no longer applies to those
  two: the rescue removes only the `design-<n>` hold (AC-1) and the spec
  revision keeps the `issue-<n>` holds (AC-2).
- **Spec 040 AC-4.** "an `escalate` transition (rescue, ... spec revision,
  ...) ... then `heldWork` is empty" excepts the design-track rescue (AC-1)
  and the design track's spec revision, which also covers the
  `designMerged` route the paragraph's "every other transition carries the
  list unchanged" covered until now (AC-2); its table-driven test's oracle
  changes as AC-4 says.
- **Spec 011 AC-7.** The bullet "every `escalate` transition" excepts the
  design-track rescue, which clears only the hold on `design-<n>`, and the
  design track's spec revision, which keeps the hold on `issue-<n>`.
- **Spec 053 AC-3.** A carried entry on `issue-<n>` is kept by the
  design-track rescue and the design track's spec revision as well.
- **Spec 113 AC-5.** The design-track rescue keeps every hold not on
  `design-<n>` beside the closed-PR hold there, and the design track's spec
  revision keeps the `issue-<n>` holds instead of emptying the list.

## 5. Interfaces and files

- `tools/scheduler/src/chain/machine.ts`: in `escalate`, the design-track
  rescue's `rerun` patch sets `heldWork` to the incoming state's holds
  without the `design-<issue>` entries, followed by `keepClosed` on
  `design-<issue>`; `designToSpecRevise` receives the incoming holds (not
  the emptied list) and its `toSpec` patch sets `heldWork` to their
  `issue-<issue>` entries, so both its callers follow AC-2. A comment on
  each line names this spec. No other function changes.
- `tools/scheduler/test/chain.test.ts`: the spec 040 AC-4 table-driven test
  gains the design track, the two holds variants and the oracle of AC-4
  (its `fixture` accepts the `design` track); the "held work" block (or
  spec 029's design-track block) gains the machine cases of AC-4.
- `tools/scheduler/test/e2e-9.test.ts`: the two chains of AC-6, beside spec
  057's chain in the "end to end: the design stage (spec 029)" block.

`tools/scheduler/` is a sensitive path; the security review applies (spec
006 AC-9). No file under `agents/`, `docs/` or `schemas/` is created or
modified by the implementation. The spec PR itself adds this file, marks
specs 085, 040, 011, 053 and 113 as section 4 says and lists this spec
under `## Children` in `docs/delivery-system-design.md`.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass in the worktree, and `pnpm -F @panelator/scheduler typecheck` is
  clean.
- The table-driven test as AC-4 extends it fails on `main` before the
  machine change (the design-track rescue with a hold on `issue-1` leaves
  `[]`) and passes after it; the spec stage that wrote this spec checked
  both with a scratch change that it did not commit. The first end-to-end
  chain of AC-6 fails on `main` the same way (plan's second input has no
  `held_work`; the log has `stale-branch-dropped` for `issue-7`).
- Live check after deploy, recorded in the PR: the next live design-track
  rescue or spec revision while `issue-<n>` holds work shows, in the
  service log, `held-work-kept` for `issue-<n>` from the `delete_branch`
  action and from plan's preparation after the next PR merges, and no
  `stale-branch-dropped` for `issue-<n>`. If none occurs before the PR is
  reviewed, the recorded end-to-end chains of AC-6 stand in for it, and the
  PR says so.

## 7. Open decisions

None.
