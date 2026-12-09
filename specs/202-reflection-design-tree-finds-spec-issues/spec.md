# 202. The reflection input's design tree finds each spec's issue from the adding commit or the status line, and reads a build that left no merge event from GitHub

Status: written 2026-12-09 from the delivery-system design for issue #423;
specs derived from that design need no maintainer approval (design section
11). Amends [028-reflection-agents](../028-reflection-agents/spec.md) AC-5
(built: its `design_tree` derivation of a spec's `issue` and `implemented`),
marked there; marks no other spec.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the standing agents, their inputs built by the scheduler) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design, and the staleness a reflection reads from the design tree);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the
reflection input's `design_tree`).

## 1. Goal

In the delivery reflection's input, `design_tree.specs[].issue` names the
issue a spec was written for whenever the spec's adding commit, a `merge`
event or the spec's status line names it, and `implemented` says whether
that issue's work has merged, so the reflection can file an item for each
spec that is written but not built.

### What happens today (spec agent's reading of the issue, the code and the live state, 2026-12-09)

`designTree` in `tools/scheduler/src/reflection/input.ts` takes the PR
number from the oldest `git log --diff-filter=A` subject of each spec file
(`addedByPr`), looks for a `merge` event whose `pr` is that number, and
takes its `issue`. No such event exists for any spec PR a chain merged:
`mergeEvent` in `tools/scheduler/src/chain/driver.ts` calls `appendMerge`,
the only writer of `merge` events (and of `merges.jsonl`, which the
backfill turns into `merge` events), for an implementation merge, and for
a spec or design PR only when the PR split the work into a sub-design
(spec 031 AC-9). A plain spec PR's merge is never recorded. So `issue` is
`null` for every spec, and `implemented`, which needs `issue`, is `null`
too. The existing test passed only because its fixture records a `merge`
event for the spec's own PR, which the scheduler never writes.

Checked on the live state directory and `main` on 2026-12-09:

- The adding commit's subject is found, with `(#<pr>)` at its end, for
  every spec (for example spec 199: `Spec 199: … (issue #418) (#818)`;
  spec 051: `spec 051: … (issue #101) (#202)`). The standing agent's fresh
  worktree is a `git worktree add` of the service checkout, which is not
  shallow and shares its history: the worktree is not the cause.
