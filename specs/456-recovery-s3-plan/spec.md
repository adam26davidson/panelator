# 456. An inactive plan for private S3 storage of the recovery repository: definitions, least-privilege roles, version recovery, Object Lock options, an offline cost model and a preflight checklist

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1211 (its planned child `recovery-s3-plan`). Marks [431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-8 (the importers of `readFileSync`).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data, simulated APIs and offline infrastructure checks;
nothing provisioned, no IAM change, no cost; what must hold before a real
upload; approval never inferred) and 4 (private S3 in the delivery account as
the preferred remote target, no region assumed; public-access blocking,
encrypted transport, version recovery, scoped short-lived credentials,
separate writer, recovery and maintenance rights; routine credentials cannot
permanently destroy history; Object Lock evaluated; a coherent restore across
object versions; no blanket age-based deletion; every charge modelled with
its inputs, price date and uncertainty; a planning target is no allowance);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-1 (the
`aws` command is the only way to AWS), AC-6 (a launcher states its expected
monthly cost through `reserveSpend`) and AC-11 (the cap is read, never
written);
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-2 and
AC-4 (a repository is a local directory; the adapter and its outcomes), AC-14
(the interrupted store) and AC-16 (`restoreSet`);
[447-recovery-secret-custody](../447-recovery-secret-custody/spec.md) AC-7
(the test-only runner and dummy keys).

## 1. Goal

The engine of spec 449 stores recovery points in a repository that is a local
directory. If the laptop is lost, so is that directory. This spec plans the
remote copy, and builds and tests the plan without touching AWS:

1. **How the repository reaches S3** *(agent's call, section 5)*: the bucket is
   a one-way mirror of the local repository directory. Every repository file
   but a lock is immutable and named by its content (an interrupted store may
   also leave a temporary file, which is never uploaded), so the mirror only
   ever adds keys. Two pure functions define it: which keys to upload, in which
   order, and which object versions make up the repository as it stood at a
   time.
2. **Inactive infrastructure definitions**: one CloudFormation template for
   the bucket and three roles, with no default for anything that is a
   decision, which nothing in the repository applies.
3. **Least-privilege policy tests**: the template's policies evaluated offline
   for every role against a closed list of actions, and a simulated versioned
   bucket that enforces them.
4. **Fixtures against the chosen engine**: the pinned Restic of spec 449,
   through its adapter, mirrored into the simulated bucket; lock handling,
   failed runs, recovery of a coherent repository across object versions after
   a compromised writer, denied permanent deletion, and what Object Lock
   changes.
5. **Options, not choices**: candidate regions, protection and retention
   variants with what each protects against and costs.
6. **An offline cost model** whose result has the shape of spec 022's
   reservation and is compared with a cap given as an input.
7. **A preflight approval checklist** that no file or command can mark done.

Nothing here applies a template, calls an account, uses a credential,
provisions a resource, reserves spend or changes the cap.

## 2. Out of scope

- Applying the template, any `aws` invocation, any credential or profile, any
  role assumption, and any call to `reserveSpend` or to the parameter store
  (spec 022). The cap is an input to the model, typed by the operator.
- The code that would carry out the mirror or the fetch against a real bucket.
  This spec defines what it must do (AC-1, AC-2) and the checklist names it as
  a prerequisite (AC-16); building it belongs to the activation the maintainer
  approves separately (design section 2).
- Choosing a region, a protection variant, lock days, or the principals that
  may assume the roles. These are options (AC-12) and template parameters
  without defaults (AC-4).
- Any change to the engine of spec 449, to its repository interface or to the
  key interface of spec 447. A repository stays a local directory.
- Removing a recovery point, pruning, or any expiry of object versions. The
  template holds no expiration rule (AC-3).
- A persistent data store. Nothing is written outside the worktree, and the
  bucket does not exist. The change that provisions it classifies it in the
  catalog and the store register (AGENTS.md, "Persistent data stores"); the
  checklist says so (AC-16).
- A separate protected copy as a definition. It is priced and described as an
  option (AC-12, AC-14); section 5 says why the template does not define it.
- Health events, the console and the runbook (planned children
  `recovery-health-alerts`, `recovery-console`, `recovery-host-runbook`).
- The product's AWS account and budget, and the sensitive-path list (the
  directory tools/recovery/ is already on it).

## 3. Acceptance criteria

Paths in this section are under `tools/recovery/` unless written in full. A
*key* is a repository file's path relative to the repository directory, with
`/` separators. "The binary" is the pinned tool given by `test/restic-bin.ts`
(spec 449 AC-1); a suite that needs it is skipped or fails by that criterion's
rule. `H` stands for 64 lower-case hexadecimal characters.

### The transport, as two pure modules

AC-1. **Which keys are mirrored, and in which order.** Given
`src/s3-mirror.ts`, then it imports nothing and exports:

