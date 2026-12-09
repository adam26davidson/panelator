# 195. The merges file, the AWS cap-hit finding's month events and the contacts log are read through the tolerant JSONL reader

Status: written 2026-12-09 from the delivery-system design for issue #414;
specs derived from that design need no maintainer approval (design section
11). Amends no earlier criterion and marks no earlier spec: it follows up
the readers that
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
section 2 left out of its scope and asked a finding to name, and keeps the
file formats, the readers' results over well-formed files and the
behaviour of spec 103's reader as they are.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(appending a line is the state directory's durability primitive, so a crash
leaves a torn line; the events files are indexed by byte offset);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-1 and AC-2 (`readJsonLines` in `tools/scheduler/src/state/jsonl.ts`: a
torn line is skipped, a NUL-prefixed record is recovered, nothing is written
back, and each read that skipped or recovered a line reports one
`jsonl-skipped-lines` record) and AC-4 (infra health files a finding when
the same torn lines recur in its reports);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-8 (the cap-hit notification and
the planning-failure finding);
[083-contact-records-leave-the-action-log](../083-contact-records-leave-the-action-log/spec.md)
(the contacts log and the `contacts log` command).

## 1. Goal

One torn line in `merges.jsonl`, in a month's events file or in the
contacts log no longer makes the code that reads it throw. The three
remaining strict readers of appended JSONL state files read through spec
103's `readJsonLines`: they skip a line that is not a JSON object once its
leading NUL bytes are stripped, recover a record those NULs precede, write
nothing back, and report what they skipped as `jsonl-skipped-lines`.

### What happens today (spec agent's reading of the issue and the code, 2026-12-09)

- `recentMerges` in `tools/scheduler/src/state/merges.ts` runs `JSON.parse`
  on every line of `merges.jsonl`. It is awaited inside the shortlist of
  `tick()` in `src/service/loop.ts` (the `rankIssues(..., await
  recentMerges(...))` call), which is outside the per-issue `try` of
  `grantChain`. A throw there leaves the slot-granting loop and `tick()`;
  `run()` catches it and logs `{ kind: "error" }`. So on every tick with an
  eligible issue, no issue is ranked or claimed, and the granting stops for
  the rest of that tick (a standing agent granted earlier in the same tick
  still starts). This lasts until the file is repaired by hand.
- `monthEvents` in `src/aws/cost.ts` reads `events/<month>.jsonl` with the
  same strict parse. Only `judge()` calls it, on the cap-hit path, after
  the `aws-cap-hit` notification is sent and before the planning-failure
  finding is appended and `hit: true` is written to the notices. A torn
  line in that month's file makes the cap hit throw there: no finding is
  filed, the notices are not written, and the next pull sends
  `aws-cap-hit` again and throws again. The pull and the thresholds do not
  read the events file.
- `readContactLog` in `src/contacts/log.ts` parses the contacts log the same
  way; `panelator-scheduler contacts log` fails on a torn line.

### The fix

*(agent's call)* Each reader calls `readJsonLines` from
`src/state/jsonl.ts` and keeps its own filter and result type. Each passes
a `log` so a skip is reported in the service log, where spec 103's infra
health limit (its AC-4) already turns a recurring report into a finding,
with the repair rule that `events/*.jsonl` is never edited.

`recentMerges` runs on every tick with an eligible issue (every 45 s at
the default `poll_interval_s`), so an unthrottled report would write about
1,900 identical service-log lines a day for one torn line. Its reports go
through a throttle: the same report for the same file is written at most
once an hour. An hour keeps at least two reports in any 24-hour window
while the line stays torn, which is what spec 103 AC-4 needs to file its
finding, and costs 24 lines a day. The month events and contacts log reads
are rare (a cap hit is at most once a month; the command runs when the
maintainer types it) and report on every read, as spec 103's readers do.

`monthEvents` only reads. It must never write the events file back:
`index.sqlite` stores byte offsets into it (ADR 0002, spec 103 section 1).
`readJsonLines` writes nothing, so this holds by construction.

Nothing here is a product decision or a large technical decision: the
reader exists, the formats are unchanged, and the readers are internal to
the scheduler.

## 2. Out of scope

- Spec 103's reader and its behaviour (`src/state/jsonl.ts`'s
  `parseJsonLine`, `readJsonLines`, `readRecentJsonLines`, the report's
  fields): unchanged. This spec adds one helper beside them (AC-4).
