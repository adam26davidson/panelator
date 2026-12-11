# 219. The console snapshot always fits its one table item

Status: written 2026-12-10 from the delivery-system design for issue #481;
specs derived from that design need no maintainer approval (design section 11).
Amends [051-console](../051-console/spec.md) AC-2, AC-3 and AC-6, each marked
in this spec's PR (spec 039). Spec 051 is built (issue #101 is closed) and
deployed (spec 129, issue #463, closed), so the marks are plain and this
spec's build carries them out.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 9 ("The console": the scheduler pushes state, the console shows what
the system is doing now and what it asks) and section 13 (how state is pushed
is left to the builder); [ADR 0005](../../docs/decisions/0005-console-static-site-small-api.md)
(a small API over one table); [spec 051](../051-console/spec.md) AC-2 (the
snapshot), AC-3 (the push), AC-6 (one table holds the latest snapshot) and
AC-14 (a stale snapshot is marked); [spec 129](../129-console-deploy/spec.md)
(the console is deployed, and `console check`);
[spec 006](../006-no-human-stops/spec.md) AC-18 (the questions log).

## 1. Goal

The hosted table stores the whole snapshot as one DynamoDB item, and an item
may not exceed 400 KB. Spec 051 AC-2 bounds two of the snapshot's lists by
count and leaves `questions` unbounded, so the snapshot grows with every
question ever asked. Past the limit every `PUT /state` fails, the pusher
writes one log line, and the console shows the last snapshot that fitted for
good.

After this spec the snapshot the scheduler pushes is under a fixed number of
bytes whatever the logs hold, so the push cannot fail for size: answered
questions are bounded by count, and a byte bound drops the oldest entries of
the lists that can spare them when the count bounds are not enough. A
snapshot that was cut says so, and so does the service log. The API refuses a
snapshot the table cannot hold with an answer that names the cause, and the
pusher's log line carries that answer.

## 2. Out of scope

- Storing the snapshot in several items or compressed. With the byte bound
  the snapshot fits one item, so the table layout of spec 051 AC-6 stays
  (section 4, "Why a bound and not parts").
- Any change to the screens. The Questions and Actions screens show what the
  snapshot carries, as they do today for the last 200 actions; no screen
  shows the `trimmed` field of AC-2. The app's snapshot type gains the field
  and nothing renders it.
- Paging or fetching older answered questions from the console. A question's
  permanent record is its GitHub comment and the questions log on the laptop.
- Alerting the maintainer on Telegram about a push that keeps failing,
  whatever the cause. A stale console is already marked on every screen
  (spec 051 AC-14).
- Deploying the console. The hosted change of AC-6 reaches the deployed
  console at the next `panelator-scheduler console deploy`; nothing here
  waits on it (section 4, "What takes effect when").
- The questions log, the action log and `console/changes.jsonl` themselves:
  nothing is removed from any of them.
- The sensitive-path list, the security review criteria, and what routes a
  sensitive diff to the security review.

## 3. Acceptance criteria

"Given" states use the temporary state directory and the fake network of
`tools/scheduler/test/console.test.ts`, and the in-memory table of
`console/test/api.test.ts`. *Snapshot* is the `console-state` document of
spec 051 AC-2. A snapshot's *size* is the number of UTF-8 bytes of
`JSON.stringify(snapshot)`, which is the body the pusher sends and the string
the table stores. *Unanswered* means status `open` or `reminded`.

**The scheduler side**

- AC-1. **Answered questions are bounded by count.** `buildConsoleState`
  returns in `questions` every unanswered question and, of the answered ones,
  the `ANSWERED_QUESTIONS_KEPT` (50, a constant exported from
  `tools/scheduler/src/console/state.ts`) with the latest `answered_at`. The
  order of the entries kept is the order they have today (first appearance in
  the questions log), and each entry is unchanged.
  - Given a questions log with 60 answered questions and 3 unanswered ones,
    then `questions` holds 53 entries: the 3 unanswered and the 50 answered
    last, and the 10 answered earliest are absent.
  - Given a questions log with 50 answered questions or fewer, then
    `questions` is what it is on `main` today.
