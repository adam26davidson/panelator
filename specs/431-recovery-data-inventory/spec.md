# 431. A catalog of persistent delivery data and a metadata-only inventory of named roots

Status: written 2026-12-24 from the data-protection-and-recovery design for
issue #1206 (its planned child `recovery-data-inventory`). Marks no other spec.
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data only, no live state, sensitive-path cover for the new
code, the first real operation is a separately authorized metadata-only
inventory) and 3 (the versioned catalog, the coverage states, the candidate
table, explicit roots and traversal limits, reports stay private);
[delivery-system design](../../docs/delivery-system-design.md) section 5 (the
sensitive paths and the security review).

## 1. Goal

Nobody can say today which files on the delivery laptop would be lost with its
disk. The scheduler alone writes some sixty state paths, the HIL harness keeps a
last-good image under a cache directory, and the hardware register and the
credentials live in their own private directories.

This spec gives the repository two things. The first is a **catalog**: one
versioned file that names each dataset, who owns it, where its truth lives, how
private it is and whether it is to be protected or excluded, and that maps each
dataset to the paths its producer writes, taken from the repository's code. The
second is a **read-only inventory command** that a trusted operator points at
explicitly named roots. It reads directory listings and file metadata only,
matches what it sees to the catalog, and prints coverage, size, unique work and
gaps as a report that holds no file name, no path and no content.

The spec builds and tests the tooling with synthetic trees in temporary
directories. It runs no inventory of a real root: that first real run is the
maintainer's to authorize separately (design section 2).

## 2. Out of scope

- A live scan. No stage, test, workflow or service runs the command on the
  scheduler's state directory, a home directory, a configuration directory or
  any root outside the test run's temporary directory, and nothing in the
  scheduler, the stage prompts or CI calls the command.
- Copying, snapshotting, uploading, hashing or opening any inventoried file, and
  any write, rename or delete. Inventory is not consent to copy.
- Disk headroom, staging space and free inodes (`recovery-disk-headroom`).
- Deciding or validating priorities, retention, snapshot contracts and capture
  plans, and refusing an unclassified input (`recovery-dataset-policy`). The
  catalog carries these fields; where the design gives no value the catalog says
  `undecided` and the inventory reports the gap (AC-3, AC-14).
- Classifying each secret as recovered or reissued beyond the catalog's first
  entry for it (`recovery-secret-custody`).
- Measuring uncommitted or unpushed Git work and exporting hosting metadata
  (`recovery-git-archive`). The inventory says where such work may lie and that
  it is unmeasured (AC-13).
- Requiring owners of new persistent stores to catalog them, and the review
  guidance for that (`recovery-store-governance`). A state path added after this
  spec is built shows as unclassified in an inventory until then (AC-5).
- Evidence of remote protection or of a verified restore. The two states are in
  the report's vocabulary and this spec's command never reports them (AC-12).
- A redacted public summary, a console view, a notification, a schedule.
- Additional repositories, cloud datasets, agent sessions and personal files:
  the catalog names them as out of scope or as gaps and gives them no root.

## 3. Acceptance criteria

### The package and its review

AC-1. **A new workspace package.** Given the repository, when the
implementation lands, then `tools/recovery/` is the workspace package
`@panelator/recovery` (private, ESM TypeScript, `engines.node >=26`, a
`typecheck` script running `tsc --noEmit -p tsconfig.json` under `strict` over
`src/**/*.ts` and `test/**/*.ts`), its tests are vitest files under
`tools/recovery/test/` that the root `pnpm test` runs, and CI's `node-e2e` job
runs `pnpm -F @panelator/recovery typecheck` as one step with no key but `run`,
after the step `pnpm -F @panelator/hardware-check typecheck`.

AC-2. **The tooling is a sensitive path.** Given `agents/sensitive-paths.txt`,
when the implementation lands, then the file holds the glob `tools/recovery/`
exactly once, on its own line directly after the line `tools/hil/`, preceded by
one comment line saying that the recovery tooling reads private directories on
the delivery host (spec 431); every line the file held before, comments
included, is unchanged and in the same order. A test asserts that
`tools/recovery/catalog.yaml`, `tools/recovery/src/scan.ts` and
`tools/recovery/test/scan.test.ts` are sensitive under the list and that
`tools/hardware-check/src/order-register.ts` is not.

