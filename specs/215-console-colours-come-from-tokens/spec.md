# 215. The console's colours all come from tokens: the design kit of spec 051 and the console stylesheet name the three colours they wrote as literals

Status: written 2026-12-10 for issue #479. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks one unit:
[051-console](../051-console/spec.md) section 7 (by AC-1). Spec 051 is built
(issue #101 closed, the console merged as PR #457), so the mark is plain and
this spec's build carries out the amendment.
Not a correction of a landed spec (spec 200): the fix adds three tokens that
no landed criterion describes and edits two files of a merged design, which
is none of the four kinds of change a correction may make, so it needs this
spec.
Class: tooling. Domain: backend *(agent's call: the build draws no screen
and this spec has no `design/` of its own, so it is not a UI spec; the plan
prompt puts work outside `web/` under `backend`; section 4, "Why one
implementation PR", gives the reasons in full)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (UI and UX detail is decided by the design stage and its visual
review), section 9 ("Design first": the console's design is reviewed before
it is built) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design); [charter](../../docs/charter.md) (UI design goes
through a dedicated design stage with visual review; the UI is kept up to
date and improved over time);
[029-design-stage](../029-design-stage/spec.md) AC-1 (the design stage runs
only while the UI-design gate fails), AC-2 (a design PR's scope is the
`design/` directory of the issue's own spec; `tokens.html` records the
tokens used) and AC-3 (the design review holds "one set of tokens is used
throughout"); [051-console](../051-console/spec.md) section 5 (the app uses
Tailwind with the tokens of `specs/051-console/design/`) and section 7 (the
design artifacts);
[098-web-ui-profile](../098-web-ui-profile/spec.md) AC-3 (the web-ui review
criteria: criterion 5, the design's tokens are used throughout and no
component uses a literal colour outside them; criterion 8, an implementation
PR changes nothing under the spec's `design/`);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a landed
spec's text).

## 1. Goal

The merged design of spec 051 writes four colours as literals, three of
them not in its token set. Its shared kit,
`specs/051-console/design/console-kit.tsx`, has `color: #fff` on the count
badge, the primary button, the questions banner, the chart tooltip and the
GitHub sign-in button; `background: #fff` on the banner's count pill; `border-color: #f0d4a4` on the stale alert and
`border-color: #f4c1bc` on the offline alert; and `#14181f` as the GitHub
button's background and border, which is the value of the existing
`--color-text`. `specs/051-console/design/tokens.html`, the design's record
of its one token set, lists none of white, `#f0d4a4` or `#f4c1bc` as a
token. The console's stylesheet, `console/src/app/styles.css`, copies the
same literals at the same rules, because an implementation follows its
design.

Two rules then meet. Web-ui review criterion 5 says no component uses a
literal colour outside the design's token set. Criterion 8 says an
implementation PR changes nothing under the spec's `design/`. A stylesheet
that follows the design fails criterion 5, and one that invents a token of
its own no longer carries "the token set of `design/tokens.html`". The
reviewer of PR #426 met this, and the reviewer of any later console PR that
touches these rules meets it again. An implement or fix stage cannot repair
it, because the missing tokens have to be named in the design first.

After this spec the design's token set has three more colour tokens with
the values the literals had, the kit and the stylesheet take every colour
from a token, a test keeps both that way, and no screen looks different.

## 2. Out of scope

- Any change to what a screen or state looks like. Every replaced literal
  becomes a token of the same value, and no render (PNG), story or
  `flow.md` under `specs/051-console/design/` changes.
- Re-rendering the design. The renders are the ones the design review
  approved and stay byte for byte as merged (AC-4).
- Literal sizes, radii and breakpoints in the kit and the stylesheet (the
  rest of web-ui criterion 5). The issue is about colours; the others are
  recorded as a finding of this spec's run.
- The colours inside the `--shadow-1` declaration: they are the value of a
  token, which is where a colour value belongs.
- The review criteria and instructions under `agents/profiles/`, and the
  design stage, its gate and its scope. This spec changes no rule and adds
  no track for a design PR against a design already on `main`; that gap is
  recorded as a finding of this spec's run.
- A check of every spec's design for literal colours. The test of AC-5
  reads the console's two files and no other.
- The sensitive-path list, the security review criteria, and what routes a
  sensitive diff to the security review.

## 3. Acceptance criteria

*The kit's stylesheet* is the text of the `CSS` template string in
`specs/051-console/design/console-kit.tsx`. *The console stylesheet* is
`console/src/app/styles.css`. A *colour literal* is a hex colour (`#`
followed by 3, 4, 6 or 8 hexadecimal digits) or an `rgb(`, `rgba(`, `hsl(`
or `hsla(` function. A *token declaration* is a custom property declaration
(`--name: value`). `transparent` and `currentColor` are keywords, not
colour literals.

- AC-1. **The token set has three more colours.** Given `main` after the
  implementation, then each of these custom properties is declared once,
  with exactly this value, in three places: the `:root` block of
  `specs/051-console/design/tokens.html` (among its console extensions),
  the `.c-root` block of the kit's stylesheet (with the kit's other
  `--color-*` declarations), and the console stylesheet's `:root` block
  headed "The console's own tokens":

  | Token | Value | Use |
  | --- | --- | --- |
  | `--color-on-solid` | `#ffffff` | text and icons on a fill of `--color-accent`, `--color-danger`, `--color-violet` or `--color-text` (primary button, count badge, questions banner, chart tooltip, GitHub sign-in button), and the fill of the banner's count pill |
  | `--color-warn-border` | `#f0d4a4` | border of the stale banner (decorative) |
  | `--color-danger-border` | `#f4c1bc` | border of the offline banner (decorative) |

  The colour table of `tokens.html` gains one row for each, in the form of
  its existing rows (swatch, token, value, use, text contrast), with the use
  given above. The contrast cell of `--color-on-solid` reads
  `5.8 on accent · 6.6 on danger · 7.1 on violet · 17.8 on text`, the
  figures the table already records for white on each of those fills; the
  two border rows carry `—` as the other decorative rows do. The use cell
  of the `--color-text` row also names the GitHub sign-in button. No other
  token is added, renamed or given another value. *(agent's call: the three
  names. `on-solid` says what the colour is for rather than what it is, so
  it holds if a fill changes; the two border names follow the `-soft`
  pattern of the tokens they sit beside. The names are not UI or UX detail,
  since nothing a user sees depends on them.)*