- `keyClass(key)`: `config` for exactly `config`; `key` for `keys/H`; `data`
  for `data/hh/H` where `hh` is the first two characters of `H`; `index` for
  `index/H`; `snapshot` for `snapshots/H`; `lock` for `locks/H`; `temporary` for
  any name of the classes `config`, `key`, `data`, `index`, `snapshot` or
  `lock` followed by `-tmp-` and one or more letters or digits (the name
  under which the engine's local backend writes a file until it renames it,
  left behind when a store is killed); otherwise `unknown`;
- `mirrorPlan(local, remote)`, where each argument is a list of `{ key,
  size }`: it returns `{ outcome, uploads, skipped_locks, skipped_temporary, conflicts, unknown,
  remote_only }`. `uploads` holds every local entry whose class is none of
  `lock`, `temporary` and `unknown` and whose key is absent from `remote`, ordered by class
  as `config`, `key`, `data`, `index`, `snapshot` and by key within a class.
  `conflicts` counts keys present on both sides with different sizes,
  `skipped_locks` and `skipped_temporary` count local keys of those classes,
  neither is uploaded and neither makes the outcome anything but `ok`,
  `unknown` counts local keys of class `unknown`, `remote_only` counts remote
  keys absent locally. `outcome` is `conflict` when `conflicts` is not 0,
  `unknown-key` when `unknown` is not 0 (a conflict wins), and then `uploads`
  is empty; otherwise `ok`. The result names no removal and no overwrite:
  there is no field for either.

Tests hold each class with a near miss (a `data` key whose directory is not
its first two characters, a 63-character name, an upper-case name, a nested
`locks/x/H`, a `-tmp-` name with an empty suffix or a symbol in it), a
temporary file beside valid keys that is skipped and counted, the order, each outcome, and that a second plan made after the
first plan's uploads are added to `remote` has no uploads.

AC-2. **Which versions are the repository at a time.** Given
`src/s3-versions.ts`, then it imports only `keyClass` and exports:

- `selectVersions(listing, at)`, where `listing` is a list of `{ key,
  version_id, last_modified, delete_marker }` in the order a version listing
  gives them (for one key, newest first) and `at` and `last_modified` are
  `YYYY-MM-DDTHH:MM:SSZ`: for every key of a class other than `lock` and
  `unknown` it takes the first entry in listing order whose `last_modified` is
  not after `at`; when that entry is a delete marker the key is counted in
  `dropped` and not selected. A key of class `temporary` is treated as `unknown`. It returns `{ selected, skipped_locks, dropped,
  unknown }` with `selected` a list of `{ key, version_id }` in the order of
  AC-1;
- `unexpectedVersions(listing)`: counts of keys by code, `overwritten` (more
  than one entry that is not a delete marker), `delete-marker`,
  `lock-present` and `unknown-key`. A mirror that only adds keys leaves all
  four at 0, so any other count is evidence of tampering or of maintenance.
  The result holds no key.

Tests hold a listing with an overwrite, a delete marker, two entries of one
second, a lock and an unknown key, selected at a time before, between and
after the changes, and the four codes.

### The definitions

AC-3. **One template, for a private versioned bucket and three roles.** Given
`infra/s3-repository.template.json`, then it is a CloudFormation template in
JSON whose `Resources` are exactly `RepositoryBucket` (`AWS::S3::Bucket`),
`RepositoryBucketPolicy` (`AWS::S3::BucketPolicy`) and `WriterRole`,
`RecoveryRole` and `MaintenanceRole` (`AWS::IAM::Role`), and:

- the bucket has versioning `Enabled`; all four public-access-block settings
  `true`; object ownership `BucketOwnerEnforced`; default encryption `AES256`;
  `DeletionPolicy` and `UpdateReplacePolicy` `Retain`; and a lifecycle
  configuration of exactly one rule, which aborts incomplete multipart uploads
  after 7 days and has no expiration, noncurrent-version expiration or
  transition;
- Object Lock is enabled, with a default retention of the mode and the days
  given as parameters, only when the parameter `Protection` is
  `locked-governance` or `locked-compliance`; with `versioned` the bucket has
  no Object Lock property;
- each role's trust policy allows `sts:AssumeRole` to exactly the principal of
  its own parameter, its `MaxSessionDuration` is 3600, it has no managed
  policy, and its one inline policy allows only the actions of AC-6;
- the bucket policy holds only `Deny` statements (AC-7);
- the template holds no `Outputs` value other than the bucket's name and the
  three role ARNs, no access key resource, no user and no region name.

A test reads the file with `JSON.parse` and holds each of these.

AC-4. **The definitions are inactive, and decide nothing.** Given the
repository after the implementation, then:

- the template's parameters are exactly `DeliveryAccountId`, `BucketName`,
  `WriterPrincipalArn`, `RecoveryPrincipalArn`, `MaintenancePrincipalArn`,
  `Protection` (allowed values `versioned`, `locked-governance`,
  `locked-compliance`) and `LockDays`, and none has a `Default`;