### The catalog

AC-3. **The format.** Given `tools/recovery/catalog.yaml`, when
`loadCatalog` reads it, then it is a YAML mapping with exactly the keys
`version` (the integer 1), `root_kinds` and `datasets`. `root_kinds` maps each
kind (a name matching `^[a-z][a-z0-9-]{0,31}$`) to a mapping with the one key
`describes`, a sentence naming the directory the kind stands for by where the
repository's code puts it. `datasets` is a list; each entry has exactly these
keys, and the keys of its treatment:

| Key | Value |
|---|---|
| `id` | stable identifier, `^[a-z][a-z0-9-]{0,47}$`, unique in the catalog |
| `owner` | the part of the system that writes it (for example `scheduler`, `hil`, `maintainer`) |
| `source_of_truth` | `local`, `git`, `github`, `aws` or `derived` |
| `privacy` | `public`, `internal`, `private` or `secret` |
| `depends_on` | list of dataset ids, each present in the catalog, no cycle |
| `growth` | `append`, `bounded`, `static` or `churn` |
| `unique_work` | `none`, `saved` or `possible` (AC-13) |
| `measure` | `full` or `top-level` (AC-9) |
| `producers` | list of repo-relative paths of the code that writes it or fixes its location; may be empty only when `match` is empty or `owner` is `maintainer` |
| `match` | list of `{ root: <kind>, path: <relative path> }`; may be empty (AC-12) |
| `treatment` | `protect` or `exclude` |

