# 218. A filer block never waits on a closed issue: it follows the recorded supersession, or drops a number closed without being built

Status: written 2026-12-10 from the delivery-system design for issue #480;
specs derived from that design need no maintainer approval (design section 11).
Amends [066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
section 2 (its third bullet, by AC-4), AC-2 (by AC-5), AC-3 (by AC-2), AC-6
(by AC-3) and AC-7 (by AC-4), marked as AC-6 records. Spec 066 is built (issue
#126 closed), so the marks are plain and this spec's build carries out the
amended behaviour.
Not a correction of a landed spec (spec 200): spec 066 AC-3 and AC-7 say a
number closed with `abandoned` stays in the block, and its section 2 leaves
the lift to a person, so the fix changes what those criteria ask.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve their own blockers; "every other blocker is
resolved by agents"), section 6.1 (the findings filer produces issues) and
section 10 ("Small work skips layers": a bug
spec hangs directly off a top design);
[066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
AC-2 (what the prompt says about `blocked_by`), AC-3 (which numbers a filing
keeps), AC-6 (a rewrite re-points the issues blocked on what it supersedes)
and AC-7 (the children scan lifts a `blocked_by` block), amended as AC-6
records;
[135-filer-crash-path-filters-its-block](../135-filer-crash-path-filters-its-block/spec.md)
AC-1 (the numbers worth waiting for are computed once for the normal path
and the crash path; kept);
[031-design-files-children](../031-design-files-children/spec.md) AC-5 (the
precedent: "a wrongly early issue is cheaper than an issue blocked for
ever") and AC-6 (a planned child's block, unchanged);
[008-agent-registry](../008-agent-registry/spec.md) AC-20 (the filer's
outcomes for an abandoned issue: `retry`, `rewrite`, `close`, `escalate`,
`defer`).

## 1. Goal

An issue the findings filer filed with `blocked_by: [n]` stops waiting for n
once n is closed, however n was closed. When n was superseded by a rewrite,
the block waits for the replacement, in whichever batch the block was
written. When n was closed without being built, n leaves the block, and an
issue with nothing left to wait for loses `blocked` with a comment that says
why. No filer block waits for ever on a closed number.

### What is wrong today (spec agent's reading, 2026-12-10)

- The filer re-triages only open issues labelled `abandoned`
  (`buildFilerInput` in `tools/scheduler/src/filer/input.ts` lists them with
  `listOpenIssuesByLabel('abandoned')`). Its `rewrite` and `close` decisions
  close the issue and leave the label (`applyDecisions` in
  `tools/scheduler/src/filer/apply.ts`, the `rewrite` and `close` cases). So
  an issue that is closed and labelled `abandoned` has no re-triage ahead of
  it: the close was the re-triage's own act, or a person's.
- `isDone` (`tools/scheduler/src/children/markers.ts`) is "closed and not
  `abandoned`", with the comment "an abandoned issue is re-triaged into a new
  one". `liftFilerBlocks` (`tools/scheduler/src/filer/blocked.ts`) waits
  while any number of the latest blocked-by marker is not done, so it waits
  for ever on a number closed with `abandoned` (spec 066 AC-7: "closed with
  `abandoned`, then nothing changes").
- Case 1, `close`: the filer closes abandoned issue n as not worth doing or
  done elsewhere. Nothing is re-pointed and nothing is lifted. Spec 066
  section 2 left this to a person ("the dependent's premise is gone and a
  person decides"), but nobody is told, and the shortlist skips the waiting
  issue silently.
- Case 2, `rewrite` before the block exists: the filer rewrites n into m and
  re-points the issues already blocked on n (spec 066 AC-6). A later batch
  files an issue with `blocked_by: [n]`, n being a number quoted in a
  record's text. `file()` keeps n, because it is closed with `abandoned` and
  so not done (spec 066 AC-3: "it stays in the block (its re-triage re-points
  it, AC-6)"). The supersession map is a local of `applyDecisions`, so the
  later batch does not know m, and the re-point ran before this block was
  written.
- Between the close of n and the append of the rewrite's triage row, n is
  closed with `abandoned` and nothing on disk says what replaced it. Today
  that window is harmless, because nothing acts on such a number.

### The fix

1. **The triage log is the supersession record.** Every unfailed `rewrite`
   row of `findings/triage.jsonl` already carries the abandoned issue in its
   `ref` (`issue:<n>`) and the replacement in `issue`. One function reads the
   map from the rows; the filing and the scan both use it.
2. **A filing follows it.** `file()` replaces a `blocked_by` number by its
   replacement, across batches, and drops a number whose issue is closed with
   `abandoned` and has no replacement, noting the drop on the row.
3. **The scan follows it.** `liftFilerBlocks` re-points a block whose number
   was superseded, drops a number closed without being built, and lifts the
   label when nothing is left to wait for. The comment names each number
   that was superseded or closed without being built.
4. **A rewrite re-points before it closes.** The issues blocked on n get
   their new blocked-by comment before n is closed, so the scan never sees n
   closed while a block still names it without a record of its replacement.
5. **The prompt says what a close does to the issues that wait.**

*(agent's call)* When the predecessor is closed without being built, the
block is lifted and the comment says so; the alternative is to keep `blocked`
and tell a person. The reasons:

- The filer's `close` covers two cases, "not worth doing" and "done
  elsewhere" (`agents/standing/findings-filer.md`). In the second the
  waiting issue's premise holds and lifting is exactly right. The scheduler
  cannot tell the two apart, and the reason is model-written text it must
  not act on.
- In the first case the waiting issue enters the shortlist and its chain's
  spec stage investigates, as it does for any issue filed on a premise that
  turned out wrong. The stage can write the spec to do without the missing
  work, and an issue that cannot be built ends as the chain's bounds already
  end it: abandoned, and re-triaged by the filer, which can close it. That
  is design section 4: the blocker is resolved by agents, with machinery
  that exists.
- Keeping the block makes every such case a task for the maintainer that is
  none of design section 3's three kinds, and until the maintainer acts the
  work is lost from the shortlist.
- Spec 031 AC-5 and spec 066 AC-7 already choose the early issue over the
  issue blocked for ever (a file sibling with no issue number, a number
  absent from the listing).

*(agent's call)* The supersession record is the triage log, not a new
marker comment on the superseded issue. The log already holds every rewrite
since the filer first ran, so blocks written before this spec is built are
covered, and reading it costs no GitHub call. The scan already reads the
state directory (its failure counter). A marker comment would be the record
only for rewrites made after the build.

*(agent's call)* The scan does the work for `close`, not the filer's apply
step. The scan runs on the first tick and on every move of `main`, lists all
issues, and so also covers a close made by a person and the blocks that
already exist. A second pass in `applyDecisions` would cover only the filer's
own close and nothing the scan does not.

Cheap to reverse; no ADR (design section 3, item 2).

## 2. Out of scope

- A planned child's block (spec 031 AC-5 to AC-7): `isDone`,
  `resolveChildIssue`, the `child-issue-dead` log and the judgement of spec
  209 are unchanged. A sibling closed with `abandoned` still holds a planned
  child's block until its bullet is updated through a reviewed PR.
- A `blocked_until` block and a hand-set `blocked`: still never lifted by
  code.
- Any new field in the filer's decision or input, and any new outcome: the
  filer does not decide the waiting issue's fate when it closes the
  predecessor. The waiting issue's own chain does.
- Notifying the maintainer of a lift or a re-point.
- What the shortlist skips and how it ranks.
- An open issue labelled `abandoned`: it has its re-triage ahead of it and
  still holds the block.
- A crash between a rewrite's close of the old issue and the append of its
  triage row. The issues blocked on the old issue were re-pointed before the
  close (AC-3). A later filing that names the old number finds no
  replacement on record and drops the number as closed without being built
  (AC-2), which files the issue early instead of blocking it for ever.

## 3. Acceptance criteria

"Given" states use the fakes of the existing tests:
`tools/scheduler/test/filer.test.ts` (a temporary state directory, a mocked
GitHub client) and `tools/scheduler/test/children.test.ts` (`FakeGh`, a
temporary state directory). "The bot" is the App bot login. "Done" is spec
031's `isDone`: closed and not labelled `abandoned`. "Closed unbuilt" is
closed and labelled `abandoned`. A "marker comment" is as spec 066 section 3
defines it. Issue lists in comment texts are ascending, written
`#<a>, #<b>`.

- AC-1. **The triage log gives the supersessions.** Given
  `supersessions(rows)` in `tools/scheduler/src/filer/blocked.ts`, called
  with the rows of `findings/triage.jsonl` in file order, then it returns a
  map from issue number to issue number holding, for every row whose `ref`
  is `issue:<n>` (digits only), whose `outcome` is `rewrite`, whose `failed`
  is not true and whose `issue` is a number other than n, the entry n to
  `issue`; a later row for the same n replaces an earlier one; every other
  row is ignored. Given `resolveSuperseded(n, map)` in the same file, then
  it returns the number reached by following the map from n until a number
  with no entry; given the map holds a cycle, then it returns the last
  number reached before one would repeat, and it always ends. Given rows
  `issue:94` rewritten to 150 and `issue:150` rewritten to 171, then 94 and
  150 both resolve to 171 and 132 resolves to 132. A unit test asserts these
  cases, a failed rewrite row, a `close` row and a cycle of two.
- AC-2. **A filing follows the record and drops a number closed unbuilt.**
  Given `applyDecisions`, then the batch's supersession map (spec 066 AC-6)
  starts as `supersessions` of the triage rows the batch read, and each
  `rewrite` the batch applies adds its entry as today. Given a `file` or
  `rewrite` decision whose `issue.blocked_by` is `[94, 132]`, a triage log
  from an earlier batch holding an unfailed `rewrite` row for `issue:94`
  with `issue: 150`, and issues 132 and 150 open, then every number is
  replaced by `resolveSuperseded` of it before anything else, the issue is
  filed with `blocked`, the comment is `Blocked until #132, #150 are done.`
  ending with `<!-- panelator-blocked-by:132,150 -->`, and the triage row
  carries `blocked_by: [132, 150]`. Given a resolved number whose issue in
  the listing of all issues is closed unbuilt, then it is dropped from the
  block and the row's `reason` gains
  ` (blocked_by #<n> was closed without being built)`. Given a `close`
  decision earlier in the same batch for `issue:97` and a later `file` whose
  `blocked_by` names 97, then 97 is dropped the same way, whether the
  batch's listing of all issues was made before or after the close (the
  batch remembers its own closes). Given every number is dropped, then the
  issue is filed without `blocked` and without a comment, as spec 066 AC-3
  says. A number made in the batch, an open number, a done number and a
  number absent from the listing are handled as spec 066 AC-3 says, and the
  numbers are still computed once for the normal path and the crash path
  (spec 135 AC-1), so the crash path's comment, its triage row and its
  removal of `blocked` when no number is left (spec 135 AC-2 and AC-3) use
  the same result. The listing of all issues is still made at most once per
  batch and only when a decision carries `blocked_by`.
- AC-3. **A rewrite re-points before it closes.** Given a `rewrite`
  decision for `issue:94` that files issue 150, and an open bot-authored
  issue 140 carrying `blocked` whose latest bot blocked-by marker names 94,
  then `applyDecisions` files 150, records 94 to 150 in the batch's map,
  posts the re-point comment of spec 066 AC-6 on 140 and logs
  `filer-block-repointed`, and only then closes 94 with its
  `Superseded by #150: ...` comment; a test asserts the order of the
  `comment` call on 140 and the `closeIssue` call on 94. Which issues have
  their comments read, the comment's text and the log record are as spec
  066 AC-6 says. Given the close fails, then the batch aborts as today and
  the re-point comments stay: they name an open issue.
- AC-4. **The scan re-points a superseded number, drops a number closed
  unbuilt, and lifts when nothing is waited for.** Given
  `fileDesignChildren`, then before the pass of spec 066 AC-7 it reads
  `findings/triage.jsonl` once with the tolerant reader (`readJsonLines`,
  spec 103; a missing file is an empty log) and passes
  `supersessions(rows)` to `liftFilerBlocks` as `superseded`. Given the read
  throws, then the pass does not run on this scan and the scan's `errors`
  gains `filer blocks: <message>`. For each issue the pass judges (open,
  bot-authored, carrying `blocked`, not a planned child, with a latest bot
  blocked-by marker not followed by a bot unblocked-by marker, all as spec
  066 AC-7 says), with `nums` the marker's numbers:
  - **Resolve.** `next` is `resolveSuperseded` of each number of `nums`,
    without duplicates, ascending. A number n whose resolution t differs
    from it is a *moved* pair.
  - **Judge.** A number of `next` absent from the listing counts as done and
    is logged as `filer-blocked-by-unknown`, as today. A number whose issue
    is done is done. A number whose issue is closed unbuilt is *unbuilt*. A
    number whose issue is open, labelled `abandoned` or not, is *waiting*.
    `kept` is `next` without the unbuilt numbers.
  - **Still waiting.** Given at least one number is waiting and there is no
    moved pair and no unbuilt number, then nothing changes, as today. Given
    at least one number is waiting and there is a moved pair or an unbuilt
    number, then the scan posts one comment
    `Blocked until <kept> are done (<notes>).` ending with
    `<!-- panelator-blocked-by:<kept> -->`, and leaves the label.
  - **Nothing waiting.** Then the scan removes `blocked`, posts one comment
    ending with `<!-- panelator-unblocked-by:<next> -->`, adds the issue to
    `unblocked` and logs
    `{ kind: "filer-unblocked", issue, blocked_by: <next> }`, with
    `unbuilt: [<numbers>]` added when there is an unbuilt number. The
    comment's text is `Unblocked: <kept> are done.` when there are no notes
    (today's text), `Unblocked: <kept> are done (<notes>).` when there are
    notes and `kept` is not empty, and
    `Unblocked: nothing is left to wait for (<notes>).` when `kept` is
    empty. Given there is an unbuilt number, then the text is followed, on
    the same line, by ` The work of an issue closed without being built
    does not exist: this issue's spec must not assume it.`
  - **Notes and logs.** `<notes>` is one clause
    `#<n> was superseded by #<t>` per moved pair, ascending by n, then one
    clause `#<n> was closed without being built` per unbuilt number,
    ascending, joined by `; `. Whenever the scan posts a comment for the
    issue, it logs
    `{ kind: "filer-block-repointed", issue, from: <n>, to: <t> }` per
    moved pair and
    `{ kind: "filer-blocked-by-unbuilt", issue, blocked_by: <n> }` per
    unbuilt number.

  Examples, each a `children.test.ts` case. Given issue 140 with
  `<!-- panelator-blocked-by:94 -->` and 94 closed unbuilt with no
  supersession on record, then the scan removes `blocked` from 140 and posts
  `Unblocked: nothing is left to wait for (#94 was closed without being
  built). The work of an issue closed without being built does not exist:
  this issue's spec must not assume it.` ending with
  `<!-- panelator-unblocked-by:94 -->`. Given 140 with
  `<!-- panelator-blocked-by:94,132 -->`, a triage row rewriting `issue:94`
  to 150, 150 open and 132 closed and done, then the scan posts
  `Blocked until #132, #150 are done (#94 was superseded by #150).` ending
  with `<!-- panelator-blocked-by:132,150 -->`, keeps the label, and a
  second scan with nothing changed posts nothing; when 150 then closes
  done, the next scan lifts with `Unblocked: #132, #150 are done.` Given
  140 with `<!-- panelator-blocked-by:94,132 -->`, 94 closed unbuilt and 132
  open, then the scan posts
  `Blocked until #132 are done (#94 was closed without being built).`
  ending with `<!-- panelator-blocked-by:132 -->` and keeps the label.
  Given 140 with `<!-- panelator-blocked-by:94 -->`, 94 rewritten to 150 and
  150 closed and done, then the scan lifts in one comment
  `Unblocked: #150 are done (#94 was superseded by #150).` ending with
  `<!-- panelator-unblocked-by:150 -->`. Given 94 open and labelled
  `abandoned`, then nothing changes. A `blocked_until` block, a hand-set
  `blocked`, a marker comment by another account, a planned child, the
  one `listComments` per judged issue, and a failure on one issue going to
  `errors` while the pass goes on, are all as spec 066 AC-7 says. The
  comments carry issue numbers and fixed phrases only, never model-written
  text.
- AC-5. **The prompt says what a close does to the issues that wait.** Given
  `agents/standing/findings-filer.md`, then where it describes
  `issue.blocked_by` it also says, in these words or words that keep them:
  an issue closed without being built ends the wait too, and the waiting
  issue is then built without it; and where it describes `close` for an
  abandoned issue it says that the issues blocked only on it are unblocked
  at the next scan. The test that pins the prompt (spec 025 AC-1, in
  `tools/scheduler/test/filer-results.test.ts`) also pins the phrase
  `closed without being built`. The rest of the prompt is unchanged.
- AC-6. **The earlier text is marked.** Spec 066 carries these marks, each
  followed by its earlier text unchanged:
  - section 2, as a block quote under its heading:
    `Amended by [218-filer-block-never-waits-on-a-closed-issue](../218-filer-block-never-waits-on-a-closed-issue/spec.md) AC-4: the third bullet no longer applies, since the scan lifts a block whose predecessor was closed without being built.`
  - AC-2:
    `Amended by [218-filer-block-never-waits-on-a-closed-issue](../218-filer-block-never-waits-on-a-closed-issue/spec.md) AC-5: the prompt also says that an issue closed without being built ends the wait.`
  - AC-3:
    `Amended by [218-filer-block-never-waits-on-a-closed-issue](../218-filer-block-never-waits-on-a-closed-issue/spec.md) AC-2: a number closed with abandoned is replaced by the issue the triage log records as superseding it, and is otherwise dropped as closed without being built.`
  - AC-6:
    `Amended by [218-filer-block-never-waits-on-a-closed-issue](../218-filer-block-never-waits-on-a-closed-issue/spec.md) AC-3: the re-point comments are posted before the superseded issue is closed, and the supersession outlives the batch through the triage log (AC-1).`
  - AC-7:
    `Amended by [218-filer-block-never-waits-on-a-closed-issue](../218-filer-block-never-waits-on-a-closed-issue/spec.md) AC-4: a number closed with abandoned no longer holds the block, since the scan re-points it to its recorded replacement or drops it as closed without being built.`

  Spec 031 AC-6 is not marked: its text is about a planned child's block,
  which this spec leaves alone, and the mark it carries from spec 066 points
  to spec 066 AC-7, which is marked here. Spec 135 is not marked: its
  criteria rest on "the numbers worth waiting for" of spec 066 AC-3 and
  apply to the result of AC-2 unchanged.

## 4. Interfaces and files

This list is the implementation's file scope.

- `tools/scheduler/src/filer/blocked.ts`: `supersessions` and
  `resolveSuperseded` (AC-1); `liftFilerBlocks` gains
  `superseded: ReadonlyMap<number, number>` and the re-point, the drop and
  the new texts and log records (AC-4); the comment builders take the notes.
- `tools/scheduler/src/filer/apply.ts`: the batch's map seeded from the
  triage rows, the resolution and the drop in `file()`, the batch's memory
  of its own closes (AC-2); the order of re-point and close in the `rewrite`
  case (AC-3).
- `tools/scheduler/src/children/scan.ts`: `fileDesignChildren` reads the
  triage log and passes the map (AC-4).
- `agents/standing/findings-filer.md`: the two sentences (AC-5).
- `tools/scheduler/test/`: `filer.test.ts` (AC-1 to AC-3),
  `children.test.ts` (AC-4), `filer-results.test.ts` (AC-5), and any helper
  or fixture these tests need.
- `specs/066-filer-files-blocked-issues/spec.md`: the marks of AC-6, written
  by this spec's PR.
- `docs/delivery-system-design.md`: this spec under `## Children`, written
  by this spec's PR.

`tools/scheduler/` and `agents/` are sensitive paths; the security review
applies to the implementation PR (spec 006 AC-9). Nothing here changes the
sensitive-path list, the security criteria, what routes a sensitive diff to
the security review, section 3 of the design, or any text marked as a
maintainer answer. The App's permissions are unchanged: removing a label and
commenting are what the scan already does. No schema changes:
`schemas/scheduler/filer-result.json` is untouched, the triage row gains no
field, and the service log's records are not schema-checked by kind. No new
network listener, outbound call or shell execution. The new comments are
public issue comments built from issue numbers and fixed phrases.

## 5. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 4 added.
- The AC-2 filer test (a later batch's `blocked_by` follows an earlier
  batch's rewrite), the AC-3 order test and the first AC-4 children test (a
  block on a number closed unbuilt is lifted) fail on `main` before the
  change and pass after it.
- The existing spec 066 and spec 135 tests pass with these changes only: the
  spec 066 AC-7 case that expects a number closed with `abandoned` to hold
  the block, if one exists, now expects the lift of AC-4, and a spec 066
  AC-6 case that asserts the close before the re-point now asserts the order
  of AC-3.
- Live check after deploy: `gh issue list --label blocked --state open`
  shows no bot-authored issue whose latest `panelator-blocked-by` marker
  names only closed issues once a children scan has run (the first tick
  after the restart).

## 6. Open decisions

None.