- every resource carries the condition `InDeliveryAccount`, which holds only
  when the pseudo parameter `AWS::AccountId` equals `DeliveryAccountId`, so
  that a stack made in another account creates nothing;
- no file under tools/scheduler/src/, tools/hil/src/, agents/ or
  .github/workflows/ holds the text `tools/recovery/infra` or
  `s3-repository.template`;
- no file under `tools/recovery/src/` and no file under `tools/recovery/infra/`
  holds any of the texts `cloudformation`, `create-stack`, `s3api`, `aws s3`
  or `--profile`, except that the template holds its own
  `AWSTemplateFormatVersion` key.

A test holds each of these; the third and fourth are searches of those
directories only.

### The policies, offline

AC-5. **A resolver and an evaluator that refuse what they do not model.**
Given the test helpers `test/s3-template.ts` and `test/s3-policy-eval.ts`,
then:

- `resolveTemplate(template, parameters)` evaluates `Ref` (parameters, the
  pseudo parameters `AWS::AccountId` and `AWS::Partition`, and a resource's
  name), `Fn::GetAtt` of `Arn`, `Fn::Sub`, `Fn::Join`, `Fn::If`,
  `Fn::Equals`, `Fn::Or`, `Fn::Not` and `AWS::NoValue`, drops a resource
  whose condition is false, and throws on any other key that starts `Fn::`,
  on a missing parameter and on a `Protection` outside its allowed values;
