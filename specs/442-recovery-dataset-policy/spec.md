# 442. A recovery policy the catalog is checked against, a private capture plan and a redacted summary

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1208 (its planned child `recovery-dataset-policy`). Marks
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-6 and
AC-8 (built) and
[441-recovery-disk-headroom](../441-recovery-disk-headroom/spec.md) AC-3 (not
yet built: its issue #1207 is open).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data only, no live state, inventory is not consent to
copy), 3 (each dataset's privacy class, snapshot method, frequency, retention
and recovery priority or an exclusion and its reason; the recovery targets and
the modelled recovery points; unknown coverage is not healthy; when evidence
was obtained) and 4 (SQLite online snapshots, committed JSONL prefixes, what a
private manifest records); section 5 for the rule that only bounded
allowlisted summaries are published;
[recovery data inventory](../431-recovery-data-inventory/spec.md) (the catalog
and the report this spec reads).

## 1. Goal

Spec 431 gave the repository a catalog of datasets and an inventory report.
The catalog says, for each dataset, a snapshot method, a frequency, a retention
model and a priority, but nothing says what those words promise, nothing checks
that one entry's values fit together, and two entries still say `undecided`.
Nothing turns an inventory report into the list of what a capture would copy.

This spec adds three things to `tools/recovery/`:

- a **policy file**: the recovery targets of each priority, the recovery points
  each retention model keeps, the contract of each snapshot method and the
  privacy classes that may be captured, written out as reviewed text;
- a **conformance check** of the catalog against the policy, with the two
  undecided entries of the catalog decided so that the catalog on `main`
  conforms;
- a **plan command** that reads the policy, the catalog and one inventory
  report, decides for each dataset whether it is captured, denied, excluded or
  absent, and prints either a private capture plan or a redacted summary. What
  is not classified, not conforming, not freshly evidenced or evidenced twice
  is denied, never planned by a guess.

Everything is built and tested with synthetic files. The command copies
nothing and a plan authorizes no copy.

## 2. Out of scope

- Any capture, snapshot, copy, hash, upload or restore, and the engine that
  will carry out a contract (`recovery-local-engine`). This spec states each
  contract as data; nothing here executes one.
- Running the command on an inventory report of a real root, or on the
  scheduler's state. No stage, test, workflow or service does, and nothing in
  the scheduler, the stage prompts or CI calls the command.
- The reviewed dataset allowlist, the measured change rate, the destination and
  the maintainer's approval that the design requires before a real upload
  (design section 2). A plan and a `ready: true` are none of these.
- A forced change of any store's format. The policy holds no rule on how a
  dataset is stored; the event store stays JSONL and its SQLite index stays
  rebuilt from it (AC-3).
- A change of the catalog's format, of the inventory command or of its report.
  The catalog keeps version 1 and its keys; the value `undecided` stays in the
  format and the inventory's gap `policy-undecided` stays as spec 431 has it.
- Classifying each secret as recovered or reissued (`recovery-secret-custody`),
  disk headroom (spec 441), the scheduler's own checkpoint
  (`recovery-scheduler-checkpoint`), Git bundles and hosting exports
  (`recovery-git-archive`), health events and the console
  (`recovery-health-alerts`, `recovery-console`), and the rule that a new store
  must be cataloged (`recovery-store-governance`).
- Evidence of remote protection or of a verified restore. A report that claims
  either state is denied (AC-7): no child has yet defined such evidence.

## 3. Acceptance criteria

### The policy

AC-1. **The policy file and its validation.** Given
`tools/recovery/policy.yaml`, when `loadPolicy` reads it, then it returns the
policy or a list of problems. The file is a YAML mapping with exactly these
keys:

| Key | Value | On `main` |
|---|---|---|
| `version` | the integer 1 | 1 |
| `evidence` | `{ max_age_s, max_future_s }`: integers, 60 to 2592000 and 0 to 3600 | 86400 and 300 |
| `capture_privacy` | non-empty list of distinct values from `public`, `internal`, `private` | all three |
| `frequencies` | mapping of `hourly`, `daily`, `on-creation` (any of them, at least one) to `{ interval_s, growth }` | below |
| `priorities` | mapping of `critical`, `standard` (either or both) to `{ rpo_s, rto_s, frequencies }` | below |
| `retention` | mapping of `modelled-default` to `{ hourly, daily, weekly, monthly, keep_last_usable }` | 24, 14, 8, 12, `true` |
| `snapshots` | mapping of `file-copy`, `jsonl-prefix`, `sqlite-online`, `writer-checkpoint`, `git-bundle`, `export` (any of them, at least one) to a contract (AC-3) | all six |

`interval_s` is an integer above 0, or `null` for `on-creation` and for no
other; `growth` is a non-empty list of distinct values from the catalog's
`growth` enumeration, the growth a dataset must have to take that frequency.
`rpo_s` is an integer above 0, `rto_s` an integer above 0 or `null`, and a
priority's `frequencies` is a non-empty list of distinct keys of `frequencies`.
The four retention counts are integers from 0 to 1000. On `main`:

| | `interval_s` | `growth` |
|---|---|---|
| `hourly` | 3600 | all four |
| `daily` | 86400 | all four |
| `on-creation` | `null` | `append`, `static` |

| | `rpo_s` | `rto_s` | `frequencies` |
|---|---|---|---|
| `critical` | 3600 | 14400 | `hourly` |
| `standard` | 86400 | `null` | `daily`, `on-creation` |

