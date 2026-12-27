# 167. A documentation-only diff runs the checks that read documentation, not the whole suite

Status: written 2026-12-07 from the delivery-system design for issue #360;
specs derived from that design need no maintainer approval (design section 11).
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain merges on the required checks, with no
human stop); `AGENTS.md` (the `pnpm test` rule, and its statement that agents
change the file through an ordinary reviewed PR);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 ("The test wiring is
sensitive": dropping, skipping or narrowing what `pnpm test` runs is a finding)
and AC-24 (the design-tree check in `pnpm test`);
[035-pnpm-pinned-and-install-before-run](../035-pnpm-pinned-and-install-before-run/spec.md) (the root `package.json`
checks in `workspace-config.test.ts`). No earlier spec is amended or marked.

## 1. Goal

> Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-1: a pull request whose diff is documentation only gets `pnpm test:docs` from CI's required `test` check, and the whole suite runs on every other pull request and on the push to `main` that merges it.

A pipeline session whose diff touches only the documents a spec PR may touch
(specs, designs, ADRs and the top designs) finishes its verification in
seconds, by running the tests that read those files, instead of spending most
of its time bound on the whole suite, which its change cannot affect. Every
pull request still gets the whole suite, from CI's required `test` check.

### What is wrong today

`AGENTS.md` asks every session with a shell to run `pnpm test` from the
repository root before claiming a task done. The spec stage's prompt does not
name `pnpm test`, so the rule reaches it through `AGENTS.md` alone; the fix and
implement prompts name it directly (`agents/stages/fix.md`, "Address each
item, run `pnpm test` from the repo root, commit and push.";
`agents/stages/implement.md`, "Run `pnpm test` from the repo root before you
finish."). The spec stage's bound is `timeout_min: 40`
(`agents/stages/spec.md`).

The issue measured the suite at 1196 s, 1308 s, over 1200 s and over 1500 s in
four runs while another scheduler worktree ran it too, and two spec attempts of
issue #190 and two of issue #199, each with a diff of a spec file, a mark and a
`Children` line, ended with `stage timeout`. A fix run on the spec-only diff of
issue #198 took 1308 s for the suite.

The cheaper-suite step the maintainer added to the issue has landed already,
under this issue, in PR #474 (commit `10ab18f`): `e2e.test.ts`, `loop.test.ts`
and `driver.test.ts` were split along their `describe` blocks, Octokit's write
throttle was dropped in the chain harnesses, and `vitest.config.ts` runs at
`maxWorkers: "50%"`. On `main` at `e562657` (this spec's base), `pnpm test`
from this worktree took 722 s (112 files, 2376 tests, load average about 5),
with the slowest files now `loop-5.test.ts` (184 s), `e2e-7.test.ts` (170 s),
`loop-3.test.ts` and `standing-wakes.test.ts` (147 s each). The suite is still
twelve minutes of a forty-minute bound, more when two worktrees run it, for a
diff it cannot be affected by. The maintainer's addition says the split is "in
addition to, not instead of, the rule for a diff confined to docs/ and
specs/"; this spec is that rule.

### Which tests read the documents

A search of every test file under the root include (`tools/**/*.test.ts`,
`web/checks.test.ts`) and of the web package's own tests for reads of the
repository's real `docs/` and `specs/` trees (not a fixture or a temporary
world) finds:

- `tools/scheduler/test/design-tree.test.ts`: the repository's own design tree
  (`loadDesignTree(repoRoot)`: every `Parent:` line, every `## Children`
  section, planned children and their classes from `agents/scheduler.yaml`)
  and the uniqueness of spec and ADR numbers (`checkUniqueNumbers(repoRoot)`,
  which reads `specs/` and `docs/decisions/`) (spec 006 AC-24, AC-25);
- `tools/scheduler/test/spec.test.ts`: the real
  `specs/001-scheduler-core/spec.md` through `parseSpec`, the parser the
  spec-present gate uses for every spec's sections;
- `web/simulator/src/abi.test.ts` (run through `web/checks.test.ts`) and
  `tools/hil/test/firmware-wasm.test.ts` (on `main` since spec 128): read
  `docs/widget-abi.md`. That document is not one a spec PR edits, so it is
  outside the documentation-only set (AC-2) and its change runs the whole
  suite.

Together the first two run in about 1.3 s (49 tests) on this host.

### The change

1. The root `package.json` gains a script `test:docs` that runs exactly the
   two files above. The `test` script, `vitest.config.ts`,
   `pnpm-workspace.yaml` and CI are unchanged, so `pnpm test` runs what it ran
   before (AC-1, AC-5).
2. `AGENTS.md` gains one paragraph: a session whose diff is documentation only
   (AC-2) runs `pnpm test:docs` where it is asked for `pnpm test`, includes its
   output, and says the whole suite is left to CI's required `test` check
   (AC-3).
3. The fix and implement prompts, which name `pnpm test` directly, point to
   that rule in one parenthesis each (AC-4).
4. A test holds the two scripts and the rule's text in step (AC-6).

The spec stage's bound stays `timeout_min: 40`: with the rule, a spec
stage's verification takes seconds, and a longer bound would be a bound
change under `agents/` that the rule makes unnecessary (AC-7).

*(agent's call: the rule rather than a larger spec-stage budget or a
further cut of the suite.)* A budget that fits the measured runtime would
need 60 minutes or more when two worktrees run the suite and would still spend
it on tests the diff cannot affect; further cuts of the suite (profiling where
each chain test's time goes) are worth doing but do not remove the cost for a
diff of documents. The rule loses nothing: `required_checks: [test]` in
`agents/scheduler.yaml` makes the scheduler wait for CI's `test` job, which
runs `pnpm test` on every pull request head (`.github/workflows/ci.yml`),
before a merge, so a documentation PR that somehow broke another test is still
stopped there and sent to the fix stage (spec 060 AC-5). `AGENTS.md` says of
itself that agents change it through an ordinary reviewed PR, so this is not a
maintainer decision; it is a cheap rule to reverse, so no ADR.

## 2. Out of scope

- Splitting or speeding up the slow test files: the split of `e2e.test.ts`,
  `loop.test.ts` and `driver.test.ts` landed in PR #474. Profiling where a
  chain test's time goes, and splitting `loop-5.test.ts`, `e2e-7.test.ts` or
  `standing-wakes.test.ts` further, are not planned here.
- The `loop` tests that fail on timing under load and pass alone: filed
  separately (the issue's ref 1115).
- Any stage bound (`timeout_min`, `max_turns`, `max_cost_usd`) in
  `agents/stages/*.md`, `vitest.config.ts`'s `maxWorkers` and the `slots`
  parameter: unchanged.
- What `pnpm test` runs, the root include, the two project groups of
  `vitest.config.ts`, CI's workflow and its required checks: unchanged
  (spec 006 AC-10, security criterion 10).
- The domain profiles (`agents/profiles/{backend,firmware,web-ui,widget}/instructions.md`),
  which ask implement and fix to run `pnpm test`: unchanged. Their stages
  write code, and the `AGENTS.md` paragraph covers every place a prompt or
  profile asks for `pnpm test` when a diff of theirs is documentation only.
- Sessions without a shell (plan, review, question check, conversation turns,
  standing agents): their `AGENTS.md` sentence is unchanged.
- A change to the charter, to a protected maintainer decision, to the
  sensitive-path list, to the security review criteria or instructions, or to
  what decides that a sensitive diff gets the security review, that both
  reviews must approve, or that a sensitive path must be listed in the spec:
  none is planned.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch; "then"
clauses are checked by running the commands named, by `pnpm test`, or by
reading the files where they say so.

- AC-1. Amended by [460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3: the root test script uses the gated whole-suite launcher instead of bare Vitest. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-7: the script also runs `tools/scheduler/test/stages.test.ts` as a third file, and its result is `Test Files  3 passed (3)`. **`pnpm test:docs` runs the two documentation checks and nothing
  else.** Given the root `package.json`, then its `scripts` hold exactly
  `"test": "vitest run"` and
  `"test:docs": "vitest run --project tests tools/scheduler/test/design-tree.test.ts tools/scheduler/test/spec.test.ts"`.
  When `pnpm test:docs` runs from the repository root, then vitest reports
  `Test Files  2 passed (2)`, the two files being
  `tools/scheduler/test/design-tree.test.ts` and
  `tools/scheduler/test/spec.test.ts`, and exits 0.
- AC-2. **The documentation-only set.** Given `AGENTS.md`, then its new
  paragraph defines a diff as documentation only when every path that
  `git diff --name-only origin/main...HEAD` lists, with the session's work
  committed, ends in `.md` and is under `specs/`, `docs/designs/` or
  `docs/decisions/`, or is `docs/product-spec.md`,
  `docs/delivery-system-design.md` or `docs/design-tree.md`. Any other path
  (for example `docs/widget-abi.md`, `AGENTS.md`, a file under `agents/`, or
  a `.png`, `.html` or `.stories.tsx` file under `specs/`) makes the diff not
  documentation only.
- AC-3. Amended by [263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md) AC-12: the paragraph's last sentence sends any other diff to `pnpm test:affected`, and a new paragraph after it describes that script. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-9: the paragraph's last sentence but one says that CI's required `test` check runs the same `pnpm test:docs` on such a pull request and the whole suite on every other pull request and on every push to `main`. Amended by [418-agents-md-names-the-docs-tests](../418-agents-md-names-the-docs-tests/spec.md) AC-1: the paragraph's first sentence says that `pnpm test:docs` runs the design-tree, spec and stages tests, which read those files. **The rule in `AGENTS.md`.** Given `AGENTS.md`, then the sentence
  asking sessions with a shell to run `pnpm test` and the paragraph holding
  it are unchanged, and a new paragraph directly after that paragraph reads,
  word for word:

  > A diff that is documentation only runs `pnpm test:docs` instead of
  > `pnpm test`, wherever this file, a stage prompt or a profile asks for
  > `pnpm test`: it runs the design-tree and spec checks, the only tests that
  > read those files. A diff is documentation only when every path that
  > `git diff --name-only origin/main...HEAD` lists, with your work committed,
  > ends in `.md` and is under `specs/`, `docs/designs/` or `docs/decisions/`,
  > or is `docs/product-spec.md`, `docs/delivery-system-design.md` or
  > `docs/design-tree.md`. Include its output, and say in your final message
  > that the diff was documentation only and that the whole suite is left to
  > CI's required `test` check, which runs `pnpm test` on every pull request.
  > Any other diff, or any doubt, runs `pnpm test`.

  The rest of `AGENTS.md` is unchanged.
- AC-4. Amended by [263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md) AC-13: the two sentences name `pnpm test:affected` in place of `pnpm test` and ask for it once, in the foreground. **The fix and implement prompts point to the rule.** Given
  `agents/stages/fix.md`, then the sentence "Address each item, run
  `pnpm test` from the repo root, commit and push." reads "Address each item,
  run `pnpm test` from the repo root (`pnpm test:docs` for a diff that is
  documentation only, as `AGENTS.md` defines it), commit and push." Given
  `agents/stages/implement.md`, then "Run `pnpm test` from the repo root
  before you finish." reads "Run `pnpm test` from the repo root
  (`pnpm test:docs` for a diff that is documentation only, as `AGENTS.md`
  defines it) before you finish." No other line of either file, and no other
  file under `agents/`, changes; `agents/stages/spec.md` is unchanged.
- AC-5. **`pnpm test` runs what it ran before.** Given the implementation
  branch and `main` at its merge base, when
  `pnpm exec vitest list --filesOnly` runs on each, then the two lists are
  equal except for test files the PR itself adds (none is planned: AC-6
  extends an existing file). `vitest.config.ts`, `pnpm-workspace.yaml` and
  `.github/workflows/ci.yml` are not in the diff.
- AC-6. Amended by [460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3: the root test-script assertion expects the gated whole-suite launcher. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-7: item 2's file arguments are the three files, `tools/scheduler/test/stages.test.ts` last. **A test holds the scripts and the rule in step.** Given
  `tools/scheduler/test/workspace-config.test.ts`, then it has a
  `describe` block titled "a documentation-only diff runs the documentation
  checks (spec 167)" whose tests check, reading the files from the
  repository root:
  1. the root `package.json`'s `test` script is exactly `vitest run`;
  2. the `test:docs` script starts with `vitest run --project tests ` and the
     file arguments after it are exactly
     `tools/scheduler/test/design-tree.test.ts` and
     `tools/scheduler/test/spec.test.ts`, each of which exists, and neither is
     `tools/scheduler/test/e2e-event-kinds.test.ts`;
  3. `AGENTS.md` contains `pnpm test:docs`, the string
     `git diff --name-only origin/main...HEAD`, and still contains
     "run `pnpm test` from the repo root before claiming any task done";
  4. `agents/stages/fix.md` and `agents/stages/implement.md` each contain
     "(`pnpm test:docs` for a diff that is documentation only, as `AGENTS.md`
     defines it)".

  Given any of these edited away (the `test` script narrowed, a named file
  renamed, the `AGENTS.md` paragraph removed), when `pnpm test` runs, then
  this block fails.
- AC-7. **No bound changes.** Given `agents/stages/spec.md`, `fix.md` and
  `implement.md`, then their `bounds:` lines are as on `main`
  (`timeout_min: 40`, `60` and `90`).
- AC-8. **The suite passes.** Given the implementation branch, when
  `pnpm test` runs from the repository root, then it passes, the design-tree
  check accepting this spec under the delivery-system design's `## Children`.

## 4. Interfaces and files

The implementation PR edits:

- `package.json` (root): one script added, `test:docs` (AC-1). Sensitive path
  (the test wiring); `test` is unchanged.
- `AGENTS.md`: one paragraph added after the `pnpm test` paragraph (AC-3).
  Sensitive path (the test wiring).
- `agents/stages/fix.md` and `agents/stages/implement.md`: one parenthesis
  each (AC-4). Sensitive path (`agents/`).
- `tools/scheduler/test/workspace-config.test.ts`: one `describe` block
  (AC-6). Sensitive path (`tools/scheduler/`).

`tools/scheduler/`, `agents/`, `AGENTS.md` and `package.json` are sensitive
paths, so the security review applies to the implementation PR (spec 006
AC-9). Its criterion 10 is the one in play: the PR does not drop, skip or
narrow the tests `pnpm test` runs (AC-1, AC-5); it adds a second, smaller
command and a rule for when a session runs it, while CI's required `test`
check keeps running the whole suite on every pull request. No gate, bound or
label rule of specs 001 and 006 changes (AC-7), and no new network listener,
outbound call or shell execution is added: `pnpm test:docs` runs vitest, as
`pnpm test` does.

The spec PR itself adds
`specs/167-docs-only-diff-runs-docs-checks/spec.md` and lists it under
`## Children` in `docs/delivery-system-design.md`.

## 5. Verification

> Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-7: the second step prints `Test Files  3 passed (3)`.

- `pnpm test` from the repository root passes (AC-6, AC-8).
- `pnpm test:docs` from the repository root prints `Test Files  2 passed (2)`
  and exits 0 (AC-1).
- `pnpm exec vitest list --filesOnly | sort` on the branch and on its merge
  base with `main` print the same lines (AC-5).
- `git diff main --stat` lists exactly `package.json`, `AGENTS.md`,
  `agents/stages/fix.md`, `agents/stages/implement.md` and
  `tools/scheduler/test/workspace-config.test.ts` (AC-4, AC-5, AC-7).
- Reading check: `AGENTS.md`'s new paragraph matches AC-3 word for word, and
  `grep -n "timeout_min" agents/stages/spec.md agents/stages/fix.md agents/stages/implement.md`
  prints the values of AC-7.

## 6. Open decisions

None.