A `protect` entry also has `snapshot` (`file-copy`, `jsonl-prefix`,
`sqlite-online`, `writer-checkpoint`, `git-bundle`, `export` or `undecided`),
`frequency` (`hourly`, `daily`, `on-creation` or `undecided`), `retention`
(`modelled-default` or `undecided`), `priority` (`critical`, `standard` or
`undecided`), `validation` and `restore` (each a sentence or `undecided`). An
`exclude` entry also has `exclusion` (`rebuildable`, `disposable`,
`secret-reissue`, `secret-independent-recovery` or `out-of-scope`) and `reason`
(a sentence). `modelled-default` is the design's starting model of 24 hourly,
14 daily, eight weekly and 12 monthly recovery points. *(agent's call)*: the
values `undecided` exist so that this spec records what the design settles and
leaves the rest to `recovery-dataset-policy` as a reported gap, not as a guess.

AC-4. **Validation.** Given a catalog, when `loadCatalog` validates it, then it
returns the catalog or a list of problems, each naming the dataset id and the
key at fault, and it refuses:

- a missing, extra or mistyped key, an unknown enumeration value, a duplicate
  id, an unknown or cyclic `depends_on`, a `match` whose `root` is no key of
  `root_kinds`;
- a `match` path that is not `.` or a relative path of non-empty segments
  separated by `/`, or that holds a segment `.` or `..`, a backslash, a
  wildcard character (`*`, `?`, `[`) or a leading or trailing `/`;
- two rules, in one dataset or two, with the same `root` and `path`;
- a dataset with `privacy: secret` whose treatment is not `exclude` with
  `exclusion` `secret-reissue` or `secret-independent-recovery`, and one of
  those two exclusions on a dataset that is not `secret`;
- `exclusion: rebuildable` with an empty `depends_on` and a `source_of_truth`
  of `local`;
- `measure: top-level` on a `protect` entry.

The catalog on `main` validates with no problem, and a test holds that.

AC-5. Amended by [448-recovery-store-governance](../448-recovery-store-governance/spec.md) AC-4: a key that `statePaths` gains later fails the store register's check until its owner declares it. **The scheduler's state paths are mapped from its code.** Given the
function `statePaths` of tools/scheduler/src/state/paths.ts, which the test
imports and this spec does not change, when the test resolves each of the keys
that function returns at the time this spec is built (the test holds that list
of keys as a literal) against the catalog's rules of root kind
`scheduler-state`, then each resolves to the dataset the table below gives, and
so does the path `merges.jsonl`, which tools/scheduler/src/state/merges.ts
writes beside them. The key `root` resolves to no dataset. A key that
`statePaths` gains later is not in the literal and fails nothing here; an
inventory reports its files as unclassified (AC-11).

| Dataset | Paths under the state directory | Treatment |
|---|---|---|
| `scheduler-events` | `events` | protect, `jsonl-prefix`, hourly, critical |
| `scheduler-events-index` | `events/index.sqlite` | exclude, rebuildable, depends on `scheduler-events` |
| `scheduler-merges` | `merges.jsonl` | protect, `jsonl-prefix`, hourly, critical |
| `scheduler-questions` | `questions`, `escalations` | protect, hourly, critical |
| `scheduler-parameters` | `parameters.json`, `parameters` | protect, hourly, critical |
| `scheduler-actions` | `actions` | protect, hourly, critical |
| `scheduler-findings` | `findings` | protect, hourly, critical |
| `scheduler-reflections` | `reflections` | protect, hourly, critical |
| `scheduler-firmware-ledger` | `firmware`, `board.json` | protect, hourly, critical |
| `scheduler-spend` | `aws`, `usage`, `quota.json`, `cost-corrections.json` | protect, hourly, critical |
| `scheduler-work-state` | `claims`, `paused`, `blocked`, `shortlist`, `children`, `design`, `agents`, `main-checks.json`, `merge-watch.json`, `host.json`, `disk-sweep.json`, `plain-files-reminder.json` | protect, `writer-checkpoint`, hourly, critical |
| `scheduler-saved-patches` | `patches` | protect, hourly, critical, `unique_work: saved` |
| `scheduler-notification-state` | `telegram`, `notify` | protect, `writer-checkpoint`, hourly, critical |
| `scheduler-approvals` | `contacts`, `credentials`, `console` | protect, `writer-checkpoint`, hourly, critical |
| `scheduler-app-token` | `token.json` | exclude, `secret-reissue`, `privacy: secret` |
| `scheduler-run-records` | `runs` | exclude, disposable (transient sessions and raw debug logs) |
| `scheduler-service-log` | `log` | exclude, disposable (raw debug log) |
| `scheduler-worktrees` | `worktrees` | exclude, disposable, `unique_work: possible`, `measure: top-level` |

The first ten rows are the design's "authoritative records" candidate, the next
four its "consistent recovery set" (their `restore` sentence says the set is
quarantined until reconciled and never replayed as instructions), and the rest
its secrets and disposable copies. Every `protect` row here has `privacy:
internal`, `source_of_truth: local`, `retention: modelled-default`; a `snapshot`
the table does not give is `file-copy` for a row of single JSON files and
`jsonl-prefix` for a row whose files are JSONL, by the implementer's reading of
the writer. An `exclude` row that is not secret is `internal`. Where this table
or AC-6's leaves a key open, the implementer sets it from the writer's code and
the design's candidate table. *(agent's call)*: the grouping is by the design's candidate rows,
one dataset per record family, so that a later child can give a family its own
contract without renaming the others.

AC-6. Amended by [442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) AC-2: `host-tool-versions` has every policy field decided, none `undecided`. **The producers outside the state directory are mapped.** Given the
catalog on `main`, then it also holds these root kinds and datasets, each
`describes` and `producers` naming the code that fixes the location (read by
the implementer, not changed):

