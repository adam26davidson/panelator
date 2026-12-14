# 266. A web class the cleared theme cannot serve fails the web tests, and zero is written `[0px]`

Status: written 2026-12-14 for issue #528; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 112](../112-web-app-skeleton/spec.md) AC-10 (amended; spec 112
is built, issue #434 closed, so the mark is plain and this spec's build
carries out the amendment).
Not a correction of a landed spec (spec 200): the check of AC-1 is behaviour
no landed criterion describes, and the way of writing zero in AC-3 adds to
what spec 112 AC-10 asks.
Class: bug. Domain: backend *(agent's call, as in
[spec 256](../256-widget-abi-externref-only-at-the-boundary/spec.md): the
work lies in `web/`, and the plan stage picks the implementation profile by
where it lies; this line does not say `web-ui` because the spec changes no
screen's design, so it has no screen to name: it makes the built app apply
the classes its source and its designs already carry)*. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 112](../112-web-app-skeleton/spec.md) AC-10 (utilities are the tokens,
the theme cleared of Tailwind's own scale), AC-11 (Vitest in jsdom over
`src/**/*.test.{ts,tsx}`) and section 5 (the token set is extended only
through a design);
[design-tree](../../docs/design-tree.md) R5.Q4 (frontend tooling: Tailwind
and Vitest).

## 1. Goal

`web/src/app/styles.css` clears Tailwind's default theme (`--*: initial`) and
gives the spacing scale only the token steps 1, 2, 3, 4, 6, 8, 12 and 16 and
the named sizes. Tailwind then has no `--spacing` multiplier and no zero step,
so a utility with a bare number outside the steps (`min-w-0`, `p-0`, `gap-0`,
`inset-0`, `top-0`, `p-5`), like any utility whose value lived only in the
cleared default theme (`md:flex`, `text-red-500`, `rounded-xl`), produces no
rule in the app's stylesheet. Nothing fails when one is written: the class
sits in the source, the build drops it, and the page is laid out as if it were
absent.

Measured against `main` at the time of writing with the workspace's Tailwind
4.3.3: `min-w-0`, `p-0`, `gap-0`, `inset-0`, `inset-x-0`, `top-0`, `m-0`,
`w-0`, `h-0`, `size-0`, `basis-0`, `space-y-0`, `translate-x-0` and `p-5`
produce no rule under the app's stylesheet, while `p-4`, `-ml-1`, `p-px`,
`w-full`, `border-0`, `opacity-0`, `z-10`, `order-1` and `grid-cols-2` do.
`min-w-0` is not the only case, as the issue supposed: it is written 20 times
in 11 files under `web/src/` (the frame's main region, the account control,
the boards list, the editor, the simulator page, the login form, the zone
picker, the status bar and the fact list), and some of those uses matter
where the frame's does not: a flex item in a row or a grid track holding a
`truncate`d or `wrap-anywhere` text needs `min-width: 0` to shrink below its
content (the account control's address, the fact list's values). Where zero
was noticed, the code already writes it as an arbitrary value: `p-[0px]`,
`m-[0px]`, `top-[0px]`, `inset-y-[0px]`, `tablet:inset-[0px]` and others,
25 uses across 11 files.

This spec:

- adds a check to the web package's Vitest suite that fails, naming the file,
  line and class, when the source under `web/src/` writes a utility that
  Tailwind's default theme would serve and the app's cleared theme does not
  (AC-1, AC-2);
- settles how zero is written, as the arbitrary value `[0px]` the code
  already uses, and rewrites every `min-w-0` to `min-w-[0px]` (AC-3, AC-4);
- states the rule in `web/README.md` (AC-5).

The later web children (the marketplace pages, and every later change to the
editor and the simulator) write classes copied from Tailwind's own
documentation and from the design stage's stories; they meet the failing
check instead of a silently missing rule.

## 2. Out of scope

- **A change to the token set.** No `--spacing-0`, no `--spacing`
  multiplier and no restored default value: the set is extended only through
  a design (spec 112 section 5), and zero is not a measure of the design but
  the absence of one, which the arbitrary value states directly. See section
  4 for the reasoning.
- **The design stage's stories.** `specs/*/design/*.stories.tsx` (for
  example the editor's and the boards page's) write `min-w-0`; they are the
  design record, rendered by the design stage with its own stylesheet, and are
  not edited. The check reads only `web/src/`.
- **A class Tailwind does not know at all.** A misspelled class
  (`text-mutd`, `flex-colum`) produces no rule under either theme, so the
  check of AC-1 does not see it; this spec addresses only what the cleared
  theme removes.
