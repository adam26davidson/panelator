# 251. A paused or blocked chain's number reservation is a holder, and a reserved number another holder has taken is replaced

Status: written 2026-12-13 for issue #497 (plan #494). A spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). It marks units of two landed specs, both built (issues #125 and
#133 are closed), so the marks are plain and this spec's build carries out
the amendments: of
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md),
AC-1 (by AC-1 and AC-2) and AC-2 (by AC-2); of
[071-spec-pr-moves-its-spec](../071-spec-pr-moves-its-spec/spec.md), AC-1
(by AC-2).
Not a correction of a landed spec (spec 200): spec 065 AC-1 and AC-2 and
spec 071 AC-1 say a reservation already set "is given again", and spec 065's
holders are the reservations of claims only; this spec changes both.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("so that no human action is
needed for any activity other than high-level product direction or design
decisions"); [delivery-system design](../../docs/delivery-system-design.md)
section 3 (a question is for a product decision, an uncertain large
technical decision or a capability, and editing the scheduler's own state is
none of them) and section 4 ("every other blocker is resolved by agents");
[ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the scheduler reserves spec and ADR numbers);
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
and [071-spec-pr-moves-its-spec](../071-spec-pr-moves-its-spec/spec.md)
(the reservation step this spec changes).

## 1. Goal

Issue #427 reserved spec number 106 at its first spec run (2026-11-22
07:20) and paused on a question at 07:39. Spec 106 was then written for
issue #428 and merged (PR #470). After the answer, #427's spec stage could
neither keep 106 (every result failed spec 065 AC-3's check, `spec number
106 is held by specs/106-…`) nor take another number (the prompt says "take
no other"), and at 22:39 it asked the maintainer to clear the reservation on
the delivery host. No decision was involved: a rule can remove that contact.

The investigation confirms the issue's guess about how the number was lost.
Pausing removes the claim file (`completePause` in
`tools/scheduler/src/chain/driver.ts` calls `removeClaim` once the record
says `paused`) and keeps the chain state, its `reserved` included, in the
paused record under the state directory's `paused/`. A blocked chain does
the same with its record under `blocked/` (`blockIssue`). `holders()` in
`tools/scheduler/src/chain/numbers.ts` reads the reservations of claims only
(`deps.listClaims`), so while #427 was paused its 106 was nobody's, and the
next chain to reserve took it. And `reserveNumbers` in the driver reserves a
number only while `reserved.spec` (or `reserved.adr`) is null, so a
reservation that someone else has since taken is kept for good.

The fix closes both gaps:

- every chain the scheduler holds counts as a holder, paused and blocked
  ones included, so a paused chain keeps its number (AC-1);
- a reservation is checked again before every run it is given to. When
  `main`, another open pull request or another chain's reservation now holds
  it, the scheduler reserves the next free number, logs it and gives the run
  the new one (AC-2, AC-3). That covers a number lost before this fix, or
  taken by a pull request the scheduler did not make.

The spec stage's prompt tells a run that finds its earlier work under
another number to move it to the given number. It also says a held number
is never a question for the maintainer (AC-4).

## 2. Out of scope

- How the next free number is computed (spec 065 AC-1 for a spec, spec 133
  for an ADR). It is unchanged.
- The result checks of spec 065 AC-3 and AC-4 and spec 071 AC-2. They are
  unchanged: they read `holders()`, which now also lists paused and blocked
  chains' reservations.
- The `questions_per_week` metric and how it counts. The contact the issue
  names is removed at its source: the stage gets a fresh number and no
  longer needs to ask.
- Issue #427 itself, which is closed. It needs no repair.
- `holders()` in `tools/scheduler/src/service/sweep.ts`. Despite its name it
  is the host-space sweep's own function and holds no numbers.

## 3. Acceptance criteria

"Given" states use the driver with the fake harness and the mocked GitHub
API (`tools/scheduler/test/helpers/`), as spec 065's driver tests do, and
the service loop where a pause and a resume are named.

- AC-1. **A paused or blocked chain's reservation is a holder.** Given
  paused records (state directory `paused/`) and blocked records
  (`blocked/`) whose chain state has `reserved.spec` or `reserved.adr` set,
  when `holders(deps, except, exceptPrs)` runs, then besides `main`'s paths,
  the open PRs' added paths and the claims' reservations, it lists each such
  record's reservations with the holder `issue #<n>'s reservation`, the same
  text a claim's reservation has. A record of the issue `except` is skipped,
  as a claim of that issue is. Given a claim and a paused record of the same
  issue (a crash between the record saying `paused` and the claim's
  removal), then the number may be listed twice: `nextFree` and
  `collisions` are unaffected. Hence, given chain A paused on a question
  holding `reserved.spec` 65 and `main` ending at `specs/064-*`, when chain
  B's spec run reserves, then B gets 66, and a branch of B's that adds
  `specs/065-*` fails spec 065 AC-3 with `result: spec number 065 is held by
  issue #<A>'s reservation`. Given paused or blocked records cannot be read,
  then `holders()` throws, and the run is postponed as spec 065 AC-1 says of
  a failed read of the open pull requests.
- AC-2. **A reservation another holder has taken is replaced.** Given a
  claim prepared for a run that is not a conversation turn, of a stage that
  is given its reservation (the spec, implement or fix stage), with
  `reserved.spec` or `reserved.adr` set, when the driver prepares the run
  (`reserveNumbers`, under the same lock as spec 065 AC-1), then it reads
  `holders(deps, issue, ownPrs(claim))`, which excludes the chain's own
  claim, records and PRs. Given that list holds the reserved number of a
  kind, then the scheduler reserves that kind's next free number, computed
  as spec 065 AC-1 and spec 133 compute it from `holders(deps, issue)` (the
  chain's own PRs counted). It writes the new number to `reserved` and
  writes the claim. It then logs `{ kind: "number-reserved", issue, spec:
  "NNN", replaced_spec: "MMM", spec_held_by: "<holder>" }`, or for an ADR
  `{ …, adr: "NNNN", replaced_adr: "MMMM", adr_held_by: "<holder>" }`, one
  line naming every kind replaced. The holder text is the one spec 065 AC-3
  uses: the path on `main`, `PR #<n>` or `issue #<n>'s reservation`. Given
  the list does not hold the reserved number, then the reservation is given
  again and nothing is logged (spec 065 AC-1 and AC-2 as before). Given a
  kind's reservation is null, then spec 065 AC-1 and AC-2 and spec 071 AC-1
  apply to it unchanged. Given a read fails, then nothing is reserved or
  replaced and the run is postponed as spec 065 AC-1 says.
- AC-3. Amended by [400-resumed-spec-prompt-carries-reservations](../400-resumed-spec-prompt-carries-reservations/spec.md) AC-1: the answered session's short continuation explicitly carries the current reservations and the earlier-work move instruction. **The run gets the new number and the result is checked against
  it.** Given AC-2 replaced `reserved.spec` from 65 with 67, when the spec
  run starts, then its input and prompt have `spec_number: "067"`. Given its
  result's `spec_path` is `specs/065-*/spec.md`, then the run fails with
  spec 065 AC-3's `result: spec number 065 is not the reserved 067`, and the
  retry is given `"067"` again. Given its result names
  `specs/067-*/spec.md`, the branch no longer has `specs/065-*/`, and
  nothing else holds 067, then the result passes spec 065 AC-3, the `Spec:`
  line is appended and `reserved.spec` is cleared. The same holds for an
  ADR's `adr_number` and spec 065 AC-3 and AC-4's ADR checks.
- AC-4. **The prompts move earlier work to the given number, and a
  held number is no question.** Given `agents/stages/spec.md`, then it says,
  once and for every mode (`write`, `answer` and `revise`), that when the
  branch already has a spec directory or an ADR, from an earlier run of this
  issue, under a number other than `{{spec_number}}` or `{{adr_number}}`, the
  run moves it to the given number and updates every reference to the old
  path. The reason given is that the scheduler replaces a reserved number
  another spec or ADR has taken. The prompt also says that a number held
  elsewhere is never a question for the maintainer. Given
  `agents/stages/implement.md` and `agents/stages/fix.md`, which are given
  `{{adr_number}}`, then each says the same of an ADR the branch already has
  under another number.
- AC-5. Amended by [400-resumed-spec-prompt-carries-reservations](../400-resumed-spec-prompt-carries-reservations/spec.md) AC-3: the resumed stage derives its destination from the delivered prompt and one gate-accepted post-answer run advances without a rescue. **The paused chain, end to end.** A test drives this world: `main`
  ends at `specs/064-*`; chain A (issue 7) runs its spec stage with no
  `Spec:` line, is given `"065"` and returns a question, so the service
  loop pauses it (the claim is removed and the paused record holds
  `reserved.spec` 65).
  - While A is paused, chain B (issue 8) runs its spec stage with no
    `Spec:` line: its input has `"066"` (AC-1).
  - Then an open PR that is not the scheduler's adds `specs/065-hand/spec.md`
    (or `main` gains it), and the maintainer answers A's question. When A
    resumes and its spec run is prepared, the service log has
    `{ kind: "number-reserved", issue: 7, spec: "067", replaced_spec:
    "065", spec_held_by: "PR #<n>" }` (or the `main` path).
  - A's run input has `"067"`, and its result under `specs/067-*` passes
    spec 065 AC-3 and appends `Spec: specs/067-…/spec.md` to issue 7's body.
  - Issue 7 has exactly one question comment.
  - A second case with no other holder of 65 resumes A with `"065"` and
    logs no `number-reserved` line.

## 4. Interfaces and files

- `tools/scheduler/src/chain/numbers.ts`: `NumberDeps` gains
  `listPaused: (p: StatePaths) => Promise<PausedRecord[]>` and
  `listBlocked: (p: StatePaths) => Promise<BlockedRecord[]>` (from
  `tools/scheduler/src/state/paused.ts` and
  `tools/scheduler/src/state/blocked.ts`, which are unchanged), and
  `holders()` reads their `state.reserved` (AC-1).
- `tools/scheduler/src/chain/driver.ts`: `numberDeps` passes the two
  readers. `reserveNumbers` checks a set reservation against
  `holders(deps, issue, ownPrs(claim))` and replaces a held one, with the log
  fields of AC-2. Its early return no longer skips a run whose reservation is
  set.
- `agents/stages/spec.md`, `agents/stages/implement.md` and
  `agents/stages/fix.md`: the wording of AC-4.
- Tests, in `tools/scheduler/test/`: `numbers.test.ts` (AC-1: paused and
  blocked records listed, `except` skipped), the spec 065 driver tests in
  `driver-2.test.ts` (AC-2, AC-3: a replaced reservation, a kept one, a
  failed read), and `reservation-replaced.test.ts` (new, AC-5), using the
  helpers under `tools/scheduler/test/helpers/` and adding to them where
  needed.
- `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md` AC-1 and AC-2,
  and `specs/071-spec-pr-moves-its-spec/spec.md` AC-1: the marks of section 5
  (this spec PR).
- `docs/delivery-system-design.md`: this spec under `## Children` (this
  spec PR).

`tools/scheduler/`, `agents/` and `docs/delivery-system-design.md` are
sensitive paths. The sensitive files the implementation changes or adds are
`tools/scheduler/src/chain/numbers.ts`, `tools/scheduler/src/chain/driver.ts`,
`agents/stages/spec.md`, `agents/stages/implement.md`, `agents/stages/fix.md`, and the tests and helpers under
`tools/scheduler/test/`. Nothing here changes the sensitive-path list, the
security criteria, what routes a sensitive diff to the security review, that
both reviews must approve, or that a sensitive path must be listed in the
spec. No new permission or credential is used: the reads are of the
scheduler's own state directory and of pull requests the App already reads.

## 5. Marks on specs 065 and 071

- Spec 065 AC-1 is marked `Amended by
  [251-held-reservation-is-replaced](../251-held-reservation-is-replaced/spec.md)
  AC-2: a set reservation is given again only while no other holder holds it,
  and a paused or blocked chain's reservation is a holder (AC-1).`
- Spec 065 AC-2 is marked `Amended by
  [251-held-reservation-is-replaced](../251-held-reservation-is-replaced/spec.md)
  AC-2: a set ADR reservation that another holder now holds is replaced by
  the next free number.`
- Spec 071 AC-1 is marked `Amended by
  [251-held-reservation-is-replaced](../251-held-reservation-is-replaced/spec.md)
  AC-2: a set reservation that another holder now holds is replaced by the
  next free number.`

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 4 added.
- `grep -n "never a question" agents/stages/spec.md` prints the AC-4
  sentence.
- Live check after deploy, which the implementation PR quotes when one has
  occurred, or else says none has yet. A spec run of an issue whose
  reservation another holder took shows a `number-reserved` line with
  `replaced_spec` in the service log, and its spec PR opens under the new
  number. The questions log (`questions.jsonl`) has no question asking for a
  reservation to be cleared after the deploy.

## 7. Open decisions

None.
