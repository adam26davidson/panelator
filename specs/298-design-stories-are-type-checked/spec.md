# 298. The design package's typecheck covers the stories and kits under specs/*/design/

Status: written 2026-12-18 from the delivery-system design for issue #635;
specs derived from that design need no maintainer approval (design section
11). Amends
[122-design-stage-typecheck-runs-in-ci](../122-design-stage-typecheck-runs-in-ci/spec.md)
AC-1 (the script's command and what it covers) and AC-5 (the README's
sentence), marked in this spec's PR (spec 039). Spec 122 is built (its
building issue #265 is closed), so the marks are plain and this spec's build
carries them out.
Class: tooling. Domain: automation (sensitive paths: two test files under
tools/scheduler/ and the design stage's prompt under agents/; process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain has no human stops, so what guards the
code must run somewhere no agent can skip);
[design-tree R5.Q4](../../docs/design-tree.md) (the decided frontend tooling
is "TS strict", which holds only where the compiler runs);
[029-design-stage](../029-design-stage/spec.md) AC-2 and AC-6 (the design
stage writes stories under a spec's `design/`, and the design package serves
and renders them);
[122-design-stage-typecheck-runs-in-ci](../122-design-stage-typecheck-runs-in-ci/spec.md)
AC-1 to AC-3 and AC-5 (the `typecheck` script, the CI step that runs it, the
test that guards both, and section 2, which left the stories to their own
piece of work: this one).

## 1. Goal

The design stage writes each UI spec's design as TypeScript: stories
(`*.stories.tsx`), a kit beside them (`*-kit.tsx`, `kit.tsx`) and sometimes
plain modules (`spike-pixels.ts`). On `main` at commit 982525bf there are 41
such files, in the `design/` directories of ten specs (051, 107, 112, 115,
216, 221, 230, 241, 248, 249), and none of them is in any `tsconfig.json`.
Storybook's build strips types, the renderer only builds, and the design
package's `typecheck` (spec 122) covers the package's own nine files. So a
type error in a story or a kit merges, and three have (below).

This spec adds a second TypeScript project to the design package that holds
exactly those files, has the package's existing `typecheck` script check both
projects, fixes the errors that exist, guards the arrangement with a test, and
tells the design stage to run the script before it pushes.

What was measured while writing this spec (a worktree of `main` at 982525bf,
after `pnpm install --frozen-lockfile`, TypeScript 7.0.2):

- With the stories added to the package's own project, `tsc` cannot check
  them: that project resolves modules as Node does (`nodenext`), and a file
  under `specs/` has no `node_modules` above it that holds `react`.
- With the project of AC-1 (its exact text is in section 4), `tsc` holds all
  41 files, plus the 47 files of `web/src/` they reach through
  `web/src/shared/ui/index.ts` and `web/src/shared/lib/index.ts`, takes under
  a second, and reports three errors in two files:
  - `specs/221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx`
    line 219, TS2345: `m.fmt(last)` passes `number | null` where `fmt` takes
    `number` (the values of `METRICS` in spec 051's kit hold a `null`; the
    last value of each is a number).
  - `specs/241-web-login-and-boards/design/board-settings.stories.tsx` lines
    42 and 139, TS2353: `{ ...SESSION, current: undefined }` where `SESSION`
    is declared as the union `Account`, so the spread may be the member
    `{ kind: "none" }`, which has no `current`.
- A probe file `specs/051-console/design/zz-probe.ts` holding
  `export const probe: number = "not a number";` is reported as TS2322. (The
  file was removed again.)
- The package's own project still exits 0 with no diagnostic.