- `decide({ principal, action, resource, secure, identity, bucket })` returns
  `allow`, `explicit-deny` or `implicit-deny` for one request in one account:
  an explicit deny in the role's inline policy or in the bucket policy wins;
  otherwise an allow in either allows; otherwise the denial is implicit. It
  models `Effect`, `Action` and `Resource` with the wildcards `*` and `?`,
  `Principal` (`*` or AWS ARNs), and the condition operators `Bool`,
  `ArnEquals` and `ArnNotEquals` over the keys `aws:SecureTransport` and
  `aws:PrincipalArn` (for a role session, the role's ARN). It throws on any
  other statement element, operator or key.

Tests hold the precedence, each wildcard, each operator, and each refusal;
one test evaluates every statement of the resolved template for each value of
`Protection`, so that a statement the evaluator cannot read fails the suite
instead of passing unread.

AC-6. **Each role may do exactly this.** Given the template resolved with
synthetic parameters (a 12-digit account id of one repeated digit, three
distinct principal ARNs), a closed list `ACTIONS` in the test of at least 30
S3 actions that holds every action named in this section and in AC-7, and the
resources `bucket`, one key of each class of AC-1 and one other key, then
`decide` over secure transport allows exactly:

| Role | Action | Resource |
|---|---|---|
| writer | `s3:PutObject` | keys of class `config`, `key`, `data`, `index`, `snapshot` |
| writer | `s3:ListBucket` | the bucket |
| recovery | `s3:ListBucketVersions` | the bucket |
| recovery | `s3:GetObjectVersion` | every key |
| maintenance | `s3:ListBucketVersions` | the bucket |
| maintenance | `s3:DeleteObjectVersion` | every key |

and denies every other pair of the list for each role. In particular the
writer cannot read an object, write a `lock` key or remove anything; the
recovery role cannot write; the maintenance role cannot read or write an
object. A second test removes each allowed action in turn from a copy of its
role's policy and holds that the scenario of AC-9 (writer), AC-10 (recovery)
or AC-11 (maintenance) then meets a denial: no granted action is unused.

AC-7. **Routine credentials cannot permanently destroy history, whatever
their own policy says.** Given the resolved bucket policy, then it denies:

- every action to every principal when `aws:SecureTransport` is false;
- `s3:DeleteObjectVersion` to every principal but the maintenance role;
- to the three roles: `s3:DeleteObject`, `s3:DeleteBucket`,
  `s3:PutBucketVersioning`, `s3:PutLifecycleConfiguration`,
  `s3:PutBucketPolicy`, `s3:DeleteBucketPolicy`,
  `s3:PutBucketObjectLockConfiguration`, `s3:PutObjectRetention`,
  `s3:PutObjectLegalHold`, `s3:BypassGovernanceRetention`,
  `s3:PutReplicationConfiguration`, `s3:PutEncryptionConfiguration`,
  `s3:PutBucketPublicAccessBlock`, `s3:PutBucketAcl` and `s3:PutObjectAcl`.

A test replaces the writer's and the recovery role's inline policies with one
that allows `s3:*` on every resource and holds `explicit-deny` for each action
above; another holds `explicit-deny` for an allowed pair of AC-6 without
secure transport.

AC-8. **A simulated versioned bucket that enforces the policies.** Given the
test helper `test/s3-sim.ts`, then `simBucket({ resolved, clock })` holds
object versions in memory and offers `putObject`, `listObjects`,
`listObjectVersions`, `getObjectVersion`, `deleteObject` and
`deleteObjectVersion`, each taking the calling role and each first asking
`decide` with that role's policies; a denied call returns `denied` and changes
nothing, and every call is appended to a log of `{ role, action, class,
outcome }`. A put makes a new version stamped with the clock and never
replaces one; `deleteObject` adds a delete marker; `deleteObjectVersion`
removes one version for good, except that with Object Lock a version is
retained until its put time plus the lock days: in governance mode the removal
is `locked` unless `decide` allows the caller `s3:BypassGovernanceRetention`,
in compliance mode it is `locked` for every caller. `listObjectVersions`
gives entries in the form of AC-2. The helper opens no socket and starts no
process. Tests hold each rule with a fake clock.

### Fixtures against the chosen engine

AC-9. **The mirror of a real repository needs only the writer's two actions,
and no lock leaves the laptop.** Given the binary, the adapter of spec 449
over the dummy runner (`test/restic-rig.ts`), a local repository, and a
simulated bucket with `Protection` `versioned`, when a test repeats *store a
set, list the repository directory, make `mirrorPlan` against the writer's
`listObjects`, put each upload as the writer* for `init` and two stores of
different synthetic sets, then:

- no call of the writer is denied, and the log holds only `s3:ListBucket` and
  `s3:PutObject`;
- each store adds keys of the classes `data`, `index` and `snapshot` only, and
  no key present before a store, `points()`, `verify({ readData: true })`,
  `clearStaleLocks()` or `restore` is changed or absent after it;
- **lock handling:** after a store through the kill wrapper of spec 449 AC-14
  (outcome `no-exit`), the repository directory holds a key of class `lock`;
  the plan made then counts it in `skipped_locks`, uploads no key of class
  `lock`, and the bucket holds none; after `clearStaleLocks()` and a new store
  the next plan is `ok`. The stale lock needed no remote action;
- **a store killed during a file write:** after a store whose kill lands
  while a `data` file is being written, or, where the wrapper cannot land
  there, after the test places `data/hh/H-tmp-123456` in the repository
  directory beside a completed store, the plan counts the file in
  `skipped_temporary`, is `ok` and uploads no key of class `temporary`; the
  bucket never holds one; after `clearStaleLocks()` and a new store the plan
  is `ok` and the repository fetched at the clock's time verifies. The
  leftover file needed no remote action and no permission, and the engine
  has no operation that removes it, so it stays in the directory unmirrored;
- **failed runs:** for every `n` from 0 to the length of the second store's
  uploads, a bucket that received only the first `n` of them, in plan order,
  yields by `selectVersions` at the clock's time, fetched as the recovery
  role into an empty directory, a repository on which the adapter's
  `verify({ readData: true })` is `ok` and whose `points()` holds the first
  point, and the second only when `n` is the whole list; the plan made after
  such a partial mirror uploads exactly the rest. A failed mirror needs no
  cleanup and no further permission.

AC-10. **A coherent repository is recovered across object versions.** Given
the bucket of AC-9 after both stores were mirrored, with the clock at `t2`,
when, at a later `t3`, a test acting as the writer puts random bytes over
every key and attempts `deleteObject` and `deleteObjectVersion` on every
version, then:

- every delete attempt is `denied`, and every version listed at `t2` is still
  listed (denied permanent deletion by routine writers);
- `unexpectedVersions` reports `overwritten` equal to the number of keys;
- `selectVersions` at `t2`, fetched as the recovery role into an empty
  directory, gives a repository on which `verify({ readData: true })` is `ok`,
  `points()` holds both points, and `restoreSet` of spec 449 AC-16 returns
  `verified` for the second, with the bytes of the synthetic set; selected at
  the time of the first mirror it holds the first point only;
- `selectVersions` at `t3` gives a directory on which neither `points()` nor
  `verify({ readData: false })` is `ok`;
- starting from the selection at `t3` and replacing one `data` key alone by
  its version of `t2`, `verify({ readData: true })` is still not `ok`:
  restoring one object is not a restore.

AC-11. **What Object Lock changes.** Given the scenario of AC-10 repeated for
each value of `Protection`, with `LockDays` 30 for the locked ones, when the
maintenance role then removes, by `deleteObjectVersion`, every version that
`selectVersions` at `t2` did not select, then:

- with every value, the mirror of AC-9 meets no denial and no `locked`
  result: the active repository can be locked without conflict with routine
  writes, because the mirror removes and replaces nothing;
- with `versioned`, each removal succeeds at once, and a test also holds that
  the maintenance role can remove every version of the repository: this
  variant does not protect history from that role;
- with `locked-governance` and `locked-compliance`, each removal is `locked`
  until the clock passes 30 days after `t3`, and succeeds after; the versions
  of `t2` are `locked` to the maintenance role until 30 days after `t2`;
- with `locked-compliance`, a caller whose policy allows
  `s3:BypassGovernanceRetention` is still `locked`; with `locked-governance`
  none of the three roles is allowed that action (AC-7);
- the fields of each variant in the options file (AC-12) equal what this test
  observed.

### Options, prices and the model

AC-12. **Region, protection and retention options, with nothing chosen.**
Given `s3-options.yaml`, then it holds `version: 1` and:

- `regions`: exactly `us-east-2`, `us-east-1`, `us-west-2` and `eu-central-1`,
  each with a `notes` list from the closed set `cli-profile-default` (only
  `us-east-2`: spec 022 AC-1 gives it as the CLI profile's default, which
  decides nothing about where data lies), `other-us` and `outside-us`;
- `protection`: the three values of the template's `Protection`, each with
  the booleans `writer_can_remove` (false for all),
  `maintenance_can_remove_at_once` (true only for `versioned`),
  `removable_before_lock_days_by_any_role` (false for the locked ones) and
  `commitment_irreversible` (true only for `locked-compliance`), and
  `lock_days` candidates `[30, 90, 365]` for the locked ones;
- `copy`: `none`, `same-region` and `other-region`, each with `covers` from
  the closed set `bucket-mistake`, `region-loss`, and all with
  `account-loss: false`: no option here survives the loss of the delivery
  account itself, and the file says so in a comment;
- `noncurrent_expiry`: `[none]`, the only value the template implements;
- `preflight` (AC-16);
- no key named `chosen`, `default`, `selected` or `recommended` at any depth.

`src/s3-options.ts` exports `loadOptions(text)` returning the parsed file or a
list of problem codes; a test holds the file valid and each rule with an
altered copy.

AC-13. **A dated price table.** Given `s3-prices.yaml`, then it holds
`version: 1`, `currency: USD`, `price_date` (a date), `source` (the public
price pages the figures were read from), `max_age_days: 90` and, for every
region of AC-12 and no other, the positive numbers `storage_gb_month`,
`put_per_1000`, `list_per_1000`, `get_per_1000`, `transfer_out_gb`,
`inter_region_gb` and `alarm_month`, for S3 Standard, the only storage class
modelled. The implement stage transcribes them from the public price list on
the day it builds and states that date in `price_date`; they are planning
figures, which the checklist has re-read before any approval (AC-16). A test
holds the file's form and its regions against the options file, not its
figures; the model's arithmetic is tested with a synthetic table.

AC-14. **The cost model.** Given `estimate(inputs, prices, now)` in
`src/s3-cost.ts`, which imports nothing but types, and an `inputs` object of
exactly: `format` (`panelator-recovery-s3-inputs`), `version` (1), `basis`
(`synthetic` or `measured`), `region`, `protection`, `lock_days` (a candidate
of AC-12, or `null` with `versioned`), `copy`, `repository_bytes`,
`objects_now`, `added_bytes_per_day`, `objects_per_run`, `runs_per_day`,
`spread` (`{ low, high }` with `0 < low <= 1 <= high`), `horizon_months` (1 to
36), `drills` (`{ sample_per_month, sample_bytes, sample_objects,
full_per_year }`), `alarms`, `cap_usd` and `committed_usd`; then for each case
factor `f` (`spread.low`, 1, `spread.high`) and each month `m` from 1 to the
horizon, with `GB = 2^30`, `runs = runs_per_day × 30`, `copies = 1` for copy
`none` and 2 otherwise, and `p` the region's prices:

- `bytes(m) = repository_bytes + f × added_bytes_per_day × 30 × m` and
  `objects(m) = objects_now + f × objects_per_run × runs × m`: nothing is
  ever removed, because the engine removes no point;
- `storage = bytes(m) / GB × p.storage_gb_month × copies`;
- `puts = f × objects_per_run × runs × copies`, priced per 1000;
- `lists = runs × ceil(objects(m) / 1000)`, priced per 1000 (each mirror run
  lists the whole bucket);
- `drills`: per month, `sample_per_month` restores of `sample_objects` gets
  and `sample_bytes`, and `full_per_year / 12` restores of `objects(m)` gets
  and `bytes(m)`; each restore adds `ceil(objects(m) / 1000)` list requests;
  the bytes are priced at `transfer_out_gb` with no free allowance deducted;
- `replication = f × added_bytes_per_day × 30 / GB × p.inter_region_gb` for
  copy `other-region`, else 0;
- `noncurrent_versions = 0`, with the reason `immutable-keys`; `key = 0`, with
  the reason `sse-s3`; `monitoring = alarms × p.alarm_month`;
- `total(m)` is the sum, and a figure is rounded up to the next cent only
  where it is printed.

The result is `{ format: "panelator-recovery-s3-estimate", version: 1, basis,
inputs, price_date, price_age_days, months: [{ month, low, expected, high,
lines }], locked_exposure_usd_per_gb, statement, fits, months_within_cap,
reasons }`, where `lines` are the items above for the expected case and
`locked_exposure_usd_per_gb` is `p.storage_gb_month × lock_days / 30 × copies`
for a locked variant (what each gigabyte written by anyone costs before it can
be removed) and `null` otherwise. An input outside the form above, a region
without prices or a `lock_days` that disagrees with `protection` makes
`estimate` return `{ problems: [codes] }` and no figure.

A test with the synthetic prices `storage_gb_month` 0.02, `put_per_1000` and
`list_per_1000` 0.005, and the inputs `repository_bytes` 10 GB,
`added_bytes_per_day` 1 GB, `objects_now` 1000, `objects_per_run` 5,
`runs_per_day` 24, `spread` `{ low: 0.5, high: 2 }`, `horizon_months` 2,
`versioned`, copy `none`, no drills and no alarms holds: month 1 expected
storage 0.80, puts 0.018 (3600 requests), lists 0.018 (3600 requests, 5 pages
a run), total 0.836, printed 0.84; month 1 high 1.4684, printed 1.47; month 2
high 2.6936 (130 GB, 7200 puts, 16 pages a run), printed 2.70. Further tests
hold each other line with one input changed, both copy values, the locked
exposure, and each problem code.

AC-15. **The estimate under spec 022: a statement, never a reservation.**
Given a result of AC-14, then:

- `statement` is `{ what, expected_monthly_usd, why }`, the three fields a
  launcher gives `reserveSpend` (spec 022 AC-6): `expected_monthly_usd` is the
  high case of the last month, rounded up to the cent, and `what` and `why`
  are fixed texts of at least 10 characters that name the recovery repository
  and the design. The larger figure is stated because spec 022's forecast
  errs toward stopping early;
- `months_within_cap` is the number of leading months whose unrounded high
  total plus `committed_usd` is at most `cap_usd`, and `fits` is true only
  when that is the whole horizon and `reasons` is empty;
- `reasons` holds, in this order when they apply: `cap-zero` (`cap_usd` is 0,
  and then `months_within_cap` is 0), `over-cap` (`months_within_cap` is 0
  and the cap is not 0), `over-cap-within-horizon` (some but not all months
  fit), `prices-stale` (`price_age_days`, counted from `price_date` to `now`,
  exceeds `max_age_days`) and `basis-synthetic`;
- no file this spec adds under `tools/recovery/src/` or
  `tools/recovery/infra/`, and neither `tools/recovery/s3-options.yaml` nor
  `tools/recovery/s3-prices.yaml`, imports from the scheduler's sources, names
  `reserveSpend`, `setParameter` or `aws_cap_usd` outside a comment, or reads
  the scheduler's state (the test files, which hold these names as search
  literals, are outside the search).

