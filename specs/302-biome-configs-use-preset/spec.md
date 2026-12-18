# 302. The three Biome configs select the recommended rules with `linter.rules.preset`, and a test keeps it so

Status: written 2026-12-19 from the delivery-system design for issue #639;
specs derived from that design need no maintainer approval (design section
11). Amends
[055-design-stage-lint-runs-in-ci](../055-design-stage-lint-runs-in-ci/spec.md)
AC-2 (the field that selects the recommended rules in the design package's
`biome.json`), marked in this spec's PR (spec 039). Spec 055 is built (its
building issue #108 is closed), so the mark is plain and this spec's build
carries it out.
Not a correction of a landed spec (spec 200): spec 055 AC-2 asks for
`linter.rules.recommended: true`, which this spec changes, and the test of
AC-3 is behaviour that no landed spec's criteria describe.
Class: dependency. Domain: web-ui *(agent's call: two of the three configs
are those of the web app and the console, the packages the `web-ui` profile
builds; the rest is one line in the design package and one test)* (sensitive
path: one test file under tools/scheduler/; process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a dependency spec hangs directly off
a top design) and section 4 (the chain has no human stops, so what guards
the code must run somewhere no agent can skip);
[design-tree R5.Q4](../../docs/design-tree.md) (Biome is the decided
frontend tooling);
[055-design-stage-lint-runs-in-ci](../055-design-stage-lint-runs-in-ci/spec.md)
AC-2 (the design package's `biome.json` and its recommended rules);
[112-web-app-skeleton](../112-web-app-skeleton/spec.md) AC-4 (`web/biome.json`
uses the recommended linter rules with no rule switched off);
[051-console](../051-console/spec.md) section 5 (the console's `lint`
script, run by a test of the root suite; `console/biome.json` arrived with that implementation and no spec
names it).

## 1. Goal

Biome 2.6.4, the version the catalog pins (`"@biomejs/biome": ^2.6.4` in
`pnpm-workspace.yaml`) and the lockfile resolves, reports the configuration
field `linter.rules.recommended` as deprecated: "The use of the recommended
field has been deprecated, and will removed in the next major version of
Biome. Use preset instead." All three Biome configs in the repository set
`"recommended": true` there: `tools/design-stage/biome.json` line 4,
`console/biome.json` line 4 and `web/biome.json` line 15. The diagnostic is
an `info`, so each package's lint still exits 0, and it is printed twice on
every run. After the next major version of Biome the field is gone, and the
bump that brings it would break the lint of all three packages at once.

This spec replaces the field in the three files with its successor,
`"preset": "recommended"`, which selects the same rules, and adds a test
that holds the three files to it.

**The edit is made by hand, not by `biome migrate`** *(agent's call; the
issue names `biome migrate` as the likely fix)*. What was measured while
writing this spec, with the Biome 2.6.4 binary of the lockfile, on `main` at
commit a7bf7e2f:

- `biome migrate` (without `--write`, which prints the change it would
  make) proposes `"preset": "recommended"` for `console/biome.json`, but
  `"preset": "none"` for `tools/design-stage/biome.json` and for
  `web/biome.json`, the two files whose `rules` object holds nothing but
  `"recommended": true`. The same happens with a one-line config in an empty
  directory: `{ "linter": { "enabled": true, "rules": { "recommended": true } } }`
  is migrated to `{ "linter": { "enabled": true, "rules": { "preset": "none" } } }`.
- `"preset": "none"` starts with no rule enabled (the configuration schema
  shipped in the package says so, and names `recommended`, `all` and `none`
  as the three values). With it, a file holding `debugger;` and `a == 1`
  gets no diagnostic, where `"recommended": true` and
  `"preset": "recommended"` both report `lint/suspicious/noDebugger` and
  `lint/suspicious/noDoubleEquals`. In a copy of `web/` with
  `"preset": "none"`, `biome check .` exits 0 with a `debugger;` statement
  in `src/`.
- So running `biome migrate --write` in each package, as the issue
  suggests, would switch every lint rule off in the web app and in the
  design package, and each lint would still exit 0. Nothing on `main` would
  notice: no test reads a `biome.json`.
- With `"recommended": true` replaced by `"preset": "recommended"` by hand
  in copies of the three packages, `biome check .` prints no `DEPRECATED`
  diagnostic and otherwise reports what it reports on `main`: nothing in
  `tools/design-stage/` (16 files) and in `console/` (42 files), and in
  `web/` (253 files) the same five warnings as before the edit (one
  `lint/correctness/noUnusedImports` and four `lint/complexity/noCommaOperator`,
  all under `web/simulator/src/`). Each still exits 0, each edited
  `biome.json` passes Biome's own formatting check, and a `debugger;`
  statement in a new `src/zz-probe.ts` is reported as
  `lint/suspicious/noDebugger` with a non-zero exit in all three.

**A test holds the three files to the preset** *(agent's call)*. The risk
this change carries is the one measured above: a config that still parses,
whose lint still exits 0, and that checks nothing. A later run of
`biome migrate`, for this or any other migration, could write it. The test
of AC-3 fails on `"preset": "none"`, on the deprecated field coming back,
and on the preset going missing, so the mistake cannot merge unnoticed.

## 2. Out of scope

- The catalog range of `@biomejs/biome`, `pnpm-workspace.yaml` and
  `pnpm-lock.yaml`: unchanged. `preset` is read by 2.6.4, the lowest version
  the range allows. Moving to the next major version of Biome is its own
  piece of work when that version exists.
- Any other change to the three configs: the `files.includes` lists, the
  formatter settings, the `css` block of `web/biome.json` and the
  `a11y.useSemanticElements` override of `console/biome.json` stay as they
  are, and no rule is switched on or off.
- The five warnings `biome check .` reports in `web/simulator/src/`: they
  are warnings on `main` today and stay.
- Making a lint fail on an `info` diagnostic, so that a later deprecation
  fails a check by itself: not asked by the issue.
- A Biome config added later in another package: the test of AC-3 holds the
  three files that exist.
- The `lint` scripts of the three packages, `.github/workflows/ci.yml` and
  the tests that run or pin them (web/checks.test.ts,
  tools/scheduler/test/console-package.test.ts, the spec 055 block of
  `workspace-config.test.ts`, tools/hil/test/workflows.test.ts): unchanged.
- `web/README.md`, whose row for `lint` reads "Biome: formatting and the
  recommended rules": still true, unchanged.
- Reporting the behaviour of `biome migrate` to the Biome project: a first
  contact with an outside party, which this spec does not ask for.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

- AC-1. **The three configs use the preset.** Given
  `tools/design-stage/biome.json`, `console/biome.json` and `web/biome.json`
  on the implementation PR, then in each the object `linter.rules` holds
  `"preset": "recommended"` where it held `"recommended": true`, and has no
  `recommended` key. Every other key and value of each file is as on `main`:
  `console/biome.json` keeps `"a11y": { "useSemanticElements": "off" }`
  beside the preset, and the `rules` objects of the other two hold the
  preset alone. The edit is made by hand; the output of `biome migrate` is
  not taken (section 1). This amends spec 055 AC-2, which asks that the
  design package's `biome.json` keep `linter.rules.recommended: true`: the
  file keeps the recommended rules, selected by `linter.rules.preset`.
- AC-2. **The lints are clean and check what they checked.** Given the
  implementation PR, when `pnpm -F @panelator/design-stage lint`,
  `pnpm -F @panelator/console lint` and `pnpm -F @panelator/web lint` run
  from the repository root, then each exits 0 and its output does not
  contain `DEPRECATED`. Given a new file `src/zz-probe.ts` holding
  `debugger;` in any of the three packages (`tools/design-stage/src/`,
  `console/src/`, `web/src/`), when that package's lint runs, then its
  output names `lint/suspicious/noDebugger` and it exits non-zero. The probe
  files are not committed.
- AC-3. **A test guards it.** Given `pnpm test` from the repository root,
  then a test in `tools/scheduler/test/workspace-config.test.ts`, in a
  `describe` block of its own whose title names spec 302, reads
  `tools/design-stage/biome.json`, `console/biome.json` and `web/biome.json`
  relative to the test file, parses each with `JSON.parse`, and asserts for
  each, naming the file in the failure: `linter.rules.preset` is the string
  `recommended`, and `linter.rules` has no key `recommended`. The check is a
  function of the parsed config, so the test also calls it on variants it
  builds itself, as spec 122 AC-3 does, not by editing the real files. It
  passes for a config with `"preset": "recommended"` and a rule override
  beside it (the console's shape), and fails for each of: the config as on
  `main` today (`"rules": { "recommended": true }`); `"preset": "none"`,
  which is what `biome migrate` writes; `"preset": "all"`; a `rules` object
  with no `preset` key; no `linter` key at all; and `"preset": "recommended"`
  with `"recommended": true` still beside it. The other blocks of the file
  are unchanged and still pass.
- AC-4. **Nothing else changes.** Given the implementation PR's diff, then
  it holds the three `biome.json` files and the test file of AC-3 and no
  other file: no source file is reformatted or changed to satisfy a rule,
  since the rule set is the one that ran before, and `pnpm-workspace.yaml`,
  `pnpm-lock.yaml` and every `package.json` are as on `main`.

## 4. Interfaces and files

Changed by the implementation:

- `tools/design-stage/biome.json`: line 4 becomes
  `"linter": { "enabled": true, "rules": { "preset": "recommended" } }`
  (AC-1).
- `console/biome.json`: line 4 becomes
  `"linter": { "enabled": true, "rules": { "preset": "recommended", "a11y": { "useSemanticElements": "off" } } }`
  (AC-1). The line is 111 characters with its indent of two, inside the
  formatter's line width of 120, and Biome's formatter accepts it on one
  line (section 1).
- `web/biome.json`: line 15 becomes
  `"linter": { "enabled": true, "rules": { "preset": "recommended" } }`
  (AC-1).
- `tools/scheduler/test/workspace-config.test.ts`: the new `describe` block
  of AC-3, beside the blocks of specs 055, 122 and 298. This file is a
  sensitive path (tools/scheduler/ is on the list of
  agents/sensitive-paths.txt), named here so the scope gate admits it.

The tests that pin what this spec changes: no test file on `main` reads a
Biome config or asserts the deprecated field of one (searched: every test
file under tools/, web/, console/, sdk/ and widgets/, by the names test and
spec in the file name, for the config's file name, for the word
"recommended" and for "spec 055"). The spec 055 block of the test file
above asserts the words of the design package's lint script and the CI
step, not the config, so it needs no change. The tests that run the
lints (the lint entry of web/checks.test.ts, the lint entry of
tools/scheduler/test/console-package.test.ts) and the tests that pin the CI
step (tools/hil/test/workflows.test.ts) run the same scripts as before and
need no change. So the only test file the implementation changes is the one
listed above, which gains the block of AC-3.

The spec PR itself adds this file, writes the mark on spec 055's AC-2 and
lists the spec in the Children section of the delivery-system design; the
implementation PR touches none of the three.

Not changed: the three packages' manifests and lint scripts, the catalog,
the lockfile, the workflow, the READMEs, and every source file of the three
packages.

## 5. Verification

- The implementer runs the three lints of AC-2 from the repository root
  after `pnpm install --frozen-lockfile` and includes the end of each
  output in the final message: each exits 0 and none contains `DEPRECATED`.
- The implementer writes the probe of AC-2 in each package in turn, runs
  that package's lint, sees `lint/suspicious/noDebugger` and a non-zero
  exit, removes the probe, and says so in the final message with the three
  diagnostic lines. This is the check that the edit did not switch the
  rules off, on the files themselves; AC-3's test is the check that stays.
- `pnpm test:affected` once, in the foreground, when the work is done, with
  its output in the final message. The diff touches `console/`, a path
  outside `tools/`, `agents/` and `web/`, so it runs the whole `pnpm test`
  (`AGENTS.md`). While working, the new block of AC-3 runs with the rest of
  its file:
  `pnpm exec vitest run --project tests tools/scheduler/test/workspace-config.test.ts`.
- CI's required `test` check runs the whole suite on the implementation PR:
  `web/checks.test.ts` runs the web app's lint, `console-package.test.ts`
  the console's, and the `node-e2e` job's step the design package's.
- The reviewer reads the diff against AC-1 and AC-4: three one-line changes
  and one test block.

## 6. UI design

Screens: none

The spec changes one line of the linter configuration in each of three
packages and adds a test that reads those files. The rule set each lint
applies is the same before and after, so no source file of the web app or
the console changes, and every page, state and viewport of the web app and
the console is as it was.

## 7. Open decisions

None.
