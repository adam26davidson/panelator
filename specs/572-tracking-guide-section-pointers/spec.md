# 572. The tracking guide names the sections it points to instead of counting their place

Status: written 2026-12-28 for issue #1781. Amends no spec: no acceptance
criterion of specs 425 to 430, 434 or 446 asks for the sentences it changes
(spec 429 AC-18, spec 430 AC-18 and spec 434 each ask for their own section of
the guide, not for these pointers), so it marks none.
Class: bug. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
section 5 (each producer updates the tracking guide, and the manual process
stays usable);
[spec 427](../427-hardware-order-register/spec.md) (the private order register
section and its sentence on what the reader opens);
[spec 429](../429-hardware-supplier-reconciliation/spec.md) AC-18 (the section
"Supplier reconciliation (spec 429)").

## 1. Goal

`hardware/tracking.md` is the maintainer's guide to the hardware records. Some
of its sentences send the reader to another section by that section's place in
the guide instead of by its heading. Spec 429 wrote "see the last part of this
guide" in the section "The private order register", meaning "Supplier
reconciliation (spec 429)". Since then four sections have been added after
that one ("Supplier sources and what stays manual (spec 434)", "Unit
acceptance", "The Hardware screen of the delivery console (spec 446)" and
"Unit acceptance checklist"), so the pointer now leads to the checklist.

This spec has every pointer from one section of the guide to another name its
target by heading, as the guide already does in "Supplier sources and what
stays manual (spec 434)" ("in "Supplier reconciliation (spec 429)" above").
An added or moved section then cannot make such a pointer wrong.

The guide has three pointers to other sections, all on `main` today:

| Section holding it | Text on `main` | Section it means |
|---|---|---|
| The private order register | "see the last part of this guide" | Supplier reconciliation (spec 429) |
| Hardware evidence summary | "a `reconciliation` section (below)" | Supplier reconciliation (spec 429) |
| Hardware evidence summary | "the three of the next section" | The private order register |

The first is wrong. The other two are right today, but only because of where
the sections sit.

## 2. Out of scope

- A pointer inside its own section, which no added section can move:
  "Every value below" and "derived (below)" in "The private order register",
  "the lists above" in "The private order register" and in "Unit acceptance",
  "the scheduler's rig paragraph below (spec 426)" (a bullet of "Hardware
  evidence summary" itself), and "the part on reminders" (the paragraph
  "Reminders (spec 428)" of "The private order register", named by its
  subject). These stay as they are. So do uses of these words that point to
  no section at all, such as "Later parts of the hardware lifecycle", "a
  later run" or "a later `due_on`".
- Pointers that already name their heading: "(see Unit acceptance below)" in
  "Hardware evidence summary" and "in "Supplier reconciliation (spec 429)"
  above" in "Supplier sources and what stays manual (spec 434)". These stay.
- Every other word of the guide, the order of its sections and their
  headings. Nothing outside `hardware/tracking.md` changes: no code, test,
  spec or design.

## 3. Acceptance criteria

AC-1. **The register's pointer to the reconciliation.** Given the paragraph
of "The private order register" that begins "Spec 427 gives the private
directory one structured file", when the implementation is merged, then its
parenthesis reads "(Since spec 429 the reconciliation command also opens the
supplier exports that the register's `exports` list names, and no other file
there; see "Supplier reconciliation (spec 429)" below.)", and the phrase "the
last part of this guide" appears nowhere in the guide.

AC-2. **The summary's pointer to the reconciliation section.** Given the
first paragraph of "Hardware evidence summary", when the implementation is
merged, then "version 4 (spec 429) is version 3 plus a `reconciliation`
section (below)" reads "version 4 (spec 429) is version 3 plus a
`reconciliation` section (see "Supplier reconciliation (spec 429)" below)",
and the rest of the sentence is unchanged.

AC-3. **The summary's pointer to the register's commands.** Given the same
paragraph, when the implementation is merged, then "The five commands (the
three of the next section, the reconciliation command and the acceptance
command)" reads "The five commands (the three of "The private order
register", the reconciliation command and the acceptance command)", and the
rest of the sentence is unchanged.

AC-4. **No other pointer by place to another section.** Given the guide after
the change, when every use of "below", "above", "next", "previous",
"following", "preceding", "last part", "first part" and "later part" is read,
then each one that refers to another `##` section of the guide names that
section by its heading, written as in the guide's headings, and the uses
section 2 lists as within their own section are unchanged.

AC-5. **Nothing else changes.** Given the diff of the implementation pull
request, when it is read, then it changes `hardware/tracking.md` only, and
there only the three sentences of AC-1 to AC-3: no heading is added, removed,
renamed or moved and no other line changes.

## 4. Interfaces and files

- `hardware/tracking.md`: the three sentences of AC-1 to AC-3.

No path the implementation changes is a sensitive path.

Tests: the searches for tests that read `hardware/tracking.md` found two
files, and neither holds an assertion this change makes false.
tools/hardware-check/test/unit-acceptance.test.ts reads the guide's sections
"Unit acceptance checklist" and "Unit acceptance" and requires that "Hardware
evidence summary" matches `summarizeV5.*readSummaryV5`, which stays true since
AC-2 and AC-3 change neither name nor heading. console/test/screens.test.tsx
asserts only the guide's URL. No test asserts the three sentences, so none is
listed or added.

## 5. Verification

- The review, by reading the list of changed files and the diff: the pull
  request changes `hardware/tracking.md` only, and there only the three
  sentences, each reading as AC-1, AC-2 and AC-3 give it (AC-5).
- The review, by reading `hardware/tracking.md` at the head: the phrase "the
  last part of this guide" is absent; each "below", "above" and "next" that
  points to another section names its heading; the in-section uses listed in
  section 2 are unchanged; and every heading named in a pointer exists in the
  guide as written (AC-1 to AC-4).
- `pnpm test`: the existing tests that read the guide, in
  tools/hardware-check/test/unit-acceptance.test.ts, keep passing, since
  every heading they look up and the `summarizeV5.*readSummaryV5` match are
  unchanged. The change is under `hardware/`, so it is not documentation only
  and `pnpm test:affected` selects the whole suite; CI's required `test` check
  carries it.

## 6. Open decisions

None.