Tests hold, with the inputs of AC-14 and `basis` `measured`: `committed_usd` 2
and `cap_usd` 5 give `fits` true and `months_within_cap` 2; `cap_usd` 4.5
gives `months_within_cap` 1 and `over-cap-within-horizon`; `cap_usd` 0 gives
`cap-zero`; a `now` 91 days after `price_date` gives `prices-stale`; `basis`
`synthetic` gives `basis-synthetic` and `fits` false.

AC-16. **The preflight approval checklist.** Given `preflight` in
`s3-options.yaml`, then it is a list of items `{ id, asks, evidence, approver
}` with exactly these ids, in this order: `dataset-allowlist`,
`measured-size-and-change`, `account-and-region`, `permissions`,
`protection-and-retention`, `prices-reread`, `cost-within-cap`,
`key-recovery`, `restore-rehearsal`, `transport-reviewed`,
`store-classified`, `approve-provisioning`, `approve-private-uploads` and
`approve-recovery-key-arrangements`. `approver` is `maintainer` for the last
three and for `account-and-region` and `protection-and-retention`, and
`operator` otherwise. Their texts say, among the rest: that
`measured-size-and-change` needs figures from the separately authorized
inventory (spec 431) and the run log, and an estimate whose `basis` is
`measured`; that `permissions` needs three distinct principals and a first
mirror run whose denials are read, since this spec observed the engine's
effects between operations and not the service's own requests; that
`protection-and-retention` records that `locked-compliance` cannot be undone
before its days pass; that `cost-within-cap` needs `fits` true and the
reservation made by the launcher through spec 022's gate, and that it changes
no cap; that `key-recovery` is the custody register's arrangement (spec 447);
that `restore-rehearsal` is a `verified` restore on the local repository
(spec 449 AC-16); that `transport-reviewed` is the reviewed code carrying out
AC-1 and AC-2, which this spec does not build; and that `store-classified` is
the catalog entry and store register lines for the bucket, in the pull
request that provisions it. Each of the three approvals says that it is the
maintainer's explicit answer to a question raised for that act, and that none
follows from a merged pull request, a configured profile, a budget balance
or a successful dry run. `loadOptions` refuses a list with another id,
order or approver; a test holds this and the quoted phrase.

