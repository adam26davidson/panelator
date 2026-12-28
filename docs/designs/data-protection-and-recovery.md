# Data protection and recovery for the delivery laptop

Status: delivery tooling plan. The children build and test an **inactive**
recovery system. Merging this design starts the work, not a backup or deployment.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../delivery-system-design.md) sections
3, 5, 6.2 and 8–10; [delivery AWS account](../../specs/022-delivery-aws-account/spec.md);
[event store](../decisions/0002-event-store-jsonl-with-sqlite-query-index.md);
[disk sweep](../../specs/064-disk-sweep-and-infra-health/spec.md);
[hardware lifecycle](hardware-lifecycle.md) sections 3–4.

## 1. What must survive

If the laptop disappears, a replacement must be able to recover the project,
its decisions, operational history and private engineering evidence without
needing the old disk, a working GitHub session or a running scheduler. A Git
checkout alone cannot do this. A second directory on the same laptop protects
against some mistakes, not disk loss. Loss of AWS connectivity must not prevent
ordinary local work. No new always-on server or private GitHub repository.

Keep the authoritative formats that already work. In particular, preserve the
scheduler's JSONL events; rebuild its SQLite index. Prefer local SQLite for new
structured records where transactions or queries justify it, with large evidence
files alongside, referenced by digest. Do not migrate data just to back it up.
The [hardware register](hardware-lifecycle.md) (#1197) owns its format and
sanitized projection. Support the existing private files without requiring that
child to finish. The hosted product's databases, accounts and backup work (#924)
are separate. Do not charge one system's storage to the other's budget.

## 2. Scope and approval boundary

All children must be demonstrable with synthetic data, temporary directories,
fake clocks, simulated APIs and offline infrastructure checks. No stage inspects
live scheduler state, personal files or credentials. Do not enable services,
provision resources, change IAM, incur costs, send private data, delete local or
remote data, contact a new party, reset hardware or restore over live state.
Do not give PR code access to real secrets, archives or backup identities.
Apply the existing sensitive-path and independent security review rules; cover
new backup code and its deployment definitions in the sensitive-path list.

The first real operation is a separately authorized **metadata-only** inventory
of named roots by a trusted operator on the host. Inventory is not consent to
copy. Before any real upload, require a reviewed dataset allowlist, measured
size and change rate, destination account and region, permissions, retention,
cost estimate within the existing cap, independent key recovery and a successful
local restore rehearsal. Require explicit maintainer approval for provisioning,
private uploads and recovery-key arrangements. Never infer approval from a
merged PR, a configured profile, a budget balance or a successful dry run.
A real restore, cleanup or change to retention protections is a separate action.

## 3. Inventory and policy

Use a versioned catalog. Each dataset needs a stable identifier, owner,
source of truth, privacy class, dependencies, expected growth, snapshot method,
frequency, retention, recovery priority, validation and restore procedure, or an
explicit exclusion and reason. Distinguish unknown, not present, denied, excluded,
rebuildable, local copy only, remotely protected and restore verified. Record
when and where evidence was obtained. Unknown coverage is not healthy.

| Candidate | Treatment to demonstrate |
|---|---|
| Scheduler events, questions, decisions, parameter and action history, findings, reflections, firmware and spend ledgers | Preserve authoritative records and ordering; rebuild derived indexes. |
| Claims, pauses, blocked work, saved patches, notification/outbox state, approval records and cursors | Consistent recovery set, quarantined until reconciled; never replay as instructions. |
| Hardware orders, original engineering archives, manufacturing files and acceptance evidence | Preserve per-revision manifest, private attachments and hashes; verify references and detect missing files. |
| Git source and hosting metadata | Independently restorable history and discussion exports. Report uncommitted or unpushed work separately; do not silently include untracked files. |
| HIL last-good firmware, service definitions, timers, tool versions and local configuration | Identify the non-reproducible parts even under cache directories. Recover configuration without starting services or flashing devices. |
| Credentials, private keys, HIL CA, Wi-Fi config and account recovery | Separate recovery review; exclude by default. Record how to reissue or independently recover each class, not its contents. |
| Build products, dependencies, generated worktrees, lock files, transient sessions and raw debug logs | Exclude by default; distinguish saved unique work and authoritative history from disposable copies. |

Discovery has explicit roots and traversal limits. Do not crawl a home directory,
follow links outside scope, cross mounts implicitly or ingest archive contents
as commands. Additional repositories, cloud datasets, agent sessions and personal
files require separate scoping. Inventory should expose unknown owners and gaps,
not solve them by collecting everything. Detailed reports stay private.

Initial targets for sizing and drills, not current guarantees or authority to
spend: critical history and operational records hourly; less critical records,
configuration and Git exports daily; immutable engineering evidence on creation.
Aim for at most one hour of critical loss, 24 hours for other scheduled data and
four hours to restore critical delivery capability. Start by modelling the last
24 hourly, 14 daily, eight weekly and 12 monthly recovery points. Account for
sleep, offline periods and failed runs: an overdue snapshot remains overdue
until a complete replacement succeeds. Measure age from the source checkpoint,
not upload completion. Never expire the last usable recovery point to meet cost.

## 4. Capture, storage and cost

Respect scheduler disk floors and existing infra-health alarms (specs 059, 064
and 114; coordinate with #720 and #972). Measure free bytes and inodes on both
source and staging volumes, estimate peak workspace, bound scratch space and
concurrency, and defer safely if space is insufficient. Report the reason and
next check. No second disk sweeper or automatic cleanup of user files.

Use supported SQLite online snapshots, not a copy of an open database file.
Capture related files at a consistent generation, using the owning writer's
checkpoint or an explicitly quiesced export. Preserve committed JSONL prefixes
and flag incomplete tails. Record schema versions, counts, digests and a common
checkpoint in a private manifest. A partial set or failed source must not advance
last success. Keep copies outside their own source roots and protect temporary
plaintext. Serialize runs, retry with bounds and handle interruption and resume.

Evaluate Restic against a local test repository first. Require client-side
encryption including manifest and filenames, deduplication, integrity checking,
portable restore and a documented compatible tool version. Separate the capture
and repository interfaces so another backend can be tested locally. Use private
S3 in the delivery account as the preferred remote target. Do not assume a
region, create new accounts or rely on GitHub Actions for recovery.

Plan public-access blocking, encrypted transport, version recovery, scoped
short-lived credentials and separate writer, recovery and maintenance rights.
Test the exact permissions needed for locks and failed runs. Versioning alone
is not immutability. Demonstrate that compromised routine credentials cannot
permanently destroy protected history. Evaluate Object Lock on a separate
protected copy if locking the active repository conflicts with cleanup. Prove a
coherent restore across object versions, not just undeleting one file. No blanket
age-based deletion of shared repository chunks; distinguish snapshot retention,
repository maintenance and noncurrent S3 versions. Model requests, versions,
retention, retrieval, transfer, key and monitoring charges as well as storage.
Report estimate inputs, price date and uncertainty; a planning target is not a
new spending allowance. Stop expansion and alert rather than bypass the cap.

## 5. Restore and evidence of readiness

Keep account recovery, repository decryption material and instructions available
independently of the laptop and AWS account. Reissue replaceable tokens. Never
place recovery material in version control, agent inputs, CI, metrics, console,
logs or the only archive it unlocks. Prove the recovery path with dummy keys,
including lost-key failure. Use the existing credential wrappers and escalation
process for any future live access.

Restore into an empty, isolated destination with network, credentials, hooks,
workers, timers and device access disabled. Validate before executing anything.
Reject escaping paths, unsafe links, corrupted or incompatible data. Check file
hashes, SQLite integrity and relationships, event counts/order and reconstructed
queries, Git connectivity and hardware attachment digests. Demonstrate an older
known-good fallback when the latest snapshot fails. A successful upload is not
a restore test. Record measured loss window, elapsed recovery time, coverage
and unresolved gaps. Target weekly sample restores and quarterly full exercises.

Recover the scheduler **paused**. Compare claims, approvals, messages, external
actions and deployment records with current external truth before any resume.
Unknown outcomes stay held, including during GitHub outages. Never replay a
purchase, notification, merge, job, credential change or flash from a snapshot.
Explicit operator release is required; the recovery drill itself cannot resume
production. Git exports enable offline inspection and clean clones, not a
replacement authority for issue state, identities or permission to act.

Publish only bounded allowlisted summaries: dataset class, coverage, timestamps,
last successful snapshot and verified restore, capacity, estimate and reason
codes. Keep identifiers, contents, raw paths, vendor details and secrets private.
Distinguish test, disabled, never run, stale, partial, unhealthy and verified
states. Reuse existing notification and authenticated console paths. A missing
heartbeat must be distinguishable from healthy silence; document what cannot
alert while the laptop or network is down. No new cloud service is implied.

## Children

- `specs/431-recovery-data-inventory/spec.md` (issue #1206; sections 2–3: a versioned catalog that maps each dataset to the paths its producer writes, taken from the repository's code, with owner, privacy class and protect-or-exclude treatment; a read-only command that walks explicitly named roots by directory listing and file metadata alone, never following a link or crossing a mount, within depth and entry limits; a report of coverage states, sizes, unique work and gaps that holds no file name, path or content; the tooling under `tools/recovery/`, added to the sensitive paths; no live scan)
- `specs/441-recovery-disk-headroom/spec.md` (issue #1207; sections 2 and 4: a read-only command that, for named source and staging directories and an inventory report of spec 431, reads each volume's free bytes and inodes with the scheduler's own reading against the scheduler's own floors, estimates source size, growth and the bounded peak workspace of one capture run, and answers proceed or defer with reason codes and the next check; shared volumes, missing readings and sudden pressure defer; it deletes, writes and creates nothing, adds no sweeper and changes no threshold; no live check)
- `specs/442-recovery-dataset-policy/spec.md` (issue #1208; sections 2–4: a policy file of recovery targets by priority, modelled recovery points, the privacy classes that may be captured and a contract for each snapshot method; a check of the catalog against it, with the two undecided catalog entries decided; a command that reads the policy, the catalog and one inventory report, touches no root, denies by default what is unclassified, nonconforming, stale or evidenced under two roots, and prints a private capture plan or a redacted summary of a closed vocabulary; no store changes format; no capture and no live report)
- `specs/447-recovery-secret-custody/spec.md` (issue #1209; sections 2, 3 and 5: a custody register that classifies each class of secret as recovered or reissued, joined to the catalog's secret datasets and checked against them, with each class's procedures as steps; a command that prints a redacted summary of the register or the operator checklist rendered from it; a key interface shaped as the scheduler's credential wrappers, which holds no key, with a test-only implementation carrying dummy keys; exercises of recovery with the laptop gone and no AWS access, a lost key, a staged rotation and redaction; no live key, credential request, account change or secret store)
- `specs/449-recovery-local-engine/spec.md` (issue #1210; sections 2–5: a library with no command and no live key runner; a repository interface without any removing operation, with an adapter for Restic at one pinned version driven through the key interface of spec 447 and validated on a local repository for encryption of contents, names and manifest, deduplication, integrity, portable restore and the lost key, and a second test-only backend under the same interface; a capture that copies only what a plan of spec 442 and an explicit allow list both name, by `file-copy`, committed JSONL prefixes and SQLite online snapshots, into bounded private staging with a private manifest, deferring on the headroom of spec 441, never overlapping, recovering from an interrupted run and advancing last success only for a whole stored set; a dry retention model and a model of due and overdue datasets after missed runs; two schedule example files that cannot be enabled; no live dataset, remote repository, timer or removal of a recovery point)
- `specs/456-recovery-s3-plan/spec.md` (issue #1211; sections 2 and 4: the remote copy as a one-way mirror of the local repository that only adds keys, defined by two pure functions, the upload plan and the selection of object versions as of a time; one CloudFormation template for a private versioned bucket and separate writer, recovery and maintenance roles, without defaults and applied by nothing; the template's policies evaluated offline for each role and enforced by a simulated versioned bucket; fixtures with the pinned Restic for lock handling, failed runs, a coherent restore across object versions after a compromised writer, denied permanent deletion and what Object Lock changes; region, protection and copy options with nothing chosen; a dated price table and a cost model whose result is a statement for spec 022's gate against a cap given as input; a preflight checklist no command can mark done; no apply, account call, credential, reservation or cap change)
- `specs/457-recovery-scheduler-checkpoint/spec.md` (issue #1212; sections 3–5: a checkpoint export in the scheduler's own code, called by nothing, that copies the files of the three `writer-checkpoint` datasets at one generation proved by equal signatures around the copy, with committed JSONL prefixes, flagged tails and the positions of the append-only logs; the `writer-checkpoint` capture method, which copies from an export and never from the live files; a layout of a restored, verified set as a state directory in an empty target with a recovery hold written first, a scheduler that does nothing beside the hold and a hold only an operator removes, classified in the catalog as excluded; a reconciliation of a held directory against external truth supplied as a document, reporting divergent claims, uncertain actions, stale approvals, duplicate outbox entries and unknown outcomes as held, and a rebuild of the event index; synthetic state only, no release, no replay and no read of the real state directory)
- `specs/458-recovery-git-archive/spec.md` (issue #1213; sections 2–5: a library with no command, in which git is started only through a runner and GitHub reached only through a transport, neither of which the package implements; the `git-bundle` capture method, which archives the refs an explicit allow list names in one complete bundle with a private archive document, sanitized remotes, a separate report of uncommitted, untracked, unpushed and stashed work and a restore text that needs only stock git; a restore of an archive into an empty target, verified by digest, prerequisites, git's own check and the refs before anything is used; an export of issue, pull request, discussion and decision metadata through an adapter that can express no write, with each kind's state under incomplete pagination, rate limits and outages, the unsupported objects and the gaps written down; the `export` capture method, which stages only a complete, fresh export; temporary repositories and a fake API only, no token, no remote with credentials, no write to GitHub)
- `specs/465-recovery-restore-drills/spec.md` (issue #1214; section 5: a library with no command, in which a drill restores a recovery point of a repository into an empty work directory and reads nothing else, falls back to an older point when the latest fails and stops at a missing key; checks of a restored set beyond its digests, for SQLite integrity, relationships and schema, committed JSONL lines and order, the Git archive, the hosting export, referenced attachments and the scheduler's layout, held; a sample drill that checks a seeded selection and a full drill that checks every dataset; a record of the loss window, the elapsed time, the coverage of every protected dataset and the gaps, with a redacted summary; a readiness model in which a synthetic record is never verification and a real drill is refused; fixtures for the engine, the scheduler, the hardware register and the repository on both backends; no command, timer, store, external call or release)
- `specs/472-recovery-health-alerts/spec.md` (issue #1215; sections 3–5: a library that nothing calls; a bounded, sanitized health event that judges the heartbeat of the capture runs, the backups, the restores and the capacity from a run log, a drill log, a headroom decision and a cost estimate given to it, with a clock value, in closed vocabularies of states, conditions and reason codes, where never enabled is disabled, a test is never current or verified and unknown is not healthy; for each condition a notice, and for each absent one a clear, in the form of the scheduler's notification path, whose own limiter deduplicates and re-arms; tests with injected clocks for missed runs, a host that was off, a network that is down, partial progress, corrupt restores, deduplication, recovery and re-arming, through the scheduler's limiter and chain in a temporary directory; the limits of host-only monitoring stated; no command, caller, store, gate, real message or off-host monitor)
- `specs/476-recovery-console/spec.md` (issue #1216; sections 4–5: a pure function, called by nothing, that folds a health event, an inventory report, a policy summary, drill summaries, a headroom document and a cost estimate into one bounded document of counts and closed words under a closed schema; an optional source on the scheduler's snapshot builder that nothing supplies, with the document carried whole or refused and never cut; an eighth console screen, Recovery, that says first whether anything is enabled and how old the summary is, then the required actions, coverage and gaps, the last successful backup beside the last verified restore, capacity and cost with measured apart from estimated and the budget assumptions, and what the console cannot tell while the laptop or network is down; fixtures for no summary, disabled, test data, expired, offline, mixed coverage, over the cap and verified; no producer, store, control, key, path or AWS resource)
- `specs/448-recovery-store-governance/spec.md` (issue #1217; sections 2–3: a store register that assigns every state path the scheduler's code declares to a catalog dataset by name and repeats each dataset's privacy, treatment and exclusion; a check in the test suite that fails on a store the register lacks, also under a broader rule that covers its path, and on a classification that no longer matches the catalog; the two state paths added since spec 431 classified; a rule in `AGENTS.md` for owners and reviewers, with the stores no static check can see, and a spec review criterion that a spec adding a store names both files and its classification; no path enrolled by inference, no gate changed, no live read)
- `specs/483-recovery-host-runbook/spec.md` (issue #1218; sections 1–5: the runbook's prerequisites, ten stages in restore order, gates and rollback as data, rendered with the catalog, the custody register, the policy and the Restic pin into one committed plain text that a test compares with the render and that names no secret; a runner that executes the stages through actions it is given, which the tests compose from the earlier children's libraries on a synthetic laptop with the source removed, no GitHub and a stepped clock, for a whole recovery left held, a missing key, a fallback to an older point, a rollback and a dataset left out, with a record of time per stage, loss window, coverage and gaps; the `recover` classes whose independent holdings are unknown, missing or short, and every dataset sorted into restored, planned but not in the recovery point, rebuilt, disposable, reissued, independently recovered or out of scope; the offline kit classified in the catalog as excluded; a committed activation brief of the unresolved region, inventory, cost, access and rehearsal items and the separate acts that need the maintainer's answer; no command, live restore, credential, cloud change, question or activation)
- `specs/567-recovery-unreadable-directory/spec.md` (issue #1759; section 3: a directory beneath a named root that vanishes, is replaced or cannot be read part way through the scan, by any coded error but `EACCES` and `EPERM`, is recorded as `entry-unreadable` for its dataset, the datasets beneath it are incomplete and unknown when unseen, and the scan and the report go on with exit status 1 instead of `inventory: internal`; no new gap code, state or root status)
- `specs/582-recovery-rule-ancestor-directories/spec.md` (issue #1820; section 3: an unmatched directory that is a strict ancestor of an explicit rule for the scanned root kind is structural, not an unclassified entry; unmatched siblings and subtrees remain visible, directory visits still consume traversal budgets and retain failures, and scan-to-report-to-plan tests hold the distinction without broadening catalog rules or capture sources)