| Root kind | Stands for | Dataset and paths | Treatment |
|---|---|---|---|
| `hil-cache` | the HIL cache (`$PANELATOR_HIL_CACHE`, by default `~/.cache/panelator-hil`) | `hil-last-good`: `last-good` | protect, `file-copy`, daily, standard |
| | | `hil-soak-count`: `soak-count.json` | exclude, disposable |
| | | `hil-cache-transient`: every other path tools/hil/src/ writes under the cache (the board lock; the pid-named staging names of the last-good image and the soak count, such as `last-good.new-4242`, match no rule and show as unclassified with the gap `unclassified-entries`) | exclude, disposable |
| `hil-config` | `~/.config/panelator-hil` | `hil-rig-network`: `rig-net.json` | exclude, `secret-independent-recovery` |
| | | `hil-rig-ca`: `rig-ca` | exclude, `secret-reissue` |
| `panelator-config` | `~/.config/panelator` | `scheduler-app-key`: `scheduler-app.pem` | exclude, `secret-reissue` |
| | | `delivery-service-credentials`: `telegram.json`, `console.json` | exclude, `secret-reissue` |
| | | `credential-store`: `credentials` | exclude, `secret-independent-recovery` |
| `hardware-register` | the maintainer's private register directory (hardware/tracking.md) | `hardware-private-register`: `.` | protect, `file-copy`, `on-creation`, standard, `privacy: private`, owner `maintainer` |
| `git-checkout` | a checkout of this repository | `git-repository`: `.git` | protect, `git-bundle`, daily, standard, `source_of_truth: github`, `unique_work: possible` |
| | | `git-working-tree`: `.` | exclude, rebuildable, depends on `git-repository`, `unique_work: possible`, `measure: top-level` |

and these datasets with an empty `match`, which no root can show:
`github-hosting-metadata` (protect, `export`, daily, `source_of_truth: github`),
`host-tool-versions` (protect, every policy field `undecided`),
`delivery-service-definitions` (exclude, rebuildable, `source_of_truth: git`:
the units are installed from the repository), `aws-sso-session` (exclude,
`secret-reissue`), `account-recovery` (exclude, `secret-independent-recovery`),
`delivery-console-cloud-data` and `agent-sessions` (exclude, `out-of-scope`:
the design asks separate scoping for cloud datasets and agent sessions). The
`hardware-register` rule matches the whole root, so the register's existing
private files count without any structure being assumed. A `reason` or
`restore` sentence of a secret dataset says how the class is reissued or
recovered and never holds a value, an account name or a host name.

### The command

AC-7. **Roots are named, never found.** Given
`node tools/recovery/src/inventory.ts --root <kind>=<path> [--root …]
[--catalog <file>] [--max-depth <n>] [--max-entries <n>] [--host-label <label>]`,
when it starts, then it scans only the roots its arguments name, against the
package's own catalog unless `--catalog` names another file. It has no
default root, reads no configuration file or environment variable to find one,
and expands no `~`. Before any scan it refuses, with exit status 2, an empty
standard output and the one line `inventory: <code>` on standard error:

- `usage`: no `--root`, an unknown flag, a `--root` without `=`, a kind that is
  no key of the catalog's `root_kinds`, `--max-depth` outside 1–32 (default
  12), `--max-entries` outside 1–2000000 (default 200000), a `--host-label`
  not matching `^[a-z0-9-]{1,32}$` (default `unlabelled`);
- `root-refused`: a root path that is not absolute, that holds a `.` or `..`
  segment or a doubled or trailing `/`, that is `/`, that is the home directory
  or an ancestor of it (home is `os.homedir()` and, when set, `$HOME`), or that
  equals or lies inside another named root;
- `root-refused` also, when the process runs under vitest (`VITEST` is set),
  for a root that does not lie under the operating system's temporary
  directory, so that no test can reach a real root;
- `catalog-invalid`: the catalog does not validate; the problems of AC-4 follow
  on standard error, which name catalog ids and keys only.

No line it writes in any case echoes an argument's value, and an unexpected
failure prints `inventory: internal` and exits 2.