AC-17. **One command, which reads what it is given and writes nothing.**
Given `node tools/recovery/src/s3-plan.ts --emit <estimate|options|checklist>
[--inputs <file>] [--prices <file>] [--options <file>] [--now <time>]`, then:

- `estimate` needs `--inputs` and prints the result of AC-14 and AC-15 as
  JSON with every money figure rounded up to the cent; `options` prints
  regions, protection, copy and `noncurrent_expiry`; `checklist` prints every
  item with `state: "open"` and, last, the line `authorizes: nothing`. No
  argument, file or variable turns an item's state to anything else;
- `--prices` and `--options` default to the two files beside the package;
  `--now` defaults to the clock;
- exit status 0 for a printed result, also when `fits` is false; 2 for a bad
  argument, an unreadable file or `problems`, with the codes on standard
  error and no path or file content in the message;
- the file imports `readFileSync` from `node:fs` and nothing else from it, and
  no file this spec adds under `tools/recovery/src/` imports
  `node:child_process`, `node:fs/promises` or a network module, or holds
  `fetch(` or `process.env`.

Tests run the command on synthetic files for each emit and each exit status,
and read the sources for the last point.

### Inactive

AC-18. **The entry, and the tests of earlier specs.** Given the repository
after the implementation, then the `recovery/` entry of `tools/README.md`
keeps every sentence it has and gains, before its sentence on CI's typecheck,
the command of AC-17 and sentences saying that the template under
`tools/recovery/infra/` `is applied by nothing in the repository`, that the
policies are tested against `a simulated bucket`, that the estimate `reserves
no spend and changes no cap`, and that the checklist `authorizes nothing`. A
test in `test/absence.test.ts` holds the command, the four quoted phrases and
their place. The list of earlier source files in `test/absence.test.ts` and
the list `BEFORE` in `test/engine-files.test.ts` gain the five source files
this spec adds, so that the tests of spec 449 AC-3 and AC-21 go on reading
exactly the files spec 449 added; what those criteria ask does not change.
The catalog, the store register, the policy, the custody register and
`restic.json` are as they were.

