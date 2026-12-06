# 133. A freed ADR number is reused: the scheduler reserves the smallest ADR number no holder holds

Status: written 2026-12-06 from the delivery-system design for issue #275;
specs derived from that design need no maintainer approval (design section
11). Amends [065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
AC-2 (the ADR number reserved is the smallest one no holder holds, not one
more than the largest holder), marked as section 4 records.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 ("every other blocker is resolved by agents") and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the scheduler reserves spec and ADR numbers; its Consequences: "An ADR
reservation not used by its run is released when the result is handled, so
the ADR sequence has no gaps from reservations alone", which this spec makes
true with more than one chain in flight);
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
AC-2 (amended here) and section 3's definitions (holders; the next free
number, which stays as it is for specs);
[specs/README.md](../README.md) (a split spec's directory keeps its number,
the reason the spec rule takes the largest holder).

## 1. Goal

ADR numbers stop skipping. When a run's ADR reservation is freed because the
run added no ADR, the next run that reserves an ADR number takes it, even
while another chain holds a larger one, so `docs/decisions/` grows without
gaps from reservations alone, as spec 065 AC-2 and ADR 0011 already say it
does.

### What is wrong today

- `nextFree` (`tools/scheduler/src/chain/numbers.ts`) returns one more than
  the largest number among the holders of a kind, for ADRs as for specs. The
  holders are `origin/main`'s files, the files open pull requests add, and
  every other claim's reservation (`holders`, same file).
- `reserveNumbers` (`tools/scheduler/src/chain/driver.ts`) reserves an ADR
  number for every spec, implement and fix run, and `runAgentStage` clears it
  when the result is handled unless the branch holds an ADR no PR carries yet
  (spec 065 AC-2). Most implement and fix runs add no ADR.
- With two slots (the maintainer's setting since 2026-11-17), chain A holds
  0014, chain B then reserves 0015, and A's run adds no ADR: A's 0014 is
  cleared, but the next reservation is 0016, because 0015 is still the
  largest holder. 0014 is never used; once B's 0015 merges, it is below
  `main`'s largest ADR and no rule ever reaches it again.
- It has already happened. The service log of 2026-12-05 has issue #536
  reserving 0021 while issues #431 and #463 held 0019 and 0020; #536's spec
  PR landed `docs/decisions/0021-widget-abi-declared-memory-maximum.md`, the
  other two runs added no ADR, and `origin/main` now lists 0001 to 0018, then
  0021, with 0019 and 0020 missing (and 0022 freed the same way since).

### The fix

`nextFree(holders, "adr")` returns the smallest positive number that no ADR
holder holds. Spec numbers keep their rule (one more than the largest
holder). Nothing else changes: the same holders are read under the same lock,
the reservation is written, logged and given to the stage as today, and the
result checks of spec 065 AC-3 and AC-4 are unchanged.

*(agent's call)* The smallest unheld number, counting from 1, rather than the
smallest unheld number above `origin/main`'s largest ADR (the issue's first
suggestion): the gaps on `main` today (0019, 0020) were made exactly when a
larger reservation merged before the smaller ones were freed, and a floor at
`main`'s largest would leave every such gap in place for good. Filling them
costs nothing: nothing on `main` names a number no file holds, an ADR is
cited by its number and slug, and an ADR's number has never been its date
order across parallel chains (merge order already differs from reservation
order). The issue's second suggestion, reserving an ADR number only for a run
that declares it will add one, is rejected: a run learns that it needs an ADR
while it works, after its prompt is rendered, so it would need a second
round trip to the scheduler mid-run, which the stage contract has no place
for. The third, amending AC-2 and ADR 0011 to say gaps occur, gives up a
property that one line of code keeps. The spec rule stays "the largest, not
the smallest gap" for the reason spec 065 gives: a split spec's directory
keeps its number, and a spec number also lives in an issue's `Spec:` line.
The decision is small and one PR reverses it, and it carries out ADR 0011's
stated consequence rather than changing that ADR's decision, so it is
recorded here and adds no ADR.

## 2. Out of scope

- Spec numbers: their rule is unchanged, including the gap an abandoned
  chain's released spec reservation leaves (spec 065 accepts it; a split's
  number is never reused).
- Renumbering any ADR on `main` or on an open branch. The gaps on `main`
  (0019, 0020, and any others when this lands) are filled by later
  reservations under the new rule, not by moving files.
- When and by whom an ADR number is reserved or cleared (spec 065 AC-2's
  conditions), the holders, the reservation lock, the `number-reserved` log
  line, the result checks (spec 065 AC-3, AC-4) and `checkUniqueNumbers`
  (spec 065 AC-5): all unchanged.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.
  `tools/scheduler/` is a sensitive path, so the security review runs on the
  implementation PR; `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md`
  is marked by this spec PR.

