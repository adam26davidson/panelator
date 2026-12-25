# 448. A store register checked against the catalog, and the rule that a new persistent store is classified by its owner

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1217 (its planned child `recovery-store-governance`). Marks
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-5
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data only, no live state, the existing sensitive-path and
security review rules apply) and 3 (a versioned catalog in which every dataset
has an owner, a privacy class, a treatment or an explicit exclusion with its
reason; unknown coverage is not healthy; inventory exposes gaps and does not
solve them by collecting everything);
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) (the
catalog, its loader and `resolve`);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) (the
conformance check that refuses `undecided`).

## 1. Goal

Spec 431 wrote the catalog of persistent delivery data and spec 442 checks its
entries against a policy. Neither makes anyone add an entry. The test of spec
431 AC-5 holds a literal list of the scheduler's state path keys as they were
when it was built, so a key added later fails nothing, and two have been added
since: `rigObservations` (spec 426) and `hardwareReminders` (spec 428) resolve
to no dataset on `main`. A key whose path happens to lie under an existing
rule is worse off: it joins that rule's dataset without anyone having decided
that it belongs there.

This spec makes classification a condition of adding a store:

- a **store register**, `tools/recovery/stores.yaml`, in which every store the
  repository's code declares is assigned to a catalog dataset by name, and in
  which every catalog dataset's classification (privacy, treatment, exclusion)
  is written a second time;
- a **check**, run by the test suite, that the register, the catalog and the
  code agree: a store the code declares and the register does not is a failure
  (missing), and so is a store or a dataset whose classification in the catalog
  no longer matches the register (changed);
- the two unclassified keys classified;
- a **rule for owners and reviewers** in `AGENTS.md` and a criterion for the
  spec review, covering the stores no static check can see.

Nothing here captures, copies or reads a store. The check reads two files of
the repository and the keys of one function.

## 2. Out of scope

- A change of the catalog's format, of `loadCatalog`, of the policy or of the
  conformance check (specs 431 and 442). The catalog keeps version 1 and its
  keys. What an owner documents for a store is the catalog entry those specs
  define (AC-5).
- Any change to `agents/sensitive-paths.txt`, to the security review's criteria
  or instructions, or to what decides that a diff gets the security review.
  Both files of the register and the catalog already lie under the listed path
  tools/recovery/, so every classification change already gets that review.
- A command, a CI step, a scheduler stage or a standing agent. The check is a
  test, carried by CI's required `test` check.
- Finding stores by reading source text for writes. Section 5 says why.
- Sources other than the scheduler's state paths. The register's format admits
  more (AC-1); each is added by the spec that gives its owner an enumerable
  declaration.
- A real inventory, capture, upload or restore, and any read of the scheduler's
  state directory or of another private directory (design section 2).
- `tools/README.md`, whose entry for the package spec 431 AC-17 and its
  successors pin. The rule for owners is in `AGENTS.md` (AC-7).

## 3. Acceptance criteria

### The register

AC-1. **The format.** Given `tools/recovery/stores.yaml`, when `loadStores`
of `tools/recovery/src/governance.ts` reads its text, then it returns the
register or a list of problems, and the file is a YAML mapping with exactly the
keys `version` (the integer 1), `sources` and `classifications`:

- `sources` maps a source name (matching `^[a-z][a-z0-9-]{0,31}$`) to a mapping
  with exactly the keys `root` (a root kind of the catalog), `declared_in` (the
  repo-relative path of the file whose code declares the source's stores, no
  leading `/`, no empty, `.` or `..` segment) and `stores`, a mapping of store
  key (matching `^[A-Za-z][A-Za-z0-9]{0,47}$`) to dataset id (matching the
  catalog's id pattern `^[a-z][a-z0-9-]{0,47}$`);
- `classifications` maps a dataset id (the same pattern) to a mapping with
  exactly the keys `privacy` and `treatment`, and also `exclusion` when, and
  only when, `treatment` is `exclude`. Each value is one of the catalog's
  values for the key of that name (spec 431 AC-3).

`loadStores` refuses text that is not YAML or not a mapping, a key given twice
in one mapping, a missing, extra or mistyped key, a malformed name, key or id,
and a value outside its enumeration. Each problem is a string naming the
source, store key or dataset id and the key at fault, and never a value from
the file. Each refusal has a fixture test.

AC-2. **The check.** Given a register, a catalog (spec 431's `Catalog`) and
`found`, a mapping of source name to a mapping of store key to that store's
path relative to the source's root (segments joined by `/`), when
`checkStores(register, catalog, found)` runs, then it returns a list of
problems `{ code, subject }`, sorted by `code` and then `subject`, empty when
all three agree. `subject` is `<source>` for a source, `<source>.<key>` for a
store and the dataset id for a dataset; a problem holds no path and no sentence
of the catalog. The codes are these and no other:

| Code | Raised when |
|---|---|
| `source-unknown` | a source is in the register and not in `found`, or in `found` and not in the register |
| `root-unknown` | a source's `root` is no root kind of the catalog |
| `store-undeclared` | a key of `found` has no line under its source's `stores` |
| `store-stale` | a line under `stores` names a key that `found` does not have |
| `dataset-unknown` | a store's line names an id that is no dataset of the catalog |
| `store-unresolved` | a declared store's path resolves, by spec 431's `resolve` under the source's root kind, to no dataset |
| `store-mismatch` | a declared store's path resolves to a dataset other than the one its line names |
| `classification-missing` | a dataset of the catalog has no line under `classifications` |
| `classification-stale` | a line under `classifications` names an id that is no dataset of the catalog |
| `classification-changed` | a dataset's `privacy`, `treatment` or `exclusion` in the catalog differs from its line, an `exclusion` present on one side only included |

For one store at most one of `store-undeclared`, `dataset-unknown`,
`store-unresolved` and `store-mismatch` is raised, the first in that order
that applies. A store of a source with `source-unknown` or `root-unknown`
raises nothing further.

AC-3. **A declaration is never inferred.** Given a key of `found` with no line
in the register, when its path lies under a rule of an existing dataset, so
that `resolve` returns that dataset, then `checkStores` still raises
`store-undeclared` for it: a broader rule that covers a new path does not
classify it. `tools/recovery/src/governance.ts` imports nothing but the `yaml`
package and `tools/recovery/src/catalog.ts`, so it reads and writes no file,
and no file under tools/recovery/src/ writes `tools/recovery/catalog.yaml`,
`tools/recovery/stores.yaml` or tools/recovery/policy.yaml. A test holds the
first sentence with a fixture and the import list by reading the module's
import lines.

### The repository's own stores

AC-4. **The check on `main`.** Given the repository after the implementation,
when a test loads `tools/recovery/stores.yaml` and `tools/recovery/catalog.yaml`
and builds `found` with the one source `scheduler-state-paths`, holding every
key that `statePaths("/state")` of tools/scheduler/src/state/paths.ts returns
other than `root`, each with its path relative to `/state`, then `loadStores`
returns the register, `checkStores` returns an empty list, and the file each
`declared_in` names exists. The register's one source is
`scheduler-state-paths`, with `root: scheduler-state` and `declared_in:
tools/scheduler/src/state/paths.ts`. The test takes the keys from the function
and holds no list of its own, so a key that `statePaths` gains later fails
the suite with `store-undeclared` until its owner declares it. This amends
spec 431 AC-5, whose sentence that a later key fails nothing holds for that
spec's own test only; that test and its literal stay as they are.

AC-5. **What the owner of a store documents.** Given a store that is new, when
its owner declares it, then the declaration is a line in the register naming a
dataset whose rule covers the store's path, and that dataset's catalog entry is
the documentation the design asks for: `privacy` (sensitivity), and either
`snapshot` (the consistency of its capture), `frequency`, `retention`,
`priority`, `validation` and `restore`, or `exclusion` with its `reason`
(`rebuildable`, `disposable`, a secret exclusion or `out-of-scope`). Three
checks together refuse a store documented in part: `loadCatalog` refuses an
entry that lacks a key (spec 431 AC-4), the conformance check on `main` refuses
a `protect` entry with a field `undecided` or a snapshot method outside its
contract (spec 442 AC-4), and `checkStores` refuses a dataset with no
classification line. This spec changes neither of the first two, and a test
shows the three on one fixture: a catalog that gains a `protect` dataset with
`validation: undecided` and a rule for a new store, with the store's line in
the register and no classification line, yields a conformance problem for the
dataset and `classification-missing` from `checkStores`.

AC-6. **The two unclassified keys are classified.** Given the catalog on
`main`, when the implementation lands, then:

- `scheduler-work-state` gains the rule `{ root: scheduler-state, path:
  hardware/reminders.json }`, which the key `hardwareReminders` resolves to.
  *(agent's call)*: the file holds the hardware reminders' marks and the day
  they were last sent (spec 428 AC-11), the same kind of record as
  `plain-files-reminder.json`, which is in this dataset; the rule names the
  file and not the directory `hardware`, so a later file there is not covered
  by it.
- The catalog gains the dataset `scheduler-rig-observations`: `owner:
  scheduler`, `source_of_truth: local`, `privacy: internal`, `depends_on: []`,
  `growth: bounded`, `unique_work: none`, `measure: full`, `producers`
  tools/scheduler/src/state/paths.ts and tools/hil/src/rig-context.ts, the one
  rule `{ root: scheduler-state, path: rig-observations.json }`, `treatment:
  exclude`, `exclusion: disposable`, and a `reason` sentence saying that the
  file is a short history of what the rig host observed and that the next
  readings replace it. *(agent's call)*: the file holds at most 16
  observations and is rewritten on every reading (spec 426 AC-5); nothing is
  decided from an old observation, so a restored copy would only be stale.
- No other line of the catalog changes.

The register then holds a line for every key of AC-4: `hardwareReminders:
scheduler-work-state`, `rigObservations: scheduler-rig-observations`, and for
each of the keys in the literal of spec 431 AC-5's test (the map `expected` in
tools/recovery/test/catalog.test.ts) the dataset that literal gives. It holds a
classification line for every dataset of the catalog, with the catalog's
values. A key that `statePaths` has gained by the time this spec is built and
that this criterion does not name is classified by the implementer by the rule
of spec 431 AC-5 (one dataset per record family of the design's candidate
table, read from the writer's code; a new rule names the file, not a directory
above it), and the pull request's description names each such key, its dataset
and the reason, which the review judges against the design's candidate table.

### Tests of declared, missing and changed classifications

AC-7. **Each case has a test.** Given fixture registers, catalogs and `found`
mappings built in the test (no file outside the repository is read), then
tests under tools/recovery/test/ hold:

- *declared*: a store with its line, a rule that resolves to the named dataset
  and a matching classification line yields no problem; so does a store whose
  rule is an ancestor of its path, once the line is there;
- *missing*: a key with no line (`store-undeclared`), also under an existing
  rule (AC-3); a line whose dataset the catalog lacks (`dataset-unknown`); a
  line whose path no rule covers (`store-unresolved`); a dataset with no
  classification line (`classification-missing`); a source the register lacks
  and one `found` lacks (`source-unknown`); a root that is no root kind
  (`root-unknown`);
- *changed*: the rule moved to another dataset, and the line changed to another
  dataset (`store-mismatch` both ways); the catalog's `privacy` changed, its
  `treatment` changed from `exclude` to `protect` and back, and its `exclusion`
  changed (`classification-changed` each); a dataset removed from the catalog
  (`classification-stale`, with `dataset-unknown` for its stores); a key
  removed from the code (`store-stale`);
- *on `main`*: with the register and the catalog of the repository, changing
  in memory the `privacy` of `hil-last-good` to `private` yields exactly one
  problem, `classification-changed` for `hil-last-good`; removing the
  register's line for `claims` yields exactly `store-undeclared` for
  `scheduler-state-paths.claims`; and adding to `found` a key `newThing` at
  the path `events/new-thing.json` yields exactly `store-undeclared` for
  `scheduler-state-paths.newThing`;
- the order of AC-2 and that no problem of any fixture holds a path or a
  sentence of its catalog.

### Owners and reviewers

AC-8. **The rule in `AGENTS.md`.** Given `AGENTS.md`, when the implementation
lands, then it ends with a new section, headed `## Persistent data stores`,
holding the text below with its line breaks free, and every line the file held
before is unchanged and in the same order. A test holds the heading, that it
is the file's last `## ` heading, and the phrases marked in section 6.

> This section applies to every session. A reviewer cites it as
> `rule:AGENTS.md persistent data stores`.
>
> A persistent data store is anything the delivery system's code, or a
> procedure it documents, writes outside a worktree and expects to find again:
> a file or directory on the delivery host under the scheduler's state
> directory, under a cache or configuration directory or in a private
> register, a dataset in the delivery AWS account, or a new kind of record in
> one of these. This section covers the delivery system's data only. The
> hosted product's data (its databases, accounts and backups, #924), storage
> on a device (firmware NVS) and storage in a browser are outside it: a change
> that adds one of those is no store under this section and takes no entry in
> the recovery catalog.
>
> - The change that adds a store, moves it or changes what it holds classifies
>   it in the same pull request. Its entry or rule in
>   `tools/recovery/catalog.yaml` gives its sensitivity and either its snapshot
>   method, frequency, retention, validation and restore procedure, or its
>   exclusion and the reason; `tools/recovery/stores.yaml` holds its lines.
>   Nothing is left `undecided`.
> - A new path is never enrolled by a broader rule that already covers it, by a
>   script or by a default: its owner declares it. A store nobody has
>   classified is a gap, neither protected nor excluded.
> - A spec whose implementation adds, moves or reclassifies a store names both
>   files in its interfaces and files section, since both are sensitive paths,
>   and gives the classification in an acceptance criterion.
> - The suite checks the stores it can see: the keys of `statePaths` and the
>   classification of every catalog dataset (spec 448). It cannot see a store
>   written any other way: a path built in place under the state directory, a
>   file under the HIL cache or a configuration directory, a new directory
>   under the delivery host's home directory, a bucket, table or parameter in
>   the delivery AWS account, an export the maintainer keeps. A reviewer who
>   reads such a write in a diff with no catalog change raises a finding, and
>   so does a reviewer who reads a classification changed in the catalog or
>   the register that the pull request's spec does not ask for.

AC-9. **The spec review's criterion.** Given
`agents/profiles/spec/review-criteria.md`, when the implementation lands, then
it ends with the criterion below as number 15, and criteria 1 to 14 are
unchanged. A test holds that a line starting `15. ` follows the one starting
`14. `, that no line starts `16. `, and the phrases marked in section 6.

> 15. A spec whose acceptance criteria have the implementation add a persistent
>     data store, move one or change its classification (`AGENTS.md`, section
>     "Persistent data stores": the delivery system's data only, never the
>     hosted product's, a device's or a browser's) names
>     `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml` in its
>     interfaces and files section and
>     gives, in an acceptance criterion, the dataset each store belongs to and,
>     for a new or reclassified dataset, its privacy class and either its
>     snapshot method, validation and restore procedure or its exclusion and
>     the reason. A store left to a broader rule that already covers its path,
>     a value `undecided`, or a store added with either file unnamed is a
>     finding under this criterion. A spec that adds, moves and reclassifies no
>     store needs no such statement.

AC-10. **No gate is weakened and nothing is enrolled.** Given the pull request
of the implementation, then it changes no file but those of section 4; it
leaves agents/sensitive-paths.txt, the files under agents/profiles/security/,
the files under agents/stages/, tools/recovery/policy.yaml, every file under
tools/recovery/src/ other than the new module, and every existing test file
other than the helpers file as they are; the catalog changes only as AC-6
says; and no dataset's `privacy`, `treatment`, `exclusion` or policy field on
`main` changes. The review holds this on the list of changed files and the
diff it is handed.

## 4. Interfaces and files

The implementation adds:

- `tools/recovery/stores.yaml`: the store register (AC-1, AC-4, AC-6);
- `tools/recovery/src/governance.ts`: `loadStores(text)` returning `{ ok: true,
  register }` or `{ ok: false, problems }`, and `checkStores(register, catalog,
  found)` returning the problems of AC-2 (AC-1 to AC-3);
- `tools/recovery/test/governance.test.ts`: the tests of AC-1 to AC-9. It
  imports `statePaths` as the catalog test of spec 431 does, and reads
  AGENTS.md and the spec review's criteria file from the repository for AC-8
  and AC-9.

It changes these existing files:

- `tools/recovery/catalog.yaml`: the rule and the dataset of AC-6;
- `tools/recovery/test/helpers.ts`: helpers that read the register on `main`
  and build fixture registers, beside those for the catalog (AC-4, AC-7);
- `AGENTS.md`: the section of AC-8;
- `agents/profiles/spec/review-criteria.md`: criterion 15 (AC-9).

Every path above is a sensitive path, so the implementation gets the security
review beside the ordinary one.

The tests that pin what changes. The searches for spec 431's number and its
AC-5 in the tests, for the names of the four changed files, and for the
literals the changes touch found these, none of which needs a change, so none
is listed above:

- tools/recovery/test/catalog.test.ts holds spec 431 AC-5 by its literal map
  of keys; every key of that map resolves as before, the treatments it pins are
  unchanged, and the root still resolves to nothing. The tests of the catalog
  on `main` in the policy, plan-build and scan tests of that directory pin no
  number of datasets and no path that AC-6 touches.
- tools/recovery/test/absence.test.ts searches agents/ for the path of the
  package's source directory; criterion 15 names the two data files only.
- tools/scheduler/test/profiles.test.ts reads AGENTS.md for sentences holding
  an instruction to run the suite and for the section on build output up to the next
  heading; the new section holds no such sentence and comes after the last
  existing section.
- tools/scheduler/test/stages.test.ts reads criteria 5, 12 and 14 of the spec
  review's criteria, each up to the next numbered line, which for criterion 14
  becomes the line of criterion 15.
- tools/scheduler/test/workspace-config.test.ts and
  tools/test-affected/test/wiring.test.ts read sentences of AGENTS.md that stay
  as they are.

The scheduler's sources, tools/hil/src/rig-context.ts, the policy and the
loader of the catalog are read and not changed. The root vitest configuration
already includes every test file under tools/, and the package's typecheck
already covers its source and test directories.

## 5. Design notes (agent's calls)

- **A register beside the catalog, not a new catalog key.** Spec 442 keeps the
  catalog at version 1 with its keys, and three specs read it. The register
  answers a question the catalog cannot: whether a path that resolves to a
  dataset was put there by a decision or by a rule that happened to cover it.
  The catalog matches by longest prefix, so a new file under `events` joins
  `scheduler-events` unasked; the register's line per store is the decision.
- **The classification written twice.** The catalog is where a classification
  is read; the register's second copy is what makes a change of it a failure
  of the suite until someone changes both. An edit that lowers a privacy class
  by accident, a merge that drops a dataset, or a rule moved while tidying then
  stops the build, and the reviewer reads the change as one short line of the
  register. Both files are under one sensitive path, so both copies go through
  the security review; the second copy adds no new authority.
- **Only privacy, treatment and exclusion.** These decide whether a dataset
  may be captured at all. The policy fields of a `protect` entry are already
  held to the policy by spec 442's conformance check.
- **A test and no command.** The review stages have no shell and read no
  check's output; a test fails the required `test` check, which they do read.
- **No search of source text for writes.** A pattern over `writeFile` and
  `mkdir` calls would flag every temporary file and miss a path built by a
  helper. The scheduler's state paths have one declaring function, which the
  check reads in full; the rest is the reviewer's, with the list of what the
  check cannot see in AC-8.
- **`found` is passed in.** The module under tools/recovery/src/ imports no
  code of a store's owner, and the scheduler's sources still name nothing of
  the recovery package (spec 431 AC-17). The test joins the two.
- **Specs already written.** A spec written before this one is built that adds
  a state path fails the suite in its implementation, and its section 4 cannot
  name the register. Its chain returns to its spec, which then names the two
  files and the classification. That cost falls once on each such spec; a
  grace list would be the automatic enrolment the issue rules out.
- **`AGENTS.md` for the rule, the criteria file for the spec review.** The
  review of an implementation judges against the repository's rules, which
  every session is given from `AGENTS.md`; the spec review judges only against
  its criteria file. The security review's criteria are not changed: a spec
  may not plan that (spec review criterion 7), and the security review already
  reads every change to either file.

## 6. Verification

- Tests that `pnpm test` runs, in tools/recovery/test/governance.test.ts, hold
  AC-1 to AC-9: a fixture for each refusal of AC-1; every code of AC-2 and
  the order of the problems; the ancestor-rule fixture and the import lines of
  AC-3; the register and catalog on `main` against every key of `statePaths`
  (AC-4, AC-6); the fixture of AC-5; the cases of AC-7; for AC-8, that
  AGENTS.md holds the heading `## Persistent data stores` as its last `## `
  heading and, in the text after it with white space collapsed, the phrases
  "classifies it in the same pull request", "its owner declares it", "names
  both files in its interfaces and files section" and "raises a finding"; for
  AC-9, the numbering and, in criterion 15 with white space collapsed, the
  phrases "`tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml`",
  "left to a broader rule" and "is a finding under this criterion"; and for
  the bound of both texts, in the section of AGENTS.md "the delivery system's
  data only" and "are outside it", and in criterion 15 "the delivery system's
  data only".
- The existing tests named in section 4 pass unchanged on the tree the
  implementation leaves, which holds AC-10's claim that the earlier specs'
  checks are as they were.
- The implement stage runs the suite as AGENTS.md asks (the diff changes a
  file at the repository's root, so the whole suite runs) and reports its
  output in the pull request's description.
- The review reads, on the list of changed files it is handed, that the pull
  request changes only the seven files of section 4; in the diff, that
  AGENTS.md and the criteria file only gain lines, at their ends, and that the
  catalog gains only the rule and the dataset of AC-6 (or, for a key gained
  since, what the description names under AC-6); and the new `reason`
  sentence for a value, an account name or a host name. The security review
  reads the diff as a sensitive one.

## 7. Open decisions

None.