- `src/events/backfill.ts`, `src/events/index.ts` and
  `src/state/questions.ts`: they already skip a line they cannot parse.
- Repairing any file on disk. `events/2026-11.jsonl` line 13167 stays torn,
  as spec 103 section 2 records; this spec only makes the cap-hit evidence
  read past it.
- What `recentMerges` does with a parseable record whose `at` does not
  parse or whose `cls` is `none` (today the first is counted as recent and
  the second counts toward no class): unchanged.
- Validating contacts log lines against `contacts-log-entry` on read: the
  reader returns parseable objects as today's reader does; the writer
  validates.
- The writers (`appendMerge`, `record`, `appendContactLog`): unchanged.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

The terms *NUL-only line*, *NUL-prefixed record*, *torn line*, *skipped*,
*recovered* and *the report* are spec 103 section 3's. "Given" states use
temporary state directories written by the tests, as `fetch.test.ts`,
`aws.test.ts` and `contacts-log.test.ts` do today.

- AC-1. **The shortlist counts merges over a torn `merges.jsonl`.** Given a
  `merges.jsonl` holding, in order, a feature merge two days old, a
  NUL-only line, a NUL-prefixed debt merge one day old, a truncated record
  (`{"issue":7,"pr":8,"cls":"feat`) and a feature merge with `work:
  "system"` one hour old, when `recentMerges(p, now, 14, log)` runs, then
  it returns `{ feature: 2, debt: 1, system: 1 }` and does not throw, and
  `log` received one `jsonl-skipped-lines` record naming `merges.jsonl`
  with `skipped` 2, `recovered` 1 and the offsets and 1-based `lines` (2,
  3, 4) of the three lines. The fourth parameter `log?: (rec:
  Record<string, unknown>) => void` is optional; without it the result is
  the same and nothing is reported. Given no file, the result is `{
  feature: 0, debt: 0 }` as today; given a read error other than `ENOENT`
  (for example `merges.jsonl` being a directory), `recentMerges` throws,
  where today it returns the empty counts (spec 103 AC-1's rule; a
  missing file is the only expected absence). The existing "counts recent
  merges by class" case in `fetch.test.ts` passes unchanged.
- AC-2. **A tick claims an issue over a torn `merges.jsonl`.** Given a
  service loop with one eligible issue and a `merges.jsonl` holding a
  NUL-only line between two valid records, when `tick()` runs, then the
  issue is claimed (it is in `info.claimed`), the tick's errors and the
  service log hold no error from the shortlist, and the service log holds
  one `jsonl-skipped-lines` record for `merges.jsonl`. When a second
  `tick()` runs ten minutes later (by the loop's clock) with the file
  unchanged, the service log still holds one such record; when a tick runs
  61 minutes after the first, it holds two. The loop passes `recentMerges`
  a logger made once per loop by AC-4's helper over `d.serviceLog.write`
  and `d.now`. Before the change this test fails: the tick throws on the
  NUL-only line and nothing is claimed.
- AC-3. **A cap hit files its finding over a torn events file.** Given an
  AWS context whose month's events file holds an `aws.cost` event, a
  NUL-only line, a NUL-prefixed `aws.cost` event and a truncated line, and
  a pull whose actual reaches the cap with `hit` not yet noticed, when
  `judge()` runs with `pulled: true`, then it does not throw; the
  `aws-cap-hit` notification is sent once; one planning-failure finding is
  appended whose `evidence` holds both `aws.cost` payloads (the recovered
  one included) in file order; the notices are written with `hit: true`
  and `cap80: true`; and `ctx.log` received one `jsonl-skipped-lines`
  record naming the events file with `skipped` 2 and `recovered` 1. The
  events file's bytes after the run equal its bytes before (compared in
  the test). `monthEvents` reads through `readJsonLines` (it becomes
  async, awaited before the finding is built) and keeps its filter: the
  `payload` of each record whose `kind` is `aws.cost`. Given no events
  file for the month, the payloads are the empty list as today. Before the
  change this test fails with `Unexpected token '\u0000'` and no finding.
- AC-4. **One throttle for a reader that runs every tick.**
  `throttleSkipReports(log, now, everyMs = 3_600_000)` in
  `src/state/jsonl.ts` returns a logger `(rec) => void`. Given a record
  whose `kind` is `jsonl-skipped-lines`, it passes the record to `log`
  unless the last record it passed for the same `file` had the same
  `skipped`, `recovered` and `offsets` and was passed less than `everyMs`
  before `now()`; a record that differs in any of these, for the same file,
  is passed at once. A record of any other kind is passed unchanged. Its
  memory is the returned function's own (one entry per file), so two
  loggers made by two calls do not share it. `jsonl.test.ts` covers: the
  same report twice within the hour (one write), after the hour (two),
  with a changed offset within the hour (two), for two files (one each),
  and a record of another kind (passed).