## 3. Acceptance criteria

"Holder", "kind" and "reservation" are spec 065 section 3's definitions.

- AC-1. **An ADR number is the smallest one no holder holds.** Given a list
  of holders, when `nextFree(holders, "adr")` runs, then it returns the
  smallest integer `n >= 1` such that no holder of kind `adr` has number `n`;
  holders of kind `spec` are ignored. With `adr` holders 1, 2, 3, 5 and 9 it
  returns 4; with 1 to 5 it returns 6; with none it returns 1; with `adr`
  holders 1 and 2 and a `spec` holder 3 it returns 3.
- AC-2. **A spec number is unchanged.** Given a list of holders, when
  `nextFree(holders, "spec")` runs, then it returns one more than the largest
  number among the holders of kind `spec` (1 with none), as today: with
  `spec` holders 1 and 5 and an `adr` holder 9 it returns 6.
- AC-3. **A freed ADR number goes to the next run while a larger one is
  held.** Given `origin/main` with ADRs 0001 to 0005, issue #8's claim holding
  ADR reservation 6 and issue #7's claim entering a stage that reserves an
  ADR number, when the driver prepares #7's run, then #7 reserves 0007; given
  #7's run then adds no ADR and its result is handled, so `reserved.adr` is
  cleared (spec 065 AC-2), when issue #9's claim is next prepared for a spec,
  implement or fix run while #8 still holds 6, then #9's input has
  `adr_number: "0007"` and the service log has
  `{ kind: "number-reserved", issue: 9, adr: "0007" }`.
- AC-4. **A gap below `main`'s largest ADR is filled.** Given `origin/main`
  with ADRs 0001 to 0005 and an open pull request that adds
  `docs/decisions/0008-hand.md`, when the driver prepares a spec run, then
  its input has `adr_number: "0006"` (today `"0009"`), and its spec number is
  unchanged by the rule (one more than the largest spec holder).

## 4. Mark on spec 065

Spec 065 AC-2 is marked `Amended by
[133-freed-adr-number-is-reused](../133-freed-adr-number-is-reused/spec.md)
AC-1: the next free ADR number is the smallest number no ADR holder holds,
not one more than the largest.` Its text stays as the record; its last
sentence ("the ADR sequence has no gaps from reservations alone") holds once
AC-1 lands. Spec 065 section 3's definition of the next free number ("one
more than the largest number among its holders (the largest, not the
smallest gap ...)") now describes spec numbers only; it sits in the section's
unnumbered definitions paragraph, so the mark is on AC-2, the criterion that
uses it for ADRs.

## 5. Interfaces and files

- `tools/scheduler/src/chain/numbers.ts`: `nextFree(holders, kind)` keeps its
  signature; for `kind === "adr"` it returns the smallest unheld positive
  number (AC-1), for `"spec"` it is unchanged (AC-2). Its doc comment says
  which rule applies to which kind and why (a split spec keeps its number; an
  ADR is never split). `Holder` is unchanged.
- `tools/scheduler/test/numbers.test.ts`: the `nextFree` cases of AC-1 and
  AC-2; the case "is one more than the largest number, not the smallest gap"
  keeps its spec assertion and its ADR assertion becomes AC-1's.
- `tools/scheduler/test/driver-2.test.ts`: AC-3 (a new case beside the spec
  065 AC-1/AC-2 cases); the case "counts the specs an open pull request adds,
  however it was made (AC-1)" expects `adr_number: "0006"` instead of
  `"0009"` (AC-4), keeping `spec_number: "012"`. The other spec 065 driver
  and e2e cases reserve with no gap below the largest ADR holder and pass
  unchanged.
- `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md` AC-2: the mark
  of section 4 (this spec PR).
- `docs/delivery-system-design.md`: this spec under `## Children` (this spec
  PR).

`tools/scheduler/` is a sensitive path; the security review applies to the
implementation PR. Nothing here changes the sensitive-path list, the
security criteria, what routes a sensitive diff to the security review, that
both reviews must approve, or that a sensitive path must be listed in the
spec. No read, write or permission is added: the function's inputs are the
holders the scheduler already reads.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the tests
  of section 5.
- `checkUniqueNumbers` over the repository stays empty (spec 065 AC-5).
- Live check after deploy, quoted in the implementation PR: the first
  `number-reserved` line with an `adr` after the deploy names the smallest
  number that neither `docs/decisions/` on `origin/main`, an open PR nor
  another claim holds (0019 while 0019 is still unheld), not one past the
  largest holder.

## 7. Open decisions

None.
