# 414. A retried reflection apply keeps the plan issue's `Places passed on` line

Status: written 2026-12-24 for issue #1089. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units of one landed spec,
[240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md):
AC-3 (by AC-1) and AC-6 (by AC-2). Spec 240 is built (issue #1041 is closed,
and `rankItems` is on `main`), so the marks are plain and this spec's build
carries out the amendments.
Not a correction of a landed spec (spec 200): spec 240 AC-6 does not say
whether a release made by an earlier attempt counts, so the fix changes what
that criterion asks, and a list of releases in the plan file is behaviour
that no landed criterion describes.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the reflections produce plans whose items are issues, and the
plan issue is the record of what a run did) and section 10 ("Small work
skips layers": a tooling spec hangs directly off a top design);
[240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md)
AC-3 (a stale place passes to a plan item) and AC-6 (the plan issue says
which places were passed on);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-6 (the apply is
retried with the same plan key after a failure, and the plan file is its
record between attempts, unchanged).

## 1. Goal

When a reflection's apply takes a place from a stale issue (spec 240 AC-3),
the plan issue says so in the line `Places passed on: #<released> to
#<item>`. This line is the only place on GitHub where a reader learns why
the released issue is no longer ranked ahead.

### What is wrong today

The apply keeps the released pairs only in memory, for one attempt. The
apply can fail after a release, and it is then run again with the same plan
key (spec 028 AC-6). The second attempt finds the item already labelled,
reports it as kept and releases nothing, so it knows of no pair and writes
the body without the line. Three cases, all on `main`:

1. The ranking step fails part way, for example when adding a label fails
   after another place was already taken. The retry writes a body that names
   none of the pairs of the first attempt, or only the pairs the retry
   itself released.
2. The step completes and a later call fails, for example the rewrite of the
   plan issue's body. The retry writes the body without the line.
3. The body was written with the line, and a later step fails (closing the
   previous plan, recording the event). The retry rewrites the body and
   removes the line that was there.

After each of these, the pair survives only in the `reflection-ranking` log
entry of the attempt that made the release.

### The fix

The plan file already carries one thing from an attempt to the next: the
`applied` list of direct actions, so that they are applied once and listed
by every attempt. The released pairs are kept in the same way.

1. Each release is written to the plan file as soon as the label is removed,
   under `released`.
2. Every attempt renders the line from the plan file's pairs: those of
   earlier attempts first, then its own.

The body a retry writes is then the body one uninterrupted attempt would
have written.

## 2. Out of scope

- Which issues are released, when, and in which order; the cap, the hold and
  the overrides by hand (spec 240 AC-3 to AC-5): unchanged.
- The item lines (`, ranked ahead`, `, not ranked ahead: <reason>`) and the
  form of the `Places passed on` line: unchanged.
- The `reflection-ranking` log entry: unchanged. Its `released` holds the
  releases of its own attempt, so the entries of all attempts of a plan key
  together name each release once.
- The `reflection.plan` event and `schemas/`: unchanged. The pairs are not
  added to the event.
- Recording a release before the label is removed. A pair written first
  would name a release that did not happen when `removeLabel` then fails.
  Written after, a pair can be lost only when the process dies between the
  removal and the write of the file, or when that write itself fails. This
  window is accepted. The label events of the released issue still show the
  removal.
- Checking recorded pairs against GitHub on a retry. The line records the
  removals the apply made for this plan key. A pair stays in it when a later
  attempt's result points at the released issue and labels it again; that
  item's own line then says where it stands.
- Plan issues already written without the line. They are not rewritten.

## 3. Acceptance criteria

- AC-1. **The plan file records each release.** The plan file of spec 028
  AC-6 step 1 (`reflections/<agent>/<plan key>.json` in the state directory)
  may hold `released`: a list of `{ "issue": <number>, "for": <number> }`,
  one entry per place the apply has passed on for this plan key, in the
  order of the releases. `issue` is the issue that lost the label and `for`
  is the item's issue, as in spec 240 AC-3.
  - Given the ranking step takes a place (spec 240 AC-3, "`count` has
    reached `max_open` and a releasable issue exists"), when `removeLabel`
    has returned, then the pair is appended to the file's `released` and the
    file is written, before `addLabels` is called for the item. A failure of
    that `addLabels` call therefore leaves the pair in the file.
  - Given `removeLabel` fails, then no pair is written for it.
  - Every write of the plan file keeps what the file holds of `applied` and
    of `released`. This covers the write at the start of an attempt, the
    write after the direct actions are applied, and the write after a
    release. No write of one list drops the other.
  - A plan file without `released` (no release yet, or a file written before
    this spec) is read as holding no pairs. A file whose pairs were all made
    by earlier attempts keeps them when a later attempt releases nothing.
  - The file is written the way the apply writes it today: to the temporary
    file beside it, then renamed. The apply writes no other path.
- AC-2. **The line lists every place passed on for the plan key.** In the
  body the apply writes to the plan issue (spec 028 AC-6 step 4), the `##
  Items` list is followed by the line `Places passed on: #<released> to
  #<item>` (comma-separated, one pair per release, as spec 240 AC-6 gives
  it) when the plan file holds at least one pair after the ranking step.
  - The pairs are the plan file's: those recorded by earlier attempts of the
    same plan key first, in the order recorded, then those of this attempt,
    in the order released.
  - Given an attempt that releases nothing because the items already carry
    the label, when an earlier attempt of the same plan key recorded pairs,
    then the line lists those pairs.
  - This holds whenever the step runs for the agent (the agent has an entry
    in `reflection_ranking.agents` with `max_open` above 0), also when this
    attempt's result has no item of the entry's kinds.
  - Given the plan file holds no pair, then there is no line, as today.
  - For an agent the step does not run for, the body has no line (spec 240
    AC-6, "every line of an agent without an entry" is unchanged), and the
    file keeps the pairs it holds.
  - Where the body says `This plan has no items.` there is no list and no
    line, as today.
- AC-3. **The log entry stays one attempt's account.** The
  `reflection-ranking` entry of spec 240 AC-6 is unchanged: its `released`
  holds only the pairs this attempt released, and `kept` holds an item that
  an earlier attempt labelled. A retry that releases nothing writes
  `released: []` in its entry while the body lists the earlier pairs.
- AC-4. **Reflection tests assert the body after a retry.** Each case uses
  the fixture of spec 240 AC-3 case (d): `max_open` 3, `hold_days` 7, three
  open issues #5, #6 and #7 that the App labelled `ranked:meta` 10, 9 and 8
  days before `now`, and a meta-reflection plan of two new items, whose
  issues are called A and B here, in index order.
  - (a) The existing test of spec 240 AC-3 case (e) ("a retry after a
    failure part way labels and releases nothing further"), in which the
    second `addLabels` call fails, also asserts after the retry:
    - the plan issue's body contains `Places passed on: #5 to #A, #6 to #B`;
    - the plan file's `released` is `[{ issue: 5, for: A }, { issue: 6, for:
      B }]`;
    - the plan file's `applied` is the list the direct actions returned, and
      the direct actions were applied once;
    - the retry's `reflection-ranking` entry has `released: []`, `kept: [A]`
      and `labelled: [B]`.
  - (b) Given the first `addLabels` call fails (so #5 lost its label and A
    has none), when the apply is retried, then A takes the free place, B
    takes #6's place, `removeLabel` was called for #5 and #6 and for no
    other issue, the body contains `Places passed on: #5 to #A, #6 to #B`
    (the earlier attempt's pair first), and the retry's entry has `released:
    [{ issue: 6, for: B }]`.
  - (c) Given the ranking step completes and the `setIssueBody` call then
    fails, when the apply is retried, then the body contains `Places passed
    on: #5 to #A, #6 to #B`, `removeLabel` was called twice in all, and the
    retry's entry has `kept: [A, B]` and `released: []`.
  - (d) Given an apply that completed, when it is run again with the same
    plan key and the same result, then the body still contains `Places
    passed on: #5 to #A, #6 to #B`.

  By reading `main`: each of the four fails there on its body assertion.
  In (a), (c) and (d) the retry's body has no line. In (b) it reads `Places
  passed on: #6 to #B`. The existing assertions of case (e), and the test
  "releases the oldest holds first, for both new items", hold before and
  after the change.

## 4. Interfaces and files

- `tools/scheduler/src/reflection/apply.ts`:
  - the plan file's `released` list is read at the start of an attempt
    beside `applied`, and every write of the file carries both (AC-1);
  - the ranking step writes the file after each `removeLabel` (AC-1). It
    does so through the apply's one writer of the plan file, so the step
    gains no file path of its own;
  - the body's line is rendered from the earlier attempts' pairs followed by
    this attempt's (AC-2), and the log entry is built from this attempt's
    pairs only (AC-3).
- `tools/scheduler/test/reflection.test.ts`: the assertions added to the
  test of spec 240 AC-3 case (e), and the three new tests of AC-4 (b) to
  (d), with what they need of the fake GitHub client in that file (a
  `setIssueBody` that fails once).

Both files are under tools/scheduler/, a sensitive path. No other file of
the implementation changes: no schema, no event, no configuration, no agent
prompt and no documentation outside this spec (the sentence on `Places
passed on` in the tools README stays true).

Tests that pin what changes. The search for spec 240's tests finds four
test files under tools/scheduler/test/ (shortlist, config, reflection and
loop-1); only the reflection test file asserts AC-3 or AC-6, and it is the
only test file that holds the literal `Places passed on`. Its test "calls
only the GitHub operations of AC-8 and writes only under the state
directory" reads the source of the apply: it pins the arguments of the one
`addLabels` and the one `removeLabel` call, and that every `writeFile`,
`rename` and `mkdir` names only the plan file, its temporary file or its
directory. AC-1 keeps all three true, so that test needs no change. The two
reflection e2e test files import the apply and assert nothing about the line
or the plan file's lists; they need no change.

Marks, written by this spec's PR, on
[240-every-reflection-ranks-its-plan-items](../240-every-reflection-ranks-its-plan-items/spec.md)
AC-3 and AC-6.

## 5. Verification

- `pnpm test` runs the reflection tests of AC-4 (a) to (d), and CI's
  required `test` check carries them. They pass on the implementation's
  head.
- The review stage checks, by reading the list of changed files it is
  handed, that the implementation PR changes no file other than the two of
  section 4.
- The review stage checks, by reading the head, that no write of the plan
  file drops `applied` or `released` (AC-1), and that the log entry's
  `released` is built from the attempt's own pairs (AC-3).
- The implement stage may run the four tests on `main` before the change and
  report in the pull request's description that each fails on its body
  assertion. No criterion rests on that report: AC-4 states it from reading.

After the build is live: when a meta- or charter-reflection apply that
passed on a place is retried, the plan issue still names the released issue
in its `Places passed on` line, and the plan file under the state
directory's reflections holds the pair.

## 6. Open decisions

None.
