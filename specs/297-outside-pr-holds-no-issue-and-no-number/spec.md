# 297. An open pull request that neither the App nor the maintainer opened keeps no issue off the shortlist and holds no spec or ADR number

Status: written 2026-12-18 from the delivery-system design for issue #634;
specs derived from that design need no maintainer approval (design section
11). Amends [070-test-board](../070-test-board/spec.md) AC-5 (which open
firmware PR keeps its issue off the shortlist while the board is held) and
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
section 3 (the definition of a number's holders: which open pull requests
hold one), each marked in this spec's PR (spec 039). Both specs are built
(their building issues #132 and #125 are closed), so the marks are plain and
this spec's build carries them out.
Class: bug. Domain: automation (sensitive path tools/scheduler/, process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 2 (non-goals: "Community-filed intake. The authority rule (only
issues from the pipeline's bot are worked) stays"), section 5 ("Firmware and
the test board": a bricked board pauses firmware work, and other work
continues) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design); [process-spec](../../docs/process-spec.md)
section 4.3 (everything else on the public tracker is ignored until the
maintainer or the filing agent marks it, "enforced in the script, not in a
prompt") and section 5 (sensitive paths);
[ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the scheduler reserves the numbers; an open PR carries its number);
[070-test-board](../070-test-board/spec.md) AC-5 (the shortlist's skip while
the board is held);
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
section 3 (holders), AC-1 to AC-5;
[133-freed-adr-number-is-reused](../133-freed-adr-number-is-reused/spec.md)
AC-1 (the smallest free ADR number);
[251-held-reservation-is-replaced](../251-held-reservation-is-replaced/spec.md)
AC-1 and AC-2 (a reservation another holder has taken is replaced);
[168-manual-work-beside-the-scheduler](../168-manual-work-beside-the-scheduler/spec.md)
(a manual PR holds its number once it is open).

## 1. Goal

The repository is public, so any GitHub account can open a pull request
against it. In two places the scheduler lists every open pull request and
acts on what it finds there, without reading who opened the PR or where its
head branch lives:

- **The shortlist's skip while the board is held** (spec 070 AC-5).
  `firmwareHold` (`tools/scheduler/src/firmware/tick.ts`) adds issue `<n>`
  to the held set for every open PR whose head branch is named `issue-<n>`,
  `spec-<n>` or `design-<n>` and whose files match a `firmware.paths` glob.
  `openPullRequestsFiles` (`tools/scheduler/src/github/client.ts`) lists
  with `state: open` and nothing else. So while `board.json` is `bricked` or
  `absent`, an account with no rights in the repository can fork it, push a
  branch named `issue-<n>` that touches one firmware path and open a PR: the
  issue of its choice stays off the shortlist until the board is back.
- **The holders of a spec or ADR number** (spec 065 section 3).
  `holders` (`tools/scheduler/src/chain/numbers.ts`) counts the numbered
  paths every open PR adds, read by `openPullRequestsAddedFiles`, which
  lists the same way. This is the worse half. A spec takes one more than the
  largest held number (`nextFree`), so an outside PR that adds
  `specs/900-x/spec.md` makes the next spec 901, and the gap stays on `main`
  after that PR is closed. One that adds `specs/999-x/spec.md` makes it
  1000, which the three-digit pattern of `numberedPaths` and of every
  `Spec:` line does not read. An outside PR that adds the number a running
  chain has reserved makes the scheduler replace the reservation (spec 251
  AC-2), or fails the chain's result naming that PR (spec 065 AC-3 and
  AC-4), as often as the account cares to repeat it.

Neither grants a write or a merge. Both let an account the pipeline has no
reason to trust steer which issue is worked and which identifiers land on
`main`, which is what the authority rule (process-spec 4.3) exists to stop:
what the scheduler takes as a claim on work keys on the App or the
maintainer, in code.

After this spec the scheduler counts an open pull request, in both places,
only when the App or the maintainer opened it. The skip while the board is
held also requires the PR's head branch to be a branch of this repository,
because `issue-<n>`, `spec-<n>` and `design-<n>` are the scheduler's branch
names only there. A PR that is not counted is not read further: the
scheduler does not request its files.

What stays as it is: the pipeline's own PRs (the App opens them from
branches of this repository) are counted exactly as today, and a manual PR
of the maintainer's holds its number as soon as it is open, as AGENTS.md and
spec 168 tell the maintainer and an interactive session.