These are the design's initial targets (at most one hour of critical loss, 24
hours for other scheduled data, four hours to restore critical delivery
capability, evidence captured on creation) and its modelled recovery points.
*(agent's call)*: `max_age_s` is one day, because a plan sized from a listing
older than the loss window of the data it plans would promise more than was
seen; `max_future_s` allows five minutes of clock difference.

`loadPolicy` refuses, each problem naming the key at fault by its fixed name
and never a value or an unknown key's text:

- text that is not YAML or not a mapping, a missing, extra or mistyped key at
  any level, a `version` other than 1, a number outside its range, an empty or
  repeated list, an unknown enumeration value or mapping key;
- `secret` in `capture_privacy`;
- a retention model whose `keep_last_usable` is not `true`, or whose four
  counts are all 0: the last usable recovery point is never expired;
- a priority that allows a frequency whose `interval_s` is above its `rpo_s`;
- `on-creation` with an `interval_s`, or another frequency without one;
- a contract that breaks one of the fixed pairings of AC-3.

The policy on `main` loads with no problem, and a test holds that and the
values of the three tables.

AC-2. **The catalog is decided.** Given `tools/recovery/catalog.yaml`, when the
implementation lands, then no `protect` dataset holds `undecided`:

- `github-hosting-metadata` keeps `snapshot: export` and `frequency: daily`
  and has `retention: modelled-default` and `priority: standard`;
- `host-tool-versions` has `snapshot: export`, `frequency: daily`,
  `retention: modelled-default` and `priority: standard`;
- each has a `validation` and a `restore` sentence. The `restore` sentence of
  `host-tool-versions` says the listed versions are installed by hand and
  nothing is installed or started from the export; that of
  `github-hosting-metadata` says the export is for offline reading and is no
  authority for issue state (design section 5).

Nothing else in the catalog changes: no id, rule, treatment or other value, and
`version` stays 1. This amends spec 431 AC-6, which left every policy field of
`host-tool-versions` undecided for this spec. *(agent's call)*: both are
`standard` and `daily` because the design names configuration and Git exports
among the daily data, and `export` because neither has a file on the host that
a root could show.

AC-3. **The snapshot contracts.** Given a contract in `snapshots`, then it has
exactly the keys `source` (`local-root` or `adapter`), `consistency` (`file`,
`committed-prefix`, `online-snapshot`, `owner-checkpoint`, `bundle` or
`adapter-export`), `incomplete_tail` (`flag` or `none`), `manifest` (a
non-empty list of distinct values from `schema-version`, `counts`, `digests`,
`checkpoint`, always holding `digests`) and `growth` (as in AC-1: the growth a
dataset must have to take the method). `loadPolicy` refuses a policy in which:

- `sqlite-online` has a `consistency` other than `online-snapshot`, or a
  `manifest` without `schema-version`: an SQLite store is snapshotted online
  and never copied as an open file;
- `jsonl-prefix` has a `consistency` other than `committed-prefix`, an
  `incomplete_tail` other than `flag`, or a `manifest` without `counts`;
- `writer-checkpoint` has a `consistency` other than `owner-checkpoint`, or a
  `manifest` without `checkpoint`;
- `online-snapshot`, `committed-prefix` or `owner-checkpoint` is the
  `consistency` of any other method, or `flag` the `incomplete_tail` of a
  method other than `jsonl-prefix`;
- `export` has a `source` other than `adapter`, or another method has
  `adapter`.

On `main`:

| Method | `source` | `consistency` | `incomplete_tail` | `manifest` | `growth` |
|---|---|---|---|---|---|
| `file-copy` | `local-root` | `file` | `none` | `counts`, `digests` | all four |
| `jsonl-prefix` | `local-root` | `committed-prefix` | `flag` | `counts`, `digests`, `checkpoint` | `append` |
| `sqlite-online` | `local-root` | `online-snapshot` | `none` | `schema-version`, `counts`, `digests`, `checkpoint` | all four |
| `writer-checkpoint` | `local-root` | `owner-checkpoint` | `none` | `counts`, `digests`, `checkpoint` | all four |
| `git-bundle` | `local-root` | `bundle` | `none` | `counts`, `digests` | all four |
| `export` | `adapter` | `adapter-export` | `none` | `counts`, `digests` | all four |

A contract is what a later capture must honour for a dataset of that method;
this spec carries it into the plan (AC-8) and executes none. **No forced
migration:** neither `loadPolicy` nor `conform` reads anything that says how a
dataset is stored but its `snapshot`, and a test holds that on `main`
`scheduler-events` is `jsonl-prefix`, `scheduler-events-index` is excluded as
`rebuildable` and depends on `scheduler-events`, and no `protect` dataset is
`sqlite-online`. The `sqlite-online` contract is there for a store that is
SQLite already.

AC-4. **Conformance.** Given a valid catalog and a valid policy, when
`conform(catalog, policy)` runs, then it returns a list of problems, each
`{ dataset, key, code }` with a dataset id, a catalog key and one of these
codes, sorted by dataset, key and code, and empty when the catalog conforms.
For a `protect` dataset:

- `undecided`: one of its six policy fields is `undecided` (the key is the
  field);
- `priority-unknown`, `retention-unknown`, `snapshot-unknown`: the value is
  decided and is no key of the policy's `priorities`, `retention` or
  `snapshots`;
- `frequency-not-allowed`: its priority is known and its `frequency` is not
  among that priority's `frequencies`;
- `privacy-not-capturable`: its `privacy` is not in `capture_privacy`;
- `growth-not-accepted`: its `growth` is not in the `growth` of its frequency
  (key `frequency`) or of its snapshot method (key `snapshot`);
- `source-mismatch` (key `match`): its method's `source` is `local-root` and
  its `match` is empty, or `adapter` and its `match` is not;
- `saved-work-priority` (key `priority`): its `unique_work` is `saved` and its
  priority is known and its `rpo_s` is not the smallest of the policy's
  priorities.

For an `exclude` dataset:

- `disposable-saved-work` (key `exclusion`): its `exclusion` is `disposable`
  and its `unique_work` is `saved`;
- `rebuildable-from-unprotected` (key `depends_on`): its `exclusion` is
  `rebuildable` and one of its dependencies is neither a `protect` dataset
  without a problem nor a `rebuildable` dataset without a problem. A
  `rebuildable` dataset without dependencies has a `source_of_truth` other
  than `local` by spec 431 AC-4 and is no problem.

The catalog on `main` conforms to the policy on `main` with no problem, and a
test holds that. A fixture for each code holds the code, and a test holds that
no problem carries a value from the catalog but a dataset id and a key name.

### The command

AC-5. **Inputs are named, and nothing else is touched.** Given
`node tools/recovery/src/plan.ts --inventory <file> --root <kind>=<path>
[--root …] [--policy <file>] [--catalog <file>] [--emit summary|plan]`, when
it runs, then it reads the inventory file, the policy file (the package's own
unless `--policy` names another) and the catalog file (likewise), each at most
once and all three before it prints a document,
through one `readFile` function it takes as a parameter, and makes no other
file-system call: it never touches a root's path, lists a directory, writes,
renames, removes, spawns a process or opens a socket. Before it prints a
document it refuses, with exit status 2, an empty standard output and the one
line `plan: <code>` on standard error:

- `usage`: no `--inventory` or more than one, no `--root`, an unknown flag, a
  flag given twice other than `--root`, a `--root` without `=`, a kind that is
  no key of the catalog's `root_kinds`, an `--emit` other than `summary` (the
  default) or `plan`;
- `catalog-invalid` and `policy-invalid`: the file does not read or validate;
  one line `problem: <key>` follows on standard error for each problem of spec
  431 AC-4 or of AC-1, where `<key>` is the name of the catalog or policy key
  the problem concerns, or `file` when it concerns the file as a whole. A line
  never holds a dataset id, a root kind or the problem's sentence, since those
  are values taken from the file;
- `root-refused`: a root path that is not absolute, that holds a `.` or `..`
  segment or a doubled or trailing `/`, that is `/`, that is the home directory
  or an ancestor of it (as spec 431 AC-7 defines home), or that equals or lies
  inside another named root;
- `inventory-invalid`: the file does not read, or is not a JSON object with
  `format` `panelator-recovery-inventory`, `version` 1, a `catalog_version`
  equal to the catalog's, an `observed_at` that parses as a time, a string
  `host_label`, an array `roots` and an array `not_scanned`, where each root
  has an `index` equal to its position, a string `kind` and `status`, an object
  `unclassified` with an integer `entries` of at least 0, and an array
  `datasets` of objects with a string `id` and `state`, a boolean `complete`
  and `files` and `bytes` each `null` or an integer of at least 0. The command
  reads no other key;
- `roots-mismatch`: the named roots are not as many as the report's roots, or
  a kind differs from the report's at the same position.

An unexpected failure prints `plan: internal` and exits 2. No line on standard
error echoes an argument's value or a value from an input file. A test runs
the command with a recording `readFile` and finds exactly the three reads, and
the import reading of spec 431 AC-8 in `tools/recovery/test/scan.test.ts`
expects `["readFileSync"]` for the command's file and no `node:fs` import for
the three other source files this spec adds (`policy.ts`, `plan-build.ts` and
`roots.ts`), keeps what it expects of every
other file, and keeps its list of modules no source file may import. This
amends spec 431 AC-8 and spec 441 AC-3, which let `readFileSync` into the
catalog's file and the headroom command's file alone. The expectation for the
headroom command's file is added by spec 441's build, whichever of the two is
built first.

AC-6. **Fresh, stale and future evidence.** Given the report's `observed_at`
and the injected clock's time, then `age_s` is the whole seconds from the one
to the other, 0 when the report is ahead, and the evidence `status` is
`future` when the report is ahead of the clock by more than `max_future_s`,
`stale` when `age_s` is above `max_age_s`, and otherwise `fresh`. Tests hold
each boundary (equal is `fresh`, one second more is not).

AC-7. **One decision for each dataset, deny by default.** Given the catalog,
the problems of AC-4 and the report, then each catalog dataset gets one
`decision`, the first that applies, and its `reasons`, sorted:

1. it has a problem of AC-4: `deny`, with `nonconforming`;
2. its treatment is `exclude`: `exclude`, the one reason being its
   `exclusion`;
3. at least one of these holds: `deny`, with every one that holds:
   - `stale-evidence` or `evidence-from-future` (AC-6);
   - `no-evidence`: no root of the report holds a row for it (no root of its
     kinds was named, or its `match` is empty);
   - `state-unsupported`: one of its rows has a `state` other than
     `not-present`, `local-copy-only`, `denied` and `unknown`;
   - `state-denied`, `state-unknown`: one of its rows has that state;
   - `conflicting-roots`: more than one of its rows has a state other than
     `not-present`;
   - `evidence-incomplete`: a row in the state `local-copy-only` has
     `complete: false`, or `null` for `files` or `bytes`;
4. every one of its rows is `not-present`: `absent`, with no reason;
5. otherwise `capture`, from the root of its one `local-copy-only` row.

A row is an element of a root's `datasets` whose `id` is a catalog dataset
with a rule for that root's kind. What is no row is an input no entry
classifies, and is denied as a **denied input** `{ code, root, count }`:
`unknown-dataset` for a root's elements that are no row (`count` of them), and
`unclassified-entries` for a root whose `unclassified.entries` is above 0 (that
number). `ready` is true exactly when no dataset is denied and there is no
denied input. The command exits 0 when it printed a document with `ready:
true`, 1 when it printed one with `ready: false`, and 2 when it printed none.
With the catalog on `main` no run is ready, since the two `export` datasets
have no evidence; the tests reach `ready: true` with a fixture catalog.

Tests hold each decision and each reason alone, and these cases by name: a
report row with an id the catalog lacks; a dataset present under two roots of
one kind; a `protect` dataset with `snapshot: undecided` in a fixture catalog;
a report claiming `remotely-protected`; a stale report, in which every
`protect` dataset is denied and no capture is planned.

AC-8. **The private plan.** Given `--emit plan` and inputs that pass AC-5, then
the command writes one JSON document and a newline to standard output, with
these keys in this order and nothing else: `format`
(`panelator-recovery-capture-plan`), `version` (1), `authorizes` (the string
`nothing`), `policy_version`, `catalog_version`, `generated_at` (the injected
clock's time, ISO 8601 in UTC, to the second), `evidence` (`{ observed_at,
age_s, status, host_label }`), `roots` (each `{ index, kind, path }`, the path
as named), `targets` (for each policy priority, by ascending `rpo_s` and then by name,
`{ priority, rpo_s, rto_s }`), `datasets` (each catalog dataset once, sorted
by id: `{ id, decision, reasons, problems }`, `problems` being its codes of
AC-4, sorted), `captures`, `denied_inputs` (sorted by root and code) and
`ready`.

`captures` holds one element for each dataset decided `capture`, ordered by
ascending `rpo_s` of its priority and then by id, with: `dataset`, `root` (the
index), `sources` (for each of the dataset's rules of that root's kind, in the
catalog's order, the root's path joined with the rule's path, the path `.`
giving the root's path itself), `excludes` (sorted: the same join for every
rule of another dataset of that kind whose path lies beneath one of this
dataset's rule paths, so that a capture of the event store leaves its index
out), `privacy`, `priority`, `rpo_s`, `rto_s`, `frequency`, `interval_s`,
`retention` (`{ model, hourly, daily, weekly, monthly, keep_last_usable }`),
`snapshot`, `contract` (`{ source, consistency, incomplete_tail, manifest }`
from the policy), `depends_on`, `unique_work`, `files` and `bytes` (the row's).
The document holds no sentence of the catalog, no path of an input file and no
value of the report but those named here. Two runs with the same arguments,
inputs and clock print the same bytes.

AC-9. **The redacted summary.** Given `--emit summary` or no `--emit`, then
the command writes one JSON document and a newline to standard output, with
these keys in this order and nothing else: `format`
(`panelator-recovery-policy-summary`), `version` (1), `authorizes`
(`nothing`), `policy_version`, `catalog_version`, `generated_at`, `evidence`
(`{ observed_at, age_s, status }`), `targets` (as AC-8), `classes`, `reasons`
and `ready`. `classes` holds, in this order, one row for each policy priority
by ascending `rpo_s`, then `unclassified` (the `protect` datasets whose
priority is no policy priority) and `excluded` (the `exclude` datasets), each
`{ class, datasets, capture, deny, absent, exclude, bytes }`: counts of
datasets by decision, and the sum of `bytes` over the class's captures.
`reasons` holds `{ code, count }` for each reason code of AC-7 that at least
one dataset carries, the exclusion codes aside, and for each denied-input
code, sorted by code; `count` is the number of datasets, or of roots for a
denied input.

The summary is bounded and allowlisted: every key is one of those named here,
every number is an integer, and every string is `nothing`, the format's name,
a time in the form of `generated_at`, a priority name of the catalog's
enumeration, `unclassified`, `excluded`, one of the three statuses of AC-6 or
a reason code of AC-7. The module exports that vocabulary, and a test walks a
summary with every reason code and finds no other string. It holds no dataset
id, root kind, path or host label.

AC-10. **Redaction.** Given a fixture catalog whose dataset ids, root kinds,
owners and sentences hold a canary string, a policy and a report at paths
holding the canary, a report whose `host_label`, an unknown dataset id and an
extra key hold it, and roots whose paths hold it, when the command runs
(through its exported entry function with injected output, and once as a
child process on files in the test's temporary directory), then:

- with `--emit summary`, neither standard output nor standard error holds the
  canary, for a ready run, a run with every reason code, and each refusal of
  AC-5, including a `catalog-invalid` run on a copy of the canary catalog with
  a bad `growth` in a canary-named dataset (standard error then holds only
  `plan: catalog-invalid` and `problem: growth`);
- with `--emit plan`, standard error holds no canary, and standard output
  holds it only inside dataset ids, root kinds, root paths, the sources and
  excludes built from them and `host_label`: a second run, whose canary in
  those five places is another string, prints no occurrence of the first
  canary.

AC-11. **Nothing calls it, and the entry says what it is.** Given the
repository after the implementation, then the absence test of spec 431 AC-17,
unchanged, still passes. The `recovery/` entry of `tools/README.md` keeps
every sentence it has and gains, before its sentence on CI's typecheck: the
policy file and what it holds; the plan command's line; that it reads the
three files it is given and touches no root; that it denies by default what is
unclassified, nonconforming, stale or evidenced twice; that the summary is
redacted and the plan is private; the three exit statuses; and that a plan
authorizes no copy, and running the command on a report of a real root is the
maintainer's separately authorized act. A test holds the command line
`node tools/recovery/src/plan.ts --inventory <file> --root <kind>=<path>` and
the phrases `the plan is private` and `a plan authorizes no copy`.

## 4. Interfaces and files

The implementation adds, in the package of spec 431:

- `tools/recovery/policy.yaml` (AC-1, AC-3);
- `tools/recovery/src/policy.ts`: `loadPolicy(text)` returning the policy or
  its problems, and `conform(catalog, policy)` (AC-1, AC-3, AC-4);
- `tools/recovery/src/plan-build.ts`: `decide`, `buildPlan` and `summarize`,
  pure functions of the catalog, the policy, the parsed report, the named
  roots and the time, and the exported vocabulary of AC-9 (AC-6 to AC-9);
- `tools/recovery/src/roots.ts`: `checkRoots`, the root-path rules that AC-5
  shares with spec 431 AC-7, moved out of `tools/recovery/src/inventory.ts` and
  imported by both commands (AC-5);
- `tools/recovery/src/plan.ts`: the command and its exported entry function
  `main(argv, io)`, where `io` gives the output streams, the clock, the home
  directory, the environment and `readFile` (AC-5, AC-10);
- `tools/recovery/test/`: the tests of every criterion, with their helpers
  and fixtures. They write their input files under the test run's temporary
  directory and remove nothing outside it.

It changes these existing files:

- `tools/recovery/catalog.yaml`: the two entries of AC-2;
- `tools/recovery/test/catalog.test.ts`: the spec 431 AC-6 test that expects
  `undecided` in six fields of `host-tool-versions` expects the values of AC-2;
- `tools/recovery/test/scan.test.ts`: the import reading of spec 431 AC-8
  expects `readFileSync` in the plan command's file (AC-5);
- `tools/recovery/test/absence.test.ts`: the README test gains the assertions
  of AC-11;
- `tools/recovery/src/inventory.ts`: imports `checkRoots` from
  `tools/recovery/src/roots.ts` in place of its own copy; the inventory's
  behaviour and its tests stay as they are;
- `tools/README.md`: the entry's new sentences (AC-11);
- `tools/recovery/package.json`: its `description` may name the policy and
  the plan; nothing else in it changes.

The whole package is a sensitive path, so the implementation gets the security
review. The searches for tests that pin what this spec changes found the three
test files above and no other: the gap `policy-undecided` is tested with a
fixture catalog, the inventory test that no run on the catalog of `main` is
healthy still holds (two datasets keep no local root), no test names spec 441
yet, and no test outside the package reads the catalog's values. The catalog's
loader, the scanner, the report, the sensitive-path list, the CI workflow, the
workspace-config test, the lock file and the package's type-check
configuration are not changed: the package gains no dependency and its source
globs already cover the new files.

## 5. Design notes (agent's calls)

- **The catalog keeps the per-dataset values; the policy says what they
  mean.** Spec 431 put snapshot, frequency, retention and priority on each
  catalog entry. A second per-dataset list in the policy would say the same
  thing twice and let the two disagree. So the policy holds the rules by
  class, and the check is that each entry's values exist in the policy and fit
  together.
- **Problems and denials are different things.** A problem is a catalog entry
  that contradicts the policy; the test on `main` allows none, so a change of
  the catalog or the policy that breaks the fit fails `pnpm test`. A denial is
  the plan's answer to an input it cannot vouch for. One denied dataset does
  not stop the others from being planned, but the run is not ready.
- **One report, and the roots named again.** The inventory report holds no
  path by design, and a capture needs paths. The operator names the roots
  again, in the report's order, and the command checks count and kinds. It
  cannot check that a path is the one that was scanned; the plan records the
  report's time and label so that a reader can.
- **Two datasets evidenced under two roots are denied, not merged.** Two
  checkouts or two state directories of one kind may both be real; which one
  is the authority is not something a listing shows.
- **The summary has no dataset id.** Ids on `main` are public text, but
  `--catalog` takes any file, and the design asks for summaries bounded by an
  allowlist. A closed vocabulary is a property a test can hold for every
  future reason code.
- **The plan is printed, not written.** The package writes no file (spec 431
  AC-8); the operator redirects the plan to wherever private reports are kept.
- **`authorizes: nothing`.** Design section 2 says approval is never inferred
  from a successful dry run. The field puts that into every document a later
  tool or reader receives.
- **No ADR.** The spec makes no large decision: the targets and recovery
  points are the design's, and the rest is the form of one package's files.

## 6. Verification

- Tests that `pnpm test` runs, under tools/recovery/test/, hold every
  criterion: the policy on `main` and a fixture for each refusal of AC-1 and
  AC-3; the decided entries of AC-2 and that no `protect` dataset on `main`
  holds `undecided`; the three statements of AC-3 on the event store, its
  index and `sqlite-online`; conformance on `main` and a fixture for each code
  (AC-4); the recorded reads, each refusal and the import reading (AC-5); the
  boundaries of AC-6; each decision, reason and named case of AC-7; the keys,
  order, capture order, `sources`, `excludes` and byte-for-byte repeatability
  of AC-8; the keys and the vocabulary walk of AC-9; the canaries of AC-10;
  the README assertions of AC-11 and the unchanged absence test, whose scope
  is the four directories spec 431 AC-17 names, none of which this spec
  changes.
- CI's `node-e2e` job already runs the package's typecheck, which covers the
  new files.
- The implement stage runs the suite as AGENTS.md asks and reports its output
  in the pull request's description.
- The review reads, on the list of changed files it is handed, that the pull
  request changes nothing outside section 4's files; reads in the diff of the
  catalog that only the two entries of AC-2 change, and only in their six
  policy fields; and reads the policy file and the new sentences for a value,
  an account name or a host name. The security review reads the package as a
  sensitive diff.

## 7. Open decisions

None.
