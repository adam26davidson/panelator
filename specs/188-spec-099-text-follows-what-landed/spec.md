# 188. Spec 099's AC-1, AC-8 and sections 5 and 6 describe what landed

Status: written 2026-12-09 for issue #394; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks no text. Its implementation PR corrects four passages of
[spec 099](../099-beyond-github-rest-on-the-credential-store/spec.md) in
place (section 4 gives every line): AC-1 and section 5 say
`schemas/scheduler/profile.json` is new, and AC-8 and section 6 say that
nothing but `checkContact`'s test calls it. This is a direct correction of
landed text, as
[spec 174](../174-spec-095-text-follows-what-landed/spec.md) made to spec
095 and [spec 157](../157-four-specs-schemas-not-a-sensitive-path/spec.md)
to specs 060, 063, 066 and 083. The issue's third point (AC-13's "on
`ok`") needs no new text: spec 185 has already marked and built it
(section 1). Spec 099 is built (issue #257 closed, PR #385), and so is
spec 185 (issue #391 closed, PR #790).
Class: bug. Domain: backend *(agent's call, as in specs 157 and 174: the
work is text in one `spec.md`; it changes no code, test, schema or
prompt)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design) and section 8 ("Credentials", "First contact", the parts spec 099
builds);
[spec 099](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-1, AC-8, AC-9, AC-13, section 5 and section 6 (the text being corrected,
and AC-9, which the build followed);
[spec 185](../185-command-checks-run-through-the-shim/spec.md) AC-5 and
section 4 (its mark on spec 099 AC-13, which settles the third point);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) section 2 (an
implementation PR may edit a spec its own spec lists in "Interfaces and
files"; stale text that is not an amended criterion is not a mark);
[spec 174](../174-spec-095-text-follows-what-landed/spec.md) and
[spec 157](../157-four-specs-schemas-not-a-sensitive-path/spec.md) (the
same kind of text correction, carried by the implementation PR).

## 1. Goal

An agent reading spec 099 to learn which files call the first-contact gate,
which schemas its build added, and what a renewal does after its check
should find text that matches the tree. Spec 099's build (PR #385) did what
the rest of the spec meant: AC-9 gives the `contacts` commands nothing that
needs the gate, and the plan added the profile schema the criterion
assumed. Only these sentences are behind.

### What is wrong today

On `main` (0bca5b3):

**1. AC-8 and section 6 name a second caller of `checkContact` (lines 227
to 229, 408 and 409).** AC-8 says "Nothing on `main` calls it after this
spec but its test and the `contacts` commands". Section 6 expects
`grep -rn "checkContact" tools/scheduler/src` to find `gate.ts`,
`commands.ts` and nothing in `bin/`. AC-9 gives `contacts list` (print the
parties) and `contacts remove <party>` (spec 083 AC-2) no step that needs
the gate. So `src/contacts/commands.ts` imports `readParties` from
`gate.ts`, `writeParties` from `approve.ts` and `appendContactLog` from
`log.ts`, and never calls `checkContact`. On `main` the grep finds only
`src/contacts/gate.ts:24`, the definition. The same grep over
`tools/scheduler/bin` finds nothing, and `test/contacts.test.ts` is the one
caller. PR #385's description disclosed this. The sentences in AC-8 and
section 6 are slips that contradict AC-9, and the build followed AC-9.

**2. AC-1 and section 5 present `schemas/scheduler/profile.json` as
existing (lines 120 to 123, 357 to 359).** AC-1 says the schema and
`src/profiles/resolve.ts` "know" the new field, as if both were being
extended. No profile schema existed on `main` before PR #385:
`git log --diff-filter=A -- schemas/scheduler/profile.json` gives that PR's
commit (107181c). Its plan created the file, and `resolve.ts` began to
validate against it (`validateSchema("profile", y)`, `resolve.ts:31`).
Section 5 lists the file beside `standing-definition.json`, which spec 008
had added, with nothing to show that one is new and the other changed.

**3. AC-13's "on `ok`" (line 287) is already settled.** When issue #394 was
filed, `runCheck` returned `skipped` for every command check, so
`renew_credential` never reached AC-13's `ok` branch, and the code wrote
the expiry after `skipped`. Spec 185 (issue #391) changed both since then.
Its AC-5 mark on spec 099 AC-13 ("a check that is skipped after the renew
command fails the row as a failed check does, and the expiry is written
only after ok") is on line 283. Its build (PR #790) made the code follow
the mark: `renew-credential.ts:24` fails the row on `skipped`, and the
expiry probe runs only after `ok`. Spec 185 also made the command check
run through the entry's shim, so the check can now return `ok`. Read with
its mark, AC-13 now says what a renewal does when its check is skipped.
No text is added for it.

### The fix

The fix is text only, in the implementation PR, in
`specs/099-beyond-github-rest-on-the-credential-store/spec.md` alone
(section 4 gives every line):

- AC-8 names the test as the only caller, and says the `contacts` commands
  read and write the parties list without the gate.
- Section 6's grep expects `gate.ts` only.
- AC-1 says the profile schema is new and that `resolve.ts` validates each
  profile against it.
- Section 5 marks the profile schema as new.

None of these is an amendment. Each says what spec 099 meant and what its
build did, so each is a correction in place, not a mark (spec 039
section 2).

## 2. Out of scope

- Code, tests and schemas stay as they are. PR #385 and PR #790 built what
  the corrected text describes. No file under `tools/`, `schemas/`,
  `agents/` or `.github/` is touched.
- Spec 099 AC-13 and its mark: spec 185's mark stays, and the earlier text
  after it stays (section 1, point 3).
- Giving `checkContact` a caller: spec 099 section 2 leaves that to the
  first spec that adds a credential able to reach another party.
- The other parts of spec 099 are not touched: its status line, goal, out
  of scope, AC-2 to AC-7, AC-9 to AC-15, the marks of other specs on it,
  section 4 and section 7. AC-1's four-profile list is also left as it is:
  the `web-ui` profile (spec 098) and the profiles added after spec 099
  was written carry `credentials: []` through their own specs.
- Writing a mark on spec 099 in this spec PR. These corrections say what
  spec 099 itself meant, not changes a newer spec makes. A mark naming spec
  188 would send a reader to a spec that only repeats spec 099.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`, are not touched.

## 3. Acceptance criteria

The "Given" states are the files on the implementation PR's branch, read
as text. The "then" clauses are checked by reading them, and by
`pnpm test` where the criterion says so.

- AC-1. **AC-8 names the one caller.** Given
  `specs/099-beyond-github-rest-on-the-credential-store/spec.md`, when an
  agent reads AC-8, then it says that nothing on `main` calls
  `checkContact` but its test. It says the `contacts` commands of AC-9 read
  and write the parties list without the gate, and that the `gh` shim does
  not call it (ADR 0014). The words "but its test and the `contacts`
  commands" are gone. AC-8's first sentence and its refusal sentence read
  as on `main`.
- AC-2. **Section 6's grep expects what the tree shows.** Given the same
  file, when an agent reads section 6's `bin/gh` bullet, then it says
  `grep -rn "checkContact" tools/scheduler/src` finds `gate.ts` only, and
  the same grep over `tools/scheduler/bin` finds nothing. It says nothing
  about `commands.ts` calling the gate. The `git diff` sentence before it
  reads as on `main`.
- AC-3. **AC-1 says the profile schema is new.** Given the same file, when
  an agent reads AC-1, then it says `schemas/scheduler/profile.json` is new
  with spec 099, because no profile schema existed before it, and that
  `src/profiles/resolve.ts` validates each profile against it. It still
  says both accept `credentials: [<name>, ...]` and reject
  `credential_hook`. The standing-definition sentence and the rest of AC-1
  read as on `main`.
- AC-4. **Section 5 marks the profile schema as new.** Given the same file,
  when an agent reads section 5's AC-1 bullet, then it marks
  `schemas/scheduler/profile.json` as new and lists the same files as on
  `main`.
- AC-5. **AC-13 is left as it is.** Given the implementation PR's diff,
  then line 283 to the end of AC-13 is unchanged. That includes spec 185's
  mark and the earlier text after it.
- AC-6. **Nothing else changes.** Given the implementation PR's diff, then
  it touches only
  `specs/099-beyond-github-rest-on-the-credential-store/spec.md`. It
  changes only the four line ranges section 4 names, and it changes no text
  marked `(maintainer answer, question #<id>)` (spec 099 has none).
- AC-7. **The test suite still passes.** Given the change, when
  `pnpm test` runs from the repository root, then it passes. The
  spec-present gate and the design-tree check still accept specs 099 and
  188.

## 4. Interfaces and files

No code, test, schema, workflow or prompt changes. The implementation PR
edits exactly one file,
`specs/099-beyond-github-rest-on-the-credential-store/spec.md`. It replaces
four line ranges of `main` (0bca5b3) with the text below. Each replacement
keeps the line's indentation and wraps near 78 columns.

**Lines 120 to 123, AC-1** (AC-3). The four lines become:

```
  `schemas/scheduler/profile.json`, new with this spec (no profile schema
  existed before it), and `src/profiles/resolve.ts`, which now validates
  each profile against it, accept `credentials: [<name>, ...]` and reject
  `credential_hook`; a standing definition
  (`schemas/scheduler/standing-definition.json`, spec 008 AC-1) gains the
  same optional key. Given a name not in the catalogue, then
```

**Lines 227 to 230, AC-8** (AC-1). The four lines become:

```
  capability question with a `first_contact` request. Nothing on `main`
  calls it after this spec but its test: the `contacts` commands (AC-9)
  read and write the parties list without the gate, and the `gh` shim does
  not call it (ADR 0014). Given a refusal, then the caller, not
  `checkContact`, writes spec 083's `refused` line; no caller exists yet.
```

**Lines 357 to 359, section 5's AC-1 bullet** (AC-4). The three lines
become:

```
- `tools/scheduler/src/profiles/resolve.ts`, `src/stages/definition.ts`,
  `src/types.ts`, `schemas/scheduler/profile.json` (new: the first profile
  schema), `standing-definition.json` and
  `agents/profiles/{backend,design,security,spec}/profile.yaml` (AC-1).
```

**Lines 407 to 409, section 6's `bin/gh` bullet** (AC-2). The three lines
become:

```
- `git diff origin/main -- tools/scheduler/bin/gh` of the implementation PR
  is empty; `grep -rn "checkContact" tools/scheduler/src` finds `gate.ts`
  only (the `contacts` commands of AC-9 call no gate), and the same grep
  over `tools/scheduler/bin` finds nothing.
```

Spec 099 is not a sensitive path: `agents/sensitive-paths.txt` lists only
specs 001 and 006 among the specs. So the ordinary review applies to the
implementation PR. The spec PR itself adds this file and lists it under
`## Children` in `docs/delivery-system-design.md`, which is a sensitive
path, so the spec PR gets the security review as spec 006 AC-9 says.

This spec plans no change to:

- the charter;
- a protected maintainer decision;
- the sensitive-path list;
- the security review criteria or instructions;
- what decides that a sensitive diff gets the security review, that both
  reviews must approve, or that a sensitive path must be listed in the
  spec.

## 5. Verification

- `pnpm test` from the repository root passes (AC-7). This is a
  documentation-only diff, so the implementation PR runs `pnpm test:docs`
  as `AGENTS.md` says, and CI's required `test` check runs the whole suite.
- `git diff origin/main --stat` lists only
  `specs/099-beyond-github-rest-on-the-credential-store/spec.md`, and the
  diff's hunks fall within lines 120 to 123, 227 to 230, 357 to 359 and
  407 to 409 of `main` (AC-5, AC-6).
- Reading checks on spec 099, where `S` stands for
  `specs/099-beyond-github-rest-on-the-credential-store/spec.md`:
  - AC-1: `grep -c "but its test and the" S` prints 0, and
    `grep -c "but its test:" S` prints 1.
  - AC-2: `grep -c "commands.ts\` and nothing" S` prints 0, and
    `grep -c "finds \`gate.ts\`" S` prints 1.
  - AC-3 and AC-4: `grep -c "new with this spec" S` and
    `grep -c "the first profile" S` each print 1.
  - AC-5: `grep -c "Amended by \[185-command-checks" S` prints 1.
- The tree still matches the corrected text:
  `grep -rn "checkContact" tools/scheduler/src tools/scheduler/bin` prints
  only `tools/scheduler/src/contacts/gate.ts`.

## 6. Open decisions

None.