## 2. Out of scope

- The second half of spec 070 AC-5's skip, an issue whose spec on
  `origin/main` names a firmware path in its interfaces section. It reads
  `main`, which only a merged PR changes. Unchanged.
- The board gate, the board block and its resume (spec 070 AC-2 to AC-6).
  They act on the chain's own PR, by number, from the claim.
- The duplicate-number check of spec 065 AC-5 (`checkUniqueNumbers` in
  `pnpm test`). It stays the last layer: a PR this spec no longer counts,
  which the maintainer later chooses to merge, fails the required `test`
  check when it adds a number `main` already holds.
- A third trusted author. A collaborator with write access who is neither
  the App nor the configured maintainer does not hold a number and does not
  hold an issue. The repository has one maintainer (`maintainer` in
  agents/scheduler.yaml); adding another trusted login is a later spec.
- Closing, labelling or commenting on a PR from outside, and logging each
  one. The scheduler leaves such a PR alone and writes no service-log line
  for it: a line per outside PR per tick would let the same account fill the
  log.
- The other listings of pull requests. `openPullRequestsFrom` already asks
  GitHub for the PRs whose head is `<owner>:<branch>`, and
  `closedPullRequests` (spec 253) acts only on merged PRs, which only an
  account with write access can make. Neither is changed.
- AGENTS.md and spec 168's text. "The scheduler's number reservation sees a
  number as held once an open PR carries it" is addressed to the maintainer
  and to an interactive session, whose PRs the App or the maintainer opens;
  it stays true of them.
- The sensitive-path list, the security review criteria and what routes a
  sensitive diff to the security review. tools/scheduler/ is sensitive, so
  the security review runs on the implementation PR. This spec weakens no
  gate, bound or label rule: it narrows what an account outside the pipeline
  can make the scheduler do.

## 3. Acceptance criteria

"Given" states use the mocked GitHub API of the scheduler's tests
(`tools/scheduler/test/helpers/`). Definitions:

- *The App* is the account whose login is `app.bot_login` of the scheduler
  configuration, and *the maintainer* the account whose login is its
  `maintainer`. A login is compared as the authority gate compares an
  issue's author (`tools/scheduler/src/gates/authority.ts`): the whole
  string, exactly.
- An open pull request is *counted* when the `user.login` of its entry in
  GitHub's list of open pull requests is the App's or the maintainer's. An
  entry with no `user`, or with an empty login, is not counted.
- A counted pull request is *on a branch of this repository* when its
  entry's `head.repo` is present and `head.repo.id` equals `base.repo.id`.
  An entry whose `head.repo` is null (the fork was deleted) is not.
- *An outside pull request* is an open pull request that is not counted.
- Firmware PR, the board and `firmware.paths` are as spec 070 section 3
  defines them; a numbered path, the holders of a number and the next free
  number as spec 065 section 3 defines them, with the amendment of AC-3.

- AC-1. **The two listings return only counted pull requests, and read no
  files of the others.** Given GitHub lists four open pull requests, opened
  by the App, by the maintainer, by another account and by no account
  (`user: null`), when `openPullRequestsFiles` or
  `openPullRequestsAddedFiles` runs with the App's and the maintainer's
  logins, then it returns the first two, each with what it returned before
  (the number and the files added, or the number, the head branch and every
  file), and the mock has received a request for
  `/pulls/<number>/files` for those two numbers only. The logins are a
  required argument of both methods, so a caller cannot list without saying
  whom it trusts. Given the list of open pull requests or a counted PR's
  file list cannot be read, then the error propagates as today, so a spec
  run is still postponed as spec 065 AC-1 says. Given no open pull request
  is counted, then both return an empty list.