AC-8. Amended by [456-recovery-s3-plan](../456-recovery-s3-plan/spec.md) AC-17: the S3 plan command's file `tools/recovery/src/s3-plan.ts` also imports `readFileSync`, for the inputs and options files it is given. Amended by [449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-3: the capture's file-system file also imports named `node:fs` functions, to read named sources and to write under a named staging and a named state directory. Amended by [447-recovery-secret-custody](../447-recovery-secret-custody/spec.md) AC-4: the custody command's file also imports `readFileSync`, for the register and catalog files it is given. Amended by [442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) AC-5: the plan command's file also imports `readFileSync`, for the policy, catalog and inventory files it is given. Amended by [441-recovery-disk-headroom](../441-recovery-disk-headroom/spec.md) AC-3: the headroom command, and no other file of the package, also imports `readFileSync` for its input reports and reads a volume's free space through the scheduler's `statfsFreeSpace`. **Metadata only.** Given a named root, when the command scans it, then
the only file-system calls it makes on the root and beneath it are `lstat` on
an entry and `opendir`/read/close on a directory. It never opens a file, reads
a link's target, follows a link, calls `stat`, `realpath` or `access`, writes,
renames, removes, spawns a process or opens a socket. The scanner takes its two file-system functions as a parameter, and:

- a test runs it with a recording pair and finds no other call;
- a test gives it a tree whose regular files all have mode 000 inside readable
  directories and finds every file counted with its size and no `denied`;
- a test reads the sources and finds that `tools/recovery/src/scan.ts` imports
  nothing from `node:fs` but `lstatSync` and `opendirSync`, that
  `readFileSync` is imported only by `tools/recovery/src/catalog.ts` (for the
  catalog file), and that no file under `tools/recovery/src/` imports another
  name from `node:fs` or anything from `node:fs/promises`,
  `node:child_process`, `node:net`, `node:tls`, `node:dgram`, `node:http`,
  `node:https`, `node:http2` or `node:worker_threads`, or holds `fetch(`.

AC-9. Amended by [567-recovery-unreadable-directory](../567-recovery-unreadable-directory/spec.md) AC-1: a directory beneath the root whose `opendir`, listing read or close fails with another coded error is not entered, is recorded as `entry-unreadable` and the scan goes on (AC-2 for a listing that fails part way). **Traversal.** Given a named root that is a directory, when the scanner
walks it, then it visits the entries of a directory in byte order of their
names, depth first, and for each entry:

- a regular file is counted with its size and its allocated bytes
  (`blocks × 512`); a file with more than one hard link is counted once per
  root, by device and inode;
- a symbolic link is counted as a link and never followed, whatever it points
  to;
- a socket, FIFO or device is counted as `other`;
- a directory is counted, and entered unless one of these holds, the first
  three of which are counted and recorded with their reason codes: it lies on
  another device than
  the root (`mount-not-crossed`); its depth equals `--max-depth`, the root's
  own entries being depth 1 (`depth-limit`); `opendir` fails with `EACCES` or
  `EPERM` (`directory-denied`); it resolves to a dataset with `privacy:
  secret` and no rule's path lies beneath it, or it resolves to a
  dataset with `measure: top-level`, is not that rule's own directory, and no
  rule's path lies at or beneath it (not a gap: AC-10). A top-level rule's own
  directory is
  entered, so that the entries directly inside it are counted;
- an entry whose `lstat` fails is counted as unreadable (`entry-unreadable`).

When the entries visited in a root reach `--max-entries`, the scan of that root
stops (`entry-limit`) and the other roots are still scanned. Tests cover a link
to a file inside the root, a link to a directory outside it holding a canary
file, a link loop, a directory given another device number through the injected
`lstat`, each limit at its boundary (one less, equal), and a directory of mode
000.

AC-10. Amended by [582-recovery-rule-ancestor-directories](../582-recovery-rule-ancestor-directories/spec.md) AC-1: an unmatched directory that is a strict ancestor of a rule for the scanned root kind is not counted as unclassified. **Matching.** Given an entry at a relative path under a root of kind
`k`, when the scanner resolves it, then it belongs to the dataset whose rule
for `k` has the longest path that equals the entry's path or is an ancestor of
it (`.` being the ancestor of every path), and to no dataset when no rule
matches: it is then unclassified. A dataset with `measure: top-level` has the
entries directly inside its rule's directory counted, and none of their
contents; its byte counts are `null`. A dataset with `privacy: secret` is
reported by presence alone: its counts and bytes are `null`. A symbolic link
found exactly at a rule's path is recorded for that dataset as
`link-not-followed`.