- AC-2. **The kit's stylesheet uses them.** Given the kit's stylesheet
  after the implementation, then these declarations read as below and no
  other declaration, selector or rule of the kit's stylesheet changes:

  | Selector | Property | Was | Is |
  | --- | --- | --- | --- |
  | `.c-count` | `color` | `#fff` | `var(--color-on-solid)` |
  | `.c-btn.primary, .c-root a.c-btn.primary` | `color` | `#fff` | `var(--color-on-solid)` |
  | `.c-alert.stale` | `border-color` | `#f0d4a4` | `var(--color-warn-border)` |
  | `.c-alert.offline` | `border-color` | `#f4c1bc` | `var(--color-danger-border)` |
  | `.c-qbanner` | `color` | `#fff` | `var(--color-on-solid)` |
  | `.c-root a.c-qbanner` | `color` | `#fff` | `var(--color-on-solid)` |
  | `.c-qbanner .c-count` | `background` | `#fff` | `var(--color-on-solid)` |
  | `.c-tip` | `color` | `#fff` | `var(--color-on-solid)` |
  | `.c-gh` | `background` | `#14181f` | `var(--color-text)` |
  | `.c-gh` | `border-color` | `#14181f` | `var(--color-text)` |
  | `.c-gh` | `color` | `#fff` | `var(--color-on-solid)` |
  | `.c-root a.c-gh, a.c-btn.c-gh` | `color` | `#fff` | `var(--color-on-solid)` |

  Outside the kit's stylesheet, `console-kit.tsx` (its markup and fixture
  data) does not change. *(agent's call: the count pill's fill is
  `--color-on-solid` and not `--color-bg`, which has the same value. The
  pill inverts the banner's pair, the banner's text colour as fill under
  the banner's fill as text, so it must follow the on-colour if either
  token ever changes.)*
- AC-3. **The console stylesheet uses them.** Given the console stylesheet
  after the implementation, then the same twelve declarations, at the rules
  with the same selectors, read as the "Is" column of AC-2, and no other
  rule's declarations change.
- AC-4. **Nothing looks different, and the renders stay.** Given the
  implementation PR's diff, then under `specs/051-console/design/` it
  changes `console-kit.tsx` and `tokens.html` and no other file: no PNG, no
  story, not `flow.md`. The PNGs are not rendered again. Given any screen
  and state of spec 051 section 7 at any of the three viewports, then the
  computed value of every colour is the one it had before, since each token
  of AC-1 has the value of the literal it replaces and `--color-text` is
  `#14181f`.
