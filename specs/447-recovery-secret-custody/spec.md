# 447. A custody register for secrets, an operator checklist and a test-only key interface exercised with dummy keys

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1209 (its planned child `recovery-secret-custody`). Marks
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-8
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (dummy data only, no live credential, no approval inferred), 3 (the
row on credentials, private keys, the HIL CA, Wi-Fi configuration and account
recovery: record how each class is reissued or independently recovered, not
its contents) and 5 (recovery material independent of the laptop and the AWS
account, never in version control, agent inputs, CI, metrics, console, logs or
the archive it unlocks; the path proved with dummy keys, lost-key failure
included; the existing credential wrappers for any future live access);
[recovery data inventory](../431-recovery-data-inventory/spec.md) (the catalog
and its two secret exclusions);
[recovery dataset policy](../442-recovery-dataset-policy/spec.md) (a secret is
never captured).

## 1. Goal

The catalog of spec 431 excludes every secret dataset from capture, as
`secret-reissue` or `secret-independent-recovery`. That is one word for each
dataset. Nothing says which secrets a dataset holds, what each needs before it
can be issued again, how many independent copies a secret that cannot be
issued again must have, or what the operator does to establish, verify, rotate
or give up on one. The key of the backup repository, the one secret whose loss
makes the whole archive unreadable, is in no file at all. And the engine that
`recovery-local-engine` builds has no agreed way to receive a key that keeps
the key out of its own code and logs.

This spec adds to `tools/recovery/`:

1. a **custody register**, `tools/recovery/custody.yaml`: each class of secret,
   whether it is recovered or reissued, the catalog datasets that hold it,
   what it needs, and its procedures as steps;
2. a **check** of the register against the catalog, and a command that prints
   a redacted summary of it or the **operator checklist** rendered from it;
3. a **key interface**: the types by which later recovery code runs a keyed
   tool without holding the key, shaped as the scheduler's credential wrappers
   are, and an implementation that exists only under the package's tests and
   carries only dummy keys;
4. **exercises** with dummy keys: recovery with the laptop gone and no AWS
   access, a lost key, a staged rotation and redaction.

Nothing here touches a real key, account or store.

## 2. Out of scope

- Any live key, credential, account or store. No stage generates, reads,
  requests, stores or rotates a real secret, changes an account, or adds an
  entry to agents/credentials.yaml. A future live key goes through the
  existing store, `cred` commands, wrappers and credential request (design
  section 5); this spec makes no such request.
- A new secret store. The dummy keys of the tests live in files under the test
  run's temporary directory and nowhere else.
- Where the maintainer holds anything. The register states what a holding must
  satisfy, not where one is; it records no arrangement and no attestation, and
  nothing here reports that a real key is recoverable. Recovery-key
  arrangements need the maintainer's explicit approval (design section 2).
- The backup engine, its repository tool and the mapping of that tool's exit
  statuses (`recovery-local-engine`). The tests here use a fixture tool. Where
  the repository key lives on the host is that child's to say; when it adds
  the catalog entry, AC-3 makes it name the entry in the register.
- A drill harness, restore validation and timing (`recovery-restore-drills`),
  health events (`recovery-health-alerts`), the replacement-laptop runbook
  (`recovery-host-runbook`) and S3 permissions (`recovery-s3-plan`).
- A change to the catalog, the policy, the inventory, headroom or plan
  commands, or to anything under tools/scheduler/ or agents/.

## 3. Acceptance criteria

AC-1. **The register and its validation.** Given the text of a register, when
`loadCustody(text)` reads it, then it returns the register or a list of
problems, each naming a key and never a value. A register is a YAML mapping
with exactly the keys `version` (the integer 1) and `classes` (a non-empty
list). A class has exactly these keys:

| Key | Value |
|---|---|
| `id` | lower-case words joined by hyphens, unique in the file |
| `holds` | one sentence: what the class is, naming no value, account or host |
| `method` | `recover` (it cannot be issued again: an independent copy is the only way back) or `reissue` (its provider or a command issues a new one and nothing is kept) |
| `datasets` | a list, possibly empty, of catalog dataset ids that hold the class on the host |
| `needs` | a list, possibly empty, of class ids whose access the class's procedures need |
| `copies` | `recover` only, required: an integer of at least 1, the number of independent holdings the class must have |
| `lost` | `recover` only, required: one sentence on what losing every copy costs |
| `procedures` | a mapping of procedure name to a non-empty list of steps |

A step is a mapping with exactly `id` (lower-case words joined by hyphens,
unique in its list) and `text` (one sentence that does not begin with a number
and a full stop, since the checklist numbers the steps). A `recover` class has
exactly the procedures `establish`, `verify`, `rotate` and `lost`; a `reissue`
class has exactly `reissue`. A problem is reported for: a missing or unknown
key at any level; a value outside the table; `copies` or `lost` on a `reissue`
class; a `recover` class with a non-empty `needs` (it is a root: its recovery
may rest on nothing that can itself be lost with the laptop); a `needs` entry
that names no class, the class itself, or closes a cycle; and a class id or a
dataset id listed twice in one list. A test holds a fixture for each.

AC-2. **The classes on `main`.** Given `tools/recovery/custody.yaml` after the
implementation, then `loadCustody` returns no problem and the file holds
exactly these classes:

| `id` | `method` | `datasets` | `needs` | `copies` |
|---|---|---|---|---|
| `backup-repository-key` | `recover` | none | none | 2 |
| `account-access` | `recover` | `account-recovery` | none | 2 |
| `rig-network-settings` | `recover` | `hil-rig-network` | none | 1 |
| `catalogued-credentials` | `reissue` | `credential-store`, `delivery-service-credentials`, `scheduler-app-key` | `account-access` | |
| `app-installation-token` | `reissue` | `scheduler-app-token` | `catalogued-credentials` | |
| `rig-ca` | `reissue` | `hil-rig-ca` | none | |
| `aws-session` | `reissue` | `aws-sso-session` | `account-access` | |

`account-access` is the sign-in and recovery material of the accounts the
delivery system depends on, named by kind only (hosting, cloud, chat, model
provider). The `reissue` procedure of `catalogued-credentials` says that each
credential is issued again by the `setup` steps of its entry in
agents/credentials.yaml, and that each entry's `setup` states where its secret
is stored (`panelator-scheduler cred set` for most, `aws ssm put-parameter` for
the client secret of `console-github-oauth`); a test reads that file and finds
at least one entry and at least one `setup` step in every entry. The same
procedure says that the console API key (`console.json`, in
`delivery-service-credentials`), which no catalogue entry covers, is issued
again by `panelator-scheduler console deploy`, which writes it, in the step
with id `console-api-key`; a test finds that step by id and that command in
its text. The procedures of `backup-repository-key` say, in their steps'
texts: that every holding is outside the laptop, the delivery AWS account,
version control and the archive the key unlocks (`establish`); that a
holding is verified by opening the repository from it alone, without the
host's store (`verify`); that with every copy lost the archive cannot be read
and a new repository is started, with no retry and no bypass (`lost`); and
that removing an old key does not re-encrypt what a copy of the repository
taken earlier already exposes to it (`rotate`). Its `rotate` procedure has
exactly these step ids, in this order: `generate-new`, `add-new`,
`verify-new-opens`, `hold-new`, `verify-holding`, `switch-store`,
`retire-old`, `destroy-old-holdings`. A test asserts the table and that order;
the review reads the sentences. The file's first line is a comment saying it
is public text in which no value, account name or host name belongs.

AC-3. **Conformance with the catalog.** Given a valid register and a valid
catalog, when `conformCustody(register, catalog)` runs, then it returns a
sorted list of problems, each a code with the dataset or class id it concerns,
and the list is empty for the two files on `main`:

