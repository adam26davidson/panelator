# 483. A rehearsed replacement-laptop runbook and the brief for a separate activation decision

Status: written 2026-12-26 from the data-protection-and-recovery design for
issue #1218 (its planned child `recovery-host-runbook`). A spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). Marks no other spec.
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 1 (a replacement recovers without the old disk, a GitHub session or
a running scheduler), 2 (synthetic data only; the approvals that precede any
real operation; approval never inferred), 3 (coverage states; unknown is not
healthy), 4 (region, protection and cost are not assumed) and 5 (instructions
and keys independent of the laptop and the AWS account; an empty, isolated
destination; an older fallback; measured loss window, time, coverage and
gaps; the scheduler recovered paused, reconciled and released only by an
operator; Git exports for offline inspection);
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) (the catalog);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) (targets by priority);
[447-recovery-secret-custody](../447-recovery-secret-custody/spec.md) (the custody register, its checklist and the dummy keys);
[448-recovery-store-governance](../448-recovery-store-governance/spec.md) (the store register);
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-3 (what a later source file of the package may import);
[456-recovery-s3-plan](../456-recovery-s3-plan/spec.md) (the options and the preflight checklist);
[457-recovery-scheduler-checkpoint](../457-recovery-scheduler-checkpoint/spec.md) (the held layout, the reconciliation and the index rebuild);
[458-recovery-git-archive](../458-recovery-git-archive/spec.md) (the archive restore with stock git and the hosting export);
[465-recovery-restore-drills](../465-recovery-restore-drills/spec.md) (the drill, its record and its fixtures).

## 1. Goal

The eleven earlier children each built one inactive part. Nothing yet says in
what order an operator uses them on a replacement laptop, and nothing has run
them as one recovery. This spec adds four things:

1. **The runbook.** Its stages, prerequisites, gates and rollback are data in
   the recovery package. A pure function renders them, with the catalog, the
   custody register, the policy and the Restic pin, into one plain text file
   that is committed, `tools/recovery/runbook.txt`. A test fails when the
   committed file differs from the render. The file names no secret, no host
   and no account, so a printed copy can be kept anywhere outside the laptop.
2. **The rehearsal.** A runner executes the runbook's stages in order through
   actions it is given. The tests give it actions that compose the libraries
   of specs 447, 449, 457, 458 and 465 on a synthetic laptop in temporary
   directories, with the source removed, no GitHub and a stepped clock, and
   check the measured record: time per stage, loss window, coverage, gaps.
3. **What is missing.** Two pure functions: one lists each `recover` class of
   the custody register whose independent holdings are unknown, missing or
   short; one sorts every catalog dataset, after a restore, into restored,
   planned but not in the recovery point, rebuilt, disposable, reissued,
   independently recovered or out of scope.
4. **The activation brief.** A second committed text,
   `tools/recovery/activation.txt`, rendered from the preflight checklist of
   spec 456, lists what is unresolved before any real operation (region, real
   inventory, storage cost, access approvals, a real rehearsal) and the
   separate acts that each need the maintainer's explicit answer. It resolves
   and approves nothing.

## 2. Out of scope

- Any live restore, capture, inventory, key, credential, account call, cloud
  change, timer, service or activation. No stage runs the rehearsal on real
  data, and nothing here can.
