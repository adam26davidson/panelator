# 273. A UI-domain spec that needs no design says `Screens: none`, and the parser and the UI design gate accept it

Status: written 2026-12-15 from the delivery-system design for issue #542;
specs derived from that design need no maintainer approval (design section
11). Marks [spec 001](../001-scheduler-core/spec.md) section 10 and
[spec 029](../029-design-stage/spec.md) AC-7 (amended); both are built.
Class: tooling. Domain: backend *(agent's call, as in
[spec 264](../264-section-4-backticks-only-paths-it-changes/spec.md): the
work is the scheduler's parser and gate, a prompt, a criteria file,
`specs/README.md` and tests, all under the plan stage's `backend` domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (`needs-design` is work for an agent: the design stage produces
the design artifacts), 9 ("Design first": the console goes through a
dedicated design stage before implementation) and 10 ("Small work skips
layers": a tooling spec hangs directly off a top design);
[charter](../../docs/charter.md) ("Any UI design for the system's own
interface must involve a dedicated design stage using design-specific tools
and visual review by the model before implementation can begin");
[001-scheduler-core](../001-scheduler-core/spec.md) section 10 (the spec
field set, item 7: the UI design section);
[029-design-stage](../029-design-stage/spec.md) AC-1 (a failing UI-design
gate starts the design stage) and AC-7 (what the gate requires);
[077-plan-names-its-implementation-profiles](../077-plan-names-its-implementation-profiles/spec.md)
(the plan's `domain` is picked by where the work lies);
[116-widget-abi-host-rules](../116-widget-abi-host-rules/spec.md), whose
status line and section 2 record the gap this spec closes.

## 1. Goal

A spec whose `Domain:` line says `web-ui` or `widget` must name screens:
`parseSpec` (`tools/scheduler/src/spec/parse.ts`) reports
`UI design section` or `UI design Screens: list` as missing otherwise, and
`uiDesignGate` (`tools/scheduler/src/gates/ui-design.ts`) fails, which
starts the design stage (spec 029 AC-1), while `design/` holds no story or
token prototype. A spec whose work lies in `web/`, `widgets/` or `sdk/` and
that needs no design has no way to say so.

Seven specs on `main` therefore carry a `Domain:` line that does not say
where their work lies, each with a sentence explaining it: specs 116, 130,
256, 266, 270, 271 and 272 say `Domain: backend` for work in `web/`,
`web/simulator/` or `sdk/`, "because the spec … has no screen to name".
Nothing at runtime reads the line except the UI design gate (the
implementation profile comes from the plan's `domain`, spec 077), so the
cost so far is a field that cannot be trusted. But the exemption those
specs take is unstated and unchecked: no rule says when a spec in a UI
area may skip the design stage, and no review criterion looks at a
`backend` line on web work.

After this spec a UI-domain spec declares it: its UI design section says
`Screens: none` and gives the reason. The parser accepts the declaration,
the gate passes it with no `design/`, and the spec review checks that the
reason holds (AC-7). The `Domain:` line can then say where the work lies.

*(agent's call: the issue offers two directions, a declaration, or keying
the requirement on whether the spec changes screens rather than on its
domain. The second has no input to key on but the same section: a UI-domain
spec without a UI design section would pass silently, so a spec that forgot
its screens would skip the design stage. A declaration with a reason is
explicit, can be read by a reviewer, and leaves every spec on `main`
parsing as it does today.)*

**Why this does not weaken the charter's rule.** The charter requires a
dedicated design stage for any UI design of the system's own interface. The
declaration is allowed only where there is no UI design to make (the
definition below), and criterion 11 of the spec review (AC-7) makes a
declaration whose reason does not hold a finding on the spec PR. Today the
same exemption is taken by writing `Domain: backend`, which no criterion
checks. A spec that names screens, or whose criteria need a design
decision, gets the design stage exactly as before.

## 2. Out of scope

> Amended by [451-web-ui-profile-covers-a-spec-with-no-design](../451-web-ui-profile-covers-a-spec-with-no-design/spec.md) AC-2: for the web-ui profile, the reading in the bullet on the implementation profiles is replaced by the profile's own paragraph and its criterion 9, which keep the token rules and the thresholds for what a PR changes.

- **The `Domain:` lines of specs already on `main`.** Specs 116, 130, 256,
  266, 270, 271 and 272 keep their lines and their explanations: they are
  built, nothing reads the line of a built spec, and a spec PR may only mark
  another spec.
- **The design stage, its prompt, its profile and its renderer**
  (`agents/stages/design.md`, `agents/profiles/design/`,
  `tools/design-stage/`). The design stage never runs for a spec that
  declares no screens, since only a failing gate starts it.
- **The implementation profiles** (`agents/profiles/web-ui/`,
  `agents/profiles/widget/`) and the plan stage's prompt. The plan already
  picks `web-ui` or `widget` by where the work lies for the specs named
  above, so those profiles already implement and review specs with no
  `design/`; their criteria that refer to a design apply to nothing there.
- **The vocabulary of the `Domain:` line** (which words a spec may write
  there, `automation` and `ci` among them) and any new reader of the line.
- **Spec review criteria 1 to 10**, which keep their text and numbers.
- **The security review's criteria and instructions**, the sensitive-path
  list, the scope gate and everything else that decides that a sensitive
  diff gets the security review, that both reviews must approve, and that a
  sensitive path must be listed in the spec.
- **A mechanical check of the reason.** Whether a spec needs a design
  decision is a judgement; the parser checks only that a reason is written.

## 3. Acceptance criteria

Definitions. A *UI domain* is `web-ui` or `widget`. A spec *needs no design
decision* when, once it is built, everything a person sees (every page,
state and viewport of the web app or the console, every frame a widget or a
scene draws) is either as it was before, or as a `design/` directory already
on `main` shows it. *The declaration* is the line `Screens: none` in a
spec's UI design section. *The reason* is the text of that section other
than the `Screens:` line: it says why the spec needs no design decision and,
where the spec changes something a person sees, names the `design/` on
`main` that already shows the result. *The Screens value* is what
`parseSpec` reads today: the text after `Screens:` on the first line of the
UI design section that starts with `Screens:`, split at commas, each name
trimmed, empty names dropped. A name *is none* when, after one trailing full
stop is removed, it equals `none` without regard to case (so `none`, `None`
and `none.` are all none).

- AC-1. **The parser reads the declaration.** `ParsedSpec` gains the field
  `uiNoScreens: boolean`. Given a spec text whose Screens value is exactly
  one name and that name is none, when `parseSpec` reads it, then
  `uiNoScreens` is `true` and `uiScreens` is `[]`. Given any other text,
  then `uiNoScreens` is `false` and `uiScreens` is what it is today. Given a
  UI-domain spec with every other required part present, the declaration,
  and at least one non-blank line in the UI design section besides the
  `Screens:` line, then `missing` is `[]`.
- AC-2. **What the parser refuses.** Given a UI-domain spec, when `parseSpec`
  reads it, then:
  - with the declaration and no non-blank line in the UI design section
    besides the `Screens:` line, `missing` contains
    `UI design reason for Screens: none`;
  - with a Screens value of two or more names of which at least one is none
    (for example `Screens: none, editor-empty`), `uiNoScreens` is `false` and
    `missing` contains `UI design Screens: none beside screen names`;
  - with no UI design section, `missing` contains `UI design section`, and
    with a section that has no Screens value, `UI design Screens: list`, both
    as today.

  Given a spec in any other domain that has a UI design section, whatever
  its `Screens:` line says, then `missing` contains
  `UI design section present for a non-UI domain`, as today.
- AC-3. **The gate passes a spec that declares no screens.** Given a parsed
  UI-domain spec whose `uiNoScreens` is `true`, when `uiDesignGate` runs with
  any list of design files, the empty list included, then it returns
  `{ ok: true }`: it asks for no story, no token prototype and no PNG. Given
  a parsed spec whose `uiNoScreens` is `false`, then the gate returns what it
  returns today for the same input.
- AC-4. **Such a spec's chain has no design stage.** Given an issue that
  passes the authority and validated gates and whose spec on `main` is a
  UI-domain spec with the declaration and its reason, listed by its parent,
  with no `design/` directory, when `selectEligible` runs, then the issue is
  eligible with the decision `eligible`, and neither `designProblems` nor
  `specProblems` holds it, so its chain starts at the plan stage. The check
  after a spec PR merges (`specGateOnMain` in the driver) calls the same
  `specPresentGate` and `uiDesignGate` on the same parse and is not changed:
  for such a spec it reports no failing gate, so the merge is not followed by
  a design run.
- AC-5. **`specs/README.md` states it.** Given `specs/README.md`, when it is
  read, then:
  - its first paragraph says a spec has design artifacts beside it in
    `design/` when the domain is `web-ui` or `widget` and the spec names
    screens;
  - after the sentence "A missing design starts the design stage rather than
    parking the issue." it says, in substance: a `web-ui` or `widget` spec
    that needs no design decision (everything a person sees once it is built
    is as it was, or as a `design/` already on `main` shows it) writes
    `Screens: none` on that line and the reason below it, naming that
    `design/` where one applies; such a spec needs no `design/` and gets no
    design stage; and the `Domain:` line says where the work lies, never
    another domain because the spec has no screen to name.

  The text contains the phrases "`Screens: none`" and "needs no design
  decision".
- AC-6. **The spec stage is told.** Given `agents/stages/spec.md`, when it
  is read, then the paragraph headed `**The spec's field set.**` keeps its
  text and ends with text saying, in substance:
  - the `Domain:` line says where the work lies, as the plan stage's `domain`
    does (`web-ui` for `web/`, `widget` for `widgets/` and `sdk/`), also when
    the spec changes no screen; a non-UI domain is never written because the
    spec has no screen to name;
  - a `web-ui` or `widget` spec that needs no design decision (the
    definition above, in words) has a UI design section holding the line
    `Screens: none` and, below it, the reason, which names the `design/` on
    `main` that already shows the result where the spec changes something a
    person sees; the section then needs no flow, artifact list or component
    mapping, and the spec gets no `design/` and no design stage;
  - a spec with any acceptance criterion that needs a design decision names
    its screens and gets the design stage.

  The text contains the phrases "`Screens: none`" and "needs no design
  decision", and names no placeholder `{{...}}`, so `renderPrompt` renders
  the prompt as before.
- AC-7. **The spec review checks the reason.** Given
  `agents/profiles/spec/review-criteria.md`, when it is read, then criteria 1
  to 10 are unchanged in text and number, and a criterion 11 says:
  - a `web-ui` or `widget` spec whose UI design section says `Screens: none`
    gives its reason there, and the spec needs no design decision:
    everything a person sees once it is built (a page, state or viewport of
    the web app or the console, a frame a widget or a scene draws) is as it
    was, or as a `design/` already on `main`, named in the reason, shows it;
  - an acceptance criterion that needs a design decision in such a spec is a
    finding, since a spec that needs one names its screens and gets the
    design stage;
  - a `Domain:` line that avoids `web-ui` or `widget` for work in `web/`,
    `widgets/` or `sdk/` because the spec has no screen to name is a finding:
    such a spec says `Screens: none`.

  The criterion contains the phrases "`Screens: none`" and "needs no design
  decision".
- AC-8. **A test pins the wording.** Given
  `tools/scheduler/test/stages.test.ts`, when it runs, then a test in the
  `describe` block that holds the spec 264 AC-5 test asserts that, with runs
  of whitespace collapsed to one space, `agents/stages/spec.md`, the review
  criteria and `specs/README.md` each contain "`Screens: none`" and "needs no
  design decision", and that the review criteria contain a line starting
  `11. `. Removing either phrase from any of the three files fails it.

**The marks.** This spec's PR writes two marks, both plain, since specs 001
and 029 are built:

- on spec 001 section 10, as a block quote under its heading: the UI design
  section of a `web-ui` or `widget` spec that needs no design decision holds
  `Screens: none` and its reason instead of the artifacts of item 7 (AC-1);
- on spec 029 AC-7: the gate passes a UI-domain spec whose UI design section
  says `Screens: none`, asking for no story, token prototype or PNG (AC-3).

## 4. Interfaces and files

- `tools/scheduler/src/spec/parse.ts`: the `uiNoScreens` field of
  `ParsedSpec` and the `missing` entries of AC-1 and AC-2. No other export
  changes.
- `tools/scheduler/src/gates/ui-design.ts`: the pass of AC-3.
- `tools/scheduler/test/spec.test.ts`: the tests of AC-1 and AC-2.
- `tools/scheduler/test/gates.test.ts`: the test of AC-3, in the
  `uiDesignGate` block.
- `tools/scheduler/test/shortlist.test.ts`: the test of AC-4, in the
  `selectEligible: UI design` block.
- `tools/scheduler/test/fixtures/specs/`: a fixture spec for the tests
  above, if they do not build their text from the web-ui fixture already
  there.
- `agents/stages/spec.md`: the text of AC-6.
- `agents/profiles/spec/review-criteria.md`: criterion 11 of AC-7.
- `specs/README.md`: the text of AC-5.
- `tools/scheduler/test/stages.test.ts`: the test of AC-8.

The bullets above hold the only backticked paths in this section. All but
specs/README.md lie under the sensitive directories tools/scheduler/ and
agents/ (agents/sensitive-paths.txt), so the security review runs on the
implementation PR. For that review: this spec changes one gate of spec 001
as amended by spec 029, the UI design gate, and states the change here
(AC-3), as security criterion 5 asks of a merged spec. It changes nothing
that enforces security criteria 6 to 9: not the sensitive-path list, the
security criteria or instructions, the scope gate, the spec-scope gate, or
what selects the security review and requires both reviews. It changes
neither the charter nor a protected maintainer decision; section 1 says why
the charter's rule on UI design is kept.

The `Screens:` line has one more reader, outside the scheduler: the design
stage's renderer, which is not changed (section 2).
The driver's check of a design result reads `uiScreens`, which is `[]` for
a spec that declares no screens, and is not changed either.

## 5. Verification

- `pnpm test:affected` from the repository root passes, running the tests
  of AC-1 to AC-4 and AC-8 and the scheduler package's typecheck and lint
  (the diff touches `tools/` and `agents/` beside `specs/README.md`, so by
  `AGENTS.md` it is not documentation only).
- `git diff --name-only origin/main` on the implementation branch lists
  only files that section 4 names or that lie under the fixture directory
  it names.
- Every spec on `main` parses as before: a check, run once by the
  implementer and reported in the PR body, that for every
  `specs/NNN-<slug>/spec.md` on `main` `parseSpec` gives `uiNoScreens`
  `false` and the same `missing` and `uiScreens` as on `main` before the
  change (no spec on `main` names a screen `none`).
- Check of AC-8, once, by the implementer, reported in the PR body: with
  "needs no design decision" temporarily removed from
  `agents/profiles/spec/review-criteria.md`, the AC-8 test fails; the change
  is reverted before commit.

## 6. Open decisions

None.
