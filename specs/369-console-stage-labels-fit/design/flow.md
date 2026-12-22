# Home · Fitting the current claim’s stage labels

This replaces the independent equal-width grids of [051 Home](../../051-console/design/home.stories.tsx)
& [221 stage progress](../../221-console-running-stage-and-first-snapshot/design/flow.md#stage-progress-the-stage-named-is-the-running-one).
It adds a shared sizing rule and examples at both shell transitions. The local
[snapshot kit](snapshot-kit.tsx) copies the Home portion of 221’s kit, imports
051’s shell and changes only `StageProgress`. These snapshots have no blocked
PRs; [314](../../314-home-lists-blocked-prs/design/flow.md) still governs that section.

## Flow and component mapping

1. Home → large `CurrentCard` → `StageProgress`, between the heading and metadata.
   These map directly to `console/src/pages/home/Home.tsx`. Keep the snapshot order
   in both rows: each `.c-seg` in `.c-stages` has one corresponding label in
   `.c-stage-labels`. The local CSS maps to `console/src/app/styles.css`.
2. Below 720px → equal segments and a compact caption; the label row is absent
   from layout. From 720px → full labels beneath the segments instead of the
   running caption. At 1200px **Up next** moves alongside the claims; refit to
   the narrower card. Reverse these changes on shrinking the viewport.
3. On a new snapshot → update statuses, marks, emphasis and accessible name
   together. Refit in place on either a status change or resize, without
   animation, focus change, reload or user action. The bar is not a control.

Name the bar `Stage i of n: name` for the running entry, even after a failure.
The compact caption gives its name in bold accent, position, and **next** only
when there is a following entry. With none running, name it `Stage: <stage>`
and show the claim’s stage alone in bold body colour at **all** widths, below
any labels. The caption spans the full grid.

## Geometry and inherited token record

`.c-progress` owns `repeat(n, minmax(max-content, 1fr))`. Each row spans the
whole grid and uses its columns via `subgrid`. This keeps each label flush
with the start of its segment, even when the column widths differ. Keep the
mark, space and name together in one non-wrapping span. Each non-final label
reserves 4px at its trailing edge, so with the 4px column gap there is at least
8px between adjacent texts. Give a long label its intrinsic minimum and split
the remaining width equally among the tracks that fit that share. When all fit,
the segments are equal again. A single spec or design stage fills the bar.
Widths encode neither duration nor effort.

Inherit [051’s tokens](../../051-console/design/tokens.html) over the design-stage
base unchanged; there are no additions or overrides for a separate `tokens.html`.
Use `--font-sans` at `--text-sm` (14px) on `--color-bg`, `--space-1` (4px)
for the gap and end space, the existing 6px between rows, and 10px segments
with 5px radii. Done: `--color-ok` with ✓. Failed: `--color-danger`, bold
with ✕. Running: `--color-accent`, bold without a mark. Pending: `--color-track`
segment, plain `--color-muted` name without a mark. Only the label row’s
existing 720px threshold controls visibility; 820px is a sample, not a switch.

## Catalogue

For each stem below, append `.mobile.png` (390 × 844), `.tablet.png` (820 × 1180)
or `.png` (1440 × 900). All captures are full-page at device scale 2.

| Story | Render stem | Compact caption |
| --- | --- | --- |
| Default · `fixAfterRedVerify` | `home-stage-label-fit` | fix · stage 5 of 6 · next: merge |
| ImplementRunning | `home-stage-label-fit--implement-running` | implement · stage 2 of 6 · next: verify |
| ImplementFailed | `home-stage-label-fit--implement-failed` | fix · stage 5 of 6 · next: merge |
| ImplementPending | `home-stage-label-fit--implement-pending` | plan · stage 1 of 6 · next: implement |
| MergeAfterFix | `home-stage-label-fit--merge-after-fix` | merge · stage 6 of 6 |
| NoRunningStage | `home-stage-label-fit--no-running-stage` | question-check |
| OneStage | `home-stage-label-fit--one-stage` | spec · stage 1 of 1 |

## Boundary evidence · Default

The design package’s `render()` also rendered the six supplementary widths,
using a process-local `VIEWPORTS` list (name `<width>px`, suffix `.<width>`,
height 1180, scale 2) and retaining only Default. The table gives measured
CSS pixels, rounded, not fixed sizes for implementation.

| Render | Bar | Implement column | What changes |
| --- | ---: | ---: | --- |
| [719](home-stage-label-fit.719.png) | 653 | 105.5 | Compact caption; no labels |
| [720](home-stage-label-fit.720.png) | 414 | 91.2 | Rail appears; six complete labels |
| [760](home-stage-label-fit.760.png) | 454 | 91.2 | Other columns grow |
| [819](home-stage-label-fit.819.png) | 513 | 91.2 | Same fitted row |
| [820](home-stage-label-fit.tablet.png) | 514 | 91.2 | ✓ and implement now share a line |
| [1199](home-stage-label-fit.1199.png) | 893 | 145.5 | Equal shares fit |
| [1200](home-stage-label-fit.1200.png) | 520.7 | 91.2 | Two columns; long label takes extra space again |

At 720px the old equal share would be 65.7px. The rendered text of `✓ implement`
measured 87.2px, and bold `✕ implement` 92.0px in a 96.0px column. Both fit
without displacing a mark onto another line. In Chromium, after fonts loaded,
text ranges across all seven stories at these widths plus 390 and 1440 stayed
on one line under their own segments wherever visible. Adjacent ranges were
at least 8px apart, with no card or document horizontal overflow. These checks
are of the stories, not a substitute for the built-app tests in AC-3.
