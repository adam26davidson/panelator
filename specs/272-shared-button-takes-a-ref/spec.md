# 272. The shared `Button` takes a ref, and the simulator's retry control is that `Button`

Status: written 2026-12-14 for issue #541; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks no spec: no criterion of a landed spec is superseded or amended.
Not a correction of a landed spec (spec 200): the fix gives the shared
`Button` a property it does not have, and no landed criterion describes that
property ([spec 112](../112-web-app-skeleton/spec.md) defines `Button` by its
looks, and the design of [spec 115](../115-simulator-engine/spec.md) lists it
as imported unchanged), so not every change is one of the four kinds of
spec 200 AC-2.
Class: bug. Domain: backend *(agent's call, as in
[spec 266](../266-web-class-the-theme-cannot-serve-fails/spec.md) and
[spec 270](../270-simulator-title-check-and-panel-constant/spec.md): the work
lies in `web/`, and the plan stage picks the implementation profile by where
it lies; this line does not say `web-ui` because the spec changes no screen's
design and nothing a user can see (AC-4), so it has no screen to name)*. No
sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 112](../112-web-app-skeleton/spec.md) AC-11 (Vitest in jsdom) and
AC-12 (each component in `shared/ui` has a story), and its design's
component mapping (`Button`: a `button` in one of the shared looks, 44px
tall);
[spec 115](../115-simulator-engine/spec.md) AC-14 (the `failed` state offers
a control that loads the simulator again), AC-16 (unit tests render each
state) and section 7 with its
[design/flow.md](../115-simulator-engine/design/flow.md) ("**Load the
simulator again**, a primary `Button`"; when `failed` appears while focus is
on the pause control, focus moves to that control);
[design-tree](../../docs/design-tree.md) R5.Q4 (frontend tooling: React,
Vitest, Storybook).

## 1. Goal

In the simulator page's `failed` state, the control **Load the simulator
again** is a `button` element written out in
`web/src/pages/simulator/ui/SimulatorView.tsx`, with a class string copied by
hand from the primary look of the shared `Button`
(`web/src/shared/ui/button/Button.tsx`). The design of spec 115 names the
control "a primary `Button`", and its story renders
`<Button variant="primary">`. The page wrote its own element because it needs
a ref on the control, to move focus there when `failed` appears while the
pause control holds focus, and `Button`'s properties are
`Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">`, which has no
`ref`.

So the page holds a second copy of the primary look. A later change to the
shared look would not reach this control, and the two copies already differ:
the page's string lacks `no-underline` and the three `disabled:` classes of
the shared one.

After this spec `Button` takes an optional `ref` and gives it to its
`button` element, the retry control is `<Button variant="primary">` with the
page's ref, and a test holds the control's classes equal to the shared
primary look.

### What was measured (spec agent, 2026-12-14, `main` at 4c119592)

The app's React is the workspace catalog's `^19.3.1`, where `ref` is an
ordinary property of a function component. With `ref?: Ref<HTMLButtonElement>`
added to `Button`'s properties and passed to its `button`, and the retry
control written as
`<Button variant="primary" ref={retryRef} onClick={onRetry}>`:

- `tsc --noEmit -p tsconfig.json` in `web/` exits 0;
- the eight tests of `web/src/pages/simulator/ui/SimulatorView.test.tsx` and
  the seven of `web/src/shared/ui/ui.test.tsx` pass, unchanged;