AC-11. **The report.** Given a scan that started, when it ends, then the
command writes one JSON document and a newline to standard output, with these
keys in this order and nothing else: `format` (`panelator-recovery-inventory`),
`version` (1), `catalog_version`, `observed_at` (the injected clock's time, ISO
8601 in UTC, to the second), `host_label`, `limits` (`max_depth`,
`max_entries`), `roots`, `not_scanned`, `gaps`, `healthy`.

Each element of `roots`, in the order the roots were named, has `index` (from
0), `kind`, `status` (`scanned`, `truncated`, `missing`, `denied`,
`not-a-directory` or `link`), `entries`, `links`, `mount_boundaries`,
`denied_directories`, `unreadable_entries`, `datasets` and `unclassified`.
`datasets` holds one element for each catalog dataset with a rule of that kind,
sorted by `id`: `id`, `state` (AC-12), `complete`, `privacy`, `treatment`,
`files`, `directories`, `links`, `other`, `bytes`, `allocated_bytes`,
`newest_mtime`, `oldest_mtime` (ISO, to the second, or `null`), `unique_work`
(AC-13) and `reasons` (sorted reason codes). `unclassified` has `entries`,
`top_level_entries`, `files`, `bytes` and `allocated_bytes`. `not_scanned`
lists, sorted by `id`, each dataset no named root could show, with `id`,
`state` and `reason`. `gaps` lists each gap once as `{ code, root, dataset }`
(`root` an index or `null`, `dataset` an id or `null`), sorted by root, dataset
and code.

The document holds no root path, no name or path of any entry, no link target,
no user or group, no inode or device number and no text of an error. Two runs
over an unchanged tree with the same clock print the same bytes.

AC-12. Amended by [567-recovery-unreadable-directory](../567-recovery-unreadable-directory/spec.md) AC-3: a dataset with no entry whose rule path lies beneath a directory recorded as unreadable is `unknown`, and every such dataset is incomplete. **Coverage states.** Given the eight states of the design (`unknown`,
`not-present`, `denied`, `excluded`, `rebuildable`, `local-copy-only`,
`remotely-protected`, `restore-verified`), then the report's `state` is one of
them, the first that applies:

1. the root is `denied` (its `lstat` or `opendir` fails with `EACCES` or
   `EPERM`), or a directory that is not entered for `directory-denied` is at,
   above or beneath one of the dataset's rule paths: `denied`;
2. the root is `not-a-directory` or `link` (the root itself is examined with
   `lstat` and a link is not followed): `unknown`;
3. the root is `missing` (`ENOENT`): `not-present`;
4. the dataset has no entry and the root is `truncated`, or a directory not
   entered for `depth-limit` or `mount-not-crossed` is an ancestor of one of
   its rule paths: `unknown`;
5. the dataset has no entry: `not-present`;
6. its `exclusion` is `rebuildable`: `rebuildable`;
7. its treatment is `exclude`: `excluded`;
8. otherwise `local-copy-only`.

`complete` is false when the root is not `scanned`, or when a directory inside
the dataset was not entered for a recorded reason code or an entry of it was
unreadable; its counts are then lower bounds. A dataset in `not_scanned` is
`excluded` or `rebuildable` by its catalog entry when it is excluded, and
otherwise `unknown`, with `reason` `root-not-named` (it has rules, and no root
of their kinds was named) or `no-local-root` (its `match` is empty). The
command never reports `remotely-protected` or `restore-verified`: no evidence
of either exists until later children supply it, and a test holds that no
fixture produces them.