- AC-2. **The snapshot is bounded by bytes.** `fitSnapshot(snapshot,
  maxBytes = SNAPSHOT_MAX_BYTES)`, a pure function exported from
  `tools/scheduler/src/console/state.ts` with `SNAPSHOT_MAX_BYTES` (300000),
  returns the snapshot unchanged, with no `trimmed` field, when its size is
  at most `maxBytes`. Otherwise it removes whole entries in the steps below,
  each step entered only while the size is still over `maxBytes`, and each
  step removing the fewest entries that bring the size to `maxBytes` or
  under, or all the step can remove when that is not enough:
  1. answered questions, the earliest `answered_at` first;
  2. `actions`, the oldest first (from the front of the list);
  3. `changes`, the oldest first (from the front of the list);
  4. `metrics`, set to null.

  The returned snapshot then carries `trimmed: { questions, actions, changes,
  metrics }`: the number of entries each of the first three steps removed and
  whether step 4 ran. The size compared against `maxBytes` is that of the
  snapshot as returned, `trimmed` included. Unanswered questions, `current`,
  `up_next`, `tiles`, `agents` and `parameters` are never cut.
  `buildConsoleState` returns its snapshot through `fitSnapshot`, so the
  pusher, `panelator-scheduler console state` and `console check` all see the
  same document. `schemas/scheduler/console-state.json` gains the optional
  `trimmed` object (three non-negative integers and a boolean, all required
  inside it, no other property), and the snapshot stays valid against it in
  every case below.
  - Given a snapshot under `maxBytes`, then the result deep-equals the input.
  - Given a snapshot over `maxBytes` whose answered questions alone make up
    the excess, then the result is at most `maxBytes`, the answered questions
    removed are those answered earliest, `trimmed.questions` is their number,
    `trimmed.actions` and `trimmed.changes` are 0, `trimmed.metrics` is
    false, and `actions`, `changes` and `metrics` are untouched.
  - Given a snapshot still over `maxBytes` with every answered question
    removed, then actions are removed from the front until it fits, and the
    newest actions remain.
  - Given a snapshot whose unanswered questions alone exceed `maxBytes`, then
    the result has no answered question, empty `actions` and `changes`,
    `metrics` null, `trimmed.metrics` true, every unanswered question still
    present, and a size over `maxBytes` (AC-4 handles it).
  - Given a state directory whose questions log and action log make the
    untrimmed snapshot larger than 300000 bytes, then `buildConsoleState`
    returns a snapshot of at most 300000 bytes that carries `trimmed` and is
    valid against the schema.
- AC-3. **A cut snapshot is logged once.** Given the snapshot the pusher is
  about to send carries `trimmed` and the one it built for its previous
  attempt did not (or there was none), then the pusher logs `{ kind:
  "console", status: "snapshot-trimmed", trimmed, limit_bytes }` once; given
  later snapshots also carry `trimmed`, with the same counts or others, then
  it logs nothing more; given a later snapshot carries none, then it logs
  `{ kind: "console", status: "snapshot-fits" }` once. The push itself goes
  on as spec 051 AC-3 says.
- AC-4. **The pusher sends nothing over the bound.** Given the snapshot to
  send has a size over `SNAPSHOT_MAX_BYTES` (only possible when
  `fitSnapshot` removed all it may), then the pusher makes no request, the
  attempt counts as a failed push, and its `push-failed` record has the
  reason `snapshot over 300000 bytes after trimming` and a `bytes` field
  with the size. The reason does not vary with the size, so the record is
  logged once while the condition lasts (spec 051 AC-3: once per change of
  outcome), the push is tried again at the next tick, and a snapshot that
  fits again is pushed and logged as `push-recovered`.
- AC-5. **A refused push says why in the log.** Given `PUT /state` answers
  with a status that is not 2xx and a body, then the `push-failed` reason is
  `PUT /state answered <status>: <text>`, where `<text>` is the body with
  every occurrence of the API key replaced by `[redacted]`, then line breaks
  replaced by spaces, then cut to its first 200 characters; the key is
  replaced before the cut, so a key that straddles the cut is not logged in
  part. Given an empty body, or a body that cannot be read, then the reason
  is `PUT /state answered <status>` as today. Given a non-2xx answer whose
  body contains the API key (a gateway or proxy error quoting the request's
  `authorization` header, or an endpoint that echoes the request), then the
  `push-failed` reason contains `[redacted]` and not the key, and no log
  line contains the key; the same holds when the key starts before the
  200th character of the body and ends after it. The existing test of spec
  051 AC-1 still passes with a failing answer that has a body.