- A command. The package gains no entry point: the two texts are committed
  files, and the runner is called by tests only *(agent's call, section 5)*.
- Asking the activation question. The brief is material for a decision the
  maintainer is asked separately; this spec's chain raises no question for it.
- Choosing a region, a protection variant, a copy option, a retention or a
  cost cap, or recording a holding of a real key.
- Assembling the offline kit (AC-17). That is the maintainer's physical act.
- Removing the recovery hold. Release stays the operator's act (spec 457).
- Changes to the libraries of the earlier children, to the scheduler, to the
  console, to `AGENTS.md` or to any gate.

## 3. Acceptance criteria

**The runbook's data**

AC-1. Given `tools/recovery/src/runbook-steps.ts`, when it is read, then it
exports the runbook as one frozen value with `version: 1`, `prerequisites`,
`stages` and `activation`, and it imports nothing. The stages are exactly
these ten, in this order:

| id | what the stage does | gate before the next stage |
|---|---|---|
| `prepare-host` | An empty replacement host with no scheduler service, timer, hook or attached device; the tools at their pinned versions, checked by digest. | Every tool prerequisite is present at its pin. |
| `recover-access` | The holdings of the `recover` classes are brought; account access is recovered from a holding. | A holding of the repository key is present; with none, the stage stops and names the class's `lost` procedure. |
| `open-repository` | A local copy of the repository is obtained (from the remote copy, by the recovery role and the as-of selection of spec 456, once one exists) and the network is then disconnected; the repository is opened with the key and checked. | The integrity check passes. |
| `restore-set` | The latest recovery point is restored into an empty directory and checked as a full drill; a failing point falls back to an older one. | The drill's outcome is `verified` or `fallback`. |
| `restore-source` | The Git archive is restored to a clean clone with stock git; the hosting export is read for inspection only. | The archive's refs verify. |
| `layout-scheduler` | The scheduler's datasets are laid out as a state directory in an empty target, the recovery hold written first; the event index is rebuilt. | The hold is present. |
| `restore-evidence` | The hardware register, its attachments, HIL last-good firmware and configuration are recovered as files; no service is started and no device flashed. | Every referenced attachment is present by digest. |
| `reissue-secrets` | Each `reissue` class is issued again; none is restored. | None: a class not yet reissued is listed as pending. |
| `reconcile` | The held state is compared with external truth; what cannot be known stays held. | The operator has read the report. |
| `release` | The operator removes the hold. Nothing is replayed from the snapshot. | None. |

Each stage has `id`, `title`, `needs` (prerequisite ids), `places` (catalog
dataset ids), `steps`, `gate`, `rollback` (steps) and `operator_only`. Only
`release` has `operator_only: true`. Every step is `{ id, text }`.

AC-2. Given the runbook value, when its texts are read, then:
- each prerequisite has an `id`, a `kind` of `tool`, `holding`, `access` or
  `document`, and a `text`; a `holding` names its custody class in `class`;
  the tools include git, Node and Restic, and the documents include the
  offline kit of AC-17;
- every stage's `rollback` says how to back out without touching anything
  restored earlier: the stage's own target is removed, the repository and the
  holdings are left as they were, and an older recovery point is tried;
- the steps of `restore-source` say that the clone needs only stock git and
  the archive, and that the hosting export gives no authority over issue
  state, identities or permission to act;
- the steps of `reconcile` say that with GitHub unreachable every unknown
  outcome stays held and the release waits, and that no purchase,
  notification, merge, job, credential change or flash is replayed;
- no text of the stages `prepare-host` to `restore-evidence` contains
  `github` in any letter case.

AC-3. Given the runbook value, the catalog, the custody register and the
option file of spec 456, when `checkRunbook` of
`tools/recovery/src/runbook.ts` is called with them, then it returns a sorted
list of `{ code, subject }`, empty for the files on the branch, with:
- `dataset-unplaced` for a `protect` dataset in no stage's `places`,
  `dataset-twice` for one in two, `dataset-unknown` for an id the catalog
  lacks and `dataset-not-protected` for a placed dataset that is excluded;
- `dataset-wrong-stage` for a placed dataset outside its stage: a dataset
  with a rule under the root kind `scheduler-state` belongs to
  `layout-scheduler`, `git-repository` and `github-hosting-metadata` to
  `restore-source`, every other one to `restore-evidence`;
- `class-unnamed` for a `recover` class that is the `class` of no `holding`
  prerequisite among the `needs` of `recover-access`, and `class-unknown`
  for a `class` that is no `recover` class of the register;
- `preflight-untopiced` for a preflight id of the option file in no topic of
  `activation`, `preflight-twice` for one in two and `preflight-unknown` for
  a topic entry the option file lacks;
- `need-unknown` for a stage `needs` entry that is no prerequisite, and
  `id-invalid` or `id-twice` for an id that does not match
  `^[a-z][a-z0-9-]{0,47}$` or repeats within its list.

A test calls it with the real files and expects no problem, and with one
changed copy for each code.

**The rendered runbook**

AC-4. Given the same inputs, the policy and the pin of
tools/recovery/restic.json, when `renderRunbook` is called, then it returns
one text, the same bytes for the same inputs, that holds in this order: a
head; the prerequisites; the checklist of spec 447 (`renderChecklist`,
verbatim); the stages in order, each with its steps, its gate and its
rollback, the stage `reissue-secrets` also listing the `reissue` classes in
the order of `checklistOrder`; the table of AC-6 for no recovery point; the
limits. It reads no file, clock or environment. Every line outside the
checklist block is at most 100 characters; the checklist block (the lines
`renderChecklist` returns, kept as it returns them and not wrapped, because
spec 447's text and `tools/recovery/custody.yaml` are not changed here) is
exempt from that limit and from nothing else. The text is ASCII and it
holds no URL.

AC-5. Given the rendered runbook, when its head and limits are read, then
they state, each as a fixed sentence the test names:
- that nothing is enabled, and that the text records and approves nothing;
- above the table, that no capture is enabled, so that no recovery point
  exists and every dataset the table lists as `planned-not-in-point` exists
  on the laptop alone until an activation the maintainer approves;
- that the text holds no secret and that a copy is kept outside the laptop,
  the delivery AWS account and the archive, with each key holding;
- the catalog, custody, policy and runbook versions, the pinned Restic
  version and the digest of its binary, and the critical priority's targets
  from the policy (`rpo_s`, `rto_s`) as targets and not as guarantees;
- that the rehearsal behind it used synthetic data, and that no real restore
  has been run.

AC-6. Given a catalog, the ids a restore restored and the ids it verified,
when `recoveryCoverage` is called, then it returns one row per catalog
dataset, in catalog order, with a `class` from this closed list:
`restored-verified`, `restored-unverified`, `planned-not-in-point` (a
`protect` dataset that is not among the restored ids), and `rebuilt`,
`disposable`, `reissued`, `independent-recovery` and `out-of-scope` for the
exclusions `rebuildable`, `disposable`, `secret-reissue`,
`secret-independent-recovery` and `out-of-scope`. An id the catalog lacks,
or one of an excluded dataset, gives a thrown error. The runbook's table prints, for each class with a
dataset, the class, a fixed sentence saying what the operator has after the
recovery, and the dataset ids. `planned-not-in-point` and `out-of-scope` are
printed under a line that calls them unprotected.

AC-7. Given the custody register and a holdings statement or `null`, when
`holdingGaps` is called, then it returns one row per `recover` class, in
register order, `{ class, required, state }`, with `required` the class's
`copies` and `state` one of `unknown` (no statement, or the class absent
from it), `missing` (no holding), `short` (fewer than `required`) and `test`
(at least `required`). A statement is
`{ evidence: "synthetic", holdings: Record<string, number> }`; any other
`evidence`, a class the register lacks, or a count that is not a
non-negative integer is refused with a code and gives no row. No state says
that a real arrangement suffices: recording one is part of the recovery-key
arrangements the maintainer approves (design section 2).

AC-8. Given the branch, when the test reads `tools/recovery/runbook.txt`,
then its bytes equal `renderRunbook` of the files on the branch. The file
ends with one newline.

**The rehearsal**

AC-9. Given the runbook value, the catalog, the custody register, a
holdings statement, the critical priority's `rto_s`, a map of actions by
stage id, a map of rollback actions and a clock, when `runRehearsal` of
`tools/recovery/src/rehearsal.ts` is called, then:
- it refuses, before any action runs, with `action-missing` when a stage
  that is not operator-only has no action, `action-unknown` for an action
  whose id is no stage, and `operator-only-action` when an action is given
  for an operator-only stage;
- it runs the actions in the runbook's order, one at a time, and reads the
  clock before and after each;
- an action returns `{ outcome: "passed" | "stopped", codes, facts }`; a
  thrown error counts as `stopped` with the code `action-threw`, and a code
  that does not match `^[a-z][a-z0-9-]{0,47}$` is replaced by `code-invalid`;
- `facts` may hold `restored` and `verified` (dataset ids), `loss` (rows),
  `point`, `hold` (a boolean), `held_items`, `reissue_pending` (counts) and
  `truth_unavailable` (a boolean); any other key, or a value of another
  shape, makes the stage `stopped` with the code `facts-invalid`;
- after a `stopped` stage no later action runs; the rollback actions of the
  stopped stage and of every stage passed before it run in reverse order;
- an operator-only stage is never run and is recorded as `operator-only`.

The file imports only `./` modules and holds no `node:` import.

AC-10. Given a finished run, when its record is read, then it is
`{ format: "panelator-recovery-rehearsal", version: 1, evidence: "synthetic",
at, runbook_version, outcome, stopped_at, stages, timing, loss, point,
coverage, held, holdings, gaps }`, where:
- `outcome` is `completed-held` or `stopped`, and `stopped_at` a stage id or
  `null`;
- `stages` has one entry per stage, `{ id, outcome, codes, elapsed_s,
  rolled_back }`, with `outcome` one of `passed`, `stopped`, `not-reached`
  and `operator-only`;
- `timing` is `{ total_s, rto_s, met }`, with `rto_s` the critical
  priority's target given to the runner and `met` whether a completed run's
  `total_s` is within it (`null` for a stopped run);
- `loss` is the drill's loss rows as the `restore-set` action reported them
  (`priority`, `window_s`, `rpo_s`, `met`), and `point` is `latest`, `older`
  or `null`;
- `coverage` counts the rows of AC-6 by class for the reported `restored`
  and `verified` ids, and is `null` when `restore-set` did not pass; `held`
  is `{ hold, items }` as the stages reported them; `holdings` is the rows
  of AC-7 for the statement;
- `gaps` is a sorted list of `{ code, count }`, without the entries whose
  count is 0, from this closed list: `key-missing` (the `holdings` rows in
  state `missing`), `point-fallback` (1 when `point` is `older`),
  `planned-not-in-point` and `out-of-scope` (the coverage counts),
  `external-truth-unavailable` (1 when a stage reported it),
  `reissue-pending` (the reported count), `operator-release-pending` (1
  when the run completed held) and `stage-stopped` (1 when it stopped).

`rehearsalText` gives the record as one line of JSON of at most 8192 bytes.
The record holds no path and no file name.

AC-11. Given a synthetic laptop in temporary directories (a scheduler state
root exported by the scheduler's checkpoint, a temporary Git repository with
a fake hosting export, a synthetic hardware register with attachments, files
for the other protected roots), two captures of it into a repository at
different clock values, the source directories then removed, a dummy key
holding of spec 447 and a stepped clock, when the test runs the rehearsal
with actions that call the libraries, then on both backends of spec 465's
fixtures:
- every stage but `release` is `passed`, `release` is `operator-only`, and
  the outcome is `completed-held`;
- `restore-set` used the full drill of spec 465 and the record's `loss` and
  `point: "latest"` are the drill's;
- the clone made by `restore-source` has the source's refs at their objects;
- the laid-out state directory has the hold, the scheduler's `holdExit`
  gives its hold exit code for it, and the index rebuild reports the
  restored events;
- `reconcile` was given a truth whose every part is `null`, the report holds
  its uncertain items as held, and the record has the gap
  `external-truth-unavailable`;
- the record has the gaps `operator-release-pending` and `reissue-pending`,
  and its `elapsed_s` values sum to `total_s`, each the stepped clock's;
- at the end the hold is still present, and nothing was written outside the
  replacement directory and the test's temporary root.

AC-12. Given the same world with no holding of the repository key, when the
rehearsal runs, then it stops at `recover-access`, no later stage is
reached, the replacement directory holds nothing, the repository's files
are unchanged byte for byte, the record's `holdings` row for
`backup-repository-key` is `missing`, and its gaps hold `key-missing` and
`stage-stopped`. With a holding of another key it stops at
`open-repository` with the code the engine gives for a key that does not
open the repository, nothing is restored, and the replacement directory and
the repository are again as before.

AC-13. Given the same world with the latest recovery point damaged in the
repository, when the rehearsal runs, then it completes held with
`point: "older"`, the gap `point-fallback`, and a `loss` whose windows are
measured from the older point's checkpoint, larger than those of AC-11.

AC-14. Given the same world with a `layout-scheduler` action that finds its
target not empty, when the rehearsal runs, then it stops there, the rollback
actions of `layout-scheduler`, `restore-source`, `restore-set`,
`open-repository`, `recover-access` and `prepare-host` ran in that order,
every one of those stages is `rolled_back`, the replacement directory holds
only what the test put in the target beforehand, and the repository and the
holding are unchanged.

AC-15. Given a capture whose allow list leaves one `protect` dataset out,
when the rehearsal runs, then the record's coverage has one
`planned-not-in-point`, the gap of that name has count 1, and the datasets
the catalog excludes are counted under their own classes and not under it.

AC-16. Given the test files of this spec, when they are read, then none
imports a network module or calls `fetch`, and the hosting transport of the
fixtures is used only to make the export before the source is removed.

**The offline kit as a store**

AC-17. Given `tools/recovery/catalog.yaml`, when it is read, then it has
the dataset `recovery-offline-kit`: owner `maintainer`, source of truth
`git`, privacy `public`, no dependency, no producer and no match rule,
growth `static`, unique work `none`, measure `full`, treatment `exclude` with exclusion `rebuildable` and the reason that the
kit, a copy of the rendered runbook and of the pinned Restic release asset
that the maintainer keeps outside the laptop, is made again from the
repository and the pin. `tools/recovery/stores.yaml` repeats it under
`classifications` (privacy `public`, treatment `exclude`, exclusion
`rebuildable`). No other dataset changes, and the kit takes no entry under
`sources`, because no code writes it. The runbook's prerequisites name the
kit and the digest that verifies the asset; the governance test passes.

**The activation brief**

AC-18. Given the runbook value and the option file of spec 456, when
`renderActivation` is called, then it returns one ASCII text, of lines of
at most 100 characters and the same bytes for the same inputs, that holds:
- a head saying that nothing is enabled, that the brief approves nothing,
  and that an approval is only `APPROVAL_PHRASE` and never follows
  `NOT_FOLLOWING_PHRASE`, both taken from `tools/recovery/src/s3-options.ts`;
- five topics in this order, each with its preflight items (id, `asks`,
  `evidence`, approver) and the word `unresolved` on every item:
  `region` (`account-and-region`, followed by the candidate regions, the
  protection values and the copy values of the option file under the words
  `nothing chosen`), `inventory` (`dataset-allowlist`,
  `measured-size-and-change`, `store-classified`), `cost`
  (`protection-and-retention`, `prices-reread`, `cost-within-cap`), `access`
  (`permissions`, `key-recovery`, `transport-reviewed`,
  `approve-provisioning`, `approve-private-uploads`,
  `approve-recovery-key-arrangements`) and `rehearsal`
  (`restore-rehearsal`, with the sentence that the synthetic rehearsal of
  this spec is not that evidence);
- the rows of AC-7 for no statement, every one `unknown`;
- the separate acts of design section 2 in order (the metadata-only
  inventory, provisioning, private uploads, recovery-key arrangements, a
  real restore, cleanup or change to retention), each with the sentence
  that it needs the maintainer's explicit answer and that the inventory is
  not consent to copy;
- that a planning target is no spending allowance and that the estimate so
  far rests on synthetic figures.

The function takes no input that marks an item resolved, and a test shows
that no argument makes the word `unresolved` absent from an item.

AC-19. Given the branch, when the test reads
`tools/recovery/activation.txt`, then its bytes equal `renderActivation` of
the files on the branch.

**Inactive**

AC-20. Given the three new source files, when the tests read them, then
none imports a module outside `./` or a drill or health file of the
package, or names `process.`, `fetch(`, `Date.now` or `new Date()`; none
holds the quoted word `real`; and no file under tools/scheduler/src,
tools/scheduler/bin, tools/hil/src, console/src, agents/ or
.github/workflows holds `recovery/src/runbook`, `recovery/src/rehearsal`,
`recovery/runbook.txt` or `recovery/activation.txt`.
The existing tests of specs 431, 449, 465 and 472 on the package's sources
pass unchanged.

AC-21. Given `tools/README.md`, when its `recovery/` entry is read, then
before the sentence on CI's typecheck it names `tools/recovery/runbook.txt`
and `tools/recovery/activation.txt` and holds the phrases `rehearsed on
synthetic data only`, `no command runs a recovery` and `approves nothing`.

## 4. Interfaces and files

The implementation adds or changes files under `tools/recovery/`, a
sensitive path, and `tools/README.md`:

- `tools/recovery/src/runbook-steps.ts`: the runbook value (AC-1, AC-2).
- `tools/recovery/src/runbook.ts`: `checkRunbook`, `renderRunbook`,
  `renderActivation`, `recoveryCoverage`, `holdingGaps` (AC-3 to AC-7,
  AC-18).
- `tools/recovery/src/rehearsal.ts`: `runRehearsal`, the record type and
  `rehearsalText` (AC-9, AC-10).
- `tools/recovery/runbook.txt` and `tools/recovery/activation.txt`: the
  committed renders (AC-8, AC-19).
- `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml`: the
  dataset `recovery-offline-kit` and its classification (AC-17).
- `tools/recovery/test/`: the new test files and their helpers, among them
  the tests of the runbook, of the two renders, of the rehearsal and of
  AC-20 and AC-21. They may import the existing helpers there and the
  scheduler's recovery modules, which stay unchanged.
- `tools/recovery/package.json`: its description may name the runbook.
- `tools/README.md`: the entry of AC-21.

The searches for tests that pin what changes (the catalog's dataset list,
the store register, the README entry, the list of the package's source
files) found no existing test whose assertion this spec makes false: the
catalog and governance tests compare the two files with each other and
name datasets by id, and the tests that walk the package's sources hold for
the new files as AC-20 writes them. No existing test file changes.

Nothing under tools/scheduler/, tools/hil/, agents/ or .github/ changes.

## 5. Design notes (agent's calls)

- **Committed text, no command** *(agent's call)*. A later source file of
  the package may import only `node:` and `./` modules and may read neither
  arguments nor files (the test of spec 449 AC-3 covers every file added
  after it). A command would need that rule amended. A committed render
  needs no amendment, is readable in a checkout or a Git archive without
  Node, and is checked for drift by the suite. The implementer produces the
  two files with the render functions by any means it does not commit.
- **Steps as a TypeScript value** *(agent's call)*, for the same reason: a
  new file cannot import the YAML parser, and the steps have one reader.
- **The runner takes its actions** *(agent's call)*. The composition of the
  drill, the scheduler's layout and the Git restore lives in the tests, so
  the source gains no file that imports the drill (spec 465 AC-21) or the
  scheduler, and nothing in the package can run a recovery on real data.
- **Stage order** *(agent's call)*. Access and the key come before the
  repository because a missing key ends the recovery before anything is
  fetched. The source comes before the scheduler's state because the
  restored state is read with the repository's code. Reissue and
  reconciliation come last because both need the network and outside
  accounts, which every earlier stage does without. The repository copy is
  obtained inside `open-repository` and the network disconnected before
  anything is restored, which keeps section 5's isolated destination.
- **The kit is a store** *(agent's call)*. `AGENTS.md` counts an export the
  maintainer keeps under a documented procedure as a persistent data store,
  so the kit is classified here rather than left unnamed. It is public and
  rebuildable, and it is not capture input.
- **Timing is the clock's** *(agent's call)*. The rehearsal measures with
  the clock it is given, and the record says `synthetic`. The four-hour
  target is compared, but the runbook says that only a real, separately
  approved rehearsal is evidence for it.

## 6. Verification

- Tests that `pnpm test` runs, so that CI's required `test` check carries
  them: every criterion AC-1 to AC-21 has a test under tools/recovery/test.
  The Restic variants of AC-11 to AC-15 run where the pinned binary is
  available, by the means spec 465's fixtures use, and the reference
  backend's always.
- The implement stage runs `pnpm test:affected` once when the work is done
  and reports its output and mode in the pull request's description.
- The review, by reading: the list of changed files holds only paths that
  section 4 names; `tools/recovery/runbook.txt` and
  `tools/recovery/activation.txt` hold no account name, host name, key or
  path of a real host; the stage texts say what AC-2 asks; the catalog entry
  is as AC-17 gives it; no changed file adds an entry point, a timer, a
  service file or a workflow step.

## 7. Open decisions

None.
