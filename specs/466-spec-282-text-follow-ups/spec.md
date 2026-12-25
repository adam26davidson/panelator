# 466. Two texts spec 282 left behind: the credential-check prompt's "weekly" and the mark its Children bullet omits

Status: written 2026-12-25 from the delivery-system design for issue #1319;
specs derived from that design need no maintainer approval (design section
11). It amends no criterion of an earlier spec and writes no mark: both
changes bring a text in line with what
[282-notices-that-ask-nothing-are-records](../282-notices-that-ask-nothing-are-records/spec.md)
already asks and `main` already does.
Class: tooling. Domain: automation *(agent's call: the one file the build
changes is a standing agent's prompt under agents/; no code, schema or screen
changes)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the registry of standing agents, the credential check among
them) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[282-notices-that-ask-nothing-are-records](../282-notices-that-ask-nothing-are-records/spec.md)
AC-5 (the plain-file notice is sent once) and AC-7 (the marks, spec 126 AC-6
among them);
[072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
AC-6 (the credential check carries no plain file);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
(the credential check agent and its prompt).

## 1. Goal

Spec 282 (issue #575, built) changed three notices. Two texts on `main` still
describe the state before it. Neither is read by any check, and neither
changes what the system does.

**The prompt.** The credential check agent's prompt,
agents/standing/credential-check.md, says in its paragraph **Limits**:
"there is no plain-file list (a plain credential file is the scheduler's own
weekly reminder, not yours)". Since spec 282 AC-5 the scheduler sends that
notice once: "the age of `sent_at` no longer makes one due". The instruction
is still right (a plain credential file is not the agent's to report, spec
072 AC-6). Only the word "weekly" is out of date. An agent that reads it may
describe the notice wrongly in a summary or a finding. Spec 282's own search
(its section 5) covered the test directories and the source files it changed,
not the prompts under agents/, and its section 5 names no path there, so its
build could not change the prompt: agents/ is a sensitive path.

**The bullet.** The bullet of spec 282 in the `## Children` section of
docs/delivery-system-design.md ends with the list of the criteria the spec
marks: "spec 060 AC-4, spec 051 AC-2, spec 001 AC-15 and AC-27 and spec 072
AC-4 and AC-7 are marked as amended". Spec 282 also marks spec 126 AC-6 (its
status line and AC-7 name it, and the mark is on that criterion). A fix
commit of spec 282's PR added that mark after the bullet was written, and the
bullet was not brought along.

After this spec the prompt says the notice is sent once, and the bullet names
all seven marks.

### Who makes which change

*(agent's call)* The bullet is in the `## Children` section of this spec's
parent, which a spec PR may edit, so this spec's PR makes that change itself
(AC-2), as spec 282's PR wrote its own marks. The implementation then changes
one file, the prompt (AC-1), and no top design.

### The prompt's new words

*(agent's call)* The parenthesis becomes "a plain credential file is the
scheduler's own notice, sent once, not yours". It keeps the sentence's shape
and its instruction and says what spec 282 AC-5 does. "Notice" is spec 282's
word for it; "reminder" would suggest a repeat.

## 2. Out of scope

- Any behaviour: `checkPlainFiles`, the state file, the notice's text and the
  `cred import` line are as spec 282 left them.
- Every other part of agents/standing/credential-check.md: its front matter,
  its other limits, its paragraph on mentions and its result line.
- A test that pins the prompt's wording. *(agent's call)* The sentence gives
  the agent no step to carry out, and a test of one word of prose would have
  to change with every rewording. The review reads the diff (section 5).
- The bullet of spec 072 in the same `## Children` section, which says "a
  weekly reminder to the maintainer". It describes spec 072 as it was
  written; the bullet of spec 282 records the change.
- The titles and texts of specs 072 and 150, which say "weekly". They are
  landed specs, and spec 282's marks on spec 072 AC-4 and AC-7 and its
  section 4 already say what applies.
- Any text of docs/delivery-system-design.md outside `## Children`.

## 3. Acceptance criteria

- AC-1. **The prompt says the notice is sent once.** Given
  agents/standing/credential-check.md, then its paragraph that begins
  `Limits.` holds, read with its line breaks as spaces, the sentence `The
  input never holds a secret and none must be asked for; there is no
  plain-file list (a plain credential file is the scheduler's own notice,
  sent once, not yours).` The sentence that follows it (`Every action needs a
  `why` of at least 20 characters naming the evidence.`) and every other
  sentence and bullet of the file read as before; the lines of that one
  paragraph may be wrapped anew. The file does not hold the word `weekly`, in
  any letter case.
- AC-2. **The bullet names the mark on spec 126 AC-6.** Given the bullet of
  `specs/282-notices-that-ask-nothing-are-records/spec.md` in the `##
  Children` section of docs/delivery-system-design.md, then it ends `spec 060
  AC-4, spec 126 AC-6, spec 051 AC-2, spec 001 AC-15 and AC-27 and spec 072
  AC-4 and AC-7 are marked as amended)`, the order of spec 282's status line,
  and the rest of the bullet is unchanged. This spec's PR writes it; the
  implementation finds it on `main` and changes nothing for it.
- AC-3. **Nothing else changes.** The implementation PR changes
  agents/standing/credential-check.md and no other file: no source, test,
  schema, spec or design.

## 4. Interfaces and files

The tests that could pin these texts were searched for in every test
directory of the repository: by the prompt's file name, by the literals
"weekly reminder", "plain-file list" and "scheduler's own", and by the
design's file name. Two tests read the prompt, in contacts.test.ts and
credentials.test.ts under the scheduler's test directory; one asserts that it
contains the action name renew_credential and the other that it contains the
words "holds the recorded answer" after the scope decision's field name, and
AC-1 leaves both texts as they are. The tests that read the design parse the
paths and issue numbers of its `## Children` bullets, not the free text
after them. So no test holds an
assertion these changes make false, none gains one (section 2), and the
implementation changes no test file.

The implementation changes:

- `agents/standing/credential-check.md`: the parenthesis of the paragraph
  **Limits** (AC-1). It is a sensitive path, since everything under agents/
  is.

This spec's PR changes, and the implementation does not: the `## Children`
section of docs/delivery-system-design.md, for the bullet of spec 282 (AC-2)
and for this spec's own bullet.

No persistent data store is added, moved or reclassified.

## 5. Verification

- The review of the implementation PR, by reading. The list of changed files
  it is handed holds agents/standing/credential-check.md and nothing else
  (AC-3). In the diff, every changed line lies in the paragraph that begins
  `Limits.`, and at the PR's head that paragraph holds the sentence of AC-1,
  the file holds no `weekly`, and the sentences around the changed one read
  as on `main` (AC-1). At the PR's head the bullet of spec 282 in
  docs/delivery-system-design.md ends as AC-2 says, and the diff does not
  touch that file (AC-2).
- The review of this spec's PR, by reading its diff: in
  docs/delivery-system-design.md one line changes, gaining `spec 126 AC-6, `
  after `spec 060 AC-4, ` and nothing else, and one bullet is added, this
  spec's (AC-2).
- CI's required `test` check passes on the implementation PR, and the
  implement stage runs `pnpm test:affected` and reports its output. No test
  is added or changed, so this shows only that the two tests that read the
  prompt still pass.
- `pnpm test:docs` passes on this spec's PR (the design tree with this
  spec's bullet).

## 6. Open decisions

None.