- AC-5. **`contacts log` reads a torn contacts log.** Given a contacts log
  holding a `refused` line, a NUL-only line, a NUL-prefixed `removed` line
  and a truncated line, when `readContactLog(paths, since, log)` runs, then
  it returns the `refused` and the `removed` lines in file order, filtered
  by `since` as today, and `log` received one `jsonl-skipped-lines` record
  naming the contacts log with `skipped` 2 and `recovered` 1. The third
  parameter `log?` is optional, as in AC-1. `panelator-scheduler contacts
  log` (`bin/scheduler.ts`) passes a logger that writes the record to the
  service log at `paths.serviceLog` and prints one line to stderr,
  `contacts log: skipped <n>, recovered <m> line(s) at byte offsets
  <offsets>`, then prints the records to stdout as today, and exits 0.
  The existing `contacts-log.test.ts` and `contacts.test.ts` cases pass
  unchanged.
- AC-6. **No strict reader of an appended state file is left.** After the
  change, `grep -rnE 'JSON\.parse' tools/scheduler/src/state/merges.ts
  tools/scheduler/src/contacts/log.ts` finds nothing, and `monthEvents` in
  `tools/scheduler/src/aws/cost.ts` calls no `JSON.parse` and no
  `readFileSync`.

## 4. Interfaces and files

- `tools/scheduler/src/state/jsonl.ts`: `throttleSkipReports(log: (rec:
  Record<string, unknown>) => void, now: () => Date, everyMs?: number):
  (rec: Record<string, unknown>) => void` (AC-4). Nothing else changes.
- `tools/scheduler/src/state/merges.ts`: `recentMerges(p, now, days = 14,
  log?)` reads through `readJsonLines<MergeRecord>(file(p), { log })`
  (AC-1).
- `tools/scheduler/src/service/loop.ts`: one throttled logger per loop,
  made from `throttleSkipReports((rec) => d.serviceLog.write(rec), d.now)`
  (a private field set in the constructor), passed to `recentMerges` in the
  shortlist (AC-2).
- `tools/scheduler/src/aws/cost.ts`: `monthEvents(ctx, month):
  Promise<unknown[]>` through `readJsonLines(file, { log: ctx.log })`; the
  `existsSync` check goes (the reader returns `[]` on `ENOENT`); `judge()`
  awaits it before the `appendFindings` call (AC-3).
- `tools/scheduler/src/contacts/log.ts`: `readContactLog(paths, since?,
  log?)` through `readJsonLines<ContactLogLine>(paths.contactsLog, { log
  })` (AC-5).
- `tools/scheduler/bin/scheduler.ts`: the `contacts log` command's logger
  (AC-5).
- Tests: `tools/scheduler/test/fetch.test.ts` (AC-1, beside the existing
  merges case), a loop test (`loop-*.test.ts` or `tick-errors.test.ts`,
  where the implementer finds a claim fixture that fits) (AC-2),
  `aws.test.ts` (AC-3, in the thresholds block), `jsonl.test.ts` (AC-4),
  `contacts-log.test.ts` (AC-5).
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` is a sensitive path; the security review applies to the
implementation PR (spec 006 AC-9). The change reads three of the
scheduler's own state files more tolerantly and writes an existing kind of
service-log record from three more places. It changes nothing in the
sensitive-path list, the security review's criteria or instructions, what
routes a sensitive diff to the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec, and it does
not touch the contacts check (`checkContact`) or what it refuses.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry.
- AC-1 to AC-5: the test cases named in section 4. AC-1, AC-2, AC-3 and
  AC-5 each fail on `main` before the change (the test copied over) with
  `Unexpected token '\u0000'` or, for AC-2, with nothing claimed.
- AC-6: the grep returns nothing; reading `monthEvents` shows the reader
  call.
- Live, after the implementation merges: nothing changes while the three
  files hold no torn line (none is known in `merges.jsonl` or the contacts
  log today). At the next AWS cap hit in a month whose events file holds a
  torn line, the planning-failure finding is filed and one
  `jsonl-skipped-lines` record for that events file is in the service log.

## 6. Open decisions

None.
