# 220. A crate yanked upstream is a warning in the required check, and a daily check on `main` turns it into a finding

Status: written 2026-12-10 from the delivery-system design for issue #884;
specs derived from that design need no maintainer approval (design section 11).
It marks as amended [spec 064](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the infra health limits; AC-6 here),
[spec 008](../008-agent-registry/spec.md) AC-4 (the `ci_failure_main`
event; AC-5 here) and
[spec 036](../036-main-checks-watcher-needs-subscriber/spec.md) AC-2 (the
watcher's read; AC-5 here). Specs 064, 008 and 036 are built; the marks are
plain, and this spec's build carries them out.
Class: dependency. Domain: backend *(agent's call, as in specs 064 and 214:
the work is one line of `deny.toml`, a shell script, a workflow, and a small
change to the scheduler and to one standing agent's prompt, all read by the
plan stage's `backend` domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops: a PR is stopped only by something
its own work can answer) and section 6.1 (infra health: "alarms, plus a
periodic sweep", producing "direct actions, findings");
[product spec](../../docs/product-spec.md) section 13 (cargo-deny is one of
the per-layer checks); [spec 107](../107-widget-abi-and-rust-sdk/spec.md)
section 4 and [spec 111](../111-backend-workspace-and-relay-stub/spec.md)
AC-4 (the one committed `deny.toml`, read by both check scripts);
[spec 008](../008-agent-registry/spec.md) AC-4 and
[spec 036](../036-main-checks-watcher-needs-subscriber/spec.md) (the
`ci_failure_main` event and its watcher);
[spec 064](../064-disk-sweep-and-infra-health/spec.md) AC-5 (the infra health
agent and its limits); [spec 200](../200-correction-track-one-pr/spec.md)
(the correction track, which a later yank's fix takes).

## 1. Goal

A crate version that is yanked upstream after a lockfile pinned it no longer
fails the required `test` check of every open PR. Twice on 2026-12-10 it did:
serde 1.0.229 was yanked, `deny.toml` sets `yanked = "deny"`, and each open
PR spent a fix round adding the same lockfile lines, which then conflicted
with each other (PRs #865 and #870). None of those PRs caused the failure and
none of them is the right place to fix it.

After this spec:

1. **The lockfiles on `main` pin no yanked version** (AC-1), so the required
   check passes on `main`'s head. The root `Cargo.lock` moves serde,
   serde_core and serde_derive from 1.0.229 to a version that is not yanked,
   unless `main` already carries that change when the implementation starts.
2. **A yank is a warning in the required check** (AC-2). `deny.toml` sets
   `yanked = "warn"`. `sdk/rust/check.sh` and `backend/check.sh` keep running
   `cargo deny check` as they do; a yanked pin prints `warning[yanked]` in
   the log and the step passes. Every other advisory (a RustSec
   vulnerability, an unsound or unmaintained crate) fails the step as before.
3. **A daily check on `main` denies the yank** (AC-3, AC-4). A new workflow
   `yanked`, run on a schedule on `main` only, fails when either lockfile
   pins a yanked version. It is not a required check and it never runs on a
   pull request.
4. **The failed check becomes a finding through the path that already
   exists** (AC-5, AC-6). The scheduler's `main` check watcher also watches
   `yanked`, so its failure emits `ci_failure_main`; the infra health agent
   files one finding for it; the findings filer files the issue; the issue's
   chain updates the lockfile in one PR, as a correction of this spec (AC-1).

**Why a warning and not a denial** *(agent's call)*. A yank changes nothing
in a build that has a lockfile: cargo keeps resolving the pinned version. It
is the registry's notice that the version should be left soon, usually for a
bug its next release fixes. That is work for one PR on `main`, within a day
or so, and no reason to stop unrelated PRs. A RustSec advisory is different
in kind (the pinned code is known to be unsafe to ship), so it keeps failing
the required check; what the pipeline does when that stalls every PR is
issue #732's question, not this spec's.

**Why this is not an ADR** *(agent's call)*. The choice is one line of
`deny.toml` and one small workflow, and it is cheap to reverse. It is not a
large technical decision (design section 3), so it is recorded here.

**The options not taken.**

- *Keep `yanked = "deny"` and only add detection on `main`.* Every open PR
  still fails from the moment of the yank until the lockfile PR merges, and
  each one's fix stage still spends a round on it. This is the cost the issue
  reports.
- *Deny the yank in the `test` job's own run on `main` (the `push` event).*
  `main`'s required check would then go red for a yank. The scheduler reads
  that check when a PR's check fails (spec 060), and issue #732 plans to stop
  claiming work while it is red.
  A yank would stall the pipeline again by another route.
- *Have the workflow open the lockfile PR or file the issue itself.* A PR
  opened with the workflow's own token starts no `pull_request` workflow, so
  its required check never runs, and it would pass through no review. An
  issue filed by the workflow is authored by neither the App nor the
  maintainer, so the shortlist ignores it (spec 001 AC-6) until the
  maintainer labels it.
- *Dependabot.* It opens PRs for advisories and version updates, not for
  yanks.

## 2. Out of scope

- Everything issue #732 asks for: running the required checks themselves on
  a schedule, the scheduler opening one `stops-pipeline` issue when `main`'s
  required check fails, holding new claims behind it, one aggregated notice,
  and Dependabot. This spec adds one non-required check and reuses the
  existing event; #732 may later generalise the watcher.
- How a RustSec advisory surfaces. It fails the required check, as now.
- The other settings of `deny.toml` (bans, sources, licences) and the
  versions of cargo-deny and cargo-nextest that CI pins.
- `pnpm audit` and the npm lockfile.
- The `ci_failure_main` event's payload, the rule for when the watcher emits
  it (once per failed check and `main` sha), and the infra health agent's
  handling of a failed required check (it may re-run the workflow once per
  run id; spec 064 AC-5).
- The findings filer. It files the infra health finding as it files any
  other.
- The widget profile's rule that a widget's implementation does not loosen
  `deny.toml` (spec 109). It stays: this spec changes the file once, by its
  own criterion, and no stage may loosen it further.

## 3. Acceptance criteria

- AC-1. **No lockfile on `main` pins a yanked version.** Given `main` after
  this spec's implementation merges, when
  `cargo deny check -D yanked advisories` runs in the repository root and
  `cargo deny --manifest-path Cargo.toml --locked --config ../deny.toml check -D yanked advisories`
  runs in `backend/`, then neither prints an `error[yanked]` diagnostic. The
  implementation updates a lockfile only as far as that needs
  (`cargo update -p <crate>` for each crate the diagnostic names; for the
  serde yank, `cargo update -p serde` in the root workspace, which moves
  `serde`, `serde_core` and `serde_derive` together), and changes no
  `Cargo.toml`. If `main` already meets this criterion when the
  implementation starts (PR #874 carries the serde change), the lockfiles are
  left as they are.

  *A later yank.* This criterion is a standing one. When a version pinned on
  `main` is yanked later, `main` no longer does what the criterion asks, and
  the issue filed for it (AC-6) is a correction of this spec under spec 200
  rule 4: one PR that updates the lockfile, with no new spec.

- AC-2. **A yank warns in the required check.** Given `deny.toml`, when it is
  read, then `[advisories]` sets `yanked = "warn"`, and a comment above the
  line says that a yank is denied by the daily `yanked` workflow on `main`
  and names this spec. Nothing else in `deny.toml` changes.
  `sdk/rust/check.sh` and `backend/check.sh` are not changed. Given a
  lockfile that pins a yanked version and has no other advisory, when either
  script's `cargo deny` step runs, then it prints `warning[yanked]` for the
  crate, prints `advisories ok` and passes. Given a lockfile with a RustSec
  advisory against a pinned version, then the step fails as before.

- AC-3. **The yank check script.** `tools/check-yanked.sh` is an executable
  bash script (`set -euo pipefail`, run from any directory). It runs the two
  commands of AC-1, the root workspace first and `backend/` second, always
  both, and prints each command's output unchanged. For each run it reads
  the output:
  - a line that starts with `error[yanked]` means a yank was found;
  - no line `advisories ok` and no line `advisories FAILED` means cargo-deny
    did not reach a verdict (it is not installed, it crashed, or it could not
    fetch the index or the advisory database).

  The script exits 1 when either run found a yank, after printing one line
  per workspace with a yank:
  `yanked: <workspace> pins a crate version that was yanked upstream; update its lockfile (cargo update -p <crate>) on main`,
  where `<workspace>` is `the root workspace (Cargo.lock)` or
  `backend/ (backend/Cargo.lock)`. Otherwise it exits 2 when either run
  reached no verdict, after printing
  `yanked: cargo deny reached no verdict for <workspace>`. Otherwise it exits
  0. A run that prints `advisories FAILED` with no `error[yanked]` line
  counts as no yank: another advisory failed it, the required check reports
  that one on every PR, and the script prints
  `yanked: <workspace> fails cargo deny for another advisory; the test check reports it`.

- AC-4. **The `yanked` workflow.** `.github/workflows/yanked.yml` has
  `name: yanked` and one job with the id `yanked` and no `name:` key, so its
  check run is named `yanked`. Its triggers are `schedule` (one cron
  expression that runs once a day, at a minute other than 0) and
  `workflow_dispatch`, and no other: it never runs for `pull_request` or
  `push`. Its `permissions` are `contents: read` only. On `ubuntu-24.04` it
  checks the repository out, runs `rustup toolchain install`, installs
  cargo-deny at the version `ci.yml` installs (it may restore `ci.yml`'s
  tools cache), and runs `tools/check-yanked.sh`. A third-party action it
  uses is pinned as `ci.yml` pins it. A comment at the top of the file says
  what a failure means (exit 1: a pinned version was yanked; exit 2: the
  check could not run), that the fix is a lockfile update on `main`, and
  that the scheduler watches the check (AC-5).

  A scheduled run checks out `main`'s head at that time, and its check run
  belongs to that commit. If `main` moves while the run is in progress, the
  watcher (which reads the checks of `main`'s current head) does not see the
  result that day; the next day's run reports it. *(agent's call: a day's
  delay on a yank costs nothing, and reading the workflow's runs instead of
  the head's checks would be a second watcher.)*

- AC-5. **The scheduler watches the check without requiring it.**
  `agents/scheduler.yaml` gains `watched_checks: [yanked]` beside
  `required_checks`, with a comment: checks on `main`'s head whose failure
  emits `ci_failure_main` and which no PR needs. `loadConfig` reads it into
  `watched_checks: string[]`, the empty list when the key is absent, and
  refuses, with a message naming the key, a value that is not a list of
  strings or that names a check also in `required_checks`.
  - Given a tick with a subscriber to `ci_failure_main`, when the watcher
    runs, then it considers the check runs on `main`'s head named in
    `required_checks` or in `watched_checks` (every check run when
    `required_checks` is empty, as now). A failed `yanked` run emits
    `ci_failure_main` with `{ check: "yanked", run_id, sha }` by the rule the
    required checks follow (once per failed check and sha), and
    `main-checks.json` records `yanked` as `failed`, `passing` or `pending`.
    A head with no `yanked` run has no `yanked` key and emits nothing.
  - Given a failed `yanked` check run on `main`'s head, or on a PR's head,
    when any other part of the scheduler reads checks (the verify and merge
    gates, the pending-check re-run, the comparison with `main` of spec
    060), then the result is what it is without that run:
    those callers keep passing `required_checks` only. No chain fails, waits
    or parks for it.

- AC-6. Amended by [366-rerun-workflow-run-id-and-failed-requests](../366-rerun-workflow-run-id-and-failed-requests/spec.md) AC-3: `run_id` is the workflow run's id, and the finding for an event whose `run_id` is null says that the event named no run. **Infra health files the finding.** `agents/standing/infra-health.md`
  gains one limit, placed after the failed `main` workflow limit:

  > - A failed `yanked` check (event `ci_failure_main` whose `check` is
  >   `yanked`): do not request `rerun_workflow`, since a re-run cannot clear
  >   a yank. File one finding per event: a crate version pinned in
  >   `Cargo.lock` or `backend/Cargo.lock` was yanked upstream, or the yank
  >   check could not run; the log of the run (`run_id`) says which, and
  >   names the workspace and the crate. `where` is
  >   `.github/workflows/yanked.yml`. The fix for a yank is a lockfile update
  >   on `main` (`cargo update -p <crate>` in that workspace), a correction
  >   of spec 220 AC-1. It is not `stops_pipeline`: no pull request's
  >   required check fails for it.

  The existing limit's first words become "A failed `main` workflow (event
  `ci_failure_main`, any check but `yanked`)". Nothing else in the prompt or
  in the definition's front matter changes. Spec 064 AC-5 says the agent
  "may re-run a failed `main` workflow once per run id"; the mark there
  records that the `yanked` check is the exception.

- AC-7. **The READMEs say it.** `sdk/rust/README.md` and `backend/README.md`
  each gain one sentence where they describe the cargo-deny step: a yanked
  version is a warning there, and `tools/check-yanked.sh`, run daily on
  `main` by `.github/workflows/yanked.yml`, is what fails for one.

## 4. Interfaces and files

Sensitive paths (per `agents/sensitive-paths.txt`) the implementation
changes or adds:

- `.github/workflows/yanked.yml` (new): AC-4.
- `agents/scheduler.yaml`: `watched_checks` (AC-5).
- `agents/standing/infra-health.md`: the new limit (AC-6).
- `tools/scheduler/src/config.ts`: `watched_checks` in the config type and
  in `loadConfig` (AC-5).
- `tools/scheduler/src/service/loop.ts`: the watcher call passes the
  required and the watched checks (AC-5).
- `tools/scheduler/src/standing/events.ts`: `watchMainChecks`, only if the
  implementation gives it the watched list as its own parameter rather than
  passing one joined list (AC-5).
- `tools/scheduler/test/`: the tests of section 5 and whatever fixture or
  helper they need.

Other files:

- `Cargo.lock`, and `backend/Cargo.lock` if it needs it: AC-1.
- `deny.toml`: AC-2.
- `tools/check-yanked.sh` (new): AC-3.
- `sdk/rust/README.md`, `backend/README.md`: AC-7.

Not changed: `.github/workflows/ci.yml`, `sdk/rust/check.sh`,
`backend/check.sh`, every `Cargo.toml`, `required_checks`, the
`ci_failure_main` payload, `agents/actions.yaml`, and the findings filer.

The marks this spec's PR writes, in the order of the status line:

- On [spec 064](../064-disk-sweep-and-infra-health/spec.md) AC-5, `Amended by
  [220-yanked-crate-warns-in-pr-checks](../220-yanked-crate-warns-in-pr-checks/spec.md)
  AC-6: a failed `yanked` check on `main` is not re-run and is a finding at
  once.`
- On [spec 008](../008-agent-registry/spec.md) AC-4, `Amended by
  [220-yanked-crate-warns-in-pr-checks](../220-yanked-crate-warns-in-pr-checks/spec.md)
  AC-5: `ci_failure_main` is also emitted for a failed check named in
  `watched_checks`, which no PR requires.`
- On [spec 036](../036-main-checks-watcher-needs-subscriber/spec.md) AC-2,
  `Amended by
  [220-yanked-crate-warns-in-pr-checks](../220-yanked-crate-warns-in-pr-checks/spec.md)
  AC-5: the watcher's read also covers the configured `watched_checks`, and a
  failed watched check appends the event as a failed required check does.`

## 5. Verification

In `pnpm test` (vitest, under `tools/scheduler/test/`; no test reaches the
network or runs the real cargo-deny):

- **The script (AC-3).** Each case puts a stub `cargo` first on `PATH` that
  prints a fixed output per workspace and exits with a fixed status, then
  runs `tools/check-yanked.sh`: both workspaces `advisories ok` gives exit 0;
  `error[yanked]` in the root output only gives exit 1 and the root
  workspace's line, and the `backend/` command still ran; the same for
  `backend/` only; `advisories FAILED` with only an `error[vulnerability]`
  line gives exit 0 and the "another advisory" line; an output with neither
  verdict line (and a stub that exits 127) gives exit 2; a yank in one
  workspace and no verdict in the other gives exit 1. One case checks the
  arguments the stub received against the two commands of AC-1.
- **The policy file (AC-2).** A test reads `deny.toml` and expects
  `yanked = "warn"` under `[advisories]`.
- **The workflow (AC-4).** A test reads `.github/workflows/yanked.yml`: its
  triggers are exactly `schedule` and `workflow_dispatch`; its one job is
  `yanked` with no `name`; `permissions` is `contents: read`; it runs
  `tools/check-yanked.sh`; and the cargo-deny version it installs equals the
  one in `.github/workflows/ci.yml`.
- **The config (AC-5).** `loadConfig` returns `watched_checks: []` without
  the key and the list with it, and refuses a non-list and a name that is
  also in `required_checks`; a test reads `agents/scheduler.yaml` and
  expects `watched_checks` to be `["yanked"]`.
- **The watcher (AC-5).** With `required_checks: ["test"]` and
  `watched_checks: ["yanked"]`: a failed `yanked` run on the head emits one
  `ci_failure_main` with `check: "yanked"`, a second tick on the same sha
  emits none, and `main-checks.json` holds `yanked: "failed"` beside `test`;
  a head with only a passing `test` run emits nothing and has no `yanked`
  key; a failed check named neither list emits nothing.
- **No chain reads it (AC-5).** A driver test: with a failed `yanked` check
  run beside a passing `test` run on a PR's head and on `main`'s head, the
  verify event is the passing one and the `main` comparison of spec 060
  reports no failed check.
- **The prompt (AC-6).** A test reads `agents/standing/infra-health.md` and
  expects the new limit's sentences ("do not request `rerun_workflow`",
  "`.github/workflows/yanked.yml`", "spec 220 AC-1") and the amended first
  words of the existing limit. The existing infra health runs (spec 064
  AC-7), which use the check `test`, pass unchanged.

By hand, recorded in the implementation PR's description, with cargo-deny
0.22.0 and network access:

- `tools/check-yanked.sh` on the PR's head exits 0 (AC-1).
- `sdk/rust/check.sh` and `backend/check.sh` pass (AC-2).
- In a scratch checkout of the PR's head with the root `Cargo.lock` of
  `main` at fcac190 put back (it pins serde 1.0.229):
  `cargo deny check advisories` prints three `warning[yanked]` lines and
  `advisories ok`, and `tools/check-yanked.sh` exits 1. *(Checked while
  writing this spec, with cargo-deny 0.22.0 on that lockfile:
  `yanked = "warn"` gave `advisories ok` and exit 0; the same configuration
  with `-D yanked` gave three `error[yanked]` lines, `advisories FAILED` and
  exit 1.)*

After the merge, the first scheduled run of `yanked` on `main` is the check
that the workflow itself runs; a failure there is an ordinary
`ci_failure_main` finding.

## 6. Open decisions

None.