- **Classes outside `web/src/`**: the simulator package `web/simulator/`, the
  browser tests in `web/e2e/` and the Storybook configuration in
  `web/.storybook/` render no app class that `web/src/` does not.
- **The existing `[0px]` uses.** They already produce their rule and stay as
  they are.

## 3. Acceptance criteria

- AC-1. **A class the cleared theme cannot serve fails the web tests.** Given
  a `.ts` or `.tsx` file under `web/src/` (stories and tests included) whose
  text holds a token that, compiled with Tailwind, produces a rule under the
  reference stylesheet and none under the app's stylesheet, when
  `pnpm -F @panelator/web test` runs, then a test of
  `web/src/app/styles.test.ts` fails, and its message lists every such
  occurrence as `<repo-relative path>:<line> <token>`, followed by one line
  saying that the app's theme has only the token steps, that zero is written
  `[0px]` (as in `min-w-[0px]`), and that any other value is a token of the
  set or a change to the set through a design. The terms:
  - *the app's stylesheet* is `web/src/app/styles.css` as it is on disk;
  - *the reference stylesheet* is the same text with its theme-clearing
    declaration (the line `--*: initial;`) removed, so Tailwind's default
    theme sits beneath the app's tokens;
  - each is compiled with `compile` from the `tailwindcss` package the web
    package already depends on, its `@import "tailwindcss"` resolved to that
    package's `index.css`;
  - *a token* is a maximal run of the file's text containing no whitespace,
    no quote (`"`, `'`, `` ` ``), no brace (`{`, `}`) and no `${`; comments
    are read like any other text;
  - *produces a rule* means that building the compiler with the token as its
    only new candidate adds output. The verdict is computed once per distinct
    token, and every occurrence of a failing token is listed.

  The check reads every such file except `web/src/app/styles.test.ts`
  itself, which holds the examples of AC-2.

- AC-2. **The check catches what it should and nothing else.** Given the
  check's token test applied to the examples below, then each token of the
  first list fails and none of the second does, and a test of
  `web/src/app/styles.test.ts` asserts both lists:
  - fail: `min-w-0`, `p-0`, `gap-0`, `inset-0`, `top-0`, `p-5`, `md:flex`,
    `text-red-500`, `tablet:p-0`;
  - pass: `p-4`, `-ml-1`, `min-w-[0px]`, `inset-y-[0px]`, `tablet:p-6`,
    `min-h-tap`, `max-w-reading`, `text-muted`, `border-0`, `z-10`,
    `grid-cols-2`, `flex`, `w-full`, `className=`, `aria-label`, `panelator`.

- AC-3. **Zero is written `[0px]`.** Given a utility in `web/src/` whose
  value is zero and whose plain spelling (`min-w-0`, `p-0`, `inset-0`, …)
  fails AC-1, then it is written with the arbitrary value `[0px]`
  (`min-w-[0px]`, `p-[0px]`, `inset-[0px]`), which spec 112 AC-10 admits: zero
  is not a spacing of the set but the absence of one, and the arbitrary value
  names no measure. A utility whose plain spelling of zero produces a rule
  under the app's stylesheet (`border-0`, `opacity-0`, `scale-0`) keeps it.

- AC-4. **`min-w-0` applies.** Given the source on `main` after this spec's
  build, then no file under `web/src/` contains the token `min-w-0`, every
  element that carried it carries `min-w-[0px]` in the same place of its class
  list, and the app's built stylesheet (`pnpm -F @panelator/web build`, the
  CSS under `web/dist/assets/`) holds a rule for `.min-w-\[0px\]` setting
  `min-width: 0px`. No other class changes. Given the check of AC-1 run on that
  source, then it passes.

- AC-5. **The rule is written down.** Given `web/README.md`, then its
  `## Rules` section says, beside the token rule, that the theme is cleared to
  the token steps, so a bare number outside them and zero produce no rule;
  that zero is written `[0px]`; and that `src/app/styles.test.ts` fails on a
  class the theme cannot serve.

## 4. Design notes *(agent's calls)*

- **Zero as `[0px]`, not a `--spacing-0` token.** Both make `min-w-0`'s
  intent work. A token would let the plain spelling through, which is
  Tailwind's idiom and what the design stage's stories write; it is also a
  change to the token set, which the stylesheet's header and spec 112
  section 5 send through a design, and zero carries no design measure to
  record there. The arbitrary value is what the built children (specs 230,
  241, 248) already chose, 25 times, under review against spec 112
  AC-10; following it changes no token, no design artifact and no rendered
  page, and leaves one spelling of zero in the source rather than two. With
  AC-1 in place the plain spelling fails at once with a message naming the
  right one, so the cost of the less idiomatic form is one edit at the point
  of writing.
- **A reference theme rather than a list of utilities.** The check compares
  two compilations of the same stylesheet instead of matching names such as
  `p-`, `gap-` or `inset-` against the steps. Tailwind itself decides what a
  utility is and which theme keys serve it, so the check covers every
  utility, variant and value the clearing removes (spacing, sizes,
  breakpoints, colours, radii, shadows) without a list to keep current, and a
  word that is no utility at all (`aria-label`, `className=`, a route path)
  produces no rule under either and is ignored. Read against `web/src/` on
  `main` at the time of writing, the comparison flags exactly the 20 `min-w-0`
  occurrences and nothing else across 198 files.
- **Raw text, not a parse.** Tailwind's own scanner reads files as text, and
  the workspace's TypeScript (7.x) offers no JavaScript compiler API to walk
  string literals; the web package has no other parser as a direct
  dependency, and adding one would change `pnpm-workspace.yaml` and
  `web/package.json`. Splitting the text as AC-1 says yields the class
  tokens of string literals, template literals and JSX attributes, with
  code fragments that are no utility and are ignored.
- **A test, not a new script.** The check is a Vitest test beside the
  stylesheet, run by the package's existing `test` script and so by the
  `test` entry of `web/checks.test.ts`; it adds no script, no dependency and
  no Vitest configuration. The file opts into Node's environment with the
  `// @vitest-environment node` comment, since it reads files and compiles
  CSS and renders nothing. Two compilers over about 10,000 distinct tokens
  took about 11 seconds in the prototype; the test sets its own timeout
  (60 seconds) and may skip a token before compiling it when its first
  character cannot begin a class (anything other than a letter, `-`, `!`,
  `@` or `[`).
- **The reference must differ.** If the stylesheet no longer contains the
  line `--*: initial;`, the reference would equal the app's stylesheet and
  the check would pass on anything; the test fails instead, saying the
  theme-clearing line was not found and this check must be revisited.

## 5. Interfaces and files

- `web/src/app/styles.test.ts` (new): the check of AC-1, the examples of
  AC-2, and the guard of section 4 on the theme-clearing line. It imports
  `compile` from `tailwindcss` and reads files with `node:fs`.
- The 11 files under `web/src/` that write `min-w-0` (AC-4), each changed
  only in that token:
  `web/src/shared/ui/frame/Frame.tsx`,
  `web/src/shared/ui/fact-list/FactList.tsx`,
  `web/src/widgets/account-control/ui/AccountControl.tsx`,
  `web/src/widgets/screen-editor/ui/ScreenEditor.tsx`,
  `web/src/features/board-timezone/ui/ZonePicker.tsx`,
  `web/src/features/save-apply/ui/StatusBar.tsx`,
  `web/src/pages/boards/ui/BoardsView.tsx`,
  `web/src/pages/editor/ui/EditorScreen.tsx`,
  `web/src/pages/editor/ui/EditorStates.tsx`,
  `web/src/pages/login/ui/LoginView.tsx`,
  `web/src/pages/simulator/ui/SimulatorView.tsx`.
  Should a file on `main` at build time write `min-w-0` that this list does
  not name, it is changed the same way; the check of AC-1 finds it.
- `web/README.md`: the `## Rules` lines of AC-5.
- `web/src/app/styles.css` is not changed.

No sensitive path (per `agents/sensitive-paths.txt`): no `package.json`, no
`vitest.config.*`, no workspace file.

## 6. Verification

- `pnpm test:affected` passes, its output in the implementation's final
  message, with the tests of `web/src/app/styles.test.ts` among those run
  (by `pnpm -F @panelator/web test`, the `test` entry of `web/checks.test.ts`).
- The check fails when it should: the implementation's PR description
  records one deliberate break, made locally and reverted: `min-w-0` (or
  `p-0`) put back into `web/src/shared/ui/frame/Frame.tsx`, with the failing
  test's name and the message line naming `web/src/shared/ui/frame/Frame.tsx`,
  its line and the token.
- AC-4's rule in the built stylesheet: the PR description quotes the
  `.min-w-\[0px\]` rule found in the CSS under `web/dist/assets/` after
  `pnpm -F @panelator/web build`.
- The browser tests (`pnpm -F @panelator/web e2e`, run by the suite) still
  find no sideways scroll at the three viewports: `min-width: 0` only lets an
  item shrink, never grow.

## 7. Open decisions

None.
