# 329. The design stage is told the reach of the App's token

Status: written 2026-12-19 from the delivery-system design for issue #721;
specs derived from that design need no maintainer approval (design section 11).
Amends [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-14 (the asking-stage list), and
[261-own-repository-read-is-not-first-contact](../261-own-repository-read-is-not-first-contact/spec.md)
AC-1 and AC-3 (the same paragraph and its tests cover design too).
Both specs are built (issues #257 and #523 closed); the marks are plain,
and this spec's build carries out the amendments.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 item 3 (credentials and access, and first contact with a new outside
party), section 8 ("Credentials" and "First contact"), and section 10
("Small work skips layers");
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(the installation's scope enforces GitHub access, not a gh-argument parser);
spec 099 AC-14 and spec 261 AC-1 and AC-3 (the existing guidance and its pins);
[136-design-stage-is-told-the-request-rule](../136-design-stage-is-told-the-request-rule/spec.md)
section 2 (this omission recorded separately from the request-shape rule).

## 1. Goal

The design stage receives the same **Reach of the App's token.** paragraph
as the other asking stages. It knows the installation token reaches
adam26davidson/panelator only, what a 404 or 403 from gh or git on another
repository means, and how the capability question differs between the
maintainer's own repositories and an outside party's.

Checked at main commit cf49eab01c17e7c99be703032efafaf06cbd6935:
`agents/stages/design.md` has no such paragraph, while
`tools/scheduler/test/contacts.test.ts` checks it in plan, implement, fix,
review and spec only. Spec 099 AC-14 names those five; spec 261 AC-1 and
AC-3 retain that list and section 2 explicitly excludes design. This is
not a correction of an already-required implementation: adding the sixth
stage extends those criteria and therefore takes the spec-first track.

*(agent's call)* Copy the current paragraph, not spec 099's original
all-repositories wording: spec 261 already distinguishes the maintainer's
own repositories from outside parties. Reusing the paragraph verbatim
keeps one rule across the six asking stages without inventing access or
contact policy. No product or large technical decision is needed.

## 2. Out of scope

- Changes to the other five asking-stage prompts, the question-check prompt,
  or the credential-check agent.
- Changes to the request schema, capability routing, request-completeness
  handling, Telegram buttons, or the handling of answers.
- Changes to App permissions, installation scope or its checks, credentials,
  the gh shim or git authentication, approved-party records, or the
  first-contact approval rule.
- Changes to the sensitive-path list, security-review criteria or routing,
  required approvals, or protected maintainer decisions.
- A real request for access to another repository, any outside contact,
  and changes to screens, stories, renders or the design stage's UI work.

## 3. Acceptance criteria

- AC-1. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: design shares the shell stages' lane-aware token and installation explanation and the shim's authentication, fail-closed and forwarding responsibilities. **The design stage receives the current rule.** Given
  `agents/stages/design.md` and the existing paragraph in
  `agents/stages/spec.md`, when the implementation is read, then design
  contains exactly one paragraph headed `**Reach of the App's token.**`,
  copied verbatim from spec, from that heading through the final sentence
  ending `GitHub answers.` It is inserted directly before design's
  `**Mentions.**` paragraph, separated by a blank line. The rest of the
  design prompt is unchanged, and the other five prompts are unchanged.
  The copied text includes all of spec 261 AC-1's ownership-aware guidance:
  the single-repository token scope; asking first after a 404 or 403;
  a maintainer-owned read using a capability question with no request,
  naming the needed files and why, with action-completed options for
  publishing the files on the public `ref/<repository>` branch, making the
  repository public, or proceeding without them when possible; the warning
  not to offer wider App access; the fetch/show and public-read instructions;
  a credential request but no first-contact request for an own-repository
  write; and a first-contact request for another owner's repository plus a
  credential request for a write. The shim itself refuses nothing.
- AC-2. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: content assertions pin lane-scoped tokens and the separation of shim and installation responsibilities while retaining stage-specific routing and paragraph equality. Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-3: the second loop and its paragraph equality cover implement, fix, spec and design, the first loop asserts the `404` string for those four only, and plan and review have a test of their own paragraphs. **The existing pins cover all six asking stages.** Given
  `tools/scheduler/test/contacts.test.ts`, when the root test suite runs,
  then both loops in `stage prompts (spec 099 AC-14)` cover
  `["plan", "implement", "fix", "review", "spec", "design"]`, and their
  titles say six rather than five and name spec 329 alongside their earlier
  spec references. All existing content assertions remain, including the
  credential-check assertion and the question-check assertions. The
  spec 261 test still compares the whitespace-normalised token-reach
  paragraphs for equality, now across all six. It also asserts that design
  has exactly one token-reach heading and that its paragraph is immediately
  before `**Mentions.**`, with only separating whitespace. With design's
  added paragraph absent, the extended tests fail for design.
- AC-3. **The design prompt still renders.** Given the existing design-stage
  renderPrompt test in `tools/scheduler/test/stages.test.ts`, when the suite
  runs after the insertion, then it passes unchanged for populated and
  missing optional inputs. The copied paragraph adds no template placeholder
  and changes no stage definition or result shape.
- AC-4. **Earlier requirements are marked.** Given the spec PR, when its
  earlier-spec edits are read, then spec 099 AC-14 is marked as amended by
  this spec's AC-1 to include design, spec 261 AC-1 is marked as amended by
  AC-1 to give design the same paragraph, and spec 261 AC-3 is marked as
  amended by AC-2 to extend both pins to six stages. Earlier text and marks
  remain unchanged after each new mark. Spec 136's historical out-of-scope
  note stays unchanged; this spec now carries that separate gap.

## 4. Interfaces and files

Implementation changes, both sensitive paths requiring security review:

- `agents/stages/design.md`: only the paragraph insertion of AC-1.
- `tools/scheduler/test/contacts.test.ts`: the test extensions of AC-2.

Searches across repository tests for spec 099, spec 261, design.md and the
literal token-reach heading locate the two pins in contacts.test.ts. No
other test needs changing. The existing design rendering and request-shape
pins in tools/scheduler/test/stages.test.ts remain unchanged (AC-3).

This spec PR adds its own spec, lists it in the Children section of
docs/delivery-system-design.md, and adds only the marks described in AC-4
to specs/099-beyond-github-rest-on-the-credential-store/spec.md and
specs/261-own-repository-read-is-not-first-contact/spec.md. These are not
implementation changes. There is no runtime interface, network call, secret
handling or permission change.

## 5. Verification

- CI's required test check runs the root suite on the implementation PR,
  including contacts.test.ts's extended six-stage pins (AC-1 and AC-2) and
  the unchanged stages.test.ts rendering and request-shape checks (AC-3).
- The implement stage may demonstrate the regression before inserting the
  paragraph by running the extended contacts.test.ts tests against the old
  design prompt and reporting their design-case failures in the PR
  description. The review reads that report as a claim; AC-1 and AC-2 do
  not rest on it, because the committed tests and prompt are readable.
- The review reads the prompt and compares the added paragraph with the
  existing one in spec.md, checks its placement and uniqueness, and checks
  the test loops, retained assertions and paragraph equality. It reads the
  provided diff and changed-file list to confirm the implementation changes
  only the two paths listed in section 4 and leaves all other prompt text
  unchanged. It reads the required check conclusions; it runs no commands.
- The spec PR's documentation checks validate the parent-child link and the
  marks. The review reads the marks and unchanged earlier text (AC-4).

## 6. Open decisions

None.
