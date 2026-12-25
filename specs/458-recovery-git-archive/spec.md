# 458. An inactive Git archive and hosting export: allowlisted refs in a complete bundle with an offline restore, and issue, pull request, discussion and decision metadata through a read-only adapter

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1213 (its planned child `recovery-git-archive`). Marks
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-3
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data, temporary directories and simulated APIs only;
nothing enabled, sent or deleted), 3 (Git source and hosting metadata:
independently restorable history and discussion exports, uncommitted or
unpushed work reported separately, untracked files never silently included;
unknown, not present and denied told apart), 4 (a partial set does not advance
last success; bounded retries) and 5 (restore into an empty, isolated
destination, validated before anything is executed; Git connectivity checked;
Git exports are for offline inspection and clean clones and are no authority
for issue state, identities or permission to act);
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-6, AC-10
to AC-12 and AC-16 (the method table, the set, the manifest, the staging and
`restoreSet`);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) AC-3
(the `git-bundle` and `export` contracts);
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) (the
datasets `git-repository` and `github-hosting-metadata`).

## 1. Goal

The catalog gives `git-repository` the snapshot method `git-bundle` and
`github-hosting-metadata` the method `export`, and spec 449 left both methods
to this child. This spec adds them, as a library that nothing runs:

1. the **`git-bundle` method**: the refs an explicit allow list names, in one
   complete bundle, with a private archive document, a report of the work the
   bundle does not hold (uncommitted, untracked, unpushed, stashed) and a
   plain-text restore procedure that needs stock git and nothing else;
2. a **restore of an archive** into an empty target, verified before anything
   is used, with no network, hook or credential;
3. a **hosting export** of issue, pull request, discussion and decision
   metadata through an adapter that can express no write, with every object
   kind's state, the unsupported objects and the gaps written down;
4. the **`export` method**, which stages a whole, verified export and never a
   partial one.

Git is started only through a runner and GitHub is reached only through a
transport; the package implements neither. Tests use temporary repositories,
the host's git, an in-process fake API and fake clocks.

## 2. Out of scope

- A command, a timer, a service or any caller; a live git runner or a live
  transport; any request to GitHub; any read of this repository's own
  checkout, of the scheduler's worktrees or of a real token. Activation is a
  later, separately approved decision (design section 2; planned child
  `recovery-host-runbook`).
- Where an archive or an export is kept. The library writes only under the
  staging of a capture and under a directory its caller names; it fixes no
  path, so this spec adds, moves and reclassifies no persistent data store,
  and the catalog, the store register and the policy do not change.
- How an `export` dataset comes to be in a plan. The plan of spec 442 denies a
  dataset whose catalog entry matches no root (`no-evidence`), and this spec
  does not change that rule: its tests give the capture a plan built by hand,
  as spec 449's do. The rule is decided with activation.
- The export of `host-tool-versions`, which has the same method and another
  producer. The `export` method takes any export in the form of AC-17.
- Archiving a working tree, an index, a stash, a reflog, hooks, configuration
  or any file of the repository directory as a file. Only objects reachable
  from allowlisted refs are archived, and only by git's own bundle.
- Restoring anything to GitHub, comparing an export with GitHub, and any
  authority drawn from an export (design section 5).
- Restore drills across datasets, timing and fallback to an older point
  (planned child `recovery-restore-drills`); health events
  (`recovery-health-alerts`); any console screen (`recovery-console`).
- A change to the scheduler, the HIL harness, a workflow or the list of
  sensitive paths.

## 3. Acceptance criteria

Paths in this section are under `tools/recovery/` unless written in full. In
this section `<id>` is the id of the dataset a method runs for.

### Git: the runner and the allow list

AC-1. **Git runs only through a runner the package does not implement.** Given
`src/git-run.ts`, then it exports the type `GitRunner`, a synchronous function
from a request `{ args, cwd, env, stdout_path }` to a result `{ started,
status, stdout, stderr }` (`started` false when git could not be started), and
no implementation of it: the only one is `test/git-runner.ts`, which starts
the host's `git` with exactly the request's arguments, directory and
environment. It also exports:

- `GIT_ENV`, the whole environment of every request beside `PATH`, which the
  caller supplies. It holds `GIT_CONFIG_NOSYSTEM=1`,
  `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_TERMINAL_PROMPT=0`,
  `GIT_OPTIONAL_LOCKS=0`, `GIT_ALLOW_PROTOCOL=file` and `LC_ALL=C`, and no
  variable whose name holds `TOKEN`, `PASSWORD`, `ASKPASS`, `PROXY`, `SSH` or
  `CREDENTIAL`;
- `GIT_PREFIX`, the arguments every request begins with:
  `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c credential.helper=`;
