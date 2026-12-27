# 525. Spec 112's and spec 230's UI design sections carry the marks of the designs that revised them (specs 115, 249 and 241)

Status: written 2026-12-27 for issue #1595. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks no text itself: its implementation PR writes the marks that specs 115,
249 and 241 left out when they landed, on
[spec 112](../112-web-app-skeleton/spec.md) section 7 (one mark, naming spec
115) and on [spec 230](../230-layout-editor/spec.md) section 7 (two marks,
naming specs 249 and 241), as an implementation PR may edit a spec its own
spec lists in its interfaces and files section (spec 039 section 2). Specs
112 and 230 are built, so the marks are plain. Not a correction of a landed
spec (spec 200): the fix writes marks for three revising specs, none of
which was asked to write such a mark when it landed.
Class: bug. Domain: web-ui (no sensitive path; section 4).
Parent: docs/delivery-system-design.md
Derives from: [ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
decisions 1 and 2 (a change to what a landed design draws is a new spec with
its own design, the landed spec's UI design section gets a mark, and the
later design governs what it draws) and its "cost" reason (the marks on the
landed spec's UI design section list the directories a screen's current look
is spread over); [spec 360](../360-landed-design-changes-through-a-new-spec/spec.md)
(which wrote ADR 0037's rule into the criteria);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (the form of a
mark); [spec 115](../115-simulator-engine/spec.md) section 7,
[spec 249](../249-editor-preview-in-board-timezone/spec.md) section 7 and
[spec 241](../241-web-login-and-boards/spec.md) section 7 (the revising
designs); [delivery-system design](../../docs/delivery-system-design.md)
section 9 ("Design first").

## 1. Goal

ADR 0037 lets a screen's current look be spread over several `design/`
directories and relies on the marks on the landed spec's UI design section to
list them. Three revisions left no such mark:

- **Spec 115** draws `home`, spec 112's Home with the simulator link and the
  note's new wording (spec 115 section 7). Spec 112's UI design section
  (`## 7. UI design`) has no mark at all; spec 115's marks on spec 112 are on
  AC-1, AC-7 and AC-14 only.
- **Spec 249** draws `editor-board-zone`, spec 230's `editor` with the line
  naming the board's timezone beside the `Draft`/`Applied` switch (spec 249
  section 7, ADR 0037's table). Its marks on spec 230 are on a section 2
  paragraph and AC-13 only.
- **Spec 241** draws the whole `boards` screen again, with the firmware
  version, last connected, each board's settings link and `Claim a board`
  (spec 241 section 7), and the web app's boards page follows its copy
  (`web/src/pages/boards/ui/BoardsView.tsx`). Its mark on spec 230 is on AC-5
  only. ADR 0037's table does not list this revision.

Spec 230's UI design section carries marks from specs 382, 379 and 378 only.
So a reader of either landed UI design section (a spec author, the design
stage, a web-ui reviewer reading two designs together) is not pointed to the
revising design. After this spec's implementation each of the three
revisions has its mark there, in the form of the marks of specs 382, 379 and
378, naming the screens the revising design draws and its directory.

None of the three specs was asked for this mark when it landed (the rule came
with spec 360 and ADR 0037 on 2026-12-21), so the marks are written now under
the names of the revising specs, as spec 158 wrote spec 128's missing mark on
spec 106.

## 2. Out of scope

- **Any file under a `design/` directory**, of specs 112, 115, 230, 241, 249
  or any other spec. No source and no PNG changes; the marks point at the
  designs as they are on `main`.
- **ADR 0037's table.** It records the revisions `main` showed when the ADR
  was written; the marks, not the table, are the list ADR 0037 relies on.
- **The status lines and other text of specs 115, 241 and 249.** They record
  what each spec PR marked when it landed and are left as they are.
- **Every other unit of specs 112 and 230**, their existing marks included,
  and the marks of other designs on other landed specs. A further missing
  mark found later is its own issue.
- **The web app**, the review criteria, the profiles and the prompts.

## 3. Acceptance criteria

Text in a block quote is word for word; its line breaks may differ. Each mark
is one block-quote paragraph, a line beginning with `> `, separated from the
next paragraph by one blank line.

- AC-1. **Spec 112's UI design section names spec 115's `home`.** Given
  `specs/112-web-app-skeleton/spec.md` after the implementation, then directly
  under its heading `## 7. UI design`, before the line `Screens: home,
  not-found, error`, it has this one mark:

  > Amended by [115-simulator-engine](../115-simulator-engine/spec.md)
  > section 7: Home also has the link to the simulator and the note's new
  > wording, drawn in that spec's own design (`home`, in
  > `specs/115-simulator-engine/design/`); this design is not edited.

  written as the text after `> ` on a single line.