- AC-2. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-7: the files of a pull request that a claim binds as stacked are read from git as its own patch. **Only a counted pull request on a branch of this repository keeps
  its issue off the shortlist while the board is held** (amending spec 070
  AC-5, which said "an issue that has an open firmware PR" without saying
  whose). Given `board.json` is `bricked` or `absent`, `firmware.paths` is
  `["firmware/**"]` and the open pull requests below, each changing
  `firmware/main/app_main.c`, when `firmwareHold` runs, then its `issues`
  set is exactly `{1, 2, 3, 4}`:

  | head branch | opened by | head repository | held |
  | --- | --- | --- | --- |
  | `issue-1` | the App | this repository | issue 1 |
  | `spec-2` | the App | this repository | issue 2 |
  | `design-3` | the App | this repository | issue 3 |
  | `issue-4` | the maintainer | this repository | issue 4 |
  | `issue-5` | another account | a fork | no |
  | `issue-6` | another account | this repository | no |
  | `issue-7` | the maintainer | a fork | no |
  | `issue-8` | the App | none (`head.repo` null) | no |
  | `fix/9` | the App | this repository | no (the name is not a chain's) |

  A counted PR that changes no firmware path holds nothing, as today. Given
  the board is `ok` or `unknown`, then `firmwareHold` returns `undefined`
  and lists nothing, as today.
- AC-3. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-7: the files added by a pull request that a claim binds as stacked are read from git as its own patch. **Only a counted pull request holds a number** (amending spec 065
  section 3, whose holders included the numbered paths added "by any open
  pull request of the repository"). The holders of a number are the
  numbered paths on `origin/main`, the numbered paths a counted pull
  request adds, and the reservations spec 065 and spec 251 AC-1 name;
  whether the counted PR's head is a branch of this repository or of a fork
  does not matter. Every criterion that uses the holders (spec 065 AC-1 to
  AC-4, spec 071 AC-1 and AC-2, spec 133 AC-1, spec 251 AC-1 and AC-2)
  follows this definition, with nothing else in it changed. Hence, with
  `main` ending at `specs/064-*` and ADRs 0001 to 0005:
  - Given an outside pull request that adds `specs/999-x/spec.md` and
    `docs/decisions/0006-x.md`, when a spec run is prepared, then it
    reserves spec 065 and ADR 0006.
  - Given a chain holding `reserved.spec` 65 and `reserved.adr` 6, and an
    outside pull request that then adds `specs/065-x/spec.md` and
    `docs/decisions/0006-x.md`, when the chain's next run is prepared, then
    the same numbers are given again and no `number-replaced` line is
    logged (spec 251 AC-2 does not apply); and when the chain's branch adds
    `specs/065-mine/spec.md` and `docs/decisions/0006-mine.md`, then the
    result passes the checks of spec 065 AC-3 and AC-4.
  - Given instead a pull request the maintainer opened that adds
    `specs/065-hand/spec.md`, then the spec run reserves 066, and a branch
    that adds `specs/065-*` fails with `result: spec number 065 is held by
    PR #<n>`, as today. The same holds when the App opened it and it is not
    one of the chain's own PRs.
  - The chain's own PRs are still left out of its own check (`exceptPrs`).
- AC-4. **The loop works an issue that only an outside pull request names.**
  Given firmware on, `board.json` `bricked`, issue 7 `validated` with a spec
  that names no firmware path, and one open pull request from a fork,
  opened by an account that is neither the App nor the maintainer, whose
  head branch is `issue-7` and which changes `firmware/main/app_main.c`,
  when the loop ticks, then issue 7 is claimed in that tick. Given the same
  world with the pull request opened by the App from the branch `issue-7`
  of this repository, then the tick claims nothing, and issue 7 is claimed
  at the first tick after `board back`. Both are tests of the loop with
  firmware, through the mocked GitHub, not of `firmwareHold` alone.
- AC-5. **The mocked GitHub says who opened a pull request and where its
  head is.** The list of open pull requests that the test helpers serve
  (the driver harness and the recorded worlds of the end-to-end tests)
  gives each entry `user.login`, `head.ref`, `head.repo.id` and
  `base.repo.id`: a PR a chain's stage opened is the App's, on a branch of
  the repository, and a hand-made PR is the maintainer's unless the test
  says otherwise. Every existing test of spec 065, 071, 133 and 251 that
  has an open pull request hold a number keeps its assertions, with that
  PR opened by the maintainer or the App. One recorded end-to-end case is
  added beside spec 065 AC-7's: with `main` ending at `specs/064-*`, an
  outside pull request that adds `specs/999-x/spec.md` is open, and the
  spec run is given 065, its result passes and the `Spec:` line is
  appended. No event kind is added and none is removed.

## 4. Design notes (agent's calls)

- **The author, not only the head repository.** The issue offers either
  check. The head repository alone is not enough: on a public repository an
  account with read access can open a pull request between two branches
  that already exist in it, and chooses the base, so it chooses the diff. A
  branch `issue-<n>` left on origin by an abandoned chain, set against an
  old base, is then a firmware PR "of this repository" that no trusted
  account opened; a stale branch that adds a number no longer on `main`
  holds that number the same way. Who opened the PR is what GitHub lets no
  one else choose, and it is what the authority rule already keys on for
  issues (process-spec 4.3, `authorityGate`). The App or the maintainer, and
  not the App alone, because the maintainer's manual PRs are what spec 168
  tells the maintainer to open early so that their numbers are held.
- **The head repository too, for the skip only.** The skip reads an issue
  number out of a branch name. The names `issue-<n>`, `spec-<n>` and
  `design-<n>` are the scheduler's only on origin, where the driver creates
  them and removes a stale one before a chain starts
  (`dropStaleRemoteBranch`); the same name in a fork says nothing about a
  chain. A number, by contrast, is held by the PR that can land it wherever
  its branch lives, so AC-3 does not ask where the head is, and spec 168's
  instruction stays true as written.
- **Repository ids, not names.** Each entry of GitHub's list carries the
  ids of its head and base repositories. Comparing them needs no
  configuration value and no rule about letter case; a name comparison
  that failed on case would count nothing, and the skip would fail open
  without a sign.
- **What not counting a PR costs.** Both directions are safe. An issue
  started while an uncounted firmware PR of its own is open reaches verify
  and blocks there with the `board` condition (spec 070 AC-5's first half),
  as any firmware PR does while the board is held: a chain spent, nothing
  merged untested. A number an uncounted PR carries is taken by a chain,
  and that PR then fails spec 065 AC-5's check in the required `test`
  check if anyone tries to land it.
- **The filter is in the listing.** The two methods take the trusted
  logins and drop the other entries before they read any files, so an
  outside PR costs the scheduler its line in a list it already pages, not a
  paged file read on every tick and every reservation. The argument is
  required so that a third caller added later cannot list every PR by
  leaving it out.
- **No ADR.** The rule is small, one PR reverses it, and it applies a
  recorded rule (process-spec 4.3) to two places that lacked it. Nothing
  about who the pipeline trusts changes.
- **The marks.** Spec 070 AC-5's sentence "the shortlist skips an issue
  that has an open firmware PR" gains its mark. Spec 065's holders are
  defined in the opening paragraph of its section 3, which is not a
  criterion, so the mark is the section's. Specs 071, 133 and 251 use the
  holders without defining which pull requests count, so they carry no
  mark.

## 5. Interfaces and files

In this section only a path the implementation may change or add is in
backticks. Every path below is under tools/scheduler/, a sensitive path.

- `tools/scheduler/src/github/client.ts`: `openPullRequestsFiles(authors)`
  and `openPullRequestsAddedFiles(authors)` take the trusted logins and
  return only counted pull requests (AC-1); the first also returns, for
  each, whether it is on a branch of this repository (a boolean, read from
  the list entry's repository ids).
- `tools/scheduler/src/firmware/tick.ts`: `firmwareHold` takes the trusted
  logins and counts a PR only when it is on a branch of this repository
  (AC-2).
- `tools/scheduler/src/chain/numbers.ts`: `NumberDeps` carries the trusted
  logins and `holders` passes them to the listing (AC-3).
- `tools/scheduler/src/chain/driver.ts`: `numberDeps` gives
  `[cfg.app.bot_login, cfg.maintainer]`.
- `tools/scheduler/src/service/loop.ts`: the call of `firmwareHold` gives
  the same two logins.
- `tools/scheduler/test/client.test.ts`: the test "openPullRequestsAddedFiles
  lists every open PR with the files it adds, and lets a read error through
  (spec 065)" asserts the unfiltered list and changes to AC-1; a test of
  `openPullRequestsFiles` is added (none exists).
- `tools/scheduler/test/numbers.test.ts`: its two `NumberDeps` fixtures
  gain the logins; AC-3's cases at the level of `holders`.
- `tools/scheduler/test/firmware.test.ts`: AC-2's table, on `firmwareHold`
  with a stubbed listing.
- `tools/scheduler/test/firmware-loop.test.ts`: AC-4's two cases.
- `tools/scheduler/test/helpers/driver-harness.ts` and
  `tools/scheduler/test/helpers/e2e-routes.ts`: the list of open pull
  requests gains the author and the repository ids (AC-5).
- `tools/scheduler/test/driver-2.test.ts`,
  `tools/scheduler/test/reservation-replaced.test.ts` and
  `tools/scheduler/test/e2e-5.test.ts`: the tests in which an open pull
  request holds a number (spec 065 AC-1, AC-3, AC-4 and AC-7, spec 133
  AC-4, spec 251 AC-2) keep their assertions and say who opened the PR
  where the helper's default does not; AC-3's outside cases are added to
  the driver's tests and AC-5's recorded case to the end-to-end file.
- `tools/scheduler/test/`: any other test file there whose own route for
  the list of open pull requests must carry the new fields (the first
  driver file and the first and eleventh end-to-end files serve that list
  themselves).
- `dev-logs/`: the implementation's log.

Not changed: the shortlist's selection (tools/scheduler/src/shortlist/select.ts
reads the held set as before), the schemas, the configuration and its
loader (both logins are already required keys), agents/, AGENTS.md and
tools/README.md, which describes neither listing.

**The tests that pin what this spec changes.** Searched on 2026-12-18:
"spec 070" with AC-5 and "spec 065" with its criteria in every test file of
the repository; the names `firmwareHold`, `openPullRequestsFiles`,
`openPullRequestsAddedFiles`, `holders` and `NumberDeps`; the helper names
`openPrs` and `addedByPr`; and every mocked route for the list of open
pull requests under tools/.

- One assertion becomes false: the client test named above, whose mocked
  list entries carry only a number.
- Tests that keep their assertions but whose fixtures must say who opened
  the PR are listed above. No existing test calls `firmwareHold` with an
  open pull request, and none calls `openPullRequestsFiles`: the loop's
  firmware tests serve an empty list, and the shortlist test and the
  loop's test build the held set by hand.
- Hits that need no change: the shortlist test under tools/scheduler/test/
  (shortlist.test.ts), which passes a ready-made held set to
  `selectEligible`; the merge-watch test, which lists closed pull requests;
  and the mocked routes for one pull request by number, which already
  carry `user.login`.

## 6. Verification

- `pnpm test` passes (`pnpm test:affected` chooses for this diff, as
  AGENTS.md says; the end-to-end file the diff changes runs with it), and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- The new tests are shown to fail for the right reason: the implementation
  PR quotes the output of AC-2's table test and of AC-3's `specs/999-x`
  case run against `main`'s `firmwareHold` and `holders` (issues 5 to 8
  held; spec 1000 reserved), and their passing output after the change.
- AC-1's test asserts the requests the mock received, so a filter applied
  after the files are read fails it.
- The recorded chains of the end-to-end files pass with no assertion
  removed, and the event-kind check after them is unchanged.
- No hardware check is asked for: nothing is flashed, and the board's
  state is a file the tests write (hardware/status.yaml is not consulted
  by this change).
- After the merge the scheduler restarts itself (a change under
  tools/scheduler/); the dev-log quotes the first tick's service-log line.

## 7. Open decisions

None.