- `merges.jsonl` holds 176 records and no spec PR among them (#818, #611,
  #202, #242, #249 are all absent), while the implementation PRs are there
  (#822 for issue #418; #457, #491 and #552 for issues #101, #130, #132).
  The backfilled `merge` events carry their issue: the backfill is not the
  cause.
- The scheduler's spec PR subjects end `(issue #<n>) (#<pr>)` (spec 199,
  141, 051, 068), and implementation PR subjects end
  `(spec <NNN>, issue #<n>) (#<pr>)` (spec 070's #552). Specs added before
  the scheduler wrote that form (009 to 050 and some later) carry only
  `(#<pr>)`.
- The status paragraph names the issue as `for issue #<n>` or
  `for issues #<n> and #<m>` in 181 of the 195 specs, and agrees with the
  subject wherever both name one. The 14 without (001 to 008, 018, 023 to
  028) were written before issues drove specs, or for a defect or a split
  with no issue of their own.
- Some issues were built by a PR that wrote no `merge` record (a manual
  merge, which AGENTS.md says writes none, or a merge before the record
  existed), and GitHub shows each closed as completed with the merged PR
  linked. In most of them the spec was added by that same PR, beside the
  code: issue #24 (spec 013, PR #47), #33 (014, #45), #35 (015, #48), #23
  (016, #46), #63 (019, #65), #366 (097, #368), #412 (104, #413), #459
  (109, #484). In two the spec came first in a PR of its own and the build
  followed in another: issue #17 (spec 009, spec PR #18, built by #19) and
  #13 (011, #22, built by #27).

### The fix

*(agent's call)* `issue` is taken, in order, from the adding commit's
subject, then from a `merge` event for the adding PR (the existing route,
still right for a split's design PR), then from the spec's status
paragraph. The subject is what the scheduler itself writes and is the most
direct; the status paragraph covers the older specs, as the issue suggests.
Only the `for issue(s) #<n>` form of the status paragraph is read, so a
status that mentions another issue in passing (spec 024: "for the
abandonment of issue #15") yields no issue rather than a wrong one.

`implemented` stays `true` when spec 028 AC-5's rule says so (a `merge`
event for the issue with another PR). Otherwise it is `true` when the
adding commit itself changed a path outside `specs/` and `docs/`: a spec PR
may change only paths under those two (the spec stage's allowed paths), so
such a commit carried the build with the spec. That needs only the
repository and covers the first eight issues above. Otherwise the
reflection asks GitHub, through its existing `gh.issue`, whether the issue
is closed as completed with a merged PR other than the adding PR linked,
which covers the last two and any later build merged by hand. Only specs
that neither rule marks built and whose issue the issue listing the input
already fetched does not show open are asked (two today), each issue once,
so the cost is a few requests per delivery reflection. GitHub's
`state_reason` keeps an issue closed as not planned, whose timeline may
still link merged PRs that only mention it, from reading as built. Without
these two rules the ten issues above would read `false`, and the
reflection, told to file an item for each unbuilt spec, would file ten
items for work that is done.

### About the issue's expected values

The issue expects `false` for specs 051, 068 and 070 "until they are
built". The reflection that filed it ran over a period ending in late
November; their implementations have since merged (PR #457 on 2026-11-22,
#491 on 2026-11-23, #552 on 2026-12-03, each with its `merge` event). On
today's state they read `implemented: true`, which is what the issue's own
"until they are built" asks. Specs whose issue is still open with no
implementation merged (spec 191, issue #436, open today) read `false`.

## 2. Out of scope

- The `merge` event and `merges.jsonl`: unchanged. Recording spec PR merges
  would change what spec 027's metrics count as merges (feature and debt
  throughput) and is not needed: the commit subject already names the
  issue.
- The reflection agents' prompts and `agents/standing/`: unchanged; the
  delivery reflection already reads `issue` and `implemented`.
- `schemas/scheduler/reflection-input.json`: unchanged (`issue` stays an
  integer or `null`, `implemented` a boolean or `null`).
- The `status` field of each spec entry: still the first line of the
  status, as `parseSpec` returns it today.
- `design_tree.designs` and the planned children (spec 073): unchanged.
- `fate` and the other users of `gh.issue`: unchanged; they ignore the new
  field.
- A spec whose implementation was carried by another issue's PR (for
  example a text correction built by a later spec's chain): it reads as its
  own issue's state says; telling the two apart is not asked by the issue.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

"Given" states use temporary state directories and fixture repositories
built by the tests in a temporary directory, as
`tools/scheduler/test/reflection.test.ts` does today (`git` from
`tools/scheduler/test/helpers/repo-pair.ts`), not checked in; a fixture
commit changes only paths under `specs/` and `docs/` unless the criterion
says otherwise. *The adding
commit* of a spec is the oldest commit that
`git log --diff-filter=A -- <path>` lists (the last line of its output), as
today; its subject is read as today and its hash beside it. *The adding
PR* is the number in the `(#<pr>)` at the end of that subject, or `null`
when the subject has none. *The adding commit carries code* when
`git show --name-only --format= <hash>` lists a path that starts with
neither `specs/` nor `docs/`. *The status paragraph* is the lines of
the spec from the first line that starts with `Status:` up to, not
including, the first empty line or the first line that starts with
`Class:`, whichever comes first, joined by spaces.

- AC-1. **The issue, in order.** `designTree` sets a spec's `issue` to the
  first of:
  1. the `<n>` of the adding commit's subject when it matches
     `/\bissue #(\d+)\)\s*\(#\d+\)\s*$/` (both `… (issue #418) (#818)` and
     `… (spec 070, issue #132) (#552)`);
  2. the `issue` of the first `merge` event whose `pr` equals the adding PR,
     when the adding PR is not `null` (today's route);
  3. the `<n>` of the first match of `/\bfor issues? #(\d+)/i` in the
     status paragraph;

  and `null` when none gives a number.
- AC-2. **Implemented from the events, the adding commit, then GitHub.** For a spec whose
  `issue` is `null`, `implemented` is `null`. Otherwise `implemented` is
  `true` when a `merge` event has that `issue` and a `pr` other than the
  adding PR (today's rule). Otherwise it is `true` when the adding commit
  carries code. Otherwise it is `true` when all of these hold, and `false`
  when any does not:
  - the issue listing the input already fetched (`listIssues` with
    `state: "all"`) does not show the issue as `open` (an issue absent from
    the listing is asked about);
  - `gh.issue(issue)` returns a non-null state that is `closed` with
    `stateReason` equal to `"completed"`;
  - its `pullRequests` holds a number other than the adding PR.

  `gh.issue` is called at most once per issue number in one build, and
  never for a spec the events or its carried code already mark `true` or
  whose issue the listing shows open. A git command that fails counts as
  no subject, no hash and no code, as `addedByPr`'s failure does today.
  When `gh.issue` throws, `implemented` is `false` for the specs of that
  issue and the build goes on. The state one call returns is compared
  with each spec's own adding PR.
- AC-3. **The issue state carries its close reason.** `IssueState` in
  `tools/scheduler/src/github/types.ts` gains
  `stateReason?: string | null`, and `issue()` in
  `tools/scheduler/src/github/client.ts` sets it from the REST issue's
  `state_reason` (`null` when absent). A `client.test.ts` case with a mocked
  issue whose `state_reason` is `"not_planned"` returns that value, and one
  without the field returns `null`.
- AC-4. **A spec added by a scheduler squash merge (the issue's test).**
  Given a fixture repository whose spec `specs/030-e/spec.md` was added by a
  commit with subject `Spec 030: e (issue #41) (#700)` and whose status line
  names no issue, and `merge` events only for issue 41 with PR 705, when
  `buildReflectionInput` runs for `delivery-reflection`, then the spec's
  entry has `issue: 41` and `implemented: true`. The same case with no
  `merge` event for issue 41, the listing showing issue 41 open, gives
  `issue: 41`, `implemented: false`, and `gh.issue` is not called for 41.
  On `main` before the change the first case yields `issue: null`.
- AC-5. **The status paragraph when the subject names no issue.** Given a
  spec added by a commit with subject `spec 031: f (#710)`, no `merge`
  event for PR 710, and a status paragraph
  `Status: written 2026-10-29 from the design for issues #52 and` /
  `#53; specs derived …` over two lines, when the input is built, then
  `issue` is 52. A spec whose status paragraph reads
  `Status: written for the abandonment of issue #15 (PR #77).` and whose
  subject has no issue gives `issue: null` and `implemented: null`.
- AC-6. **GitHub answers what the events do not.** Given a spec whose issue
  (from its subject) is 60, added by PR 720, no `merge` event for issue 60,
  and issue 60 closed in the listing:
  - `gh.issue(60)` returning `closed`, `stateReason: "completed"`,
    `pullRequests: [720, 725]` gives `implemented: true`;
  - returning `pullRequests: [720]` gives `false`;
  - returning `stateReason: "not_planned"` with `pullRequests: [725]`
    gives `false`;
  - returning `null`, or throwing, gives `false`, and the rest of the input
    is built.

  Two specs with issue 60 cause one `gh.issue(60)` call.
- AC-7. **A spec added with its build.** Given a spec whose status
  paragraph names `for issue #70`, added by a commit with subject
  `fix(scheduler): g (spec 032) (#730)` that also adds
  `tools/x/src/g.ts`, no `merge` event for issue 70, and a fake `gh.issue`
  that records its calls, when the input is built, then the spec has
  `issue: 70`, `implemented: true`, and `gh.issue` was not called for 70.
  The same spec added by a commit that changes only `specs/` and `docs/`
  paths, with `gh.issue(70)` returning `null`, gives `implemented: false`.
- AC-8. **Existing cases still hold.** The two existing `design_tree` cases
  of `reflection.test.ts` pass, the first unchanged and the second with its
  fake `gh.issue` as today (returning `null` for issue 30): a spec added by
  `(#600)` with a `merge` event for PR 600 and issue 30 gives `issue: 30`,
  `implemented: false`; a spec added by a subject without `(#<n>)` and with
  no issue in its status gives `issue: null`, `implemented: null`. Every
  built input in the file validates against
  `schemas/scheduler/reflection-input.json`.

## 4. Interfaces and files

- `tools/scheduler/src/reflection/input.ts`: `designTree` and its helper
  (`addedByPr` replaced by one that returns the adding commit's hash, the
  adding PR, the subject's issue and whether the commit carries code)
  derive `issue` as AC-1 says and `implemented` as AC-2 says; `designTree` becomes `async` and receives the
  `gh` of `ReflectionDeps` (its type already holds `issue`), and
  `buildReflectionInput` awaits it. The status paragraph is read from the
  spec text the function already reads.
- `tools/scheduler/src/github/types.ts`: `IssueState.stateReason` (AC-3).
- `tools/scheduler/src/github/client.ts`: `issue()` sets `stateReason`
  (AC-3).
- `tools/scheduler/test/reflection.test.ts`: the cases of AC-4 to AC-8; the
  `deps` helper's fake `gh.issue` may take per-test overrides.
- `tools/scheduler/test/client.test.ts`: AC-3's cases.
- `specs/028-reflection-agents/spec.md`: the mark on AC-5 (this PR).
- `docs/delivery-system-design.md`: this spec under `## Children` (this PR).

`tools/scheduler/src/reflection/input.ts`,
`tools/scheduler/src/github/types.ts`,
`tools/scheduler/src/github/client.ts`,
`tools/scheduler/test/reflection.test.ts` and
`tools/scheduler/test/client.test.ts` are under `tools/scheduler/`, a
sensitive path; the security review applies to the implementation PR (spec
006 AC-9). The change derives two fields of the reflection input and reads
one more field of an issue the scheduler already reads; it changes nothing
in the sensitive-path list, the security review's criteria or
instructions, what routes a sensitive diff to the security review, that
both reviews must approve, or that a sensitive path must be listed in the
spec.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry, and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- AC-3: the `client.test.ts` cases named.
- AC-4 to AC-8: the `reflection.test.ts` cases; AC-4's first case, copied
  onto `main` before the change, fails with `issue: null`.
- Live, after the implementation merges: the next delivery reflection's
  `design_tree.specs` shows a number in `issue` for every spec but the 14
  without an issue in their subject or status (001 to 008, 018, 023 to 028),
  `implemented` `true` for 051, 068, 070 (built since the issue was filed),
  for 013 to 016, 019, 097, 104 and 109 (added with their build) and for
  009 and 011 (built by PRs without a `merge` record), and `false` for a
  spec whose issue is open without a merged implementation, such as 191
  (issue #436) while it stays open, and for 030 (issue #39, closed as not
  planned; its work went to spec 068).

## 6. Open decisions

None.
