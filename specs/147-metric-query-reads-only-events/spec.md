# 147. The metrics loader rejects a query that reads any table but `events`, pragma table-valued functions included

Status: written 2026-12-06 by the spec stage for issue #318 (the metrics
loader accepts `FROM pragma_table_list` despite spec 027 AC-1's
events-table-only rule). A spec derived from its parent design needs no
maintainer approval of its own (delivery-system design section 11). It marks
one unit of [027-metrics](../027-metrics/spec.md): AC-1, which AC-2 here
amends to say that a table-valued function reading only its arguments
(`json_each`, `json_tree`) is not another table. Spec 027 is built (PR #260
merged, issue #94 closed), so the mark is the plain one.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [027-metrics](../027-metrics/spec.md) AC-1 (a metric query
may read the `events` table only, and the loader rejects one naming another
table); [026-event-store](../026-event-store/spec.md) AC-3 (the `events`
table and the index's `meta` table);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(a metric is a SQL query over the index); delivery-system design section 7.

## 1. Goal

Spec 027 AC-1 says a metric query "may read the table of spec 026 AC-3 only:
a query naming another table ... is rejected by the loader". The loader
(`checkQuery` in `tools/scheduler/src/metrics/definitions.ts`) enforces that
by text: `assertReadOnlySelect` rejects the words `pragma` and `meta` and the
prefix `sqlite_`, and any other table fails to prepare against an in-memory
database holding only `EVENTS_TABLE_SQL`. SQLite's eponymous virtual tables
exist on every connection, so a query reading one prepares and passes:
`pragma_table_list`, `pragma_table_info('meta')` (`\bpragma\b` does not
match before `_`), and `dbstat`, which the issue does not name but which
the stage confirmed passes the same way on the project's Node 26.

After this spec the loader checks the tables the prepared statement reads,
not only the words in its text: a query that reads anything but `events` is
rejected naming what it read. The effect of the hole was small, since those
functions only read metadata and the index is opened read-only for metrics,
so this is a bug fix, not a security finding.

### Why the prepared statement and not a wider pattern *(agent's call)*

The issue offers two fixes: widen the pattern (for example
`/\bpragma_?\w*/i`) or check the tables a prepared statement reads. A pattern
answers only for the names someone thought of: `dbstat` already slips past
the issue's suggested one, and so would any eponymous virtual table a later
SQLite build adds. SQLite reports every table a statement reads to an
authorizer callback (`SQLITE_READ`, with the table name) while it prepares,
and `node:sqlite`'s `DatabaseSync.setAuthorizer` (Node 26, the scheduler's
engine floor in `tools/scheduler/package.json`) exposes it. The stage checked
on Node 26.13: `pragma_table_list`, `pragma_table_info`, `dbstat` and
`sqlite_schema` (as `sqlite_master`) each report a read under their own name;
a CTE reports the reads of its body against `events`, not its own name; and
every one of the nine definitions in `agents/metrics/` reads `events` and
nothing else. The authorizer is therefore the check that matches AC-1's
wording, "a query naming another table", for every table, and it costs one
callback on a database that already exists for the prepare check. The text
checks stay as they are: they still reject a second statement and the
writing keywords before anything is prepared.

## 2. Out of scope

- **`events query`**, the maintainer's command of spec 027 AC-6. It does not
  call `assertReadOnlySelect` today and is not a metric definition; whether
  it should be held to the events-only rule is not this issue.
- **Computing metrics.** `computeMetrics` runs definitions the loader has
  already accepted, against the index opened read-only; it is unchanged.
- **Functions.** Scalar functions (`json_extract`, `strftime`, ...) are not
  tables and stay allowed; no function is denied here.
- **The text checks of `assertReadOnlySelect`.** Their patterns and messages
  stay as on `main`.
- **The seed definitions.** None changes; AC-3 holds that they still load.

## 3. Acceptance criteria

- AC-1. **A query reading another table is rejected, naming it.** Given a
  definition whose `query` is otherwise valid (one `SELECT`, the columns
  `bucket, value, n`) but reads, in any position (its `FROM`, a join, a
  subquery or a CTE body), a table other than `events`, for example
  `SELECT name AS bucket, 1 AS value, 1 AS n FROM pragma_table_list`,
  `... FROM pragma_table_info('meta')` or `... FROM dbstat`, when
  `loadMetricDefinitions` loads it, then loading fails as every other
  definition failure does (spec 027 AC-1): the message names the file and the
  key `query` (`<dir>/<file>.yaml: query: ...`), and its reason reads
  `may read only the events table (reads <table>)`, with `<table>` the name
  SQLite reported, for example `pragma_table_list`. The check is made while
  `checkQuery` prepares the query on its in-memory database: an authorizer
  installed before the prepare records the table of every `SQLITE_READ`
  action and denies any read outside AC-2's list, so the statement never
  runs. A query the text checks already reject (a second statement, a writing
  keyword, `sqlite_`, `meta`) fails with its existing reason, as today.
- AC-2. **The events table and the JSON table-valued functions are allowed.**
  Given a query that reads `events`, directly or through a CTE or subquery,
  then the authorizer allows it. Given a query that reads `json_each` or
  `json_tree` over a column of `events` (for example
  `FROM events, json_each(events.payload)`), then it is allowed too: these
  functions read only their arguments, which come from `events`, so they read
  no other table and spec 027 AC-1's rule does not exclude them. They are the
  only names besides `events` the authorizer allows. Spec 027 AC-1 carries a
  mark saying so.
- AC-3. **Every definition on `main` still loads.** Given the repository's
  `agents/metrics/` (the nine definitions of spec 027 AC-2), when the vitest
  registry test loads it, then it loads as before and the metric values
  match the fixture's `expected.json` unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/metrics/definitions.ts`. `checkQuery` installs an
  authorizer on its in-memory `DatabaseSync` (`db.setAuthorizer`, with
  `constants` from `node:sqlite`) after `db.exec(EVENTS_TABLE_SQL)` and before
  `db.prepare(query)`: for `SQLITE_READ` it returns `SQLITE_OK` when the
  table is `events`, `json_each` or `json_tree`, and otherwise records the
  name and returns `SQLITE_DENY`; every other action returns `SQLITE_OK`.
  When the prepare throws and a denied name was recorded, `checkQuery` throws
  `may read only the events table (reads <name>)` in place of SQLite's own
  message (`access to <table>.<column> is prohibited`); the loader's existing `fail("query", ...)` adds the file
  and key. The allowed names are one exported constant beside `GOALS`.
  `assertReadOnlySelect` is unchanged.
- `tools/scheduler/test/metrics.test.ts`. The `it.each` of "definition
  checks" gains cases rejecting `pragma_table_list`, `pragma_table_info('meta')`
  and `dbstat`, each asserting the file, the key and `reads <table>`
  (AC-1), and one reading `events` joined with `json_each(events.payload)`
  that loads (AC-2). The existing cases and the seed-set tests stay (AC-3).
- `specs/027-metrics/spec.md`. AC-1 carries the mark of AC-2 here (this spec
  PR).

Both code paths are under `tools/scheduler/`, a sensitive path, so the
implementation PR gets the security review.

## 5. Verification

`pnpm test` from the repo root. It runs the scheduler's vitest suite,
including the new and existing "definition checks" cases and the seed-set
tests of `metrics.test.ts` over the repository's `agents/metrics/`. The
review reads `checkQuery` against AC-1 and AC-2: the authorizer is installed
before the prepare, allows reads of `events`, `json_each` and `json_tree`
only, and the message names the table read.

## 6. Open decisions

None.