**The hosted side**

- AC-6. **The API refuses what the table cannot hold, and says so.** Given a
  `PUT /state` with a valid key whose parsed body has a size over
  `STATE_MAX_BYTES` (390000, a constant exported from
  `console/api/handlers.ts`), then the handler answers 413 with the text
  `snapshot too large: over 390000 bytes`, and does not call `putState`: the
  stored snapshot and its time are what they were, so `GET /state` keeps
  returning the earlier snapshot with a growing age. Given a size of exactly
  `STATE_MAX_BYTES` or less, then it is stored and answered 200 as today.
  The check runs after the key check, so a request without the key is
  answered 401 whatever its size.

## 4. Design notes (agent's calls)

- **What was measured.** The issue's sizes were an estimate. On the
  scheduler's state of 2026-12-10, six weeks after the first question: 23
  questions, all answered, come to about 49 KB in the snapshot (median 1.9
  KB each, the largest 5.7 KB); 143 actions come to about 43 KB (mean 0.3
  KB, the largest 1.4 KB); the 52-week report of 9 metrics is 27 KB (3 KB a
  metric, 53 buckets each). Questions arrive at about four a week, so
  `questions` alone grows by about 8 KB a week, and with 200 actions and the
  report beside it the snapshot would pass 400 KB within about eight months.
  The console is deployed, so this would have happened in use.