- `SOURCE_COMMANDS` and `RESTORE_COMMANDS`, the git commands (the first
  argument after the prefix) the package issues against a source repository
  and against a restore target. `SOURCE_COMMANDS` holds none of `fetch`,
  `pull`, `push`, `remote`, `ls-remote`, `clone`, `gc`, `repack`, `prune`,
  `pack-refs`, `commit`, `checkout`, `switch`, `reset`, `stash`, `add`, `rm`,
  `clean`, `update-ref`, `submodule`, `lfs`, `credential`, `rebase` and
  `merge`; `RESTORE_COMMANDS` holds none of `pull`, `push`, `remote`,
  `ls-remote`, `submodule`, `lfs`, `credential`, `commit`, `checkout` and
  `switch`;
- `runGit(runner, side, request)`, the only caller of a runner in the package,
  which throws, starting nothing, when the command is not in the list of its
  side, when a `config` call is not a read (`--get`, `--get-all` or
  `--get-regexp`), when a `worktree` call is not `list`, or when any argument
  holds `://`.

Tests hold each refusal, the constants' contents, and, with a recording runner
around every other test of AC-3 to AC-11, that every request went through
`runGit` with `GIT_ENV` and `GIT_PREFIX`. A test holds that, under `GIT_ENV`,
the host's git refuses an `https` URL as a transport that is not allowed.

AC-2. **The allow list of refs.** Given `selectRefs(allow, refs)` in
`src/git-refs.ts`, where `allow` is a list of entries and `refs` the source's
refs as `{ name, object }`, then an entry is valid when it is a full ref name
under `refs/heads/`, `refs/tags/` or `refs/remotes/<remote>/`, or such a
prefix of at least three segments' depth followed by `*` as its last segment
(`refs/heads/*`, `refs/tags/*`, `refs/remotes/origin/*`), and holds no other
`*`, no `..`, no empty segment and no white space. It returns `refused` with
`allow-empty` (no entry), `allow-invalid` (an entry of another form, among
them `refs/*`, `refs/stash`, `refs/notes/*` and `HEAD`), `allow-duplicate`,
or `allow-unmatched` (an entry that is a full name and names no ref: the
archive never holds less than it was asked without saying so). Otherwise it
returns the selected refs in byte order of their names, the number each `*`
entry selected (0 is no refusal), and the refs not selected counted under
`heads`, `tags`, `remotes`, `stash`, `notes` and `other`. No default list
exists: a caller that names nothing archives nothing. Tests hold each case.