**One script, two projects** *(agent's call)*. The `typecheck` script becomes
`tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.designs.json`.
The alternative, a second script with its own CI step, leaves spec 122 AC-1
as written but changes `.github/workflows/ci.yml`, whose step lists are
pinned by `tools/hil/test/workflows.test.ts` and by spec 122's own test, for
no gain: the step
`pnpm -F @panelator/design-stage typecheck` that CI already runs, and that
those tests already guard, then covers the stories with no change to the
workflow. One command also answers "does everything the design package serves
type-check" for a stage, and `pnpm test:affected` already runs the script for
a diff that touches the package. The cost is two marks on spec 122.

**A second project, not a wider first one** *(agent's call)*. The package's
own files run under Node (`node src/cli.ts`), so `nodenext` is right for
them. The stories are built by Vite, import `web/src/` modules written for a
bundler, and import PNG and CSS files, so they need bundler resolution and
Vite's client types. One project cannot have both.

**The stories resolve `react` as Storybook gives it to them** *(agent's
call)*. `.storybook/main.ts` aliases `react`, `react/jsx-runtime`,
`react/jsx-dev-runtime`, `react-dom` and `react-dom/client` to the design
package's copies, because a story cannot resolve a bare import from where it
lives. The new project maps the same names to the package's `@types/react`
and `@types/react-dom` with `paths`, and maps `@/*` to `web/src/*` as
`web/tsconfig.json` does, because the `web/src/` files the kits import use
that alias among themselves. Nothing is installed and no `package.json`
appears under `specs/`.

**The existing errors are fixed by changing types only** *(agent's call)*.
The renders beside those stories are reviewed design artifacts; a fix that
changed what a story draws would make them stale. All three errors are in
expressions whose runtime value is already right, so each is fixed without
changing what any story renders, and no PNG changes (AC-4).

**The design stage is told** *(agent's call)*. A design PR is not
documentation only, so CI runs the step on it, and an error would come back
through the fix loop. Two of the ten design directories on `main` hold an
error, so without a line in the design stage's prompt roughly one design PR
in five would spend a fix round on something one sub-second command shows.
The line is part of making the check usable by the stage that writes these
files, not a separate feature.

## 2. Out of scope

- `.github/workflows/ci.yml` and the tests that pin its steps
  (`tools/hil/test/workflows.test.ts`, the spec 035, 054, 055, 122 and 244
  blocks): unchanged. The step exists.
- Stories written as `*.stories.jsx` or `*.stories.mdx`, which
  `specs/README.md` allows and no spec has: `tsc` does not check them, and
  `allowJs` is not turned on.
- Checking the `web/src/` files under `web/`'s stricter options
  (`noUncheckedIndexedAccess` and the others of `web/tsconfig.json`). The
  new project holds the `web/src/` files the stories reach because `tsc`
  follows imports, and checks them under the design package's options; `web/`'s
  own typecheck, in `web/checks.test.ts`, stays the check of those files.
- `pnpm test:affected` (`tools/test-affected/`) and `AGENTS.md`. A diff that
  touches only `web/src/` does not run the design package's script locally;
  a change there that breaks a story's types is caught by the CI step, as a
  change that breaks the scheduler's types is. The PR that makes such a change
  fixes the story, which is an ordinary file in its plan's scope.
- Running the typecheck from `pnpm test` or from the root `package.json`
  (spec 122 section 1 decided a CI step, and that stands).
- Re-rendering any screen, and any change to a PNG, a `flow.md`, a
  `tokens.html` or a `design.css` under `specs/`.
- The design review criteria and the design profile
  (agents/profiles/design/), the `ui-design` gate and the design PR's scope
  gate: unchanged.
- The package's own project (`tools/design-stage/tsconfig.json`), its lint,
  its knip configuration, the catalog and `pnpm-workspace.yaml`: unchanged.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

- AC-1. **A project that holds the stories and kits.** Given
  `tools/design-stage/tsconfig.designs.json`, then it extends
  `./tsconfig.json`, so `strict`, `noEmit`, `jsx`, `allowImportingTsExtensions`,
  `verbatimModuleSyntax` and `erasableSyntaxOnly` are the package's, and it
  sets `module` to `esnext`, `moduleResolution` to `bundler`, `types` to
  `node` and `vite/client`, `paths` for `react`, `react/*`, `react-dom`,
  `react-dom/*` (the package's `@types/react` and `@types/react-dom`) and
  `@/*` (`web/src/*`), and `include` to exactly
  `../../specs/*/design/*.ts` and `../../specs/*/design/*.tsx`. It does not
  set `strict`, `skipLibCheck` or `noEmit` itself and has no `exclude` and no
  `files`. When `tsc --noEmit -p tsconfig.designs.json --listFiles` runs in
  `tools/design-stage/`, then every `.ts` and `.tsx` file directly under a
  `specs/*/design/` directory is listed, and no file of
  `tools/design-stage/src/`, `tools/design-stage/test/` or
  `tools/design-stage/.storybook/` is.
- AC-2. **The script checks both projects.** Given
  `tools/design-stage/package.json`, when its `scripts` are read, then
  `typecheck` is
  `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.designs.json`,
  and `storybook`, `render`, `test` and `lint` are unchanged. Given the
  implementation PR, when `pnpm -F @panelator/design-stage typecheck` runs
  from the repository root or from `tools/design-stage/`, then it exits 0
  with no diagnostic. Given a type error in a file directly under a
  `specs/*/design/` directory (for example a new
  `specs/051-console/design/zz-probe.ts` holding
  `export const probe: number = "not a number";`), then the script prints the
  error and exits non-zero; given the same line in a new
  `tools/design-stage/src/zz-probe.ts`, then likewise, as spec 122 AC-1 asks.
  `tools/design-stage/tsconfig.json` is unchanged, and so is
  `.github/workflows/ci.yml`: the step of spec 122 AC-2 runs this script, so
  CI's required `test` check now fails on a type error in a story or a kit.
- AC-3. **A test guards it.** Given `pnpm test` from the repository root,
  then a test in `tools/scheduler/test/workspace-config.test.ts`, in a
  `describe` block of its own beside spec 122's, reads
  `tools/design-stage/package.json`, `tools/design-stage/tsconfig.json` and
  `tools/design-stage/tsconfig.designs.json` relative to the test file and
  asserts: the `typecheck` script, split on `&&`, has one command whose words
  hold `tsc`, `--noEmit`, and `-p` followed by `tsconfig.json`, and one whose
  words hold `tsc`, `--noEmit`, and `-p` followed by `tsconfig.designs.json`;
  the designs project's `extends` is `./tsconfig.json`; its `include` holds
  both globs of AC-1; its `compilerOptions` has no `strict` key other than
  `true` and no `noEmit` key other than `true`; and it has no `exclude`. The
  test passes on the implementation PR and fails for each of these variants of
  the parsed files, built in the test as spec 122 AC-3 does, not by editing
  the real ones: the script as on `main` today (`tsc --noEmit -p
  tsconfig.json`); the second command without `--noEmit`; `extends` removed;
  `../../specs/*/design/*.tsx` dropped from `include`; `strict: false` in the
  designs project; an `exclude` of `../../specs/241-web-login-and-boards`.
  Spec 122's block is unchanged and still passes: the script still holds
  `tsc` and `--noEmit` in order, and the step is where it was.
- AC-4. **The errors on `main` are fixed without changing a render.** Given
  the implementation PR's head, rebased on `main`, then the script of AC-2
  exits 0, which needs the three errors of section 1 fixed and any error that
  reached `main` in a design directory after this spec was written. Each fix
  changes types only: a narrower or more exact declaration (for example
  `SESSION` declared so that it is known to be the `session` member of
  `Account`), a type annotation, or a guard or assertion on a value that is
  already of the right type whenever a story runs (for example the last value
  of a `METRICS` entry, which is a number in every entry). No story renders
  anything it did not render before, no export is added, removed or renamed,
  and the PR changes no file under `specs/` other than the `.ts` and `.tsx`
  files that held an error or declare the type that caused it: no PNG and no
  `spec.md`.
- AC-5. **The design stage runs it.** Given `agents/stages/design.md`, when
  the list under "What to produce" is read, then it tells the stage to run
  `pnpm -F @panelator/design-stage typecheck` after its last story change and
  before every push, says that the script type-checks every `.ts` and `.tsx`
  file under `specs/*/design/` under `strict`, that Storybook's build does not
  (it strips types) and that CI runs the script on the design PR, and says
  that an error in the stage's own files is fixed before the push while an
  error in another spec's `design/` is outside the design PR's scope and is
  reported as a finding. Nothing else in the prompt changes. Given `pnpm
  test`, then a test in the "the design stage (spec 029)" block of
  `tools/scheduler/test/stages.test.ts` asserts that the prompt contains that
  command.
- AC-6. **The README names it.** Given `tools/README.md`, when the
  design-package bullet is read, then it says that
  `pnpm -F @panelator/design-stage typecheck` type-checks the package's own
  files (`src/`, `test/` and `.storybook/`) and, as a second project
  (`tsconfig.designs.json`, bundler resolution), the stories and kits under
  `specs/*/design/`, both under `strict`, and that CI runs it after the lint.
  The words saying it does not check the stories are gone.
- AC-7. **What spec 122 now says.** Given
  [122-design-stage-typecheck-runs-in-ci](../122-design-stage-typecheck-runs-in-ci/spec.md),
  then its AC-1 carries a mark pointing at AC-2 of this spec (the script's
  command is the two-project one, and the stories are covered by the second
  project) and its AC-5 a mark pointing at AC-6 of this spec (the README says
  both are checked). The rest of spec 122 stands: the script's first command
  is the one AC-1 there names, `tsconfig.json` and its four globs are
  unchanged, and AC-2 to AC-4 there hold as written (as amended by spec 244).
- AC-8. **Everything still passes.** Given the implementation PR, when the
  `ci` workflow runs, then `pnpm test` (with the new tests, spec 122's block
  and `tools/hil/test/workflows.test.ts`, the last two unchanged), the
  scheduler typecheck, the design-stage lint (Biome over the new JSON file,
  and knip) and the design-stage typecheck pass.

## 4. Interfaces and files

This list is the implementation's file scope.

- `tools/design-stage/tsconfig.designs.json` (new). The text measured in
  section 1, which the implementation may keep as it is:

  ```json
  {
    "extends": "./tsconfig.json",
    "compilerOptions": {
      "module": "esnext",
      "moduleResolution": "bundler",
      "types": ["node", "vite/client"],
      "paths": {
        "react": ["./node_modules/@types/react"],
        "react/*": ["./node_modules/@types/react/*"],
        "react-dom": ["./node_modules/@types/react-dom"],
        "react-dom/*": ["./node_modules/@types/react-dom/*"],
        "@/*": ["../../web/src/*"]
      }
    },
    "include": ["../../specs/*/design/*.ts", "../../specs/*/design/*.tsx"]
  }
  ```

  Vite's client types declare the PNG and CSS imports the kits use; Vite and
  the React type packages are already the package's dependencies, so its
  manifest gains none.
- `tools/design-stage/package.json`: the `typecheck` script of AC-2. No other
  key changes, so the lockfile does not change.
- `specs/221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx`
  and `specs/241-web-login-and-boards/design/board-settings.stories.tsx`: the
  type-only fixes of AC-4. `specs/241-web-login-and-boards/design/kit.tsx`
  may change instead of, or with, the second, since it declares `SESSION` and
  `Account`. If the script reports an error in another design file at the
  implementation's head, the plan lists that file too; none is a sensitive
  path.
- `tools/scheduler/test/workspace-config.test.ts` (a sensitive path): gains
  the `describe` block of AC-3, with a small local function that returns the
  list of AC-3's violations for a given script map and designs project; one
  test asserts it is empty for the real files, one asserts it is non-empty for
  each of the six variants. Existing tests unchanged.
- `agents/stages/design.md` (a sensitive path): the sentences of AC-5, as a
  bullet after the renders bullet. Nothing else changes.
- `tools/scheduler/test/stages.test.ts` (a sensitive path): the assertion of
  AC-5, added to the existing test that checks the render command or as a
  test beside it.
- `tools/README.md`: the sentence of AC-6, replacing the one spec 122 AC-5
  put there.

The tests that pin what this spec changes, found by searching every test
file for the script's name and command, the names of the package's TypeScript
projects, the README's words and the design stage's prompt: spec 122's block in
tools/scheduler/test/workspace-config.test.ts reads the script and passes
with the new one (it asks for `tsc` then `--noEmit`, and reads only the
package's own project); tools/hil/test/workflows.test.ts reads only the
workflow; no test reads tools/README.md's design-package bullet; the design
stage's block in the stages test holds no assertion the new bullet makes
false. So no existing assertion changes, and the two test files above only
gain assertions.

The spec PR itself adds this file, writes the two marks on spec 122's
spec.md, and lists this spec under `## Children` in
docs/delivery-system-design.md. The implementation PR changes none of the
three.

tools/scheduler/ and agents/ are sensitive paths (agents/sensitive-paths.txt),
so the implementation PR gets the security review (spec 006 AC-9). The change
does not drop, skip or narrow what `pnpm test` runs or what the `ci` workflow
runs: it widens what one existing step checks and adds tests to the suite.
This spec plans no change to the charter, to a protected maintainer decision,
to the sensitive-path list, to the security review criteria, or to what routes
a sensitive diff to the security review.

## 5. Verification

- AC-1: in `tools/design-stage/`,
  `pnpm exec tsc --noEmit -p tsconfig.designs.json --listFiles` lists every
  file that
  `find specs -path '*/design/*' \( -name '*.ts' -o -name '*.tsx' \)` (run at
  the repository root) prints, and no file under `tools/design-stage/src/`,
  `test/` or `.storybook/`.
- AC-2: `pnpm -F @panelator/design-stage typecheck` exits 0 from the
  repository root and from `tools/design-stage/`. With an uncommitted
  `specs/051-console/design/zz-probe.ts` holding the line of AC-2 the script
  prints `error TS2322` naming that file and exits 1; the same with
  `tools/design-stage/src/zz-probe.ts`; both files are deleted again and
  `git status` shows no trace of them. `git diff main --
  tools/design-stage/tsconfig.json .github/` is empty.
- AC-3, AC-5, AC-8: `pnpm test` from the repository root passes, including
  the new tests; the variant test shows each of the six variants is caught.
  `pnpm -F @panelator/scheduler typecheck` and
  `pnpm -F @panelator/design-stage lint` are clean.
- AC-4: `git diff --stat main -- specs/` lists only `.ts` and `.tsx` files
  under `design/` directories; reading that diff shows each hunk is a
  declaration, an annotation, or a guard or assertion as AC-4 allows, and
  `git diff main --name-only -- 'specs/**/*.png'` is empty. Before the fixes
  the second command of the script reports the three errors of section 1;
  after them it reports none.
- AC-5: `git diff main -- agents/stages/design.md` shows the added bullet and
  no other change.
- AC-6: `git diff main -- tools/README.md` shows the design-package bullet's
  typecheck sentence replaced and no other change.
- AC-7: the two marks are on `main` when the implementation starts (written
  by the spec PR); the implementation PR's diff holds no `spec.md`.
- AC-8: the implementation PR's `ci` check is green, with the step
  `pnpm -F @panelator/design-stage typecheck` in the `node-e2e` job's log
  running both `tsc` commands.

## 6. Open decisions

None.