## 4. Interfaces and files

Everything the implementation adds or changes is under `tools/recovery/`, a
sensitive path, except `tools/README.md`.

New:

- `tools/recovery/src/s3-mirror.ts` (AC-1), `tools/recovery/src/s3-versions.ts`
  (AC-2), `tools/recovery/src/s3-options.ts` (AC-12, AC-16),
  `tools/recovery/src/s3-cost.ts` (AC-14, AC-15),
  `tools/recovery/src/s3-plan.ts` (AC-17);
- `tools/recovery/infra/s3-repository.template.json` (AC-3, AC-4), the only
  file under `tools/recovery/infra/`;
- `tools/recovery/s3-options.yaml` (AC-12, AC-16),
  `tools/recovery/s3-prices.yaml` (AC-13);
- the helpers `tools/recovery/test/s3-template.ts`,
  `tools/recovery/test/s3-policy-eval.ts` (AC-5) and
  `tools/recovery/test/s3-sim.ts` (AC-8), and the new test files and fixtures
  under `tools/recovery/test/`.

Changed:

- `tools/recovery/test/absence.test.ts`: the test of AC-18 and the longer list
  of earlier source files;
- `tools/recovery/test/engine-files.test.ts`: the longer list (AC-18);
- `tools/recovery/test/scan.test.ts`: the import test of spec 431 AC-8 allows
  `readFileSync` also in `tools/recovery/src/s3-plan.ts` (AC-17);
- `tools/README.md`: the entry (AC-18).

Not changed, and written here without backticks for that reason: the engine's
sources and the other tests of spec 449, the key interface and the dummy keys
of spec 447, the catalog and the store register (no store is added), the
policy file, the package's own package.json (the YAML parser is already a
dependency), the scheduler's sources (among them its AWS code and the console's
stack), agents/, every workflow under .github/, the root package.json and the
list of sensitive paths.