- with the ref then left off `Button`'s `button` element, the test `failed
  moves focus to the retry control only when the pause control held it`
  fails (the active element is the `body`, not the control) and the other
  seven pass.

All of it was reverted.

## 2. Out of scope

- **Other controls that copy a shared look.** The submit controls of
  `web/src/features/claim-board/ui/ClaimFormView.tsx` and
  `web/src/features/email-login/ui/EmailLoginView.tsx` also write the
  primary look out by hand. The issue names the simulator's retry control
  only; those two are reported as a finding of this spec's run, not changed
  here.
- **A general check** for class strings that repeat a shared look (a lint
  rule, a test over the sources).
- **The looks themselves.** No class of `primary`, `secondary` or `danger`
  changes, and `Button` still takes no `className`.
- **`ButtonLink`.** It gains no ref.
- **The text and design files of spec 115 and spec 112.** No criterion of
  either changes, so neither gets a mark or an edit. The line of spec 115's
  `design/flow.md` that lists `Button` as imported unchanged records what
  spec 115's own build did.
- **When focus moves.** The rule of spec 115's `design/flow.md` (to the retry
  control only when the pause control held focus) and the code that carries
  it out in `SimulatorView` stay as they are; only the element that receives
  the ref changes.

## 3. Acceptance criteria

- AC-1. **`Button` takes a ref.** `Button` in
  `web/src/shared/ui/button/Button.tsx` accepts an optional property `ref`
  of type `Ref<HTMLButtonElement>` and gives it to the `button` element it
  renders *(agent's call: a plain property, with no `forwardRef`, since the
  app's React is 19, where a function component receives `ref` as a
  property; the measurement of section 1 shows it typechecks and works)*.
  Given `<Button variant="primary" ref={r}>` rendered with a ref object `r`
  (`createRef` or `useRef`), then `r.current` is the rendered `button`
  element. Given `Button` rendered without `ref`, then it renders as before:
  one `button`, `type="button"` unless the caller gives another type, the
  class string of its variant, and every other attribute passed through.
  `className` stays excluded from its properties, and `ButtonLink` is not
  changed. A unit test in `web/src/shared/ui/ui.test.tsx` renders a `Button`
  with a ref and asserts that the ref holds the `button` the test finds by
  role; given the ref no longer passed to the element, then that test fails.

- AC-2. **The retry control is the shared `Button`.** In the `failed` state,
  `SimulatorView` renders **Load the simulator again** as
  `<Button variant="primary">`, with the ref the view moves focus through
  and with `onRetry` as its `onClick`.
  `web/src/pages/simulator/ui/SimulatorView.tsx` writes no `button` element
  of its own (the file holds no `<button`) and no class of the primary look
  (it holds no `bg-accent`). Given the `failed` state rendered by a test of
  `web/src/pages/simulator/ui/SimulatorView.test.tsx`, and a
  `<Button variant="primary">` rendered by the same test, then the test
  asserts that the retry control's `class` attribute equals that `Button`'s,
  so a change to the shared primary look that did not reach the control
  would fail it. (On `main` before this spec the two differ, by
  `no-underline` and the `disabled:` classes.) The control keeps its
  accessible name `Load the simulator again`, its `type="button"`, and the
  element around it that makes it the column's full width on mobile and its
  own width from the tablet breakpoint (spec 115's `design/flow.md`).

- AC-3. **Focus moves as before.** Given `failed` appears while the pause
  control holds focus, then focus moves to the retry control; given focus is
  elsewhere, then it is left where it is (spec 115's `design/flow.md`). The
  test `failed moves focus to the retry control only when the pause control
  held it` of `web/src/pages/simulator/ui/SimulatorView.test.tsx` stays, with
  no assertion removed or loosened, and passes. Given the control activated,
  then `onRetry` is called once, as the test of the `failed` state already
  asserts.

- AC-4. **Nothing a user can see changes.** Through `Button` the control's
  class string gains `no-underline` and the three `disabled:` classes of the
  shared look. A `button` carries no underline, and the control is never
  disabled, so it renders as before at every viewport. Given the changes of
  AC-1 and AC-2, then the app's unit tests, its story test
  (`web/src/app/stories.test.tsx`), its stories and its browser tests pass
  with no assertion removed or loosened; every other use of `Button` in the
  app renders the same markup as before; and no story, render or design file
  under `specs/` is changed.

## 4. Interfaces and files

- `web/src/shared/ui/button/Button.tsx`: the `ref` property of AC-1.
  `Button`'s properties become
  `{ variant; children; ref?: Ref<HTMLButtonElement> }` with
  `Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">`, as now.
- `web/src/pages/simulator/ui/SimulatorView.tsx`: the retry control of AC-2.
- `web/src/shared/ui/ui.test.tsx`: the test of AC-1.
- `web/src/pages/simulator/ui/SimulatorView.test.tsx`: the assertion of AC-2.
- `web/src/shared/ui/button/Button.stories.tsx`: only if the story's types
  need it; the measurement of section 1 found no change needed.

No sensitive path (per agents/sensitive-paths.txt): no package manifest, no
workspace file, no Vitest configuration. The React version comes from the
workspace catalog as it is.

## 5. Verification

- `pnpm test:affected` passes, its output in the implementation's final
  message, with `web/src/shared/ui/ui.test.tsx` and
  `web/src/pages/simulator/ui/SimulatorView.test.tsx` among the test files
  run, and with the typecheck and lint of the web package.
- The checks fail when they should: the implementation's PR description
  records one deliberate break, made locally and reverted (the ref no longer
  given to `Button`'s `button` element), with the names of the tests that
  failed: the ref test of AC-1 and the focus test of AC-3.
- The PR description records that the class assertion of AC-2 fails against
  the retry control as it is on `main` (run before the control is changed,
  or with the hand-written element put back locally and reverted), with the
  expected and received class strings.
- The PR description quotes the result of searching
  `web/src/pages/simulator/ui/SimulatorView.tsx` for `<button` and for
  `bg-accent` (nothing found).

## 6. Open decisions

None.
