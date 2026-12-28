# 577. A revising design declares its own Tailwind source

Status: written 2026-12-28 for issue #1802. Amends
[360-landed-design-changes-through-a-new-spec](../360-landed-design-changes-through-a-new-spec/spec.md)
AC-4 through AC-1 below. Spec 360 is built; this spec's implementation
carries out the amendment. This is new profile guidance, not a correction
of an existing acceptance criterion.
Class: tooling.
Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0058](../../docs/decisions/0058-revising-designs-declare-their-tailwind-source.md)
(the source ownership and missing-rule policy);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a revising design owns its artifacts and does not edit the landed design);
[delivery-system design](../../docs/delivery-system-design.md) sections 3
(agent-decided implementation detail) and 9 (design first).

## 1. Goal

A design that imports a landed design's kit can inherit its stylesheet
without inheriting Tailwind coverage of its own directory. Spec 115's
stylesheet explicitly scans its own directory and shared components, not
a future revising directory. Issue #1802 reports that spec 443's new
pseudo-element utilities produced no rules until its own stylesheet
imported spec 115's stylesheet and declared `@source "./";`.

Make that working recipe part of the design profile, with tests that hold
the instruction and exercise actual Tailwind source scanning. Keep source
ownership local to the design, rather than changing the renderer's global
compilation scope. The decision and its limits are in ADR 0058.

## 2. Out of scope

- Editing any landed design's sources, tokens or PNGs, including specs 115
  and 443. They are evidence, not implementation targets.
- Automatically adding rendered directories to Tailwind sources, changing
  the catalogue's source discovery, or changing the renderer, its base
  tokens, its error handling or its PNG signatures.
- A universal missing-CSS-rule detector, a utility-name linter, or an
  inference that successful rendering proves that every class is styled.
  Existing visual review and the app's separate theme tests remain intact.
- Changing the design scope gate, review criteria, stage prompts, sensitive
  path list or security enforcement. No persistent store is added or changed.
- A new product screen or a change to any existing screen's drawing.

## 3. Acceptance criteria

- AC-1. **The revising design owns the source declaration.** Given the
  paragraph headed "Revising a design already on `main`" in
  `agents/profiles/design/instructions.md`, when a design uses Tailwind
  through a landed design's stylesheet, then that paragraph instructs the
  author to add `design.css` in the revising spec's own `design/`, import
  the landed stylesheet there using its correct relative path, and declare
  `@source "./";` in that local stylesheet. It says that importing the kit
  alone does not add the new directory to that stylesheet's sources.
  Given the new stories, then they import their own `./design.css` so that
  the declaration is actually loaded; an indirect import through their own
  shared kit is also allowed if every story loads it. This applies even
  when no token is added or changed. The profile keeps the existing rules
  about importing the landed kit, copying a kit that needs changes,
  recording tokens and flow, and never editing the landed design. No other
  paragraph of the profile changes.
- AC-2. **The instruction explains the renderer's limit.** Given the same
  paragraph after AC-1, when the author reads it, then it also tells them
  that a successful render does not prove that every utility generated
  CSS, and to inspect the generated styles if a utility has no visible
  effect. Given a class without a generated rule, then this change adds no
  blanket render failure for it: a class can be a custom selector, grouping
  marker or test hook rather than a Tailwind utility. The profile does not
  promise that the renderer diagnoses missing utilities. Existing build,
  story and browser failures retain their current treatment.
- AC-3. **A profile test pins the complete recipe.** Given the resolved
  design profile in `tools/scheduler/test/profiles.test.ts`, when the suite
  runs, then a test naming spec 577, with whitespace normalized, checks
  the revising-design paragraph for all of AC-1's obligations: local
  `design.css`, import of the landed stylesheet, `@source "./";`, loading
  `./design.css` from the stories or their own shared kit, and the rule even
  without token changes. It also checks AC-2's warning about render success
  and retains the existing no-edit rule. The existing spec 360 and spec 412
  tests keep their assertions; none is weakened to accommodate the addition.
