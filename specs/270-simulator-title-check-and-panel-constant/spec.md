# 270. The simulator view's unit test checks the document title, and the simulator hook holds the panel without state

Status: written 2026-12-14 for issue #539; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks no spec: no criterion of a landed spec is superseded or amended.
Not a correction of a landed spec (spec 200): AC-1 alone would be one (a test
made to check the title that [spec 115](../115-simulator-engine/spec.md)
AC-14 already asks), but AC-2 removes code that falls short of no criterion,
since `main` already does what spec 115 asks, so not every change is one of
the four kinds of spec 200 AC-2.
Class: bug. Domain: backend *(agent's call, as in
[spec 266](../266-web-class-the-theme-cannot-serve-fails/spec.md): the work
lies in `web/`, and the plan stage picks the implementation profile by where
it lies; this line does not say `web-ui` because the spec changes no screen's
design and nothing a user can see, so it has no screen to name)*. No
sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 115](../115-simulator-engine/spec.md) AC-2 (the scene is in the
bundle), AC-14 (the document title is `Simulator · panelator`; the panel's
size is read from the scene) and AC-16 (unit tests in jsdom render each state
of AC-14);
[spec 112](../112-web-app-skeleton/spec.md) AC-11 (Vitest in jsdom);
[design-tree](../../docs/design-tree.md) R5.Q4 (frontend tooling: React and
Vitest).

## 1. Goal

The simulator page of spec 115 has two leftovers that no check catches.

1. `web/src/pages/simulator/ui/SimulatorView.test.tsx` ends its `running`
   test with `expect(document.title === "" || document.title).toBeTruthy()`.
   An empty title makes the left operand `true` and any other title makes the
   right operand a non-empty string, so the assertion holds for every title.
   The unit tests therefore do not check the title that spec 115 AC-14 asks
   for; only the browser test does (`toHaveTitle` in
   `web/e2e/simulator.spec.ts`).
2. `web/src/pages/simulator/model/useSimulator.ts` declares
   `const [panel, setPanel] = useState<PanelSize>(SCENE.panel)`, and nothing
   calls `setPanel`: the scene is part of the bundle (spec 115 AC-2), so the
   panel never changes while the page is shown. The declaration says the
   panel is state that can change, which it is not.

After this spec the unit test asserts the title exactly, and the hook returns
the bundled scene's panel as the constant it is.

### What was measured (spec agent, 2026-12-14, `main` at 2ec9e7f0)

The issue asks for a real check "if jsdom can see React's hoisted `<title>`".
It can. With the assertion replaced by
`expect(document.title).toBe("Simulator · panelator")`, the file's eight tests
pass. With the view's title then changed to `<title>Simulator</title>`, the
`running` test fails with `Expected: "Simulator · panelator"` and
`Received: "Simulator"`, and the other seven pass. Both changes were reverted.
`web/src/app/app.test.tsx` already asserts `document.title` this way for Home
and the not-found page, which also render a `<title>` element.

A search of `web/` finds `setPanel` only at its declaration.

## 2. Out of scope

- **A general check** for assertions that cannot fail or for state setters
  that are never called (a lint rule, a test over the sources). The issue asks
  for these two leftovers to be fixed, not for a rule.
- **The titles of other pages**, and how each page sets its title (a `<title>`
  element or an effect that assigns `document.title`).
- **The browser test's title check** (`toHaveTitle` in
  `web/e2e/simulator.spec.ts`): it stays as it is.
- **The text of spec 115.** No criterion of it changes, so it gets no mark and
  no edit.
- **A scene chosen at run time.** Should a later spec let the page load
  another scene, that spec gives the panel its state back.
- **Anything a user can see.** The page renders as before in every state.

## 3. Acceptance criteria

- AC-1. **The view's unit test checks the title.** Given `SimulatorView`
  rendered in its `running` state by the test of
  `web/src/pages/simulator/ui/SimulatorView.test.tsx` whose title starts
  `running:`, then that test asserts that `document.title` is exactly
  `Simulator · panelator` (`toBe`, directly or inside `waitFor` as
  `web/src/app/app.test.tsx` does). Given the `<title>` element of
  `web/src/pages/simulator/ui/SimulatorView.tsx` removed, or its text changed,
  when the file's tests run, then that test fails. The file no longer holds
  `expect(document.title === "" || document.title).toBeTruthy()`, and no
  assertion about the title in the file holds for every title. Every other
  assertion of the test stays.

- AC-2. **The hook returns the scene's panel without state.** `useSimulator`
  in `web/src/pages/simulator/model/useSimulator.ts` returns as `panel` the
  panel of the bundled scene (`SCENE.panel`), the same object on every render,
  and declares no state for it: the file holds no `setPanel` and no `useState`
  call that holds the panel *(agent's call: a plain constant rather than
  `useState` without its setter, because a value that cannot change is not
  state, and the constant keeps the same identity across renders that the
  state gave)*. The hook's result keeps its six members (`view`, `panel`,
  `placements`, `toggle`, `retry`, `canvasRef`), so
  `web/src/pages/simulator/ui/SimulatorPage.tsx` reads it as before. An import
  the change leaves unused in the file (`PanelSize`) is removed with it.
  Given a search of `web/` for `setPanel`, then it finds nothing.

- AC-3. **Nothing else about the page changes.** Given the changes of AC-1
  and AC-2, then the page's unit tests, its stories and its browser tests pass
  with no assertion removed or loosened other than the one AC-1 replaces;
  `web/src/pages/simulator/ui/SimulatorView.tsx` is not changed; and the page
  still takes the panel's size from the scene, with no width or height written
  in a source file of the app (spec 115 AC-14).

## 4. Interfaces and files

- `web/src/pages/simulator/ui/SimulatorView.test.tsx`: the assertion of AC-1.
- `web/src/pages/simulator/model/useSimulator.ts`: the panel of AC-2.
- `web/src/pages/simulator/ui/SimulatorPage.tsx`: only if the hook's result
  type needs it; AC-2 expects no change here.

No sensitive path (per agents/sensitive-paths.txt): no package manifest, no
Vitest configuration, no workspace file.

## 5. Verification

- `pnpm test:affected` passes, its output in the implementation's final
  message, with `web/src/pages/simulator/ui/SimulatorView.test.tsx` among the
  test files run.
- The check of AC-1 fails when it should: the implementation's PR description
  records one deliberate break, made locally and reverted (the text of the
  view's `<title>` changed), with the failing test's name and its expected and
  received titles.
- The PR description quotes the result of searching `web/` for `setPanel`
  (nothing found).

## 6. Open decisions

None.