Tests that pin what this spec changes: this spec amends [431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-8, which gains one more importer of `readFileSync` and is marked in this PR. The
searches for the names of the three changed test files' subjects find
`tools/recovery/test/engine-files.test.ts`,
`tools/recovery/test/absence.test.ts` and `tools/recovery/test/scan.test.ts`, which take every source file not in
their lists to be an engine file of spec 449 and would hold the command of
AC-17 to that spec's import rules; both change as above. The other tests that
read every source file of the package (the dummy-key search and the
test-import search of spec 447 AC-7, the absence test of spec 431 AC-17) hold
for the new files without a change, and the tests of `tools/README.md` read
only their own phrases.

## 5. Design notes (agent's calls)

- **A mirror, not the tool writing to S3.** The built engine fixes this. Spec
  449's repository is a local directory and its adapter refuses any location
  the tool could read as remote; spec 447's runner gives the tool's process
  one variable, the key, so the tool could hold no AWS credential. A mirror
  also keeps captures working while AWS is unreachable (design section 1),
  matches "age from the source checkpoint, not upload completion" (section
  3), and gives the least privilege there is: the writer needs to add and to
  list, never to read or remove. The tool writing to S3 itself would need
  remove rights on its locks and read rights on everything. The cost is a
  full local repository on the laptop, which spec 441's headroom already
  accounts for, and a listing of the bucket per run, which the model prices.
- **What was observed.** On 2026-12-25, with the pinned binary on a temporary
  local repository: `init` wrote `config` and one file under `keys`; each
  backup added files under `data`, `index` and `snapshots` and changed or
  removed nothing that was there; `snapshots`, `check --read-data`, `unlock`
  and `restore` left the files as they were; a copy of the first state with
  the second backup's data files and neither its index nor its snapshot
  checked clean and listed the first snapshot only; a data file overwritten
  with other bytes failed the check. AC-9 and AC-10 hold these as tests. The
  observation is of the files between operations. What the service would see
  from a real client is not observed here, and the checklist asks for it.
- **Order makes every prefix a repository.** Data before index before
  snapshot: an index names only data already there, a snapshot only what an
  index names. So a mirror cut anywhere leaves a repository that verifies, and
  a failed run needs no cleanup right.
- **A leftover temporary file is skipped, not removed.** The engine's local
  backend writes each file under `<name>-tmp-<letters or digits>` and renames
  it, so a killed store can leave one. Its name is not a repository file, so
  it is never mirrored and never makes a plan `unknown-key`; it is counted so
  the operator sees it. Removing it is a local matter the engine does not
  offer, and the remote copy needs nothing.
- **No expiry rule at all.** A mirror that only adds makes no noncurrent
  version, so there is nothing for an age rule to remove in ordinary use, and
  after an incident an age rule would remove the good versions on a timer
  (design section 4: no blanket age-based deletion). Snapshot retention stays
  the dry model of spec 449 AC-18; repository maintenance does not exist yet;
  noncurrent versions are an alarm (AC-2), removed only by the maintenance
  role's explicit act.
- **Object Lock on the active bucket, no separate copy defined.** The design
  asks for a separate protected copy to be evaluated if locking the active
  repository conflicts with cleanup. With a mirror there is no routine
  cleanup to conflict with (AC-11); the conflict is with maintenance and with
  removing what an intruder wrote, which a lock delays by its days and, in
  compliance mode, for everyone. That is a trade the maintainer makes at
  preflight, so the variants are parameters and options. A copy is priced
  (AC-14) and described (AC-12) but not defined: nothing shown here needs it,
  and its replication role and second bucket would be definitions without a
  test of their own.
- **CloudFormation in JSON.** The console's stack is CloudFormation, the `aws`
  command alone can apply it (spec 022 AC-1), and the long form in JSON is
  read by the tests without a parser for YAML tags.
- **An evaluator of our own, which refuses the unknown.** It models only what
  the template uses, and throws on anything else, so the template cannot gain
  a statement the tests pass over. It is no proof of the service's behaviour;
  the checklist's first-run item is.
- **Conditional writes are not used.** Refusing a put over an existing key at
  the bucket would stop overwrites outright, but it rests on a condition key
  whose behaviour this spec cannot test offline. Versioning with no remove
  right gives the property the design asks for; the stricter rule can be
  weighed at preflight.
- **Regions.** The four are the CLI profile's default, two other regions of
  the same country at the same list price class, and one outside it for a
  residency alternative. The list is a set of rows to price, not a ranking.

## 6. Verification

- `pnpm test` passes, which CI's required `test` check runs, and the package's
  type check, a step of CI's workflow, is clean. Every criterion is held by a test named in
  it. The suites of AC-9, AC-10 and AC-11 need the pinned binary and follow
  spec 449 AC-1: in CI they run or fail, elsewhere they are skipped with the
  reason printed.
- The review, by reading: the changed files are those of section 4 and
  nothing under tools/scheduler/, agents/ or .github/; the template has the
  resources, parameters and conditions of AC-3 and AC-4 and no default; the
  allow table of AC-6 and the deny list of AC-7 match the template's
  statements; `s3-options.yaml` names no choice; `s3-prices.yaml` has a
  `price_date` and `source`; the new sources hold no process start, network
  call or `aws` invocation; the catalog and the store register are unchanged.
- The implement stage states in the pull request's description the date and
  pages the prices were read from. No criterion rests on that statement: the
  figures are planning inputs that AC-15 ages and AC-16 has re-read.

## 7. Open decisions

None.