AC-13. **Unique work.** Given a dataset's `unique_work`, then the report gives
`{ "kind": "none" }`; or, for `saved`, `{ "kind": "saved", "files", "bytes" }`
with the dataset's own counts, since everything a `saved` dataset holds is work
kept nowhere else; or, for `possible`, `{ "kind": "possible", "measured":
false }` with the gap `unique-work-unmeasured` whenever the dataset is present.
*(agent's call)*: whether a checkout or a worktree holds uncommitted or
unpushed work cannot be told from metadata, and asking Git would read contents
and could run configured commands in a live directory. The inventory says where
such work may lie; `recovery-git-archive` measures it.

AC-14. **Gaps and the exit status.** Given a report, then `gaps` holds, with
these codes and no other: `root-missing`, `root-denied`, `root-not-a-directory`,
`root-link`, `entry-limit`, `depth-limit`, `directory-denied`,
`mount-not-crossed`, `entry-unreadable`, `link-not-followed`,
`unclassified-entries` (a root with at least one unclassified entry),
`root-not-named` and `no-local-root` (for a dataset whose state is `unknown`),
`local-copy-only` (each dataset in that state), `unique-work-unmeasured`, and
`policy-undecided` (each `protect` dataset with a field `undecided`). `healthy`
is true exactly when `gaps` is empty. The command exits 0 when it wrote a
report with `healthy: true`, 1 when it wrote a report with gaps, and 2 when it
wrote none (AC-7). A `not-present` dataset under a scanned root is no gap.
With the catalog on `main` no run is healthy, since two datasets have no local
root and nothing is yet protected remotely; the tests reach `healthy: true`
with a fixture catalog given by `--catalog`.

AC-15. **Nothing private leaves.** Given a synthetic tree in which a canary
string is in the root's own path, in the names of files, directories and links
under classified, unclassified, secret, `top-level` and denied areas, in file
contents, in a link's target, and in the name of an entry whose `lstat` is made
to fail with an error whose message carries the canary, when the command runs
(through its exported entry function with injected output, and once as a child
process), then neither standard output nor standard error holds any canary, for
a healthy run, a run with every gap code, and each refusal of AC-7.

AC-16. **Missing and inaccessible roots.** Given roots that do not exist, that
are a regular file, that are a symbolic link to a directory, and that are a
directory of mode 000, when the command runs with each beside a readable root,
then each is reported with its `status` and gap, its datasets take the states
of AC-12, the readable root is scanned in full, and the exit status is 1.

AC-17. **Nothing calls it.** Given the repository after the implementation,
then no file under tools/scheduler/src/, tools/hil/src/, agents/ or
.github/workflows/ holds the text `tools/recovery/src`, and a test holds that.
`tools/README.md` gains an entry for the package that gives the command, says
it reads metadata only and prints no name, and says that running it on a real
root is the maintainer's separately authorized act (design section 2), which no
stage performs.

## 4. Interfaces and files

The implementation adds the package `tools/recovery/`, a sensitive path once
AC-2 lands, holding:

- `tools/recovery/package.json` and `tools/recovery/tsconfig.json` (AC-1; the
  one dependency beyond types and TypeScript is `yaml`, as in the hardware
  check);
- `tools/recovery/catalog.yaml` (AC-3, AC-5, AC-6);
- `tools/recovery/src/catalog.ts`: `loadCatalog(text)` returning the catalog or
  its problems, and `resolve(catalog, kind, relativePath)` returning a dataset
  id or `null` (AC-3, AC-4, AC-10);
- `tools/recovery/src/scan.ts`: `scanRoot(catalog, kind, path, limits, fs)`
  with `fs` the pair `{ lstat, opendir }` (AC-8 to AC-10);
- `tools/recovery/src/report.ts`: the states, gaps and the report document
  (AC-11 to AC-14);
- `tools/recovery/src/inventory.ts`: the command and its exported entry
  function `main(argv, io)`, where `io` gives the output streams, the clock,
  the home directory, the environment and the file-system pair (AC-7, AC-15);
- `tools/recovery/test/`: the tests of every criterion, with their helpers.
  They build their trees under the test run's temporary directory and remove
  nothing outside it.

It changes these existing files:

- `agents/sensitive-paths.txt`: the glob and its comment (AC-2);
- `tools/scheduler/test/profiles.test.ts`: the spec 214 test that compares the
  list's remaining globs with a literal takes the new glob into account, and a
  test of AC-2 is added;
- `.github/workflows/ci.yml`: the typecheck step (AC-1);
- `tools/hil/test/workflows.test.ts`: the literal list of the `node-e2e` job's
  steps and the list of steps that occur once gain the new step (AC-1);
- `tools/scheduler/test/workspace-config.test.ts`: the rows of type-checked
  packages gain the recovery package with its source and test globs (AC-1);
- `tools/README.md`: the package's entry (AC-17);
- `pnpm-lock.yaml`: the new workspace package.

The scheduler's sources, the HIL harness's sources and hardware/tracking.md are
read for the producers' paths and are not changed. The root vitest
configuration already includes every test file under tools/, so it is not
changed either.

## 5. Design notes (agent's calls)

- **A package of its own, listed as sensitive.** The later children of the
  design add capture, policy and restore code that reads private directories;
  one directory under one glob puts all of it, the catalog included, behind the
  security review from the first file. The catalog is inside it because a
  change of a privacy class or an exclusion is a change the security review
  should read.
- **No names at all in the report.** The design keeps detailed reports private
  and the issue asks for no file name even so. Dataset ids and root kinds come
  from the catalog, which is public repository text, so the report can be
  pasted into an issue without review of its contents; the cost is that an
  operator finds an unclassified entry by looking in the root, with the count
  as the cue.
- **Never following a link.** A link inside the scope points at something the
  walk reaches anyway, and one outside it must not be followed, so no case
  needs the target, and not reading it keeps a private name out of memory.
- **Mounts by device number.** It needs no mount table and no extra call; an
  operator who wants a mounted directory inventoried names it as a root.
- **Secrets by presence alone.** How many credentials a store holds is not
  needed to plan their recovery, and the design records for a secret only how
  it is reissued or recovered.
- **`top-level` for worktrees and working trees.** Dependencies and build
  output there run to millions of entries that are disposable by the design;
  walking them would exhaust the entry limit and leave the rest of the root
  unknown.
- **The pinned key list in AC-5.** A test over every key `statePaths` returns
  would fail the build of any spec already written that adds a state path,
  whose section 4 cannot name the catalog. What an owner of a new store must
  do is `recovery-store-governance`'s to decide.

## 6. Verification

- Tests that `pnpm test` runs, under `tools/recovery/test/`, hold AC-3 to
  AC-17: the catalog on `main` validates and each refusal of AC-4 has a
  fixture; the state-path map of AC-5 and the table of AC-6; the recorded
  calls, the mode-000 files and the import reading of AC-8; links, the fake
  device, the limits and the denied directory of AC-9; the longest-rule
  matching, `top-level` and secret datasets of AC-10; the report's keys, order
  and byte-for-byte repeatability of AC-11; a fixture for each of the six
  states the command can report and the absence of the other two (AC-12); the
  three kinds of unique work (AC-13); every gap code and the three exit
  statuses (AC-14); the canaries (AC-15); the four kinds of unusable root
  (AC-16); and the absence search of AC-17, whose scope is the four
  directories that criterion names, none of which holds the test itself.
- Tests that `pnpm test` runs, under tools/scheduler/test/ and tools/hil/test/,
  hold AC-1 and AC-2: the list test and the new sensitive-path test in the
  profiles test, the step lists in the workflows test, the package's row in
  the workspace-config test.
- CI's `node-e2e` job runs the package's typecheck (AC-1).
- The implement stage runs the suite as AGENTS.md asks and reports its output
  in the pull request's description.
- The review reads, on the list of changed files it is handed, that the pull
  request changes nothing outside section 4's files; reads in the diff of
  `agents/sensitive-paths.txt` that it only adds the two lines of AC-2; and
  reads the catalog's `reason`, `restore` and `describes` sentences for a
  value, an account name or a host name (AC-6). The security review reads the
  package as a sensitive diff.

## 7. Open decisions

None.
