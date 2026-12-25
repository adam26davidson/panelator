# 450. The submit controls of the claim form and the email form render the shared `Button`

Status: written 2026-12-25 for issue #1252; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks no spec: no criterion of a landed spec is superseded or amended.
Not a correction of a landed spec (spec 200): no landed criterion asks that
these two controls render the shared `Button`
([spec 241](../241-web-login-and-boards/spec.md) AC-5 and AC-8 give their
labels and behaviour, and
[spec 272](../272-shared-button-takes-a-ref/spec.md) section 2 leaves them
out of scope), and the tests of AC-3 and AC-4 here check what no landed
criterion asks, so not every change is one of the four kinds of spec 200.
Class: bug. Domain: web-ui (no screen changes: section 6). No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 241](../241-web-login-and-boards/spec.md) AC-5 (the login page's email
form and `Email me a sign-in link`), AC-8 (the claim form), AC-15 (the
browser tests) and its
[design/flow.md](../241-web-login-and-boards/design/flow.md) ("Button `Email
me a sign-in link` fills the column at every width"; "`Claim board`
(primary)"; while the call runs each button reads its pending text and is
disabled);
[spec 272](../272-shared-button-takes-a-ref/spec.md) AC-1 (`Button` renders
`type="button"` unless the caller gives another type, passes every other
attribute through and takes no `className`) and AC-2 (the simulator's retry
control is the shared `Button`, held class for class by a test);
[spec 112](../112-web-app-skeleton/spec.md) AC-11 (Vitest in jsdom) and its
design's component mapping (`Button`: a `button` in one of the shared looks,
44px tall);
[design-tree](../../docs/design-tree.md) R5.Q4 (frontend tooling: React,
Vitest, Storybook).

## 1. Goal

Two submit controls of the web app are `button` elements written out by hand,
each with a class string copied from the primary look of the shared `Button`
(`web/src/shared/ui/button/Button.tsx`):

- **Claim board**, in `web/src/features/claim-board/ui/ClaimFormView.tsx`
  (the `ClaimSubmit` function at the end of the file);
- **Email me a sign-in link**, in
  `web/src/features/email-login/ui/EmailLoginView.tsx`, whose string also
  holds `w-full`.

Both strings are the shared primary look without `no-underline`. So the app
holds three copies of that look, and a later change to the shared one would
reach neither control. Spec 272 removed the same kind of copy from the
simulator's retry control and left these two as a finding.

Nothing stops either control from being the shared `Button`: it spreads its
remaining properties after `type="button"`, so `type="submit"` and `disabled`
reach the element. It takes no `className`, so the email control's `w-full`
cannot stay on the control; an element around the control carries the width
instead, as the simulator's pause control is sized by the `grid w-control`
element around it.

After this spec both controls are `<Button variant="primary" type="submit">`,
the email one inside an element that gives it the column's width, a unit test
for each holds its classes equal to the shared primary look, and a browser
test holds the email control at the width of its form.

### What was read (spec agent, 2026-12-25, `main` at d68ecdc7)

Nothing was run for this spec; the following was read.

- The class string of **Claim board** is, class for class, the string
  `look("primary")` builds in `Button.tsx` less `no-underline`, in another
  order. The string of **Email me a sign-in link** is the same with `w-full`
  added.
- The email form is `flex flex-col gap-4`, and its submit control is its last
  child. The claim form's control sits, with `Cancel`, in an element of class
  `flex flex-col gap-3 tablet:flex-row tablet:flex-wrap`, which gives it the
  column's width on mobile and its own width from the tablet breakpoint; that
  element stays as it is.
- `web/src/app/app.test.tsx` and `web/e2e/login-and-boards.spec.ts` find both
  controls by role and name, press them and assert the requests sent and the
  pending text `Claiming…`. No test asserts a class of either control, and no
  test file exists beside either view.
- `web/checks.test.ts` runs the web package's `test` and `e2e` scripts, so
  the root `pnpm test` runs the unit tests and the browser tests named below.

## 2. Out of scope

- **The looks themselves.** No class of `primary`, `secondary` or `danger`
  changes, `Button` still takes no `className`, and
  `web/src/shared/ui/button/Button.tsx` is not changed.
- **Other hand-written `button` elements** in `web/src` (the account control,
  `Segmented`, `Message`'s dismiss, the configuration form's controls, the
  zone picker). None of them copies the whole primary look. The provider
  links of `web/src/pages/login/ui/LoginView.tsx` are `a` elements in the
  secondary look and are not changed either.
- **A general check** for class strings that repeat a shared look (a lint
  rule, a test over the sources).
- **The design files of spec 241.** Its stories under
  `specs/241-web-login-and-boards/design/` hold their own copies of the
  string, as a landed design does; they and their renders stay as they are
  (ADR 0037), and they stay true because nothing a person sees changes
  (AC-5).
- **The text of spec 241 and spec 272.** No criterion of either changes, so
  neither gets a mark or an edit.
- **What the forms do.** The checks, the calls, the messages, the pending
  texts and the focus rules of spec 241 AC-5 and AC-8 stay as they are.

## 3. Acceptance criteria

- AC-1. **The claim form's submit control is the shared `Button`.**
  `ClaimFormView` renders its submit control as
  `<Button variant="primary" type="submit" disabled={pending}>`, with the
  text `Claiming…` while `pending` and `Claim board` otherwise, as the first
  child of the element that also holds `Cancel`; that element keeps its
  class. Whether the small `ClaimSubmit` function stays or its body moves
  into the form is the implementation's choice.
  `web/src/features/claim-board/ui/ClaimFormView.tsx` then writes no `button`
  element of its own (the file holds no `<button`, lower case) and no class
  of the primary look (it holds no `bg-accent`). Given the form rendered,
  then the control is a `button` with `type="submit"` and the accessible name
  `Claim board`; given `pending`, then its name is `Claiming…` and it is
  disabled.

- AC-2. **The email form's submit control is the shared `Button`, sized by
  the element around it.** In its `form` step, `EmailLoginView` renders, as
  the last child of the form, a `div` of class `grid w-full` that holds only
  `<Button variant="primary" type="submit" disabled={pending}>`, with the
  text `Sending…` while `pending` and `Email me a sign-in link` otherwise
  *(agent's call: `w-full` moves from the control to the element around it,
  and `grid` stretches the `Button` to that element's width, as the
  `grid w-control` element around the simulator's pause control does; the
  form's own `flex flex-col` would stretch the control too, but the control's
  width then would rest on the form's layout, where today it rests on the
  control's own `w-full`)*.
  `web/src/features/email-login/ui/EmailLoginView.tsx` then writes no
  `button` element of its own (the file holds no `<button`, lower case) and
  no class of the primary look (it holds no `bg-accent`). Given the form
  rendered, then the control is a `button` with `type="submit"` and the
  accessible name `Email me a sign-in link`; given `pending`, then its name
  is `Sending…` and it is disabled. The two `Button`s of the `sent` step are
  not changed.

- AC-3. **A unit test holds each control equal to the shared primary look.**
  Two new test files, one beside each view, render the view inside the app's
  test providers (`renderUi` or `WithProviders` of `web/src/shared/lib`;
  `ClaimFormView` holds a router link) together with a
  `<Button variant="primary">` as the reference, as the test `failed: the
  retry control is the shared primary Button, class for class` of
  `web/src/pages/simulator/ui/SimulatorView.test.tsx` does:
  - `web/src/features/claim-board/ui/ClaimFormView.test.tsx`: given
    `ClaimFormView` with a code and a name, then the `class` attribute of the
    button named `Claim board` equals the reference's, and its `type` is
    `submit`; given `pending`, then the button named `Claiming…` is disabled
    and its `class` attribute still equals the reference's.
  - `web/src/features/email-login/ui/EmailLoginView.test.tsx`: given
    `EmailLoginView` in step `form`, then the `class` attribute of the button
    named `Email me a sign-in link` equals the reference's, its `type` is
    `submit`, and its parent element is a `div` whose classes include
    `w-full`; given `pending`, then the button named `Sending…` is disabled
    and its `class` attribute still equals the reference's.

  So a change to the shared primary look that did not reach either control
  would fail a test. Against the controls as they are on `main` before this
  spec, the class assertion of each file fails (neither string holds
  `no-underline`, and the email one holds `w-full`), and the parent assertion
  of the email file fails (the control's parent is the form); the `type`,
  name and disabled assertions hold there.

- AC-4. **The email control keeps the form's width.** A browser test in
  `web/e2e/login-and-boards.spec.ts`, which runs in the three viewports
  (mobile, tablet, desktop), opens `/login` signed out and asserts that the
  bounding box of the button named `Email me a sign-in link` is as wide as
  the bounding box of its form (the form named `Sign in with an email link`),
  to within one CSS pixel. The assertion may join the existing test `signed
  out, /boards lands on /login, and the email form sends the address and
  shows sent`, before the button is pressed, or be a test of its own. It
  holds on `main` before this spec (the control's own `w-full`) and after it
  (the element of AC-2); given the control rendered at its own width, as a
  `Button` in an element that does not stretch it would be, then it fails.

- AC-5. **Nothing a person sees changes.** Through `Button` each control's
  class string gains `no-underline`, and the email control's `w-full` moves
  to the element around it. A `button` carries no underline, the order of
  the classes in the attribute does not change which rules apply, and the
  width is held by AC-4, so both pages render as before in every state
  (default, pending, with a field error or a message) at every viewport.
  Given the changes of AC-1 and AC-2, then the app's unit tests, its story
  test (`web/src/app/stories.test.tsx`) and its browser tests pass with no
  assertion removed or loosened; `web/src/shared/ui/button/Button.tsx`, the
  stories `web/src/pages/login/ui/Login.stories.tsx` and
  `web/src/pages/claim/ui/Claim.stories.tsx`, and every file under `specs/`
  are unchanged by the implementation.

## 4. Interfaces and files

- `web/src/features/claim-board/ui/ClaimFormView.tsx`: the control of AC-1;
  `Button` joins the file's import from the shared UI.
- `web/src/features/email-login/ui/EmailLoginView.tsx`: the control and the
  element around it of AC-2.
- `web/src/features/claim-board/ui/ClaimFormView.test.tsx`: new, the test of
  AC-3.
- `web/src/features/email-login/ui/EmailLoginView.test.tsx`: new, the test
  of AC-3.
- `web/e2e/login-and-boards.spec.ts`: the width assertion of AC-4.

The tests that already reach the two controls need no change: the app test
(web/src/app/app.test.tsx) and the browser tests find them by role and name
and assert no class, and the story test renders the two pages' stories
whatever their markup. No interface changes: the properties of
`ClaimFormView`, `EmailLoginView` and `Button` stay as they are.

No sensitive path (per agents/sensitive-paths.txt): no package manifest, no
workspace file, no Vitest configuration.

## 5. Verification

- **Tests that `pnpm test` runs** (CI's required `test` check carries them,
  through the web package's `test` and `e2e` scripts): the two test files of
  AC-3, the width assertion of AC-4 in the three viewports, and the existing
  unit, story and browser tests of AC-5, with the typecheck, lint, steiger
  and knip checks of the web package.
- **The implement stage** runs `pnpm test:affected` once the work is done
  and gives its output in its final message. Before it changes the two views
  it runs the two new test files against the controls as they are on `main`
  and records in the pull request's description that each fails at its class
  assertion, with the expected and received class strings. The review reads
  that record as a claim; what it claims also follows from the removed lines
  of the diff, which show both hand-written strings without `no-underline`.
- **The review, by reading the pull request's head and diff:**
  - `web/src/features/claim-board/ui/ClaimFormView.tsx` and
    `web/src/features/email-login/ui/EmailLoginView.tsx`, and only these two
    files, are searched for the case-sensitive strings `<button` and
    `bg-accent`: neither file holds either;
  - both controls are `<Button variant="primary" type="submit">` with
    `disabled={pending}`, the email one inside the `div` of AC-2;
  - the two test files hold the assertions AC-3 lists, and the browser test
    holds the assertion of AC-4;
  - the list of changed files holds the five paths of section 4 and no file
    under `specs/`, no story, and not
    `web/src/shared/ui/button/Button.tsx`;
  - no assertion of an existing test is removed or loosened.

## 6. UI design

Screens: none

Everything a person sees once this is built is as it was, and as the design
of spec 241 already on `main` shows it
(`specs/241-web-login-and-boards/design/`, the screens `login` and `claim`
of its `flow.md`): both controls keep their text, their primary look, their
pending and disabled states and their size, the claim control at the
column's width on mobile and its own width from the tablet breakpoint, the
email control at the column's width at every viewport (AC-4, AC-5). The
change is which component writes the same `button` element, so the spec
needs no design decision and gets no `design/`.

## 7. Open decisions

None.
