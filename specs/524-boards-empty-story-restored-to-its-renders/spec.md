# 524. Spec 230's `boards` `empty` story and flow go back to the copy its renders show

Status: written 2026-12-27 for issue #1593 ("Possible design flaw"). A spec
derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks no unit of another spec: its
implementation edits two sources of spec 230's landed design under ADR 0037
decision 3 and changes no criterion. Not a correction of a landed spec
(spec 200): no criterion of spec 230 asks for the copy restored here, and the
edit reverses a correction rather than carrying one out.
Class: bug. Domain: web-ui (no sensitive path; section 4).
Parent: docs/delivery-system-design.md
Derives from: [ADR 0054](../../docs/decisions/0054-stale-landed-render-repaired-by-restoring-its-sources.md)
(the decision this spec carries out);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
decisions 1 to 3 (a landed design is not edited to change what it draws; the
later design governs what it draws; a source edit only when no render
changes); [spec 360](../360-landed-design-changes-through-a-new-spec/spec.md)
AC-1 (web-ui review criterion 8) and section 2;
[spec 230](../230-layout-editor/spec.md) section 7 and AC-5 with its marks
from [spec 232](../232-board-identity-and-claiming/spec.md) AC-9 and
[spec 241](../241-web-login-and-boards/spec.md) AC-9;
[spec 241](../241-web-login-and-boards/spec.md) section 7 (its own `boards`
design, which draws the `empty` state the web app shows);
[spec 298](../298-design-stories-are-type-checked/spec.md) (the design type
check); [delivery-system design](../../docs/delivery-system-design.md)
section 9 ("Design first").

## 1. Goal

PR #1074 (commit 358af051, issue #1060) changed the copy of the `boards`
page's `empty` state in two sources of spec 230's landed design,
`boards.stories.tsx` and `flow.md`, and did not render again. The three
renders of that state still show the copy of the design PR #1004 (commit
0e87a289). So web-ui review criterion 8's "every render there still shows
what its story draws" is false for spec 230's design, and a later PR that
has to touch those sources can be refused for a mismatch it did not cause.

ADR 0054 decides the direction of the repair: the renders are the record,
so the sources go back to what the renders show. After this spec's
implementation the two files hold exactly their content at commit 0e87a289,
the renders show what the story draws, and no PNG changes. The claimed-board
copy that PR #1074 tried to record is drawn by spec 241's `boards` design,
which governs that screen (ADR 0037 decision 2) and which the web app
follows.

## 2. Out of scope

- **Any PNG**, under spec 230's `design/` or elsewhere. No render is made
  again (ADR 0054).
- **The web app.** `web/src/pages/boards/ui/BoardsView.tsx` follows spec
  241's design and keeps its copy.
- **Spec 241's design**, and every other file under spec 230's `design/`.
- **Marks on spec 230's UI design section** saying which later designs
  redraw its screens (spec 241's `boards` among them): issue #1595.
- **The review criteria, profiles and prompts.** Criterion 8 keeps its text
  (ADR 0054 point 3), and so does every file under the agents directory.
- **The text of spec 230**, including AC-5 and its marks.

## 3. Acceptance criteria

Text in a block quote is word for word; its line breaks may differ.

- AC-1. **The story draws what the renders show.** Given
  `specs/230-layout-editor/design/boards.stories.tsx` after the
  implementation, then:
  - the paragraph of the `empty` state, under `No boards yet`, reads:

    > A board appears here once it connects to this backend. Point the board
    > at this backend's relay address and switch it on; this list checks
    > again every 15 seconds.

  - the doc comment of the `Empty` story reads:

    > `empty`: no board has connected to this backend.

  - and the file is otherwise unchanged, so that it is byte for byte its
    content at commit 0e87a289 (the exact reverse of commit 358af051's change
    to it).
- AC-2. **The flow records the same copy.** Given
  `specs/230-layout-editor/design/flow.md` after the implementation, then:
  - the transition row for `boards` `empty` reads, in its Action column,
    `a board connects (the 15 s refresh)`, its To column `boards` `list`
    unchanged;
  - the `empty` bullet of the boards page's states gives the copy
    **`No boards yet`** / the text of AC-1's first quote, followed by
    (`role="status"`) as before;
  - and the file is otherwise unchanged, so that it is byte for byte its
    content at commit 0e87a289 (the exact reverse of commit 358af051's change
    to it).
- AC-3. **No render changes, and every render stays true.** Given the pull
  request that implements this spec, then it changes no PNG anywhere and no
  file under `specs/230-layout-editor/design/` other than the two of AC-1 and
  AC-2. Every render there stays true: `boards--empty.png`,
  `boards--empty.tablet.png` and `boards--empty.mobile.png` show the copy of
  AC-1's first quote (read on each of the three PNGs on 2026-12-27, with the
  heading `No boards yet` and the lede "The boards that have connected to
  this backend.", which the story keeps); the doc comment of AC-1 and
  `flow.md` are not drawn; and no other story or state changes.
- AC-4. **Nothing else changes.** Given the pull request, then it changes no
  file outside the two of AC-1 and AC-2; in particular the web app, spec
  241's design and spec 230's `spec.md` are as on `main`.

## 4. Interfaces and files

The implementation changes these files and no other:

- `specs/230-layout-editor/design/boards.stories.tsx` (AC-1)
- `specs/230-layout-editor/design/flow.md` (AC-2)

Neither is a sensitive path. Web-ui review criterion 8 admits them because
this section names them, and AC-3 says why every render under spec 230's
design directory stays true.

The tests were searched for the copy on both sides of the change ("relay
address", "once it connects to this backend", "claimed into this account"),
for `230-layout-editor/design` and for `boards.stories`: no test asserts
either file's copy, so no test changes. The design type check of spec 298
(the design package's typecheck, held by
tools/scheduler/test/workspace-config.test.ts) reads the story; the restored
file is the one that check passed at commit 0e87a289, and the change is to
text inside JSX and a comment only.

## 5. Verification

- **CI's required `test` check** (`pnpm test`) passes, the design package's
  typecheck of the stories included.
- **The implement stage**, once, reports in the pull request's description
  that the diff of each of the two files between commit 0e87a289 and the
  pull request's head is empty. The review takes it as a claim; what it
  checks is held by the next step.
- **The review**, by reading the pull request's diff, checks that it is the
  exact reverse of commit 358af051's change to the two files (six lines
  removed and six added, the added lines carrying the copy of AC-1's quotes
  and AC-2's row), that the list of changed files holds those two files and
  no other (AC-3, AC-4), and that no PNG is in it. It may open
  `specs/230-layout-editor/design/boards--empty.png` and its tablet and
  mobile siblings to confirm the copy of AC-1's first quote (AC-3).

## 6. UI design

Screens: none

Nothing a person sees changes. The web app's `boards` `empty` state is as
spec 241's design (`specs/241-web-login-and-boards/design/`) shows it, and
this spec leaves the web app alone. The renders of spec 230's design
(`specs/230-layout-editor/design/`) stay as they are on `main`; the
implementation only brings two of its sources back to what those renders
already show, so no design decision is needed and no design stage runs.

## 7. Open decisions

None.
