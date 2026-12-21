# 0037. A landed design changes through a new spec with its own design

Status: accepted
Date: 2026-12-21
Decided by: the spec stage of issue #881 (agent's call)
Relates to: [spec 360](../../specs/360-landed-design-changes-through-a-new-spec/spec.md),
[spec 029](../../specs/029-design-stage/spec.md) AC-1 and AC-2,
[spec 098](../../specs/098-web-ui-profile/spec.md) AC-3 and
[spec 215](../../specs/215-console-colours-come-from-tokens/spec.md) section 4.

## Context

The design stage runs while a UI spec's own `design/` is missing or
incomplete, and a design PR may change only that directory. Web-ui review
criterion 8 keeps an implementation PR out of `design/` and says a UI or UX
change is a design PR. Read together, they seem to leave no way to change a
design that is already on `main` (issue #881).

`main` shows that there is one. These specs changed how a landed design's
screens look, each as a new spec whose own `design/` the design stage made:

| Spec | Screen in its `design/` | Landed design it changes |
| --- | --- | --- |
| 115 | `home` | spec 112's Home |
| 221 | `first-snapshot`, `stage-progress` | spec 051's console |
| 249 | `editor-board-zone` | spec 230's editor |
| 314 | `home-blocked` | spec 051's Home |

No rule says that this is the way, so spec 215's author and the reviewer of
issue #881 each found a gap. Three PRs did edit a landed design. Spec 215 put
names on colours the design already used and spec 298 fixed types; neither
changed a render. The correction for issue #1060 changed the copy in a story of spec 230 and did not
render it again, so `boards--empty.png` and its two siblings still show the
old copy.

## Decision

1. **A change to what a landed design draws is a new spec with its own
   `design/`.** The spec names the changed screens on its own `Screens:` line
   and names the landed design it revises. The design stage draws them, the
   design review judges them, and the landed spec's UI design section gets a
   mark (spec 039). The landed directory is not edited.
2. **The later design governs what it draws.** Everything it does not draw,
   tokens included, stays as the earlier design has it.
3. **An implementation PR may edit the sources of another spec's landed design
   only when no render changes.** The spec names each file and says why every
   render there stays true, and the PR changes no PNG there. Spec 215 (names
   for colours) and spec 298 (types) are the examples. A type-only fix that
   the design type check needs is the one edit the spec need not name: the
   plan lists the file, as spec 298 section 2 has it, and no render changes.
   The spec cannot always name it, because the error may show only when the
   implementation's change is type-checked.

No gate, stage or track changes. Spec 360 writes the rule into the review
criteria, the profiles, the spec prompt and `specs/README.md`.

## Reasons and alternatives

- **It works today.** A revising spec has no `design/`, so the UI-design gate
  fails and the design stage runs, with the visual review the charter asks for.
- **A design-revision route in the scheduler was rejected**, although the
  filer recommended it. The gate passes for a landed design because its
  renders exist, so the route would need a new signal that a design is
  out of date, a second directory in the design PR's scope, and chain tests
  on sensitive code. It would also replace the renders that the earlier
  spec's implementation was reviewed against, before the new look is built.
  All it buys is fewer directories.
- **Source edits alone (the third option) were not enough**, because they
  leave the question of a changed render open. They are kept as point 3,
  where a second directory would only duplicate a token set.
- **The cost** is that a screen's current look can be spread over several
  `design/` directories. The marks on the landed spec's UI design section
  list them, and a revising spec that redraws a whole screen supersedes the
  earlier drawing of it.

The decision is cheap to reverse: it is text in prompts and criteria, and a
revision route can be added later if the directories become hard to follow.
