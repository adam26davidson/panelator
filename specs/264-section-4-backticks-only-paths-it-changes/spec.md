# 264. A spec's section 4 backticks only the paths its implementation changes, each in full from the repository root

Status: written 2026-12-14 from the delivery-system design for issue #524;
specs derived from that design need no maintainer approval (design section
11). It marks no text: no landed criterion changes. The scope gate's
listed-in-the-spec rule and the parser that reads section 4 stay as they are
on `main` (section 1); this spec states how they read the section where the
spec, spec review and plan stages read it, as
[196-spec-names-sensitive-paths-in-section-4](../196-spec-names-sensitive-paths-in-section-4/spec.md)
did for the forms that count.
Class: bug. Domain: backend *(agent's call, as in spec 196: the work is
prompts, a criteria file, `specs/README.md` and two tests, all under the plan
stage's `backend` domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve blockers) and section 10 ("Small work skips
layers": a tooling spec hangs directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) (the scope gate: a
sensitive path is allowed only when the spec lists it);
[001-scheduler-core](../001-scheduler-core/spec.md) section 10 (the spec's
interfaces and files section);
[196-spec-names-sensitive-paths-in-section-4](../196-spec-names-sensitive-paths-in-section-4/spec.md)
(the paragraph **Sensitive paths in section 4.**, spec review criterion 9,
the plan stage's text on `files` entries, and the gate test of its AC-6, all
extended here);
[111-backend-workspace-and-relay-stub](../111-backend-workspace-and-relay-stub/spec.md),
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
and [120-loop-tests-wait-on-scheduler-state](../120-loop-tests-wait-on-scheduler-state/spec.md) and the other specs whose section 4 the issue and its comments
cite.

## 1. Goal

`parseSpec` (`tools/scheduler/src/spec/parse.ts`) builds `listedPaths` from
every backticked token in a spec's interfaces and files section that looks
like a path, and `scopeGate` (`tools/scheduler/src/gates/scope.ts`) admits a
sensitive changed file when it equals an entry, or starts with an entry that
ends in `/`. The sentence a token stands in plays no part, and every entry is
read from the repository root. Issue #524 and its comments record what
follows, each checked against `main` on 2026-12-14 with the two functions:

1. **A path the spec only mentions is listed.** `` Not changed: `package.json` ``
   lists `package.json`. The standard sentence "`` `tools/scheduler/` `` is a
   sensitive path" lists all of `tools/scheduler/`: a comment on the issue
   counted 97 of 122 specs whose `listedPaths` holds `tools/scheduler/`, many
   only through that sentence (spec 120's section 4, for one).
2. **A name relative to an earlier directory is a root entry.** Spec 111's
   bullet `` `backend/crates/relay/` (sensitive path): `Cargo.toml`, ...,
   `src/lib.rs`, `src/main.rs`, ... and `tests/` `` lists root-level
   `src/lib.rs` and `tests/`, so a root `tests/vitest.config.ts`, sensitive by
   `**/vitest.config.*`, passes for that spec.
3. **A glob lists nothing.** The parser keeps `` `agents/stages/*.md` `` (spec
   099) as an entry, and the gate never matches it, since it matches only
   exactly or by prefix. The spec meant those files and the gate rejects
   them, the failure issue #415 met for bare names.

None of this is stated where a spec author or reviewer reads it. After this
change the reading is stated in the same terms where spec 196 stated the
forms that count: the spec stage writes section 4 to it, the spec review
checks it as criterion 10, the plan stage knows a glob covers nothing and
sends that gap back, and `specs/README.md` states it. Two tests pin the
wording and the reading. A spec then backticks in section 4 only what its
implementation may change or add, each path written in full, so the gate's
list is what the spec means: cases 1 and 2 no longer grant a file the spec
did not intend, and case 3 is caught at spec review or plan, before an
implement run is spent.

The parser and the gate do not change. *(agent's call: the issue asks for
one statement of how the section is read, "in the parser and in the spec
stage's instructions". The parser already holds one reading, exact and
mechanical; what was missing is its statement to the stages that write and
check section 4. Changing the parser would change what decides that a
sensitive path must be listed in the spec, which spec review criterion 7 and
security criterion 5 put out of a spec's reach without a verified maintainer
answer, as spec 196 found for its option 2. Nor is a change needed or safe:
no parser can tell a mention from a listing by the words of the sentence
without guessing, and a new explicit form of listing would change what the
specs already on `main` list for their open issues and corrections. With the
review criterion, a spec on `main` lists what it means, and the plan's file
scope, the security review selected by `isSensitive` and the two approving
reviews are unchanged beside it.)*

## 2. Out of scope

- Any change to `tools/scheduler/src/spec/parse.ts`,
  `tools/scheduler/src/gates/scope.ts`, `tools/scheduler/src/gates/sensitive.ts`,
  `tools/scheduler/src/firmware/paths.ts` (which also reads `listedPaths`),
  `tools/scheduler/src/chain/` or `agents/sensitive-paths.txt`. What the gate
  admits stays exactly as it is.
- Rewriting the section 4 of specs already on `main`, among them spec 111's
  relative names, spec 099's glob and the sentence naming `tools/scheduler/`
  in backticks. Their building issues are closed or their plans already
  carry them; a spec PR may only mark another spec, and a mark that adds
  backticked paths to a section 4 would itself list them. A correction of
  such a spec is planned and reviewed as any other.
- The security review's criteria and instructions (`agents/profiles/security/`),
  and the implement, fix and review stage prompts.
- Any mechanical check of section 4 in `pnpm test:docs`: whether a path is
  one the implementation changes is a judgement the spec review makes, and a
  check on globs would fail specs already on `main`.

## 3. Acceptance criteria

- AC-1. **The spec stage is told how the section is read.** Given
  `agents/stages/spec.md`, when it is read, then the paragraph headed
  `**Sensitive paths in section 4.**` keeps its text and ends with text
  saying, in substance:
  - the gate reads every backticked token in section 4 that looks like a
    path as listed, whatever its sentence says, and reads it from the
    repository root (the text contains the phrases "whatever its sentence
    says" and "in full from the repository root");
  - so section 4 backticks only paths the implementation may change or add,
    or a directory that holds them, each written in full from the repository
    root;
  - a sensitive path the section names as unchanged, read only, or sensitive
    (for example the sentence saying that `tools/scheduler/` is a sensitive
    path) is written without backticks, since in backticks it lists that
    path or directory;
  - a name relative to a directory named earlier, such as `src/lib.rs` after
    `backend/crates/relay/`, is read as the root-level `src/lib.rs`, so it is
    written as `backend/crates/relay/src/lib.rs`;
  - a glob such as `tools/scheduler/test/e2e-*.test.ts` lists nothing, since
    the gate matches an entry only exactly or, when it ends in `/`, by
    prefix; section 4 names the files or a directory above them instead (the
    text contains the phrase "lists nothing").
  The paragraph names no placeholder `{{...}}`, so `renderPrompt` renders the
  prompt as before.
- AC-2. **The spec review checks it.** Given
  `agents/profiles/spec/review-criteria.md`, when it is read, then criteria 1
  to 9 are unchanged in text and number, and a criterion 10 says that in the
  interfaces and files section:
  - every backticked file or directory name is written in full from the
    repository root, never relative to a directory named earlier in its
    sentence or bullet;
  - no backticked token there is a glob, which lists nothing;
  - every backticked path there that is, holds or lies under a path matching
    `agents/sensitive-paths.txt` names what the implementation may change or
    add, or a directory holding it; a sensitive path the section names as
    unchanged, read only or sensitive is written without backticks, because
    the scope gate reads every backticked path in the section as listed,
    whatever its sentence says.
  The criterion contains the phrases "whatever its sentence says", "in full
  from the repository root" and "lists nothing".
- AC-3. **The plan stage sends a glob's gap back.** Given
  `agents/stages/plan.md`, when it is read, then the text that spec 196 AC-3
  added after the paragraph on `files` entries ends with a sentence saying
  that a glob in the spec's interfaces and files section (for example
  `tools/scheduler/test/e2e-*.test.ts`) lists nothing, so a sensitive file
  that only a glob there covers is not covered and is a `spec_gap` as that
  text describes. The sentence contains the phrase "lists nothing".
- AC-4. **specs/README.md states it.** Given `specs/README.md`, when it is
  read, then the sentence spec 196 AC-4 added (ending "a bare file name does
  not count") is followed by a sentence saying that every backticked path in
  that section counts as listed, whatever its sentence says, and is read from
  the repository root, so a sensitive path the spec does not change is
  written there without backticks, every path is written in full from the
  repository root, and a glob lists nothing. The sentence contains the
  phrases "whatever its sentence says", "in full from the repository root"
  and "lists nothing".
- AC-5. **A test pins the wording.** Given
  `tools/scheduler/test/stages.test.ts`, when it runs, then a test in the
  `describe` block that holds the spec 196 AC-5 test asserts that, with runs
  of whitespace collapsed to one space:
  - the `**Sensitive paths in section 4.**` paragraph of
    `agents/stages/spec.md` (the text from that heading to the next
    paragraph heading `**Pull request.**`), the review criteria and
    `specs/README.md` each contain "whatever its sentence says", "in full
    from the repository root" and "lists nothing";
  - `agents/stages/plan.md` contains "lists nothing";
  - the review criteria contain a line starting `10. `.
  Removing any of these phrases from any of these files fails it.
- AC-6. **A test pins the reading the wording describes.** Given
  `tools/scheduler/test/gates.test.ts`, when it runs, then a test in the
  `describe` block "scopeGate (AC-10) and isSensitive (AC-11)" builds specs
  from the existing fixture `good-backend.md` with its interfaces section
  replaced, a plan whose task files include each changed file, and the
  sensitive globs `tools/scheduler/`, `**/vitest.config.*` and
  `package.json`, and asserts:
  - section 4 `` - Not changed: `package.json`. `` and the changed file
    `package.json`: `{ ok: true }`;
  - section 4 `` - `tools/scheduler/` is a sensitive path; nothing under it
    changes. `` and the changed file `tools/scheduler/src/x.ts`:
    `{ ok: true }`;
  - section 4 `` - `backend/crates/relay/`: `src/lib.rs` and `tests/`. ``:
    `parseSpec` gives `listedPaths` equal to `["backend/crates/relay/",
    "src/lib.rs", "tests/"]`, and the changed file `tests/vitest.config.ts`
    gives `{ ok: true }`;
  - section 4 `` - `tools/scheduler/test/*.test.ts` `` and the changed file
    `tools/scheduler/test/host.test.ts`: the violation
    `tools/scheduler/test/host.test.ts: sensitive path not listed in the spec`.
  If any of these fails against today's `scopeGate` and `parseSpec`, the
  wording of AC-1 to AC-4 is wrong and is corrected to match the code; the
  code is not changed.

## 4. Interfaces and files

- `agents/stages/spec.md`: the text of AC-1, at the end of the paragraph
  **Sensitive paths in section 4.**
- `agents/profiles/spec/review-criteria.md`: criterion 10 of AC-2.
- `agents/stages/plan.md`: the sentence of AC-3.
- `specs/README.md`: the sentence of AC-4.
- `tools/scheduler/test/stages.test.ts`: the test of AC-5.
- `tools/scheduler/test/gates.test.ts`: the test of AC-6.

No source file changes, and no new interface. The six bullets above are the
only backticked paths in this section, so the scope gate admits exactly those
files. Five of them are under the sensitive directories agents/ and
tools/scheduler/ (agents/sensitive-paths.txt), so the security review runs on
the implementation PR. This spec changes nothing that decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec: the parser and the scope
gate (tools/scheduler/src/spec/parse.ts and tools/scheduler/src/gates/scope.ts)
are untouched, and their reading is stated in more places. Nothing here
changes the charter, a protected maintainer decision, the sensitive-path list
or the security criteria.

## 5. Verification

- `pnpm test:affected` from the repository root passes, running the AC-5 and
  AC-6 tests and the scheduler package's checks (the diff touches `agents/`
  and `tools/` beside `specs/README.md`, so by `AGENTS.md` it is not
  documentation only).
- `git diff --name-only origin/main` on the implementation branch lists only
  the six files of section 4 (section 2).
- Check of AC-5, once, by the implementer, reported in the PR body: with
  "lists nothing" temporarily removed from `agents/stages/plan.md`, the AC-5
  test fails; the change is reverted before commit.

## 6. Open decisions

None.