- AC-2. **Spec 230's UI design section names spec 249's `editor-board-zone`
  and spec 241's `boards`.** Given `specs/230-layout-editor/spec.md` after the
  implementation, then directly under its heading `## 7. UI design`, before
  the existing mark of spec 382, it has these two marks, in this order, each
  written as the text after `> ` on a single line:

  > Amended by [249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md)
  > section 7: the editor also shows the line naming the board's timezone
  > beside the `Draft`/`Applied` switch, drawn in that spec's own design
  > (`editor-board-zone`, in
  > `specs/249-editor-preview-in-board-timezone/design/`); this design is not
  > edited.

  > Amended by [241-web-login-and-boards](../241-web-login-and-boards/spec.md)
  > section 7: the `boards` screen is drawn again, with the firmware version,
  > last connected, each board's settings link, `Claim a board` and the
  > states `list`, `claimed`, `loading`, `empty` and `failed`, in that spec's
  > own design (`boards`, in `specs/241-web-login-and-boards/design/`), which
  > governs that screen; this design is not edited.

  The marks of specs 382, 379 and 378 follow, unchanged and in their order.
- AC-3. **Nothing else changes.** Given the pull request that implements this
  spec, then its list of changed files holds
  `specs/112-web-app-skeleton/spec.md` and `specs/230-layout-editor/spec.md`
  and no other file; its diff only adds lines, namely the three marks of
  AC-1 and AC-2 and one blank line after each; and every other line of both
  files, the text that follows each mark included, is as on `main`.

## 4. Interfaces and files

The implementation changes these files and no other:

- `specs/112-web-app-skeleton/spec.md`: the mark of AC-1 on section 7.
- `specs/230-layout-editor/spec.md`: the two marks of AC-2 on section 7.

Neither is a sensitive path. Spec 039 section 2 admits the edits because
this section names both files.

The tests were searched for the two files' paths (`112-web-app-skeleton/spec`,
`230-layout-editor/spec`) and for the mark wording (`Amended by`) in the
files named `*.test.*` and `*.spec.*` and the test directories of `tools/`,
`web/`, `agents/` and `sdk/`: no test reads either file's UI design section
or counts its marks (the web tests that name spec 112 or 230 do so in
comments and test titles, about the web app's behaviour, and the scheduler tests that hold `Amended by` test the filer's
handling of marks, not these files), so no test changes. The design-tree and
spec tests that `pnpm test:docs` runs read every spec, these two included.

## 5. Verification

- **CI's required `test` check** passes. The diff is documentation only (two
  `.md` files under `specs/`), so on the pull request it runs
  `pnpm test:docs`, the design-tree, spec and stages tests that read these
  files; the whole suite runs on the next push to `main`.
- **The review**, by reading the list of changed files and the diff, checks
  AC-3: two files, added lines only, each added paragraph a block quote
  directly under the heading `## 7. UI design` of its file, in the order
  AC-2 gives for spec 230. It compares each added mark with the quote of AC-1
  or AC-2, and may open `specs/115-simulator-engine/spec.md`,
  `specs/249-editor-preview-in-board-timezone/spec.md` and
  `specs/241-web-login-and-boards/spec.md` section 7 and their `design/`
  directories to confirm that each mark names a screen that design draws
  (`home`, `editor-board-zone`, `boards`) and the directory that holds it.

## 6. UI design

Screens: none

Nothing a person sees changes: the implementation edits the text of two
`spec.md` files and no page of the web app and no file under any `design/`.
The screens the marks name are as their designs on `main` draw them:
`home` in `specs/115-simulator-engine/design/`, `editor-board-zone` in
`specs/249-editor-preview-in-board-timezone/design/` and `boards` in
`specs/241-web-login-and-boards/design/`. No design decision is needed and
no design stage runs.

## 7. Open decisions

None.