| Code | When |
|---|---|
| `dataset-unknown` | a class names a dataset id the catalog does not hold |
| `dataset-not-secret` | a class names a dataset whose `privacy` is not `secret` |
| `dataset-unclaimed` | a catalog dataset with `privacy: secret` is named by no class |
| `dataset-claimed-twice` | a dataset is named by two classes |
| `recover-in-reissue-dataset` | a `recover` class names a dataset the catalog excludes as `secret-reissue` |

The last rule runs one way only *(agent's call)*: a dataset excluded as
`secret-independent-recovery` may hold a `reissue` class, as `credential-store`
does, because the catalog's word is the careful one for the whole dataset and
the register is the finer record. The other direction would let a secret that
cannot be issued again sit in a dataset for which nothing independent is
kept. A test holds a fixture for each code.

AC-4. **The command.** Given
`node tools/recovery/src/custody.ts [--custody <file>] [--catalog <file>] [--emit summary|checklist]`,
when it runs, then it reads the register and the catalog (by default the
package's own two files) through the `readFile` of its `io`, and reads,
writes, lists and spawns nothing else: a test runs the exported `main(argv,
io)` with a recording `readFile` and finds exactly those two paths. Its exit
status is 0 for a conformant register, 1 for an invalid or nonconformant one
and 2 for a usage error (an unknown flag, a flag without its value, an
unknown `--emit` value), each usage error a single line on standard error.

- With `--emit summary` or no `--emit`, standard output is one JSON object with
  exactly the keys `version`, `conformant`, `classes`, `recover`, `reissue`
  (three counts) and `problems` (the sorted distinct codes of AC-3). It holds
  no id and no sentence.
- An unreadable or invalid register prints `custody: register-invalid` on
  standard error, followed by one `problem: <key>` line for each distinct
  problem key; an unreadable or invalid catalog prints `custody:
  catalog-invalid` alone. Standard output is then empty.
- Given a fixture register and catalog whose ids and sentences, and whose
  paths, hold a canary string, then with `--emit summary` neither stream holds
  the canary, for a conformant run, a run with every code of AC-3 and both
  invalid runs.

The file `tools/recovery/src/custody.ts` imports `readFileSync` from `node:fs`
and no other name; the two other new source files import nothing from
`node:fs`; none of the three imports a module that spec 431 AC-8 bans. The
import reading of spec 431 AC-8 is amended by this much and marked.

AC-5. **The operator checklist.** Given a conformant register, when the
command runs with `--emit checklist`, then standard output is plain text
rendered by `renderChecklist(register)`, the same bytes on every run, and
exit status is 0 (a nonconformant register prints no checklist and exits 1, as
in AC-4). The text holds, in order:

- a head of fixed sentences, which a test holds verbatim: `Recovery material
  is never placed in version control, agent inputs, CI, metrics, the console,
  logs or the archive it unlocks.`; `Every holding is independent of the
  laptop and of the delivery AWS account.`; `This checklist records no
  arrangement and approves none: recovery-key arrangements need the
  maintainer's explicit approval.`; `Live access to a key goes through the
  scheduler's credential store and wrappers, requested as a credential
  request.`; `Keep a printed copy with each holding: the checklist must be
  readable without the laptop.`;
- the `recover` classes in the register's order, then the `reissue` classes in
  an order in which every class follows the classes it needs (ties in the
  register's order);
- for each class its `id`, `holds`, `method`, `datasets`, `needs`, and for a
  `recover` class `copies` and `lost`; then each procedure under its name,
  its steps numbered from 1 with a check box, in the register's order.

A test finds every class id and every step text of the register on `main` in
the output, the numbering, the order of the classes and identical bytes on a
second run.

AC-6. **The key interface.** Given `tools/recovery/src/key-binding.ts`, then
it exports, and holds nothing that runs a process or reads a key:

- `KeyBinding`: `{ command, env }`, the two keys of a `wrapper` object in the
  credential catalogue. `checkBinding(binding)` returns a problem unless
  `command` matches `^[a-z][a-z0-9._-]*$`, the catalogue loader's own rule for
  a wrapper command, and `env` matches `^[A-Z][A-Z0-9_]*$`.
- `KeyedResult`: `{ code, stdout, stderr }`, with `code` the child's exit
  status or `null` when it gave none.
- `KeyedRunner`: `run(args, options?)` returning a `KeyedResult`. Its contract,
  written in the file as the interface's comment: the runner runs the
  binding's command by its bare name; the key reaches the child only as the
  environment variable the binding names; the caller never passes, receives or
  holds the key, and no argument carries it; when the key cannot be supplied
  the command is not run and the result is the wrapper's own failure, status 1
  with a standard error whose first line begins `cred-exec: `; the two output
  streams of a keyed child are private to the caller and go into no error
  message, log or published text.
- `keyedOutcome(result)`: `key-unavailable` for status 1 with a standard error
  beginning `cred-exec: `, else `ok` for status 0, `no-exit` for `null` and
  `failed` otherwise; and `describeKeyed(result)`, the outcome and, for
  `failed`, the status number, which is all of a result that later code may
  log or publish.

So a later live runner is a plain spawn of the bare command with the
scheduler's shim directory first on the path, and a catalogue entry whose
`wrapper` is the binding: tools/scheduler/bin/cred-exec.ts then supplies the
key exactly as the contract says. A test reads that file and finds the
literal `cred-exec: ` and a `process.exit(1)`, so that a change of the
wrapper's failure form is seen here; a test holds each outcome and each
`checkBinding` refusal.

AC-7. **The dummy implementation is test-only.** Given
`tools/recovery/test/dummy-keys.ts`, then it exports a dummy key store and a
`KeyedRunner` over it:

- a key is generated at run time as `DUMMY-KEY-` followed by at least 32
  random base64url characters; the store keeps the current key in one file
  under a directory the test gives it, inside the test run's temporary
  directory, and refuses, without printing it, any key that does not begin
  `DUMMY-KEY-` and any directory outside the temporary directory;
- the runner refuses a binding that `checkBinding` refuses, resolves the
  command's bare name only in a directory it is given (never on the test
  process's path), and starts the child with an environment of exactly one
  variable, the binding's, holding the current key; with no current key it
  starts nothing and returns status 1 with the one line `cred-exec: cannot
  read credential <name>`;
- no file under `tools/recovery/src/` imports from the package's test
  directory, and no file committed under tools/recovery/ holds a generated
  key: a test reads every file there outside `node_modules` and finds no match
  of the regular expression `DUMMY-KEY-[A-Za-z0-9_-]{20,}` (the expression's
  own source does not match itself, since `[` follows its prefix).

The fixture tool the runner drives, under `tools/recovery/test/fixtures/`, is
a stand-in for a repository tool and nothing else uses it: it seals a
directory into a repository directory and opens it again with authenticated
encryption from `node:crypto`; a repository has key slots, so that a key can
be added beside another and removed; it takes its key only from the
environment variable, and a new key to add only from a file it is pointed to;
it exits with status 12 when the key opens no slot, writing nothing to the
destination; it can print the names of its environment variables and its
arguments; and in a leak mode it prints its key on both streams.

AC-8. **Recovery with the laptop gone and no AWS access.** Given, under the
test's temporary directory, a `laptop` directory (source files, the dummy
store, a repository sealed from the source), an `offsite` directory holding a
copy of the repository, and a `holding` directory with a copy of the key and
the rendered checklist, when the test removes `laptop` whole and then
recovers into a new `replacement` directory (a new dummy store set from
`holding`, the runner opening the `offsite` repository), then the restored
files have the digests recorded from the source before the removal;
`keyedOutcome` is `ok`; the fixture tool, asked through the runner, reports
exactly one environment variable, the binding's (so no variable of the AWS
CLI, no home directory and no token reaches it). The exercise uses no network
and starts no process but the fixture tool, which the review reads in the
test.

AC-9. **A lost key fails closed.** Given the repository of AC-8 with `laptop`
removed:

- with no holding, so that the replacement's store has no key, then the
  runner starts nothing (the fixture tool's argument record does not exist),
  `keyedOutcome` is `key-unavailable`, and the destination directory is empty;
- with a holding that carries another dummy key, then the tool exits 12,
  `keyedOutcome` is `failed`, `describeKeyed` gives the status, and the
  destination directory is empty;
- in both cases the repository directory is byte for byte as it was, and the
  test makes one attempt: nothing in the interface retries or falls back to
  another key.

AC-10. **A staged rotation is safe wherever it stops.** Given a repository
sealed under one dummy key, held in the store and in one holding, and the
`rotate` steps of `backup-repository-key` read from the register on `main`,
when the test carries out the steps in the register's order, each step id
dispatched to its dummy action (an id the test does not know fails it), then:

- for every k from 0 to 8, a run stopped after the first k steps satisfies
  both: the store's current key opens the repository through the runner, and
  the key of at least one holding opens it from a store set from that holding
  alone; and continuing from step k+1 completes the rotation;
- after all eight steps the new key opens the repository, the old key gets
  status 12, and no holding carries the old key;
- the binding and the caller's code are the same before and after: the
  interface has no notion of a key's generation.

AC-11. **Redaction.** Given the exercises of AC-8 to AC-10, and one more run
with the fixture tool in leak mode, then:

- `keyedOutcome` and `describeKeyed` of every result, every error the dummy
  store and runner throw (the refusals of AC-7 included) and every argument
  record of the fixture tool hold no generated key;
- after each exercise, among all files under the test's temporary directory,
  a generated key is found only in the dummy stores' key files and in the
  holding directories: none in a repository directory (the archive does not
  hold the key that unlocks it), none in a restored tree, none in the
  rendered checklist;
- the leak-mode result's two streams do hold the key, which is why the
  contract of AC-6 keeps them private: the test asserts it, so that the
  redaction assertions above are known to have had a key to find.

AC-12. **Nothing calls it, and the entry says what it is.** Given the
repository after the implementation, then the absence test of spec 431 AC-17,
unchanged, still passes. The `recovery/` entry of `tools/README.md` keeps
every sentence it has and gains, before its sentence on CI's typecheck: the
register and what it holds; the command's line; that the command reads the
two files it is given and nothing else; the three exit statuses; that the
checklist records no arrangement and approves none; and that the key
interface holds no key and its only implementation is test-only, under the
package's tests, with dummy keys. A test holds the command line
`node tools/recovery/src/custody.ts [--custody <file>] [--catalog <file>] [--emit summary|checklist]`
and the phrases `records no arrangement` and `holds no key`, and finds the
command line before the entry's sentence on CI's `node-e2e` job.

## 4. Interfaces and files

The implementation adds, in the package of spec 431:

- `tools/recovery/custody.yaml` (AC-1, AC-2);
- `tools/recovery/src/custody-register.ts`: `loadCustody(text)`,
  `conformCustody(register, catalog)` and `renderChecklist(register)`, pure
  functions (AC-1, AC-3, AC-5);
- `tools/recovery/src/custody.ts`: the command and its exported entry function
  `main(argv, io)`, where `io` gives the output streams and `readFile` (AC-4,
  AC-5);
- `tools/recovery/src/key-binding.ts`: the types and the three functions of
  AC-6;
- `tools/recovery/test/dummy-keys.ts` and the fixture tool under
  `tools/recovery/test/fixtures/` (AC-7);
- `tools/recovery/test/`: the tests of every criterion, with their helpers.
  They write under the test run's temporary directory and remove nothing
  outside it.

It changes these existing files:

- `tools/recovery/test/scan.test.ts`: the import reading of spec 431 AC-8
  expects `readFileSync` in the custody command's file too (AC-4);
- `tools/recovery/test/absence.test.ts`: the README test gains the assertions
  of AC-12;
- `tools/README.md`: the entry's new sentences (AC-12).

The whole package is a sensitive path, so the implementation gets the security
review. The searches for tests that pin what this spec changes found the two
test files above and no other: the catalog and the policy are not changed, so
their tests stand; the workspace-config test's source globs and the package's
type-check configuration already cover the new files; the package gains no
dependency, and its package file, the lock file, the CI workflow and the
sensitive-path list are not changed. The implementation reads
agents/credentials.yaml and tools/scheduler/bin/cred-exec.ts in tests and
changes neither, nor anything else under agents/ or tools/scheduler/.

## 5. Design notes (agent's calls)

- **A register beside the catalog, not new catalog fields.** The catalog
  describes data by where it lies; one dataset (`credential-store`) holds many
  credentials and one class (`backup-repository-key`) lies in no dataset yet.
  The register joins the two by dataset id and the check keeps them agreed, so
  the catalog keeps version 1 and its tests.
- **The credential catalogue is the record of how each credential is
  reissued.** Every entry there must carry `setup` steps, which also state where
  the secret is stored (`cred set` or `aws ssm put-parameter`), so one class
  points at it instead of copying its names; a new credential then needs no
  change here, and no test of this package fails on an unrelated pull request.
  The console API key is the one credential outside it: `console deploy`
  writes it, so the procedure names that command.
- **Requirements, not facts.** `copies` and the procedures say what must hold.
  Where a copy is kept is the maintainer's arrangement and is in no file here.
- **The interface holds no key.** The scheduler's wrapper puts a secret into
  one environment variable of one bare command, and one command is wrapped by
  one catalogue entry. An interface that handed the key to the caller, or
  that knew two generations, could not be served by it. So the caller sees a
  runner and a result, rotation is the operator's staged procedure, and the
  code that later runs the engine is the same under a dummy and a live key.
- **No runner under the package's sources.** Spec 431 AC-8 keeps process
  spawning out of them, and nothing yet needs a live runner. The child that
  first runs a real tool adds it, amending that criterion then.
- **Step ids tie the checklist to the exercise.** The rotation test reads its
  order from the register, so reordering the checklist's steps into an unsafe
  order fails AC-10 as well as AC-2.

## 6. Verification

- Tests that `pnpm test` runs, under tools/recovery/test/, hold every
  criterion: a fixture for each refusal of AC-1; the table and the rotation
  order of AC-2 and the read of the credential catalogue; a fixture for each
  code of AC-3 and the empty result on `main`; the recorded reads, exit
  statuses, keys and canaries of AC-4; the head, order, numbering and
  repeatability of AC-5; the outcomes, the refusals and the read of the
  wrapper's failure form of AC-6; the refusals, the one-variable environment
  and the committed-key search of AC-7, whose scope is the files under
  tools/recovery/ outside `node_modules`; the exercises of AC-8 to AC-11;
  the README assertions of AC-12 and the unchanged absence test, whose scope
  is the four directories spec 431 AC-17 names, none of which this spec
  changes.
- The import reading of spec 431 AC-8, as amended, passes on the three new
  source files: one imports `readFileSync` alone, two import nothing from
  `node:fs`, and none imports a banned module. The dummy runner's import of
  `node:child_process` is under the package's tests, which that reading does
  not cover.
- CI's `node-e2e` job already runs the package's typecheck, which covers the
  new files.
- The implement stage runs the suite as AGENTS.md asks and reports its output
  in the pull request's description.
- The review reads, on the list of changed files it is handed, that the pull
  request changes nothing outside section 4's files; reads the register's
  sentences against AC-2 and for a value, an account name or a host name;
  and reads that no entry was added to the credential catalogue and no file
  under the package's sources spawns a process or reads a key. The security
  review reads the package as a sensitive diff.

## 7. Open decisions

None.
