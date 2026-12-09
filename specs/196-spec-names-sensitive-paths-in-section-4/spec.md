# 196. The spec and plan stages are told that section 4 must name each sensitive path in full

Status: written 2026-12-09 from the delivery-system design for issue #415;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: no landed criterion changes. The scope gate's rule stays as
spec 006 and spec 001 section 10 give it; this spec only states that rule where
the spec, spec review and plan stages read it.
Class: tooling. Domain: backend *(agent's call, as in specs 157, 174 and 189:
the work is prompts, a criteria file, `specs/README.md` and two tests, all
under the plan stage's `backend` domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve blockers; a run spent on a failure the chain could
have seen earlier is waste) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) (the scope gate: a
sensitive path is allowed only when the spec lists it; the plan's spec gap is
answered by the spec stage, AC-19);
[001-scheduler-core](../001-scheduler-core/spec.md) section 10 (the spec's
interfaces and files section);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
and [103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
(the two specs whose section 4 named test files bare).

## 1. Goal

The scope gate (`scopeGate` in `tools/scheduler/src/gates/scope.ts`) rejects a
changed file that matches `agents/sensitive-paths.txt` unless the interfaces
and files section of the spec on `main` lists it. `parseSpec`
(`tools/scheduler/src/spec/parse.ts`) takes that list, `listedPaths`, only from
backticked tokens in that section that look like repo-relative paths, and the
gate matches a file against an entry exactly, or by prefix when the entry ends
in `/`. So `host.test.ts` in backticks never admits
`tools/scheduler/test/host.test.ts`, a path in prose admits nothing, and
`tools/scheduler` without its trailing `/` admits only a file of that name.
The spec is read from `main`, so the implementation PR cannot correct it.

Nothing tells the spec stage this, the spec review does not check it, and the
plan stage is told to list `tools/scheduler/test/` in a task's files, which
satisfies the plan-scope half of the gate and not the sensitive-path half.
Spec 102 named its test files bare; issue #253's plan passed, and its
implementation failed the gate twice in the fix loop and went to a rescue.

After this change the rule is stated, in the same terms, where each stage that
can act on it reads it: the spec stage writes section 4 to it, the spec review
checks it as a numbered criterion, and the plan stage, which already compares
its task files with the spec, returns a spec gap naming the path before any
implement run is spent. `specs/README.md` states it beside the other gate
conventions. Two tests pin the wording and the parser's behaviour the wording
describes.

The gate itself does not change: `scopeGate`, `parseSpec`, `isSensitive` and
`agents/sensitive-paths.txt` stay as they are, and the gate on the
implementation PR remains what admits or rejects a sensitive file. *(agent's
call: the issue's option 1, stated also to the plan stage. Option 2, a code
check at plan acceptance, would add a second piece of code that judges "a
sensitive path must be listed in the spec", which spec review criterion 7 and
security criterion 5 put out of a spec's reach without a maintainer answer;
and the plan stage's directory entries such as `tools/scheduler/test/` cannot
be judged against a spec that names exact files without either sending back
plans whose implementation would pass, at the cost of the issue's one spec
answer (`MAX_SPEC_ANSWERS` 1), or missing issue #253's case. The plan stage
can judge it, since it knows which files its tasks will change.)*

## 2. Out of scope

- Any change to `tools/scheduler/src/gates/scope.ts`,
  `tools/scheduler/src/gates/sensitive.ts`, `tools/scheduler/src/spec/parse.ts`,
  `tools/scheduler/src/chain/` or `agents/sensitive-paths.txt`. What the gate
  admits stays exactly as it is; nothing here loosens or tightens it.
- A code check of plan files against the spec at plan acceptance (the issue's
  option 2; see section 1).
- Correcting earlier specs whose section 4 names sensitive files bare. Spec
  102 is already corrected on `main` (PR #407); spec 103's section 4 lists
  `tools/scheduler/` and passes. A spec that still fails is found by its own
  plan stage under AC-3.
- The security review's criteria and instructions
  (`agents/profiles/security/`), and the implement and fix stage prompts.

## 3. Acceptance criteria

- AC-1. **The spec stage is told the rule.** Given `agents/stages/spec.md`,
  when it is read, then it carries a paragraph headed
  `**Sensitive paths in section 4.**`, placed after the paragraph headed
  `**The spec's field set.**`, that says, in substance:
  - the scope gate admits a changed file that matches
    `agents/sensitive-paths.txt` only when the interfaces and files section of
    the spec on `main` names it, or a directory above it, as a backticked
    repo-relative path (the paragraph contains that phrase, "as a backticked
    repo-relative path");
  - the two forms that count, with examples: a file such as
    `tools/scheduler/test/host.test.ts`, and a directory such as
    `tools/scheduler/test/` with its trailing `/`;
  - what does not count: a bare file name, a path without backticks, a
    directory without its trailing `/`, and a path in any other section;
  - that the implementation PR cannot correct the spec, since the gate reads
    it from `main`;
  - that section 4 names every sensitive file the implementation will change
    or add, its tests, fixtures and helpers included, or the directory that
    holds those whose names are not yet known.
  The paragraph names no placeholder `{{...}}` other than those the prompt
  already uses, so `renderPrompt` renders the prompt as before.
- AC-2. **The spec review checks it.** Given
  `agents/profiles/spec/review-criteria.md`, when it is read, then it has a
  criterion 9 (criteria 1 to 8 unchanged in text and number) saying that the
  interfaces and files section names every sensitive path (per
  `agents/sensitive-paths.txt`) that the spec's acceptance criteria,
  interfaces and verification have the implementation change or add, tests,
  fixtures and helpers included, each as a backticked repo-relative path or as
  a backticked directory above it ending in `/`, and that a bare file name, an
  unbackticked path, a directory without its trailing `/` or a path only in
  another section does not count. The criterion contains the phrase "as a
  backticked repo-relative path".
- AC-3. **The plan stage sends the gap back before implementation.** Given
  `agents/stages/plan.md`, when it is read, then the paragraph on `files`
  entries is followed by text saying that:
  - a `files` entry satisfies the plan's file scope only; a file that matches
    `agents/sensitive-paths.txt` must also be named in the spec's interfaces
    and files section as a backticked repo-relative path, or under a
    backticked directory listed there ending in `/`, or the scope gate rejects
    it after the implement run;
  - for a directory entry that is sensitive (for example
    `tools/scheduler/test/`), the plan names instead the exact files the spec
    lists when the task changes only those, and otherwise the spec must list
    that directory or one above it;
  - when a task must change or add a sensitive file the section does not
    cover so, the verdict is `spec_gap` with a question that names the full
    path and asks the spec stage to list it (or its directory) in section 4.
  The text contains the phrase "as a backticked repo-relative path".
- AC-4. **specs/README.md states it.** Given `specs/README.md`, when it is
  read, then the paragraph that begins "The scheduler's gates enforce a few
  conventions" gains a sentence saying that a changed file matching
  `agents/sensitive-paths.txt` is admitted only when the interfaces and files
  section of the spec names it, or a directory above it ending in `/`, as a
  backticked repo-relative path, and that a bare file name does not count. The
  sentence contains the phrase "as a backticked repo-relative path".
- AC-5. **A test pins the wording.** Given
  `tools/scheduler/test/stages.test.ts`, when it runs, then a test in the
  `describe` block that holds the spec 141 AC-5 test asserts that
  `agents/stages/spec.md`, `agents/stages/plan.md`,
  `agents/profiles/spec/review-criteria.md` and `specs/README.md` each contain
  "as a backticked repo-relative path", that `spec.md` contains
  `**Sensitive paths in section 4.**`, and that the review criteria contain a
  line starting `9. `. Removing the phrase from any of the four files fails it.
- AC-6. **A test pins the gate behaviour the wording describes.** Given
  `tools/scheduler/test/gates.test.ts`, when it runs, then a test in the
  `describe` block "scopeGate (AC-10) and isSensitive (AC-11)" builds a spec
  from the existing fixture with its interfaces section changed and a plan
  whose files include `tools/scheduler/test/`, and asserts, for the changed
  file `tools/scheduler/test/host.test.ts` under the sensitive glob
  `tools/scheduler/`:
  - section 4 naming `` `host.test.ts` ``: the result has the violation
    `tools/scheduler/test/host.test.ts: sensitive path not listed in the spec`;
  - section 4 naming the path only in prose, without backticks: the same
    violation;
  - section 4 naming `` `tools/scheduler/test` `` (no trailing `/`): the same
    violation;
  - section 4 naming `` `tools/scheduler/test/host.test.ts` ``: `{ ok: true }`;
  - section 4 naming `` `tools/scheduler/test/` ``: `{ ok: true }`.
  If any of these fails against today's `scopeGate` and `parseSpec`, the
  wording of AC-1 to AC-4 is wrong and is corrected to match the code; the
  code is not changed.

## 4. Interfaces and files

- `agents/stages/spec.md`: the paragraph of AC-1.
- `agents/profiles/spec/review-criteria.md`: criterion 9 of AC-2.
- `agents/stages/plan.md`: the text of AC-3.
- `specs/README.md`: the sentence of AC-4.
- `tools/scheduler/test/stages.test.ts`: the test of AC-5.
- `tools/scheduler/test/gates.test.ts`: the test of AC-6.

No source file changes, and no new interface. The bullets above are the only
backticked paths in this section, so the scope gate admits exactly those six
files. Five of them are under the sensitive directories agents/ and
tools/scheduler/ (the sensitive-path list), so the security review runs on the
implementation PR (spec 006 AC-9). This spec
changes nothing that decides that a sensitive diff gets the security review,
that both reviews must approve, or that a sensitive path must be listed in the
spec: the scope gate's listed-in-the-spec rule is stated in more places, and
the code that enforces it is untouched. Nothing here changes the charter, a
protected maintainer decision, the sensitive-path list or the security
criteria.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree check
  for this spec's `Parent:` line and Children entry, the AC-5 test and the
  AC-6 test.
- `git diff --name-only origin/main` on the implementation branch lists only
  the six files of section 4 (section 2).
- `grep -n "as a backticked repo-relative path" agents/stages/spec.md
  agents/stages/plan.md agents/profiles/spec/review-criteria.md specs/README.md`
  finds a line in each (AC-1 to AC-4).
- Check of AC-5, once, by the implementer, reported in the PR body: with the
  phrase temporarily removed from `agents/stages/plan.md`, the AC-5 test fails;
  the change is reverted before commit.

## 6. Open decisions

None.