- AC-5. **A test keeps it so.** Given the console's Vitest suite, then a
  test file `console/test/tokens.test.ts` reads the three files from the
  repository and asserts:
  1. the kit's stylesheet and the console stylesheet each contain no colour
     literal outside the value of a token declaration;
  2. each token of AC-1 is declared with its value in `tokens.html`'s
     `:root` block, in the kit's stylesheet and in the console stylesheet;
  3. the `--color-*` declarations of the console stylesheet and those of
     `tokens.html`'s `:root` block are the same names with the same values,
     and every `--color-*` declaration of the kit's stylesheet is among
     them with the same value (the kit takes the base colours from
     `tools/design-stage/src/tokens.css` and declares only the console's
     own).

  Values are compared without regard to letter case. Given the test run on
  the files as they are on `main` before this spec's implementation, then
  assertions 1 and 2 fail; given a later change that writes a colour
  literal into a rule of either stylesheet, then assertion 1 fails and
  names the file and the literal.

## 4. Interfaces and files

The implementation changes or adds these files and no other:

- `specs/051-console/design/console-kit.tsx`: the three declarations of
  AC-1 in the `.c-root` block and the twelve replacements of AC-2.
- `specs/051-console/design/tokens.html`: the three declarations in its
  `:root` block, three rows in the colour table and the `--color-text`
  row's use (AC-1).
- `console/src/app/styles.css`: the three declarations of AC-1 and the
  twelve replacements of AC-3.
- `console/test/tokens.test.ts` (new): the test of AC-5. It reads the three
  files as text; it starts no browser and builds nothing. The console's
  `vitest.config.ts` already includes `test/**/*.test.{ts,tsx}` and is not
  changed.

No sensitive path (per `agents/sensitive-paths.txt`) is changed or added:
none of the four files matches a glob there.

The plan's `domain` is `backend`, as the status line says.

**Why one implementation PR, and not a design PR** *(agent's call)*. The
issue names the repair as "a design PR adding the missing tokens, then the
stylesheet following it". The first half cannot be made by the chain as
that kind of PR, and need not be:

- The design stage runs only while a UI spec's design is missing (spec 029
  AC-1), and a design PR may change only the `design/` directory of the
  issue's own spec (spec 029 AC-2, `designScopeGate`). Spec 051's design is
  complete, and this issue's spec is this one. No track opens a design PR
  against `specs/051-console/design/`.
- Writing this spec as a `web-ui` spec with a `design/` of its own would
  start the design stage, but its design PR could hold only a second
  directory of tokens and renders. Spec 051's kit would keep its literals,
  and the console would have two token sets where the design review asks
  for one.
- The charter gives UI design to a dedicated design stage with visual
  review, and web-ui criterion 8 keeps an implementation from changing what
  that review approved: "a UI or UX change is a design PR". This spec makes
  no UI or UX change. What the visual review read and approved are the
  renders, and AC-4 keeps every one of them and every computed colour. The
  edit records three colours the approved design already uses under names,
  in the two files where that design keeps its token set. It decides no UI
  or UX detail, so it takes nothing from the design stage.

So the kit, `tokens.html` and the stylesheet change together in one PR,
reviewed against this spec's criteria. Criterion 8 of the web-ui profile
speaks of the `design/` of the spec being implemented, and this spec has
none; the two design files it edits are named in AC-1, AC-2 and AC-4, with
the limit on what may change in them.

**What a later console PR is held to.** After this spec's implementation,
`specs/051-console/design/tokens.html` as changed here is the console's
token set, and a reviewer under web-ui criterion 5 finds no colour literal
outside it in the stylesheet. A later change that needs a colour the set
does not have is a UI change and goes through a design, as before.

## 5. Verification

`pnpm test` from the repository root passes, and the console's own
`typecheck` and `lint` scripts pass.

- AC-1, AC-2, AC-3: `console/test/tokens.test.ts` (AC-5's three
  assertions) passes; it fails on the files as they were before the change
  (the implementation's PR description shows that run). The reviewer reads
  the twelve replacements in each stylesheet against the table of AC-2 and
  the three new rows of `tokens.html` against AC-1.
- AC-4: `git diff --name-only origin/main...HEAD -- specs/051-console/design/`
  lists `console-kit.tsx` and `tokens.html` only. The console's existing
  suite (`console/test/screens.test.tsx`, `console/test/viewport.test.ts`)
  passes unchanged.
- AC-5: the test file exists and runs in the console's suite, which
  `pnpm test` reaches as spec 051 section 6 describes.

## 6. Open decisions

None.
