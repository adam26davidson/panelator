# 307. The spec run is handed the paths its issue cites and the sensitive globs

Status: written 2026-12-19 from the delivery-system design for issue #1310;
specs derived from that design need no maintainer approval (design section
11). It amends [305-plan-of-a-small-spec-reads-only-its-files](../305-plan-of-a-small-spec-reads-only-its-files/spec.md)
AC-4 (built, issue #1192 closed) and marks it: a spec run now carries
`sensitive_globs` too. Not a correction of a landed spec (spec 200): no
landed criterion asks for the spec run's new input, and spec 305 AC-4 asks
the opposite of AC-2 below.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's subscriptions);
[strong-tier spend per merged issue](../../docs/designs/strong-tier-spend-per-merged-issue.md)
section 3 (spec runs were left unmeasured there; this spec measures them);
[001-scheduler-core](../001-scheduler-core/spec.md) section 6 (the spec
stage is a fresh strong-tier session);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (the
model a strong-tier stage runs on is the maintainer's decision);
[ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the number a spec run is given is reserved).

## 1. Goal

A spec run for a finding opens the files the finding is about, and not the
repository's rules about specs. The driver hands it two lists it otherwise
looks up: the paths and specs its issue cites, with their sizes, and the
sensitive globs. The prompt says that the reserved number is settled, that
the form of a spec is whole in the prompt, and how to add the parent's
Children line without printing that section.

[reading.md](reading.md) lists what the sixteen Fable spec runs of
2026-12-18 read and what their specs used. In short:

- Every run looked up the same rules. All sixteen opened the list of
  sensitive paths, fifteen opened `specs/README.md`, all sixteen listed
  `specs/`, `docs/decisions/` or `docs/designs/` (one to four times), seven
  opened the scope gate's or the spec parser's source, and fifteen searched
  the parent's Children section, which is 94 KB in the delivery-system
  design. The commands that did this returned 13,000 to 77,000 characters a
  run (median 34,000, an upper bound, since one command often mixes a rule
  with a subject file), about a third of everything read.
- What the specs used was mostly the subject: the files the fix changes and
  their tests, the criteria of the two to six specs each one amends, and the
  last lines of the parent's Children. In the five runs the issue names, 62%
  to 91% of the characters of the subject files opened are in files the
  written spec names (reading.md section 3).

**What this does to the cost.** Reading is the smaller part. Of the median
run's $3.46, about $1.32 is output, up to $0.53 is that output written back
to the cache, $0.33 is the first turn (the harness's context and the 37 KB
prompt), about $0.79 is tool results written to the cache, and about $0.39
is cache reads over 17 to 34 turns. reading.md estimates that this spec
saves $0.4 to $0.7 a run, three to five turns included, and brings the
median to about $2.8 to $3.1. It does not show the issue's measure (under
$2) reached. Section 5 says how the measure is read and what a miss means.
No figure is adjusted to make the measure pass.

**No test for "small"** *(agent's call)*. The two lists cost one line a
path, so their cost follows the issue's size, as spec 305 found for the
plan. Every spec run gets them, in every mode.

**The correction track.** None of the fifteen issues met spec 200 AC-2's
definition. The specs of fourteen amend a landed criterion and carry the
mark (specs 286 to 288, 291 to 300 and 302 wrote 28 marks), which is
"changes what any acceptance criterion asks". The fifteenth, #638, changes
`tools/README.md` and adds a test that no landed criterion asks for, which
is "adds behaviour that no landed spec's criteria describe". So no issue
went on the spec track that the rule would have sent to the correction
track: the period's findings were all of the kind "`main` does what its
spec asks, and should do something else". The rule is spec 200's and is not
changed here.

## 2. Out of scope

- The spec stage's model, fallback, tier, effort and bounds (ADR 0003, the
  strong-tier design's section 3). The stage stays a fresh session.
- The spec's sections and acceptance criteria, the length of a spec, the
  spec review and the security review of every spec PR, the scope gates, and
  spec 275's search for the tests that pin a change. The prompt's paragraph
  on that search is unchanged.
- The correction track's rule (spec 200).
- The spec result's schema and every check the driver makes of a spec result.
- The plan's input and prompt (spec 305), the other stages' inputs and
  prompts, the harness's own context, and the paragraphs of the spec prompt
  that exist today.
- A prompt rendered by mode, so that a `write` run does not carry the text of
  the other modes. It would cut the first turn by a few thousand tokens,
  about $0.10 a run, and every test that reads the prompt whole would change.
- The scope gate, the spec parser and agents/sensitive-paths.txt. The new
  input reads the list and changes nothing.

## 3. Acceptance criteria

AC-1. **The cited paths.** Given a run of the `spec` stage, when the driver
builds its input, then the input's `cited_paths` is a text with one line for
each distinct path that the issue's title and body cite and that exists in
the issue's worktree, in the order of first citation, and at most 40 lines.
A citation is one of two things *(agent's call)*:

- a path token: a longest run of letters, digits and the characters
  `_ @ . / -`, with trailing `.` characters removed, that holds a `/` or
  ends in `.` and one to five letters or digits; that does not begin with
  `/` and has no `..` segment; and that an `lstat` under the worktree finds
  as a regular file or a directory. So `tools/README.md:68` cites
  `tools/README.md`, `firmware/**` cites `firmware/`, and a word such as
  `bricked/absent` or a URL cites nothing;
- a spec number: a three-digit number that follows the word `spec` or
  `specs` (any case), directly or as a later member of a list joined by
  commas and `and` (`specs 051, 107, 112 and 115`), for which exactly one
  directory `specs/<number>-<slug>/` exists in the worktree and holds a
  `spec.md`. It cites `specs/<number>-<slug>/spec.md`.

Each line is `` - `<path>` `` followed by a space and `(file, <n> bytes)`
or `(directory)`. Where a path token was followed directly by `:<digits>`
or `:<digits>-<digits>`, the file's note ends with the cited lines, in the
order cited and without repeats: `(file, 4120 bytes, cited at 68, 73-95)`.
A path cited both ways is one line. Building the text never fails, postpones
or delays the run: a lookup that fails for any reason leaves the path out.

AC-2. **The sensitive globs.** Given a run of the `spec` stage, when the
driver builds its input, then the input's `sensitive_globs` is the text spec
305 AC-2 defines, from the same `readSensitiveGlobs`. This amends spec 305
AC-4, which gave the field to the plan alone.

AC-3. **Nothing to list.** Given a spec run whose issue cites no path that
exists, when the input is built, then `cited_paths` is absent. Given an
input without `cited_paths`, when a prompt is rendered, then
`{{cited_paths}}` renders `(none)`.

AC-4. **Only the spec stage.** Given a run of any stage other than `spec`,
when its input is built, then it carries no `cited_paths`, and its rendered
prompt is what it was before this spec. A run of a stage other than `plan`
and `spec` carries no `sensitive_globs`, and only the plan carries
`listed_paths`. The stage-input schema accepts `cited_paths` as an optional
string and refuses any other type.

AC-5. **The prompt shows both and says what they are.** Given
`agents/stages/spec.md`, then directly before the paragraph that begins
"**What to do in each mode.**" it holds `{{cited_paths}}` and
`{{sensitive_globs}}`, each once and each under a line that says what it
is, and text that says, in these or closer words:

- the first list is every file, directory and spec the issue's title and
  body name that exists in the worktree, found mechanically: it can hold a
  path that does not matter and miss one the issue words differently;
- the second is the whole list of sensitive paths; in a glob, `dir/`
  matches everything under `dir`, `*` matches within a segment and `**`
  across segments;
- with the paragraph "Sensitive paths in section 4" that list is all the
  spec needs to name the sensitive files in its interfaces and files
  section, so the run does not open `agents/sensitive-paths.txt` or the
  scheduler's scope gate or spec parser to learn how the section is read.

AC-6. **Start from the cited files.** Given `agents/stages/spec.md`, then
the new text says to begin with the cited files the fix concerns, opening
them together in the first turn; that the byte counts say what opening a
file whole costs; that in a large file, such as a spec the issue names for
one criterion, the run searches for the criterion or the name and reads that
range; and that the searches for the tests that pin the change follow, as
the paragraph on them asks.

AC-7. **The number is settled.** Given `agents/stages/spec.md`, then the new
text says that the spec number and the ADR number the prompt gives are
reserved for this run and free on `main` and in open pull requests (ADR
0011), so the run lists neither `specs/` nor `docs/decisions/` nor the open
pull requests to check them; and that the directory of a spec the first
list does not hold is found by its number, as `ls -d specs/NNN-*`, not by
listing `specs/`.

AC-8. **The form is in the prompt.** Given `agents/stages/spec.md`, then the
new text says that the prompt's paragraphs on the field set, the marks, the
sensitive paths, the correction track and a design's breakdown, with the
profile text, hold everything about a spec's form; that the run therefore
opens neither `specs/README.md`, nor the specs that define the form (001
section 10, 039, 196 and 200), nor another spec as a model of the form; and
that another spec is opened for what it asks. It says that this takes precedence
over the profile text's pointer to `specs/README.md` and spec 001 section 10.
So that this is true, the new text also holds the three rules of
`specs/README.md` the prompt lacks today:

- a bug, debt, dependency or tooling spec may name a top design as its parent
  directly;
- a spec that would contradict its parent is a change to the parent first;
- the UI design section of a `web-ui` or `widget` spec that needs a design
  decision holds the line `Screens: <name>, <name>`, naming each screen, and
  the flow diagram, the artifact for each screen and state (a catalogue story
  or a token prototype in `design/`, which the design stage renders), the
  component mapping and the interaction notes.

AC-9. **The parent's Children line.** Given `agents/stages/spec.md`, then
the new text says that the run adds its bullet to the parent's `## Children`
without printing the section, which is long in the top designs: it finds the
heading's line with a search, reads only the section's last bullets (or, for
a planned child, the lines of its own planned bullet), and writes the bullet
in their form.

AC-10. **None of this limits the run's judgement.** Given
`agents/stages/spec.md`, then the new text also says that a file the spec's
change touches, or that a criterion names, is read wherever it lies,
`specs/README.md`, the list of sensitive paths, the scheduler's sources and
the stage prompts included; and that nothing here changes the search for the
tests that pin a change, what may be returned as a question, or the
correction track.

AC-11. **What stays.** Given the build of this spec, then in
`agents/stages/spec.md` the front matter and every paragraph that exists
today are unchanged, apart from the insertion of AC-5 to AC-10;
`agents/stages/plan.md`, the spec-result schema and the driver's handling
of a spec result are unchanged; and every test that reads the spec's prompt
today passes without a change to its assertions, except the one section 4
names.

## 4. Interfaces and files

- `agents/stages/spec.md`: the insertion of AC-5 to AC-10, as one block
  before the paragraph AC-5 names. No test places it otherwise: the tests of
  spec 049 AC-1 and AC-4, which look for a sentence that holds a backticked
  slash, read the plan's prompt (AC-1) and the plan's, implement's and fix's
  prompts (AC-4), and never this one.
- `tools/scheduler/src/stages/prompt.ts`: the stage input type gains the
  optional `cited_paths`, and the prompt renders it, `(none)` when absent
  (AC-3).
- `tools/scheduler/src/stages/plan-input.ts`: the function that builds the
  cited-paths text (AC-1), beside the two of spec 305, or
  `tools/scheduler/src/stages/` for a new module if the implementation
  keeps it apart.
- `tools/scheduler/src/chain/driver.ts`: for the spec stage, both texts are
  built and set on the input (AC-1, AC-2, AC-4).
- `schemas/scheduler/stage-input.json`: the optional string property
  `cited_paths` (AC-4).
- `tools/scheduler/test/stages.test.ts`: its assertion that no prompt but
  the plan's holds `{{listed_paths}}` or `{{sensitive_globs}}` (spec 305
  AC-4) becomes: only the plan's holds `{{listed_paths}}`, only the plan's
  and the spec's hold `{{sensitive_globs}}`, and only the spec's holds
  `{{cited_paths}}` (AC-2, AC-4). It gains assertions on the spec's prompt
  for AC-5 to AC-10 and on the rendering of `{{cited_paths}}` (AC-3). Its
  other assertions on the spec's prompt stay as they are and pass (AC-11).
- `tools/scheduler/test/schema.test.ts`: the new property (AC-4).
- `tools/scheduler/test/plan-input.test.ts`: cases for the cited-paths text
  (AC-1, AC-3).
- `tools/scheduler/test/driver-plan-input.test.ts`: the input of a spec run
  holds both texts and no `listed_paths`; its existing case (the plan both,
  the implement and review runs neither) stays true (AC-2, AC-4).
- `tools/scheduler/test/`: any further test, fixture or helper of AC-1 to
  AC-4, and any existing test that compares a whole spec input or a whole
  rendered spec prompt and so has to take the new field.
- docs/delivery-system-design.md, this spec under its Children section, and
  the mark on spec 305 AC-4: written by this spec's own PR. The
  implementation changes neither.

The scheduler under tools/scheduler/ and the stage prompts under agents/ are
sensitive paths, so the implementation PR gets the security review (spec 006
AC-9). The change gives the spec run a copy of the list the scope gate reads
and a list of paths from its own issue; it weakens no gate, bound or label
rule: the gates still read the spec from `main` and the list from its file,
and never a stage's input. The issue's text is already in the prompt, so the
cited paths add no text from outside that the run does not hold; the paths
are looked up as follows: to find the directory of a cited spec number the names in the specs
directory are listed; each cited path is looked up with `lstat`, and the real
path of its parent directory is resolved so that a path reached through a
symlink that leaves the worktree is left out; no file is opened, and a token that begins
with a slash or holds a dot-dot segment is never looked up. The list of sensitive
paths at agents/sensitive-paths.txt, the scope gate, the spec parser, the
spec-result schema, the plan's prompt and AGENTS.md are not changed. This
spec plans no change to the charter, to a protected maintainer decision, to
the security review criteria or instructions, or to what decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec.

The searches for the tests that pin the change (for `spec 305` and its AC-4
in the test files, for `sensitive_globs` and `listed_paths`, and for the
tests that read `agents/stages/spec.md`,
`tools/scheduler/src/stages/prompt.ts` and the stage-input schema) found one assertion the change makes false, in the stages test as
named above, and the four test files that gain cases.

## 5. Verification

- Unit tests, for AC-1 and AC-3: an issue title and body that hold a file
  that exists, the same file with `:68` and `:73-95`, a directory written
  with `/**`, a path that does not exist, a path with `../`, a path that
  begins with `/`, a URL, a word with a slash, a root file name such as
  `AGENTS.md`, `spec 070 AC-3`, `specs 051, 107 and 115`, a spec number with
  no directory and a repeated path give exactly the lines AC-1 describes, in
  order. A text that cites nothing gives no field. Fifty cited files give
  forty lines.
- A driver test, for AC-1, AC-2 and AC-4: the input written for a spec run
  holds both texts, with the globs of the test's agents directory, and no
  `listed_paths`; the inputs of the plan, implement and review runs hold no
  `cited_paths`.
- Schema and rendering tests, for AC-3 and AC-4.
- Prompt tests, for AC-5 to AC-10: the spec's prompt holds both
  placeholders once, before the paragraph AC-5 names, and a sentence for
  each bullet of AC-5 and for AC-6 to AC-10; the test names the phrases it
  pins. For AC-11: the existing tests of the spec's prompt pass with their
  assertions unchanged, and the review reads from the diff that the prompt
  loses no line.
- `pnpm test` passes.

**The measure, after the build.** It is the issue's: over Fable spec runs
that end `ok` for issues whose implement run cost under $0.50, the median
`cost_usd` is under $2. It is read from the `run.ended` events once ten such
issues have merged after the build, beside three further figures: the mean;
the share of spec runs that open `agents/sensitive-paths.txt` or
`specs/README.md`, or list `specs/` (from each run's `events.jsonl`), which
this spec should bring from sixteen in sixteen to near none; and the share
of spec PRs whose first review returns `changes_requested`, which was 4 of
16 on 2026-12-18 and must not be higher. The median characters of tool
results a run (about 112,000 on 2026-12-18) is read with them, since the
subject reading is the part this spec does not target.

The build is done when the criteria pass. reading.md expects a median of
about $2.8 to $3.1, so a median in that range or below it, with the second
figure near none, means the lookups' saving was made. A median still over $2
is then a finding for the strong-tier design, with three parts named: the
output and writing it back (about $1.85; reasoning at `effort: high` is about
70% of the output tokens), the first turn ($0.33), and the subject reading
(about $0.6, taken again from the runs' events). The design's section 3 names
the stage's effort and model as the maintainer's question. The subject
reading is for that finding to weigh; this spec does not cut it, and a miss is
no reason to cut the spec's sections or its search for tests.

## 6. Open decisions

None.
