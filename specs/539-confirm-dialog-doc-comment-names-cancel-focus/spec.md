# 539. ConfirmDialog's doc comment says where focus goes with and without a field

Status: written 2026-12-27 for issue #1631. A comment-only fix inside the
part that specs 241 and 379 cover; it marks no other spec, since spec 379's
text already says what the comment is to say (its section 4, the entry for
`web/src/shared/ui/confirm-dialog/`). Specs 241 and 379 are built (issues
#445 and #914 closed). Revised 2026-12-27: section 6's `Screens: none`
stands on its own line, so the reason is not read as screen names.
Class: debt. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [spec 241](../241-web-login-and-boards/spec.md) AC-12 and
AC-13 (the type-to-confirm dialog) and
[spec 379](../379-web-assets-and-pickers/spec.md) section 4 (the dialog
without a field, whose focus on opening goes to `Cancel`).

## 1. Goal

The doc comment on the exported `ConfirmDialog` component in
`web/src/shared/ui/confirm-dialog/ConfirmDialog.tsx` describes only the
type-to-confirm dialog of spec 241 and says "Focus goes to the field on
opening and back to the button that opened it on closing." Since spec 379
the dialog may have no field: given none of `label`, `expected` and
`matches`, it shows no field and its `useEffect` focuses `Cancel` on
opening (`(typedField ? field.current : cancel.current)?.focus()`), as
spec 379 section 4 asks and `ConfirmDialog.test.tsx`'s test "is ready at
once and focuses Cancel on opening" holds. This spec has the doc comment
say both cases and name spec 379 beside spec 241 AC-12 and AC-13. No
behaviour changes.

## 2. Out of scope

- Any change to what the dialog does: its focus, its field, its buttons,
  its closing and its markup stay as they are on `main`.
- The other comments in the file, including the props comments and the
  line comment inside `ConfirmDialog` on the layout effect.
- The stories and the tests of the dialog, and every other file.

## 3. Acceptance criteria

- AC-1. **Both cases in the doc comment.** Given the doc comment directly
  above `export function ConfirmDialog` in
  `web/src/shared/ui/confirm-dialog/ConfirmDialog.tsx`, when a reader reads
  it, then it says that the dialog is a native `<dialog>` opened with
  `showModal()`, so the page behind is inert (as now); that with a field
  (given `label`, `expected` and `matches`) focus goes to the field on
  opening; that without a field (none of the three given) focus goes to
  `Cancel` on opening; and that on closing focus goes back to the element
  that opened it (as now). It no longer says, without qualification, that
  focus goes to the field on opening.
- AC-2. **The specs it names.** Given the same doc comment, when a reader
  reads it, then it names spec 241 AC-12 and AC-13 for the type-to-confirm
  dialog and spec 379 for the dialog without a field.
- AC-3. **No behaviour change.** Given the implementation's diff, when the
  review reads it, then the only file it changes is
  `web/src/shared/ui/confirm-dialog/ConfirmDialog.tsx`, and in that file
  only the lines of the doc comment above `export function ConfirmDialog`
  change; the tests in
  `web/src/shared/ui/confirm-dialog/ConfirmDialog.test.tsx` are unchanged
  and pass.

## 4. Interfaces and files

- `web/src/shared/ui/confirm-dialog/ConfirmDialog.tsx`: the doc comment
  above `export function ConfirmDialog` (AC-1, AC-2). No other line of the
  file changes.

No sensitive path is changed or added. Tests: searching the repository's
test files for `ConfirmDialog` and for the comment's text ("Focus goes to
the field") finds no test that asserts the comment, so no test changes.
web/src/shared/ui/confirm-dialog/ConfirmDialog.test.tsx, beside the file,
asserts the focus that the comment describes (the field with a field,
`Cancel` without one) and stays as it is.

## 5. Verification

- AC-1 and AC-2: the review reads the doc comment at the pull request's
  head.
- AC-3: the review reads the list of changed files and the diff it is
  handed, which hold only the comment lines of
  `web/src/shared/ui/confirm-dialog/ConfirmDialog.tsx`; the existing tests
  of `web/src/shared/ui/confirm-dialog/ConfirmDialog.test.tsx`, which
  `pnpm test` runs and CI's required `test` check carries, pass unchanged,
  among them "is ready at once and focuses Cancel on opening".

## 6. UI design

Screens: none

The change is a source comment: every page, state and viewport of the web
app, the dialog with and without a field included, is drawn and behaves as
it does on `main`. No `design/` is needed and the spec gets no design stage.

## 7. Open decisions

None.