- **Why a count bound is not enough.** Fifty answered questions at the
  largest size seen are 285 KB and 200 actions at the largest size seen are
  280 KB; an action's `why` and a question's text have no length limit. The
  count bound of AC-1 keeps the usual snapshot small (about 100 KB for
  `questions` at today's sizes); only the byte bound of AC-2 makes the size
  a guarantee.
- **Why a bound and not parts or compression.** Both of the issue's other
  directions keep everything and move the limit: gzip would buy a factor of
  five to ten, and parts would raise the ceiling to Lambda's 6 MB request,
  at the price of a multi-item write that must be made atomic and cleaned
  up. Neither is a bound, so each would still need one, and the app reads
  the whole snapshot on every poll, so a snapshot of megabytes is a cost on
  the phone too. Nothing is lost by cutting: an answered question's record
  is its GitHub comment and the questions log, the action log keeps every
  action, and spec 051 already cuts `actions` and `changes`. If older
  answered questions are wanted on the console later, that is a paged route
  and a screen change, a spec of its own.
- **The order of the cut.** What the maintainer acts on is never cut:
  unanswered questions, running claims, agents and parameters. Answered
  questions go first because they are the largest entries and the least
  acted on; then old actions (an undo of an action more than a few dozen
  back is rare, and the command line still has it); then old changes (the
  screens need the recent ones, to show a pending change's outcome); the
  metrics report last, because History has an empty state for a missing
  report and the tiles are separate fields. After step 4 only unanswered
  questions, claims, agents and parameters remain; those passing 300 KB
  would need some fifty long questions open at once, so AC-4 makes that case
  loud rather than this spec designing a further cut.
- **The two limits.** DynamoDB counts an item's attribute names and values
  in UTF-8 bytes against "400 KB". `STATE_MAX_BYTES` is 390000 so the check
  holds whether that means 400000 or 409600 bytes and leaves room for the
  item's other attributes (`pk`, `sk`, `at`, under 50 bytes). The handler
  measures the string `putState` stores, the `JSON.stringify` of the parsed
  body. `SNAPSHOT_MAX_BYTES` is 300000 so the scheduler stays well inside
  the hosted limit and the two constants need not move together; they live
  in two packages that do not import each other.
- **Where the cut happens.** In `buildConsoleState`, not in the pusher, so
  the laptop fallback `console state` prints what the console receives, and
  the pusher's comparison with the last pushed snapshot is over the cut
  document. `trimmed` holds counts and no byte size, so a snapshot that is
  cut does not differ from the last pushed one at every tick for that field
  alone.
- **Visible where.** The cut is in the snapshot itself (`trimmed`, printed
  by `console state`) and in the service log (AC-3). A push the API refuses
  names the cause in the log (AC-5, AC-6) and no longer reads as a bare 500
  from DynamoDB. The console marks a stale snapshot on every screen already
  (spec 051 AC-14). A screen note that the lists were cut would be a
  `web-ui` change with its own design; with the cut taking only what GitHub
  and the laptop keep, it is left out.
- **What takes effect when.** AC-1 to AC-5 run in the scheduler and
  take effect when it restarts after the merge; they alone keep every push
  inside the item limit, against the API as it is deployed today. AC-6 is
  the hosted side's own guard, for a scheduler and an API of different
  versions; it takes effect at the next `console deploy`. Until then an
  oversized `PUT`, which the scheduler no longer sends, would be answered
  500 as today. The implement stage does not deploy.
- **Earlier text.** Spec 051 AC-2's `questions` bullet ("one per
  `question_comment_id`") now holds for the unanswered questions and the 50
  answered last; AC-3's push sends nothing over the bound and its failure
  reason carries the answer's text; AC-6's `PUT /state` may answer 413. Each
  carries a mark pointing here.

## 5. Interfaces and files

- `tools/scheduler/src/console/state.ts`: `ANSWERED_QUESTIONS_KEPT`, the cut
  in `questions()` (AC-1); `SNAPSHOT_MAX_BYTES`, `fitSnapshot`, and
  `buildConsoleState` returning through it (AC-2).
- `tools/scheduler/src/console/push.ts`: the `snapshot-trimmed` and
  `snapshot-fits` records (AC-3), no request over the bound (AC-4), the
  answer's text in the failure reason (AC-5).
- `schemas/scheduler/console-state.json`: the optional `trimmed` object
  (AC-2).
- `console/api/handlers.ts`: `STATE_MAX_BYTES` and the 413 (AC-6).
- `console/src/shared/api/types.ts`: `trimmed?` on `ConsoleState`; no other
  file under `console/src/` changes.
- Tests: `tools/scheduler/test/console.test.ts` (AC-1 to AC-5),
  `tools/scheduler/test/schema.test.ts` (a snapshot with `trimmed` is valid,
  one with an unknown key inside `trimmed` is not), `console/test/api.test.ts`
  (AC-6).
- `tools/README.md`: one sentence beside the `console` block, that the
  snapshot is cut to 300000 bytes and how the log shows it.

Sensitive paths (`agents/sensitive-paths.txt`, `tools/scheduler/`): the
implementation changes `tools/scheduler/src/console/state.ts`,
`tools/scheduler/src/console/push.ts` and files under
`tools/scheduler/test/`, so the security review runs on its PR (spec 006
AC-9). No file under `agents/` or `.github/`, no `vitest.config.*`,
`package.json` or `pnpm-workspace.yaml`, and no dependency is changed or
added.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean.
  The console package's own suite, typecheck and lint run inside `pnpm test`
  through `tools/scheduler/test/console-package.test.ts` (spec 051 section
  6), which is how the AC-6 test in `console/test/api.test.ts` is reached.
- The tests named in section 5 cover every "Given" of section 3: the 60 and
  3 questions of AC-1; for AC-2 the unchanged snapshot, each step of the
  cut with what remains, the case nothing more can be cut from, and a state
  directory whose logs exceed the bound; for AC-3 one `snapshot-trimmed`
  over several cut pushes with differing counts and one `snapshot-fits`
  after; for AC-4 no `PUT` recorded by the fake network, one `push-failed`
  over several ticks with differing sizes, and `push-recovered` after; for
  AC-5 the reason with and without a body, a body that contains the API
  key (the reason holds `[redacted]` and no log line holds the key), and a
  body whose key straddles the 200th character (no part of the key that
  the cut leaves is logged); for AC-6 the 413 with the stored
  snapshot and its age unchanged, the boundary size stored, and 401 without
  the key.
- The existing tests of spec 051 in both files pass unchanged, apart from
  any that asserts a `push-failed` reason for an answer that has a body.
- The implementation runs nothing against the deployed console.

## 7. Open decisions

None.
