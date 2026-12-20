# 305. The plan run is handed section 4's paths as the scope gate reads them

Status: written 2026-12-19 for issue #1192, part 2 of the strong-tier spend
per merged issue design. A spec derived from its parent needs no maintainer
approval (delivery-system design section 11). It amends no criterion of an
earlier spec and writes no mark: the plan stage's input gains two fields and
its prompt gains text, and everything earlier specs ask of the plan stays as
it is. This is not a correction: no landed criterion asks for the new input.
Class: tooling. Domain: automation.
Parent: docs/designs/strong-tier-spend-per-merged-issue.md
Derives from: [strong-tier spend per merged issue](../../docs/designs/strong-tier-spend-per-merged-issue.md)
section 2 (plan runs for small fixes) and section 4 part 2;
[delivery-system design](../../docs/delivery-system-design.md) section 8
(token spend is bounded by the maintainer's subscriptions);
[001-scheduler-core](../001-scheduler-core/spec.md) section 6 (the plan is a
fresh strong-tier session);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (the
model a strong-tier stage runs on is the maintainer's decision);
[196-spec-names-sensitive-paths-in-section-4](../196-spec-names-sensitive-paths-in-section-4/spec.md)
and [200-correction-track-one-pr](../200-correction-track-one-pr/spec.md)
(the sensitive-path statement and the correction track the plan keeps).

## 1. Goal

A plan run opens the files its tasks will change, and not the rules about
them. The driver hands it what it otherwise looks up: the paths the spec's
interfaces and files section lists, as the scope gate reads them, and the
list of sensitive paths. The prompt says that the spec's text is whole, and
what the plan's `domain` does not depend on.

[reading.md](reading.md) lists what seven Fable plan runs read and which of
it their tasks used. Three kinds of reading served no task: the scope gate's
rules (all seven runs opened the list of sensitive paths, and the plan of
#538 read the gate, the spec parser and spec 200 as well), what follows from
the domain (profiles, the design gate, the test selection), and the spec's
own file, which the prompt already held. In three runs this was 30 to 45% of
everything read.

**No test for "small"** *(agent's call)*. The issue asks for a definition of
a small spec that the driver can read from `main`, or for a showing that the
change is right for every spec. It is right for every spec. The handed list
costs one line for each path, so its cost follows the spec's size by itself:
about 250 characters for the three paths of spec 270, and about 2,400
characters (under $0.02 on Fable) for the 37 of spec 114. The reading it
replaces was largest on that 37-path spec, and the share of wasted reading
did not follow the number of listed paths (reading.md, point 3). A threshold
would have withheld the list from the run that needed it most.

**What this does to the cost.** The listing estimates that the three costly
runs fall from $1.27-$1.69 to about $0.80-$1.00, and the mean of the seven
from $1.02 to about $0.76. It does not show the issue's measure reached: the
median moves from $0.78 to about $0.75, because the median run already read
little it did not need. Section 5 says how the measure is read and what a
miss means. No figure is adjusted to make the measure pass.

## 2. Out of scope

- The plan's model, fallback, tier, effort and bounds (ADR 0003, design
  section 3). The plan stays a fresh session, and no stage is removed or
  merged into another.
- The plan result's schema, every check the driver makes of a plan result,
  the `spec_gap` and `spec_first` results, the correction track's rule and
  the sensitive-path paragraph of the plan's prompt. The `waiting` result of
  the planned child `plan-waiting-result`
  (`docs/designs/plan-waits-for-predecessor-issues.md`) is not named in any
  criterion or test of this spec.
- The length of a task's description. The implement stage works from it, and
  the listing gives no ground for shortening it.
- The other stages' inputs and prompts, the harness's own context, and the
  shared paragraphs of the plan's prompt (escalation, requests, reach of the
  App's token, mentions, follow-up, findings).
- The scope gate, the spec parser and `agents/sensitive-paths.txt`. The new
  input reads them and changes none of them.
- The cost of resuming a run that a usage limit cut (spec 289), the review
  (spec 288) and the rescue: the siblings' parts.

## 3. Acceptance criteria

AC-1. **The listed paths.** Given a plan run whose issue has a spec, when the
driver builds the run's input, then the input's `listed_paths` is a text with
one line for each distinct entry of the `listedPaths` that `parseSpec`
returns for the spec text the run is handed (the same function and the same
text the scope gate uses), in the order of first appearance and with nothing
added or left out: a token in a sentence, a bare name such as `host.json`
and a glob are listed as the gate lists them. Each line is `` - `<entry>` ``
followed by a space and one of four notes, from an `lstat` of the entry
under the issue's worktree:

- `(file, <n> bytes)` for a regular file, `<n>` its size;
- `(directory)` for a directory;
- `(not a file or directory)` for anything else that exists;
- `(not in the worktree)` when the lookup fails for any reason, and, without
  a lookup, for an entry with a `..` segment.

Building the text never fails, postpones or delays the run.

AC-2. **The sensitive globs.** Given a plan run, when the driver builds its
input, then the input's `sensitive_globs` is a text with one line
`` - `<glob>` `` for each entry `readSensitiveGlobs` returns, in the file's
order. It is the same list the driver passes to the scope gate.

AC-3. **Nothing to list.** Given a plan run whose spec text is empty or
whose interfaces and files section backticks no path, when the input is
built, then `listed_paths` is absent. Given an input without `listed_paths`
or without `sensitive_globs`, when a prompt is rendered, then each
placeholder renders `(none)`.

AC-4. Amended by [307-spec-run-is-handed-what-the-issue-cites](../307-spec-run-is-handed-what-the-issue-cites/spec.md) AC-2: a run of the `spec` stage carries `sensitive_globs` too, and its prompt holds the placeholder. **Only the plan.** Given a run of any stage other than `plan`, when
its input is built, then it carries neither field, and its rendered prompt
is what it was before this spec. The stage-input schema accepts both fields
as optional strings and refuses any other type.

AC-5. **The prompt shows both and says what they are for.** Given
`agents/stages/plan.md`, then directly after the paragraph that begins "A
`files` entry satisfies the plan's file scope only" it holds
`{{listed_paths}}` and `{{sensitive_globs}}`, each under a line that says
what it is, and text that says, in these or closer words:

- the first list is the spec's interfaces and files section as the scope
  gate reads it, and the second is the whole list of sensitive paths; in a
  glob, `dir/` matches everything under `dir`, `*` matches within a segment
  and `**` across segments;
- a file is covered when it is on the first list or under a directory on it
  that ends in `/`; a file that matches a glob and is not covered is the
  `spec_gap` the paragraph above describes;
- these two lists are all the plan needs for that judgement, so it does not
  open `agents/sensitive-paths.txt`, the scheduler's scope gate or spec
  parser, or another spec, to learn how the section is read.

AC-6. **The spec is not opened again.** Given `agents/stages/plan.md`, then
it says that the text under `Spec:` is the whole spec file as it is on
`main`, and that the plan does not open that file.

AC-7. **Start from the listed files.** Given `agents/stages/plan.md`, then
it says to begin with the listed files the tasks will change, opening them
together in the first turn; then to search for what the change can break
(callers, and tests that assert what a criterion changes); that the byte
counts say what opening a file whole costs; and that in a large file the
plan searches for the names the criteria use and reads those ranges.

AC-8. **The domain is settled by the rule.** Given
`agents/stages/plan.md`, then beside the rule for `domain` it says that the
rule and the files the tasks list settle the domain; that a profile's
content, whether the design stage runs (which the driver reads from the
spec's UI design section) and which checks a diff runs do not depend on
anything the plan can find; and that the plan therefore opens nothing under
`agents/profiles/`, `tools/scheduler/` or `tools/test-affected/` for the
domain's sake.

AC-9. **None of this limits the plan's judgement.** Given
`agents/stages/plan.md`, then the new text also says that a file the spec's
work changes, or that a criterion names, is read wherever it lies, the
scheduler's own sources and the stage prompts included; and that a spec
which cannot be built as written is still a `spec_gap`.

AC-10. **What stays.** Given the build of this spec, then in
`agents/stages/plan.md` the front matter and every paragraph that exists
today are unchanged, apart from the insertions of AC-5 to AC-9;
`schemas/scheduler/plan-result.json` and the driver's handling of a plan
result are unchanged; and every test that reads the plan's prompt today
passes without a change to its assertions.

## 4. Interfaces and files

- `agents/stages/plan.md`: the insertions of AC-5 to AC-9. The test of spec
  049 AC-1 takes the first sentence of the prompt that holds a backticked
  slash, so the new text goes after the paragraph AC-5 names, or holds no
  such token before it.
- `tools/scheduler/src/stages/prompt.ts`: the stage input type gains the two
  optional fields, and the prompt renders them, `(none)` when absent (AC-3).
- `tools/scheduler/src/chain/driver.ts`: for the plan stage only, the two
  texts are built and set on the input, from the spec text and the globs the
  step already holds (AC-1, AC-2, AC-4).
- `tools/scheduler/src/`: a new module for building the two texts, if the
  implementation keeps that out of the driver.
- `schemas/scheduler/stage-input.json`: the two optional string properties
  (AC-4).
- `tools/scheduler/test/stages.test.ts`: assertions on the plan's prompt for
  AC-5 to AC-9, and on the rendering of the two placeholders (AC-3). Its
  existing assertions on the plan's prompt (specs 049, 063, 077, 196 and
  264) stay as they are and pass (AC-10).
- `tools/scheduler/test/schema.test.ts`: the two properties (AC-4).
- `tools/scheduler/test/`: tests of AC-1 to AC-4 beside the driver's
  existing tests, with any fixture or helper they need, and any existing
  test that compares a whole plan input or a whole rendered plan prompt and
  so has to take the new fields.
- docs/designs/strong-tier-spend-per-merged-issue.md: this spec under its
  Children section, written by this spec's own PR. The implementation does
  not change it.

The scheduler under tools/scheduler/ and the stage prompts under agents/ are
sensitive paths, so the implementation PR gets the security review (spec 006
AC-9). The change gives the plan a copy of what the scope gate reads and
weakens no gate, bound or label rule: the gate still reads the spec from
`main` and the list from its file, and never the plan's input. The list of
sensitive paths at agents/sensitive-paths.txt, the scope gate, the spec
parser, the plan-result schema and AGENTS.md are not changed. This spec
plans no change to the charter, to a protected maintainer decision, to the
security review criteria or instructions, or to what decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec.

No earlier criterion is amended. The searches for tests that pin the changed
files found assertions on the plan's prompt only in the stages test, none of
which the insertions make false, and the tests of the prompt rendering and
of the stage-input schema, which gain cases.

## 5. Verification

- Unit tests, for AC-1 and AC-3: a spec text whose section 4 holds a file
  that exists, a directory, a file that does not exist, a repeated path, a
  token inside a sentence, a bare file name, a glob and a `../` path gives
  exactly the lines AC-1 describes, in order, and its entries equal
  `parseSpec(text).listedPaths` without repeats. A spec text with no
  backticked path in the section, and an empty one, give no field.
- A driver test, for AC-1, AC-2 and AC-4: the input written for a plan run
  holds both texts, with the globs of the test's agents directory; the
  inputs of an implement run and a review run in the same chain hold
  neither.
- Schema and rendering tests, for AC-3 and AC-4.
- Prompt tests, for AC-5 to AC-9: the plan's prompt holds both
  placeholders after the paragraph AC-5 names and holds a sentence for each
  bullet of AC-5 and for AC-6 to AC-9; the test names the phrases it pins.
  For AC-10: the existing tests of the plan's prompt pass with their
  assertions unchanged, and the review reads from the diff that the prompt
  loses no line.
- `pnpm test` passes.

**The measure, after the build.** It is the issue's: over Fable plan runs
that end `ok` for issues whose implement run cost under $0.50, the median
`cost_usd` is under $0.70. It is read from the `run.ended` events once ten
such issues have merged after the build, beside two further figures from the
same events: the mean, and the share of plan runs that open
`agents/sensitive-paths.txt`, a profile file or the issue's own spec (from
each run's `events.jsonl`), which this spec should bring from seven in seven
to near none. The second half of the measure is the share of those issues
with a scope-gate failure of an implement or fix run, or a second plan run
after an implement run; it is compared with the same share over the issues
planned in the fourteen days before the build merged, and must not be
higher.

The build is done when the criteria pass. The listing expects a mean near
$0.76 and a median near $0.75, so a median between $0.70 and $0.78 with the
third figure near none means the change did what it can, and what is left is
the first turn and the output of a lean run (reading.md, last section). That
is then a finding for the parent design, whose section 3 names the stage's
effort and model as the maintainer's question. It is not a reason to cut the
plan's reading further.

## 6. Open decisions

None.