- AC-4. **A real source-scanning regression holds the recipe.** Given a
  new test in `tools/design-stage/test/tailwind-sources.test.ts`, when
  `pnpm test` runs it, then it uses the installed Vite and Tailwind Vite
  plugin, not mocked CSS generation or just Tailwind's candidate compiler,
  to build an isolated pair of sibling design directories:
  1. The landed directory's stylesheet imports Tailwind with automatic
     discovery disabled (`source(none)`) and declares only its own
     directory as a source. The revising directory contains literal classes
     absent from the landed directory, including `before:block`,
     `before:h-[0px]` and a `before:content-[...]` with a distinctive string.
     A non-utility marker class is present as well.
  2. With the revising stylesheet importing only the landed stylesheet,
     the build succeeds but the CSS has none of those three utility rules.
     With the otherwise identical revising stylesheet also declaring
     `@source "./";`, the build succeeds and the CSS has those utility
     selectors and their corresponding display, height and content
     declarations. Assertions distinguish generated utility rules from
     mere text mentions, without depending on minification or asset names.
  3. The marker class produces no rule and does not make either build
     fail. The two builds use fresh compilation state so the positive
     build cannot supply candidates to the negative control. No explicit
     candidate injection, safelist, ancestor-wide source or pre-generated
     CSS can satisfy the test.
  Given the test's fixtures and build output, then they are generated in
  an isolated directory inside the worktree and removed in cleanup on
  success and failure. Fixture content is confined to this test, outside
  the catalogue's committed fixture-spec roots. The test makes no PNG,
  changes no landed source, requires no browser and adds no dependency.

## 4. Interfaces and files

The implementation may change or add only:

- `agents/profiles/design/instructions.md`: extend its revising-design
  paragraph for AC-1 and AC-2. This is a sensitive profile, so the
  implementation receives both ordinary and security review.
- `tools/scheduler/test/profiles.test.ts`: add AC-3's profile regression;
  this sensitive test path is expressly in scope.
- `tools/design-stage/test/tailwind-sources.test.ts`: add AC-4's isolated
  Vite/Tailwind regression and its inline fixture/setup/cleanup code.

Repository-wide searches of tests for the design instruction path, the
revising-design wording, the no-edit wording, Tailwind source declarations
and spec 360 found the profile assertions in
`tools/scheduler/test/profiles.test.ts`; they remain true and gain AC-3.
The catalogue and render tests under tools/design-stage/test assert story
indexing, PNGs and failure reporting, not this instruction or source
coverage, and need no change. The app's separate theme test at
web/src/app/styles.test.ts checks candidates against a cleared theme,
not design-directory scanning, and stays unchanged. No existing assertion
was found that must be removed or changed to accept this recipe.

The amendment mark on spec 360 and the parent's Children entry are written
in this spec PR, not the implementation. No production renderer or
Storybook configuration file is an implementation target.

## 5. Verification

- **CI:** `pnpm test` runs AC-3's profile assertions and AC-4's real
  compilation regression. The negative control must still lack the three
  rules when the positive case gains them; a positive result alone is
  insufficient because ambient scanning could hide the original defect.
- **Implement stage:** during development, run the two named test files
  through the repository's filtered Vitest invocation. When finished, run
  `pnpm test:affected` as AGENTS.md requires and report the selected mode
  and output in the implementation PR description. No pre-change command
  outcome is asserted for tests that do not yet exist.
- **Review by reading:** compare the changed profile paragraph with AC-1
  and AC-2, and the test assertions and isolation with AC-3 and AC-4.
  Confirm from the supplied changed-path list and diff that no landed
  design, renderer, Storybook configuration or security rule changes.
  Read the required checks' conclusions; no review-shell command is needed.

## 6. Open decisions

None.
