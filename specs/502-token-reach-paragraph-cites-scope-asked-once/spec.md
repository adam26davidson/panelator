# 502. The asking stages' paragraph on the App token's reach says a wider installation scope is asked about once per distinct scope (ADR 0030), not reported every day

Status: written 2026-12-26 from the delivery-system design for issue #1556;
specs derived from that design need no maintainer approval (design section
11). It amends
[261-own-repository-read-is-not-first-contact](../261-own-repository-read-is-not-first-contact/spec.md)
AC-1 (the quoted paragraph **Reach of the App's token.**, its sentence on
`checkInstallationScope`), which carries a mark in this spec's PR (spec 039).
Spec 261 is built (issue #523 is closed), so the mark is plain and this
spec's build carries out the amended text. Not a correction of a landed spec
(spec 200): spec 261 AC-1 asks for the paragraph word for word, including
"reports any wider scope to the maintainer every day (ADR 0014)", and spec
281 section 2 left the paragraph out of its scope, so the fix changes what a
criterion asks.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 item 3 (credentials and access are what agents cannot do);
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(the installation token reaches the configured repository only; the scope
check runs at start-up and daily);
[ADR 0030](../../docs/decisions/0030-wider-installation-scope-is-asked-once-and-the-answer-recorded.md)
(amends ADR 0014's "once per day while it lasts": a distinct wider scope is
asked about once and the answer is recorded; the check's verdict stays
`failed`);
[281-contact-scope-asked-once-and-answer-recorded](../281-contact-scope-asked-once-and-answer-recorded/spec.md)
(carries ADR 0030; section 2 left the stage prompts' paragraph unchanged);
[329-design-stage-is-told-the-app-token-reach](../329-design-stage-is-told-the-app-token-reach/spec.md)
and
[489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md)
(which stages carry the paragraph today).

## 1. Goal

The paragraph **Reach of the App's token.** tells a stage not to offer the
maintainer the option of granting the App access to another repository. One
of its reasons is stale: it says `checkInstallationScope` "reports any wider
scope to the maintainer every day (ADR 0014)". Since ADR 0030 (spec 281) the
check still runs daily and still calls a wider scope `failed`, but the
maintainer is asked once per distinct scope and the answer is recorded; the
question returns only when the scope changes, its term ends, or a narrowed
scope widens again (`tools/scheduler/src/contacts/scope-decision.ts`, the
early `kept` and `pending` returns for an unchanged scope).

The issue names six prompts. On `main` the sentence is in four of them:
`agents/stages/spec.md`, `design.md`, `fix.md` and `implement.md`, the
stages with a shell, whose paragraphs a test holds identical. Spec 489 gave
`agents/stages/plan.md` and `agents/stages/review.md` their own paragraph,
which names no scope check and needs no change.

This spec replaces the reason's frequency and its ADR reference in those
four prompts, together, and leaves the instruction itself as it is: do not
offer granting the App access. A widened installation is still reported to
the maintainer and still widens the App's write permissions, so the
instruction keeps both reasons.

## 2. Out of scope

- `checkInstallationScope`, the scope decision, the `contact-scope`
  question, `contacts scope keep` and everything else spec 281 built:
  unchanged. No code under tools/scheduler/src/ changes.
- The rest of the paragraph **Reach of the App's token.** in the four
  prompts (what a `404` or `403` means, the options of the capability
  question, the reads after the files are pushed, the outside party's case):
  unchanged, word for word.
- The paragraphs of agents/stages/plan.md and agents/stages/review.md
  (spec 489 AC-1): they do not mention the scope check and are unchanged.
- The question check's request rule (spec 261 AC-2) and the **Mentions.**
  paragraph (spec 175): unchanged.
- Spec 261 section 1, whose bullet "Not offered: grant the App access to the
  repository" explains the decision of 2026-12-14 in that day's terms: it is
  a record of the reasoning, not a requirement, and is not marked.
- ADR 0014 and ADR 0030: unchanged; ADR 0030 already records the amendment.
- The sensitive-path list, the security review and what routes a sensitive
  diff to it: unchanged.

## 3. Acceptance criteria

- AC-1. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: the scope sentence describes the configured expected repository set and the paragraph explains lane tokens and shim forwarding while the once-per-distinct-scope rule and both ADR references stay. **The four prompts give the current frequency.** Given
  `agents/stages/spec.md`, `agents/stages/design.md`,
  `agents/stages/fix.md` and `agents/stages/implement.md`, when each is read
  after the change, then in its paragraph opening
  `**Reach of the App's token.**` the sentence beginning "Do not offer
  granting the App access to the repository" reads, apart from line breaks:

  > Do not offer granting the App access to the repository: the installation
  > covers `adam26davidson/panelator` alone, `checkInstallationScope`
  > reports any wider scope to the maintainer, who is asked once about each
  > distinct scope and whose answer is recorded (ADR 0014, ADR 0030), and
  > the App's write permissions would cover that repository too.

  The paragraph contains neither "every day" nor "daily", every other
  sentence of it is as on `main` before the change, it stays directly before
  `**Mentions.**`, and it is the same in all four files apart from line
  breaks (spec 261 AC-1, spec 329 AC-1, spec 489 AC-3).
- AC-2. **The two prompts without a shell are left alone.** Given
  agents/stages/plan.md and agents/stages/review.md, when the implementation
  pull request's list of changed files is read, then neither is in it, and
  neither file contains `checkInstallationScope` (as on `main`).
- AC-3. **A test pins the new reason.** Given
  `tools/scheduler/test/contacts.test.ts`, when its test "spec 261, spec
  329, spec 489: the four with a shell tell an own repository from an
  outside party's" runs after the change, then for each of the four prompts
  it asserts, on the whitespace-normalised paragraph, that it contains
  "who is asked once about each distinct scope and whose answer is recorded
  (ADR 0014, ADR 0030)" and that it does not contain "every day"; its title
  names spec 502 beside the specs it names now. On the prompts as they are on
  `main` before the change, the new assertions fail; after the change the
  whole test passes.
- AC-4. **The earlier requirement is marked.** Given the spec PR, when spec
  261 AC-1 is read, then it carries, directly after `AC-1.`, the mark
  `Amended by [502-token-reach-paragraph-cites-scope-asked-once](../502-token-reach-paragraph-cites-scope-asked-once/spec.md) AC-1: the sentence on checkInstallationScope says the maintainer is asked once about each distinct wider scope and the answer is recorded (ADR 0014, ADR 0030), in place of a report every day.`,
  followed by the existing marks and text unchanged.

## 4. Interfaces and files

The implementation changes these files, all under sensitive paths:

- `agents/stages/spec.md`: the one sentence of AC-1 in its paragraph
  **Reach of the App's token.**
- `agents/stages/design.md`: the same sentence (AC-1).
- `agents/stages/fix.md`: the same sentence (AC-1).
- `agents/stages/implement.md`: the same sentence (AC-1).
- `tools/scheduler/test/contacts.test.ts`: the assertions and title of AC-3.

The searches for tests that pin this text: the words "every day", "any
wider scope", "ADR 0014" and "Reach of the App's token" across the test
files of the repository hit only `tools/scheduler/test/contacts.test.ts`,
whose three tests of the paragraph compare it across the prompts and check
fixed phrases, none of them the changed sentence, so no existing assertion
becomes false; the file changes only to gain AC-3's assertions. The search
for "spec 261" in the test files hits the same file only. The spec PR itself
edits specs/261-own-repository-read-is-not-first-contact/spec.md (the mark of
AC-4) and the `## Children` section of the parent design; the
implementation changes neither. No persistent data store is added, moved or
reclassified.

## 5. Verification

- `pnpm test` runs `tools/scheduler/test/contacts.test.ts`, whose test of
  AC-3 checks AC-1 on all four prompts: the new sentence is present, "every
  day" is absent, and the four paragraphs are equal. CI's required `test`
  check carries it.
- The implement stage runs that test file on `main` with AC-3's assertions
  added and the prompts unchanged and reports in the pull request's
  description that the new assertions fail; the review reads that report as
  a claim. AC-1 is also judged by reading the four paragraphs.
- The review reads the implementation pull request's list of changed files
  and checks that it holds the five files of section 4 and no others, so
  agents/stages/plan.md and agents/stages/review.md are not in it (AC-2), and
  reads the diff to check that only the sentence of AC-1 changed in each
  prompt.
- The review of the spec PR reads spec 261 AC-1 for the mark of AC-4.

## 6. Open decisions

None.