*(agent's call)* Selection is by ref name, not target object type: a tag to a
tree or blob, directly or through annotated tags, remains eligible. A valid
allow list consisting only of wildcards that match nothing succeeds here with
an empty selection and a count of zero for each wildcard; this is distinct
from `allow-empty`, and from AC-3's refusal to capture an empty selection.
Tests hold both distinctions and the eligibility of those tag targets.

### Git: the method

AC-3. **`git-bundle`.** Given `gitBundle(binding)` in
`src/method-git-bundle.ts`, where `binding` is `{ runner, path, allow }`
(`path` the `PATH` of AC-1), then it throws when `selectRefs` would refuse
`allow` for its form; otherwise it returns a `Method` of spec 449 with
`consistency: "bundle"` and `incomplete_tail: "none"`, which a test compares
with the `git-bundle` contract of tools/recovery/policy.yaml on `main`. Its
`run` takes exactly one source, the repository directory (the `.git` of a
checkout, or a bare repository), and stages exactly four files:

- `data/<id>/0/repository.bundle`, written by git at a temporary name of the
  stage and adopted into the set, as the SQLite method's snapshot is;
- `data/<id>/archive.json`: in this order and nothing else, `format`
  (`panelator-recovery-git-archive`), `version` (1), `git_version`,
  `object_format`, `bundle` (`{ path, bytes, sha256, header }`, the path
  relative to the document and `header` the bundle's first line), `allow` (in
  byte order), `refs` (`{ name, object }` in byte order, read from the
  finished bundle's own list of heads), `head` (`{ ref, archived }`, the ref
  the source's `HEAD` names, or `null` when detached), `remotes` (AC-6),
  `unsupported` and `found` (AC-8) and `codes` (AC-8);
- `data/<id>/work.json` (AC-7);
- `data/<id>/RESTORE.txt` (AC-9).

All four are in the method's `files`; `counts` holds `files` and `bytes`.
`archive.json` and `RESTORE.txt` hold no time and no absolute path. The
dataset fails, staging nothing, with `source-missing` or `source-denied` when
the source is absent or unreadable, and with `snapshot-invalid` when there is
not exactly one source, git cannot be started, the source is no git
repository, `selectRefs` refuses or selects zero refs, or AC-4 says so. Before
git writes, the method reserves from the stage the size git reports for the
source's object store, loose and packed, plus one tenth; a budget that does
not hold it fails the run with `scratch-limit` as spec 449 AC-12 says, and a
bundle that ends larger than its reservation is removed and fails the dataset
with `snapshot-invalid`.

*(agent's call)* An entirely empty selection is not an archive: stock git
cannot create an empty bundle. With a valid wildcard-only allow list that
matches no ref, construction of the method succeeds, but `run` fails with
`snapshot-invalid` before requesting bundle creation and stages no file. A
test holds this alongside `selectRefs` succeeding with the same allow list
and returning zero matches. Nonempty selections containing only tree- or
blob-targeting tags are not rejected for lacking a commit (AC-9).

AC-4. **A complete bundle of one moment.** Given a run of AC-3, then:

- a shallow source, and a source with a promisor remote or the partial-clone
  extension, fail with `snapshot-invalid` before a bundle is written, since
  their history needs the network;
- the bundle is made from the selected refs alone, with no excluded revision,
  so that it has no prerequisite; the method reads the finished bundle's
  header through the capture's `CaptureFs` and fails with `snapshot-invalid`
  when it lists one;
- the heads of the finished bundle are compared with the selection read
  before it: when a name or an object differs, the bundle is discarded and the
  selection and the bundle are made again, at most `limits.file_attempts`
  times, and then the dataset fails with `source-changed`.

Tests hold a shallow clone, a runner that moves a ref once between the listing
and the bundle (the run succeeds, and `refs` equals the bundle's heads) and
one that moves it every time (`source-changed`, nothing staged).

AC-5. **The source is not changed and no remote is contacted.** Given a
source repository with a remote whose URL is `https://example.invalid/x.git`
and remote-tracking refs, when the method runs, then a digest over every file
of the checkout (relative path, mode, size and bytes, the repository directory
included) is the same before and after; the run also succeeds, when the test's
user is not root, on a source whose every file and directory has lost its
write permission; and the recording runner saw only commands of
`SOURCE_COMMANDS`.

AC-6. **No credential is copied.** Given a source whose remote URLs are
`https://user:SECRET@example.invalid/x.git`, `https://SECRET@example.invalid/y.git`,
an scp-like `git@example.invalid:z.git` and a local path, and whose repository
directory holds the same `SECRET` in an `http.extraheader` setting, in a hook
and in a file named `credentials`, then `remotes` holds, in byte order of
name, `{ name, url, redacted }`: a URL with a scheme loses its user
information, query and fragment and has `redacted: true` when it had user
information; an scp-like URL is kept; any other value is `url: null` (a path
of the host is not recorded). No other configuration is read into a document,
and no file of the repository directory is copied as a file. The test finds
`SECRET` in no byte of the three text files, the staged files are the four of
AC-3 and no other, and `codes` holds `remote-credentials-redacted`.

AC-7. **Work the archive does not hold, reported apart.** Given
`workReport(...)` in `src/git-work.ts`, which the method calls, then
`work.json` holds, in this order and nothing else: `format`
(`panelator-recovery-git-work`), `version` (1), `bare`, `head` (`{ ref,
detached, unreferenced }`, the last the number of commits reachable from a
detached `HEAD` and from no ref), `uncommitted` (`{ staged, unstaged,
conflicted }`, numbers of tracked paths), `untracked` (a number; ignored files
are not counted), `branches` (for every ref under `refs/heads/`, in byte
order, `{ ref, archived, upstream, unpushed }`, with `upstream` one of
`none`, `gone` and `tracked`, and `unpushed` the number of commits reachable
from the branch and from no remote-tracking ref), `stashes`,
`linked_worktrees` (a number; their trees are not inspected), `not_archived`
(the counts of AC-2) and `codes`, the sorted list of those that hold among
`uncommitted-changes`, `untracked-files`, `unpushed-archived`,
`unpushed-not-archived`, `stashes-not-archived`, `detached-head-unreferenced`,
`linked-worktrees-not-inspected` and `refs-not-archived`. For a bare source
`uncommitted` and `untracked` are `null`. The document holds no file name and
no content.

A test builds a clone of a second temporary repository with a commit on
`main` ahead of its remote-tracking ref, a branch never pushed, a changed
tracked file, a staged file, an untracked file, a stash and a linked worktree,
and archives `refs/heads/main` alone: the numbers and codes are as built;
after AC-10's restore the unpushed branch's commit, the stash's commit and the
untracked file's bytes are absent from the restored repository, and the
commit ahead on `main` is present. With the branch added to the allow list its
commit is present and the code is `unpushed-archived`.

AC-8. **Unsupported objects, by name.** Given any archive, then `unsupported`
is the whole of the exported constant `GIT_UNSUPPORTED`, each `{ object,
reason }`, naming at least `config`, `hooks`, `reflogs`, `index`,
`working-tree`, `untracked-files`, `ignored-files`, `stashes`,
`linked-worktrees`, `unreachable-objects`, `other-refs`, `submodule-contents`
and `lfs-objects`. `found` is `{ submodules, lfs_attributes }`: the number of
submodule entries in the trees of the archived branch tips, each distinct tree
read once, and the number of those tips whose root attributes file names the
`lfs` filter. `codes` is the sorted list of those that hold among
`remote-credentials-redacted`, `submodules-not-archived`,
`lfs-objects-not-archived`, `head-not-archived` and every code of
`work.json`. Tests hold a tip with a submodule entry and a tip with the
attribute.

### Git: restore

AC-9. **A restore procedure that needs only git.** Given `RESTORE.txt`, then
it is ASCII text that says what the four files are; that restoring needs git
(naming `git_version` as the version that wrote the bundle), no network, no
account and none of this repository's tooling; that the work `work.json`
counts is not in the archive; and each archived ref with its object. Its lines
that begin with `$ ` are commands which, run in order by a POSIX shell in the
directory that holds the file, check the bundle's SHA-256 with `sha256sum`,
make the bare repository `restored/repository.git` with every archived ref
under its own name, and check it with `git fsck`. After that verification,
they check out into `restored/work` the commit to which `head.ref` peels when
that ref is archived and peels to a commit; otherwise they use the first
archived ref in byte order of name that peels to a commit. Peeling follows
annotated tags recursively, as git's `^{commit}` does. When no archived ref
peels to a commit, the commands succeed with the verified bare repository
alone, create no `restored/work`, and attempt no checkout. The text states
that this archive has no commit to check out, rather than describing it as a
failed restore. Two archives of an unchanged source write the same
`RESTORE.txt`.

*(agent's call)* A valid tree or blob tag is recoverable Git data even when
it cannot supply a working tree. Keep every selected ref and its original
object id; choose a checkout commit without rejecting or dropping non-commit
refs. Bare-only restoration is sufficient when there is no commit.

**Clean clone.** A test copies the four files into an empty directory, runs
those lines there with `GIT_ENV`, the host's `PATH` and an empty `HOME`, and
finds: every command exits 0; the restored refs are exactly `refs`; and the
files of `restored/work` are, by path and bytes, the files the fixture
committed. With one byte of the bundle changed the first command exits
non-zero.

**Non-commit tags.** A fixture whose `HEAD` is not archived selects
`refs/tags/a-tree` (a tree) and `refs/tags/b-commit` (a commit). Capture
succeeds; running the restore commands as above succeeds, retains both refs
with their exact object ids, and checks out `b-commit` rather than attempting
to check out `a-tree`. Cases cover both direct tags and annotated tags that
peel to those targets, including a nested annotated tag. A second fixture
selects only tags to trees and blobs, covering direct and annotated tags:
capture and every restore command succeed, `git fsck` passes, the restored
refs and object types match, and `restored/work` does not exist. AC-10's
restore also returns `verified` with the exact refs for both fixtures.

AC-10. **`restoreGitArchive`.** Given `restoreGitArchive(deps, request)` in
`src/git-restore.ts`, with `deps` `{ fs, runner, path }` (`fs` a `CaptureFs`)
and `request` `{ dir, target }` (`dir` holding the four files), then it
returns `{ status, codes, refs }`:

- `refused`, having created nothing and started git for nothing but its
  version, with every code that holds among `path-invalid` (a path that is not
  absolute or has a `.` or `..` segment), `path-overlap` (one of the two lies
  in or equals the other), `target-not-empty` (the target exists and is not an
  empty directory, or is a link), `git-unavailable`, `archive-invalid`
  (`archive.json` is missing or not as AC-3 says), `bundle-missing`,
  `bundle-digest-mismatch` (the size or SHA-256 read through `fs` differs) and
  `bundle-incomplete` (the header lists a prerequisite, or its heads are not
  `refs`);
- `failed`, with `unbundle-failed`, `fsck-failed` (git's full check of objects
  and connectivity) or `ref-mismatch` (the restored refs are not exactly
  `refs`, in either direction); what was created stays and nothing is removed;
- `verified`: `<target>/repository.git` is a bare repository with exactly the
  archived refs and no remote, and `<target>/restore.json` (`{ format,
  version, bundle_sha256, refs, git_version }`) is written last through `fs`.
  A target without that file is no restored repository. No working tree is
  made and no hook runs: a test plants a hook in a template directory the
  environment does not name and finds it not run. Verification does not
  require any ref to peel to a commit: the tree- and blob-only archive of
  AC-9 is verified in the same way, without creating a working tree.

**Missing prerequisites**, both readings: a bundle a test makes of a range
that leaves out its first commit, with a document that describes it, is
refused with `bundle-incomplete`; a runner that cannot start git gives
`git-unavailable` from the restore and `snapshot-invalid` from the method,
with nothing written by either. Tests also hold each other code, among them a
bundle with a byte of its pack changed and the document's digest brought in
line with it.

AC-11. **Through the engine.** Given a hand-built plan with a `git-bundle`
capture and `methods: { "git-bundle": gitBundle(binding) }`, on the test-only
backend of spec 449 and on the pinned Restic where the suite has it, then the
set is stored, `restoreSet` returns `verified`, the manifest lists the four
files, and `restoreGitArchive` on the restored dataset's directory returns
`verified`. With a source that fails AC-4, or a valid wildcard-only allow
list that selects zero refs (AC-3), the run stores nothing (spec 449 AC-10).

### Hosting: the adapter

AC-12. **A transport that can express no write.** Given
`src/hosting-reader.ts`, then it exports `HostingTransport`, exactly
`{ get(path, query), graphql(document, variables) }`, each returning a promise
of `{ status, headers, body }` (header names in lower case, `body` a string),
and no implementation: the only one is the in-process fake
`test/fake-hosting.ts`. No parameter carries a method, a host, a header or a
credential, so the adapter never holds a token; a live transport, which this
spec does not add, would map `get` to an HTTP GET and `graphql` to the one
request of the GraphQL endpoint, and hold the credential itself. The adapter
passes to `get` only a path that begins `/repos/<owner>/<name>`, with owner
and name matching `^[A-Za-z0-9._-]+$`, and to `graphql` only an element of the
exported frozen list `QUERIES`, each of which begins with `query` and holds
neither `mutation` nor `subscription`. Tests hold `QUERIES`, and a recording
fake around every test of AC-13 to AC-19 holds the two rules.

AC-13. **The kinds.** Given an export, then it reads these kinds, in this
order, each list with `per_page=100` and its own `page` number:

| Kind | Read |
|---|---|
| `repository` | `get` of the repository itself |
| `branch-protection` | `get` of the protection of the repository's default branch |
| `labels`, `milestones` | the lists, milestones of every state |
| `issues` | the issue list of every state, oldest first (pull requests included, as GitHub lists them) |
| `issue-comments` | the repository's issue comment list, oldest first |
| `issue-events` | the repository's issue event list |
| `pulls` | the pull request list of every state, oldest first |
| `pull-reviews` | the review list of each pull request of `pulls` |
| `pull-review-comments` | the repository's review comment list, oldest first |
| `discussions` | `graphql`, by cursor |
| `discussion-comments` | `graphql`, for each discussion, its comments by cursor with the first 100 replies of each |

**Decision metadata** is what records who decided what and when: the reviews
with their state, the events (closed, reopened, merged, labelled, assigned),
the merge fields of `pulls`, and the comments, each under its own id, which is
the id a mark `(maintainer answer, question #<id>)` in the repository's text
cites (AC-18). Each kind's objects are written as a projection: exactly the
fields the exported table `FIELDS` names for the kind, in its order, read from
the response by name (a dotted name reads a nested object), `null` where the
response lacks one. `FIELDS` holds for every kind its `id` or `number`, the
number of the issue, pull request or discussion it belongs to, the author's
login, the body or title, the state and the times GitHub gives, for `pulls`
also `head.sha`, `base.ref`, `merged_at` and `merge_commit_sha`, for
`pull-reviews` `state` and `commit_id`, for `issue-events` `event`,
`actor.login` and `label.name`; and no field named `url` or ending in `_url`.
A test holds, with a fake whose objects carry an unlisted field and whose
responses carry a header, each holding `SECRET`, that no written byte holds
it.

AC-14. **Pagination is complete or said not to be.** Given a list, then page
`n + 1` is requested exactly when the `link` header of page `n` has a
`rel="next"` entry (for `graphql`, when the page says there is a next one),
by the adapter's own next page number or the cursor, never by a URL taken
from a response. A kind is `complete` only when its last page had no next,
every page parsed as a list of objects that each have the kind's key, and, for
a kind read per parent, every parent's list was complete. Otherwise it is
`partial`, with what it read kept and every code that holds: `page-limit`
(`limits.max_pages` pages read and a next remains), `request-limit`
(`limits.max_requests` requests made by the whole export), `page-invalid`,
`page-failed` (AC-16) and `replies-truncated` (a discussion comment with more
replies than were read). An object read twice is written once, as last read,
and counted in the kind's `duplicates`. Tests hold: a third page that fails
every attempt; a next beyond `max_pages`; a fake that always claims a next; a
duplicate across two pages; a page that is no list.

AC-15. **Rate limits.** Given a response of status 403 or 429 with a
`retry-after` header or with `x-ratelimit-remaining: 0`, then it is a rate
limit and no denial. The wait is `retry-after` seconds, else the seconds from
`deps.now()` to `x-ratelimit-reset`, plus one, and at least one. When the
export's total wait would pass `limits.max_wait_s`, the kind ends
`rate-limited` (or `partial` with `rate-limited` among its codes when it had
read a page), every later kind is `not-attempted` with the code
`rate-limited`, and no further request is made. Otherwise the adapter calls
`deps.wait(seconds)`, never a timer of its own, and repeats the request. Tests
with a fake clock hold a primary limit that resets within the budget (one
wait, a complete export), one that resets beyond it (the count of requests
stops), and a secondary limit with `retry-after`.

AC-16. **Outages, denial and bounds.** Given a request whose transport throws
or rejects, or whose status is 500 or above, then it is repeated at most
`limits.attempts` times in all, waiting `min(2^(k-1), 60)` seconds before the
k-th repetition through `deps.wait`, counted in the total wait. After that the
kind is `unavailable` when it had read nothing and `partial` with
`page-failed` otherwise; when the total wait has reached `limits.max_wait_s`,
every later kind is `not-attempted` with `wait-budget`. A status of 401, 403
without a rate limit, or 404 makes the kind `denied`, except that 404 for
`branch-protection` is `not-present` only when the response body's message
says the branch is not protected (`Branch not protected`); any other 404 for
it, such as a plain `Not Found` that an admin-only endpoint gives a credential
without admin rights, is `denied`. A test with a fake that answers a plain
404 `Not Found` for `branch-protection` finds the kind `denied`. When `repository` is not `complete`
every other kind is `not-attempted` with `repository-unread`; when the
repository says discussions are off, the two discussion kinds are
`not-present` and no request is made for them. The export never throws for
what the transport does: with a fake that fails every call it returns, having
made a bounded number of requests, and writes its document with no kind
`complete`. `limits` is exactly `{ max_pages, max_requests, attempts,
max_wait_s }`, positive integers.

### Hosting: the export

AC-17. **The export directory.** Given `exportHosting(deps, request)` in
`src/hosting-export.ts`, with `deps` `{ fs, transport, now, wait }` (`fs` a
`CaptureFs`) and `request` `{ owner, name, dataset, dest, limits,
accept_denied, marks }`, then it returns `refused`, having written nothing and
made no request, with `request-invalid` (owner, name or dataset malformed,
`accept_denied` naming no kind, `marks` not a list of positive integers),
`limits-invalid`, `path-invalid`, or `dest-not-empty` (`dest` exists and is
not an empty directory, or is a link). Otherwise it writes under `dest`, and
nowhere else:

- `files/<kind>.jsonl` for each kind of which it read an object: one object a
  line, in ascending order of the kind's key;
- `export.json`, last, by a rename from a temporary name, so that a directory
  without it is no export: in this order and nothing else, `format`
  (`panelator-recovery-export`), `version` (1), `dataset`, `source`
  (`github`), `repository` (`{ owner, name }`), `at` (`deps.now()` read once
  before the first request, to the second in UTC: the time from which the
  export's age is measured), `complete`, `accepted_denied`, `kinds` (in
  AC-13's order, each `{ kind, state, codes, count, duplicates, pages,
  file }`), `requests`, `waited_s`, `gaps` and `unsupported` (AC-18) and
  `files` (`{ path, bytes, sha256 }` in byte order).

A kind's `state` is one of `complete`, `partial`, `denied`, `not-present`,
`unavailable`, `rate-limited` and `not-attempted`. `complete` is true exactly
when every kind is `complete`, `not-present`, or `denied` and named in
`accept_denied` (a choice the caller states and the document repeats, for a
kind such as `branch-protection` that a reading credential may not reach).
Two exports from the same fake with the same clock write the same bytes.

AC-18. **Unsupported objects and gaps, written down.** Given any export, then
`unsupported` is the whole of the exported constant `HOSTING_UNSUPPORTED`,
each `{ object, reason }`, naming at least `attachments` (uploaded files and
images: their links stay in the text, their bytes are not read), `reactions`,
`edit-history`, `projects`, `wiki`, `releases`, `actions-runs-and-logs`,
`checks-and-statuses`, `commit-comments`, `security-alerts`,
`collaborators-and-permissions`, `secrets-and-variables` and
`webhooks-and-deploy-keys`, the last three with the reason that they are never
exported. `gaps` holds, each a number or `null` when a kind it needs is not
`complete`: `number_gaps` (the numbers from 1 to the highest read that are no
issue, pull request or discussion), `attachment_links` (links in bodies to
GitHub's attachment hosts), `orphan_comments` and `orphan_reviews` (objects
whose issue or pull request was not read), and `unresolved_marks` (the
elements of `request.marks` that are the id of no object of `issue-comments`;
here a list of ids). `marksIn(text)`, exported beside it, returns the ids of
every `(maintainer answer, question #<id>)` in a text, each once, ascending.
Tests hold each gap, and a fixture text with two marks of which the fake
serves one comment.

AC-19. **Reading an export offline.** Given `readExport(fs, dir)` in the same
file, then it returns the document and each kind's objects only when the
document has the form of AC-17, every listed file exists with its size and
SHA-256, `files/` holds no other regular file, and every line parses as an
object with the kind's key; otherwise it returns one of `export-invalid`,
`file-missing`, `digest-mismatch`, `unlisted-file` and `line-invalid` and no
object. It calls no transport: a test reads an export, with a transport that
throws, and finds an issue, its comments, its pull request's reviews and the
comment a mark cites.

AC-20. **`export`.** Given `exportMethod(bindings)` in `src/method-export.ts`,
where `bindings` maps a dataset id to `{ dir, now, max_age_s }`, then it
throws when a `dir` is not absolute or has a `.` or `..` segment or a
`max_age_s` is not a positive integer; otherwise it returns a `Method` of spec
449 with `consistency: "adapter-export"` and `incomplete_tail: "none"`, which
a test compares with the `export` contract of tools/recovery/policy.yaml on
`main`. Its `run` fails the dataset with `snapshot-invalid`, staging nothing,
when: no binding has the dataset's id; `dir` lies in or equals the stage's
root, or the root lies in it; `readExport` returns a failure; the document's
`dataset` is not the id; `complete` is not `true`; `at` is later than
`binding.now()` or more than `max_age_s` seconds before it; or a file differs
from the document as copied. Otherwise it stages the document at
`data/<id>/export.json` and each file at `data/<id>/files/<name>`, all in the
method's `files`. It reads only under `dir`, through the capture's
`CaptureFs`. Tests hold each failure, among them an export with one
`partial` kind (so that a partial export never advances last success, spec
449 AC-15), and, on the test-only backend and the pinned Restic where the
suite has it, a stored set from which `restoreSet` and then `readExport`
succeed.

### Inactive

AC-21. **Amendment of spec 449 AC-3.** Spec 449 AC-3 let the package read only
under a source of the plan, the staging and the state directory, and write
only under the last two. With this spec: the `export` method reads under the
export directory it is bound to; `exportHosting` writes under its named
destination and `restoreGitArchive` under its named target, both through a
`CaptureFs` they are given; and git, started through a runner the package does
not implement, reads a source repository and writes the one bundle at a
temporary name of the stage and the restored repository under the target.
Everything else of AC-3 holds for the files this spec adds, which the tests of
spec 449 AC-3 and spec 431 AC-8 read as they read every source file, without
a change: none imports `node:fs`, `node:child_process`, `node:fs/promises` or
a network module, none holds `process.env`, `process.argv` or a call of the
global `fetch`, and their only imports from outside the package are Node's
own modules. Tests with a recording `CaptureFs` hold the three statements on
paths. The mark on spec 449 AC-3 is plain: spec 449 is built, and this spec's
implementation carries the amendment out.

AC-22. **Nothing calls it, and the entry says what it is.** Given the
repository after the implementation, then no file under
`tools/recovery/src/` that this spec did not add imports one it added, the
absence test of spec 431 AC-17 passes unchanged, and no test of this spec
imports a network module or reaches GitHub. The `recovery/` entry of
`tools/README.md` keeps every sentence it has and gains, before its sentence
on CI's typecheck, sentences saying: that the Git archive and the hosting
export are a library and that `the only git runner and the only hosting
transport are test-only`; that an archive holds `only the refs an allow list
names`, in a complete bundle, with a restore text that needs only git; that
uncommitted, untracked, unpushed and stashed work is reported and not
archived unless its ref is named; that the export `can express no write` and
holds no token; that `a partial export is never staged`; and that an export is
for offline reading and is no authority for issue state. A test in
`test/absence.test.ts` holds the four quoted phrases and their place.

## 4. Interfaces and files

Everything the implementation adds or changes is under `tools/recovery/`,
a sensitive path, except `tools/README.md`.

New:

- `tools/recovery/src/git-run.ts` (AC-1), `tools/recovery/src/git-refs.ts`
  (AC-2), `tools/recovery/src/method-git-bundle.ts` (AC-3 to AC-6, AC-8,
  AC-9), `tools/recovery/src/git-work.ts` (AC-7),
  `tools/recovery/src/git-restore.ts` (AC-10);
- `tools/recovery/src/hosting-reader.ts` (AC-12 to AC-16),
  `tools/recovery/src/hosting-export.ts` (AC-17 to AC-19),
  `tools/recovery/src/method-export.ts` (AC-20);
- any further source file the implementation splits these into, under
  `tools/recovery/src/`;
- `tools/recovery/test/git-runner.ts` (AC-1),
  `tools/recovery/test/fake-hosting.ts` (AC-12), and the new test files,
  fixtures and helpers of every criterion, under `tools/recovery/test/`.

Changed:

- `tools/recovery/test/absence.test.ts`: gains the test of AC-22;
- `tools/README.md`: the entry (AC-22);
- `tools/recovery/package.json`: its description only, if the implementation
  brings it up to date. No dependency is added: the files need only Node's
  path and hashing modules, and the tests the host's git, which CI's runner
  and the delivery host have. A suite that needs git fails, and is not
  skipped, where git is absent.

Not changed, and written here without backticks for that reason: the catalog,
the store register, the policy and the custody register under tools/recovery/;
the capture, the manifest, the stage, the method interface and the methods of
spec 449 (the new methods use the dataset failure codes that exist); the
scheduler's sources, the HIL harness, agents/, every workflow under .github/
and the root package.json. This spec adds, moves and reclassifies no
persistent data store (section 2).

Tests that pin what this spec changes: the import test of spec 431 AC-8 in
tools/recovery/test/scan.test.ts and the engine test of spec 449 AC-3 in
tools/recovery/test/engine-files.test.ts read every source file of the package
and pass unchanged with files that keep AC-21, and the recording test of
tools/recovery/test/capture.test.ts, which runs the methods of spec 449 alone,
holds. (The search for `spec 449` and `AC-3` finds only the last two files.) The tests of `tools/README.md`
in `tools/recovery/test/absence.test.ts` read only their own phrases and hold;
its test of spec 449 AC-21 counts the new files among those the earlier files
may not import, which AC-22 keeps true. No other test asserts what this spec
changes. Searches for the Git archive helpers and restore text found no
existing implementation test for the zero-selection or non-commit-tag cases;
AC-2, AC-3, AC-9 to AC-11 require new tests under the test directory listed
above, not changes to an existing assertion.

## 5. Design notes (agent's calls)

- **No live runner and no live transport.** *(agent's call)* As the engine has
  no live key runner, the archive has no way to start git and the export no
  way to reach GitHub outside a test. Inactivity then holds by construction
  and the import tests of specs 431 and 449 stay as they are. Activation adds
  two small files under their own review.
- **Heads, tags and remote-tracking refs only, renamed never.** *(agent's
  call)* On the delivery host the scheduler works from remote-tracking refs
  and many short-lived branches, so the allow list must be able to name
  `refs/remotes/origin/main`. A restored repository holds each ref under its
  own name, which keeps the comparison with `refs` exact. Stashes and notes
  cannot be named: they are reported.
- **A complete bundle every time.** *(agent's call)* An incremental bundle is
  smaller and cannot be restored alone. The repository deduplicates across
  recovery points, so the full bundle is the simple choice; its cost is the
  staging space, which AC-3 reserves.
- **A sealed export directory between the adapter and the capture.** *(agent's
  call)* The capture's methods are synchronous and a set is whole or nothing.
  The export therefore ends in a directory with its own document, as the
  scheduler's checkpoint does in spec 457, and the method stages it only when
  it is complete and fresh.
- **Projection instead of raw responses.** *(agent's call)* A fixed field
  table makes the export stable, keeps URL templates and unlisted fields out,
  and lets a test say what is written.
- **REST for lists, GraphQL for discussions.** *(agent's call)* GitHub serves
  repository discussions through GraphQL. The two transport functions keep
  that readable while the fixed query list keeps it read-only.
- **Denied is not complete unless the caller says so.** *(agent's call)*
  Unknown coverage is not healthy (design section 3), yet branch protection
  needs a right a reading credential should not have. The caller names the
  kinds whose denial it accepts and the document repeats them.

## 6. Verification

- `pnpm test` runs the tests named in AC-1 to AC-22; CI's required `test`
  check carries them. They use temporary directories under the suite's own
  test roots, the host's git and the in-process fake, and no network.
- CI's typecheck step for the recovery package covers the new files.
- The implement stage runs the new test files once before the sources exist,
  reports that they fail, and reports the suite's result after; the review
  reads that report as a claim.
- The review, by reading: that no file under tools/recovery/src/ implements
  `GitRunner` or `HostingTransport`; that the list of changed files holds
  only paths section 4 names; that the catalog, the store register and the
  policy are not among them; and that `QUERIES`, `SOURCE_COMMANDS`,
  `RESTORE_COMMANDS`, `GIT_UNSUPPORTED` and `HOSTING_UNSUPPORTED` are as AC-1,
  AC-8, AC-12 and AC-18 say.

## 7. Open decisions

None.
