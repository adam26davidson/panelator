# 296. A stable release supersedes the older beta builds, however it became stable

Status: written 2026-12-18 from the delivery-system design for issue #633;
specs derived from that design need no maintainer approval (design section
11). Amends [070-test-board](../070-test-board/spec.md) AC-10 three times
(criterion 5 `latest`, the superseding sentence, and the ticks at which the
scheduler promotes), marked in this spec's PR (spec 039). Spec 070 is built
(its building issue #132 is closed), so the marks are plain and this spec's
build carries them out.
Class: bug. Domain: automation (sensitive path tools/scheduler/, process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": promotion from beta to stable is
automatic under the criteria of the spec that builds it), section 10 ("Small
work skips layers": a bug spec hangs directly off a top design) and section
13 (the promotion criteria are left to the builder);
[product-spec](../../docs/product-spec.md) section 3 (OTA: stable and beta
channels); [design-tree](../../docs/design-tree.md) R3.Q11 (channels);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md);
[070-test-board](../070-test-board/spec.md) AC-8 (a release published as
stable by hand is recorded and never edited), AC-9 (a release's `hil` and
`soak` are derived at each read), AC-10 (the criteria, the superseding, the
tick's `firmware` field), AC-12 (`firmware promote` and `firmware demote`)
and section 4 ("The channel is the release's prerelease flag").

## 1. Goal

Spec 070 lets a build reach the stable channel in three ways: the scheduler
promotes it (AC-10), the maintainer promotes it with `firmware promote`
(AC-12), or the maintainer publishes its GitHub Release without the
prerelease flag, which AC-8 records as `channel: "stable"` when first seen
and never edits. Only the first two go through the code that marks the older
beta builds `promoted_by: "superseded"`, and criterion 5 (`latest`) only
counts newer *beta* releases. So after a build is published as stable by
hand, every older beta release on `main` stays a candidate. A release
recorded as stable has no `hil` (AC-9 derives it for beta releases only), so
it does not make `latest` false either. Once such an older build finishes
its soak, the scheduler promotes it. The tick's `firmware.stable` is the
stable release with the latest `promoted_at ?? published_at`, so the stable
channel then points at the older build, and the GitHub Release of the older
build is the most recently published non-prerelease.

After this spec:

- A recorded stable release, however it became stable, makes `latest` false
  for every release it descends from (AC-1).
- At every tick, a beta release that a recorded stable release descends from
  is recorded `superseded`, so it is no longer a candidate and no longer the
  tick line's `next` (AC-2). The rule is applied to the records as they are,
  not at the moment a release is recorded, so a stable release recorded
  before this spec is built, and a beta release recorded after the stable
  one, are covered without a migration.
- The scheduler promotes only at a tick in which it has just read the
  releases and the HIL results (AC-3). Today the releases are listed at most
  once every 600 seconds while promotion is evaluated at every tick, so for
  up to ten minutes after a hand publication the scheduler can promote an
  older build on records that do not hold the newer one yet.

The maintainer's own commands are not narrowed: `firmware promote <tag>`
still promotes any recorded beta release, a superseded one included,
whatever the criteria.

## 2. Out of scope

- How `firmware.stable` is chosen. It stays the stable release with the
  latest `promoted_at ?? published_at` (section 4 says why that is now
  enough).
- The release recorded as stable. Spec 070 AC-8 holds as written: the
  scheduler does not edit it, derives no `hil` or `soak` for it and records
  no promotion for it. This spec changes only the records of the beta
  releases it descends from.
- `firmware promote` and `firmware demote` (spec 070 AC-12), except that the
  criteria `firmware promote` records are evaluated as AC-1 says. A release
  the maintainer promotes by hand while a newer build is stable becomes the
  stable release, as today; that is the maintainer's explicit command.
- Undoing a supersession. A release recorded `superseded` stays so when the
  stable release that superseded it is later demoted, as it does today after
  a promoted release is demoted; `firmware promote` is the way to make it
  stable.
- A release whose prerelease flag is changed on GitHub by hand after the
  scheduler recorded it. The record keeps the channel it was first seen
  with (spec 070 AC-8 records a release once), as today.
- A new event kind. Superseding records no event today and records none
  here; AC-2 adds a service-log record only.
- The sensitive-path list, the security review criteria and what routes a
  sensitive diff to the security review. tools/scheduler/ is sensitive, so
  the security review runs on the implementation PR.

## 3. Acceptance criteria

Definitions. *A recorded release* is an entry of `firmware/releases.json`
(spec 070 AC-8). Release O *descends from* release R when the two have
different `sha` values and R's `sha` is an ancestor of O's in the
scheduler's checkout, as `isAncestor` of
`tools/scheduler/src/firmware/releases.ts` reads it; a commit the checkout
does not have descends from nothing and nothing descends from it, as today.
*A stable release* is a recorded release with `channel: "stable"`: promoted
by the scheduler, promoted by `firmware promote`, or recorded as stable when
first seen. Whether a stable release's `sha` is on `origin/main` does not
matter for AC-1 and AC-2. *The read step* is the step of spec 070 AC-8 and
AC-9 (`readStep`), which lists the releases and reads the HIL check runs at
most once every 600 seconds. *A reading tick* is a tick whose read step ran
its listing in that tick and returned without an error. Firmware on, a beta
release, the board and the criteria are as spec 070 defines them.

- AC-1. **`latest` counts stable releases** (amending spec 070 AC-10
  criterion 5). Given a release R whose criteria are evaluated, by the
  promotion step or by `firmware promote`, then `latest` is false when
  another recorded release O descends from R and either O is a stable
  release, or O is a beta release whose `hil.conclusion` is `success` (the
  rule as it was). Otherwise it is true. The stable releases counted are all
  the recorded ones, not only those on `origin/main`: the promotion step
  passes the criteria every recorded stable release beside the releases on
  `main` it passes today. A unit test of `criteria` asserts `latest` alone
  false for a release with a descendant that is `channel: "stable"`, `hil:
  null`, `promoted_by: null` (published as stable by hand), and for one
  whose descendant is `channel: "stable"`, `promoted_by: "maintainer"`,
  `hil: { conclusion: "failure" }`; and `latest` true when the stable
  release does not descend from it.
- AC-2. **A stable release supersedes the beta releases it descends from**
  (amending spec 070 AC-10's sentence "Given a newer release is promoted").
  Given firmware on, then at every tick the promotion step, under the lock
  of `releases.json` and before it chooses the candidates and evaluates the
  criteria, writes `promoted_by: "superseded"` on every recorded release
  that has `channel: "beta"` and `promoted_by: null` and that some stable
  release descends from. It edits no GitHub Release, records no event, and
  writes one service-log record for each release it marks, `{ kind:
  "firmware-superseded", tag, by }`, where `by` is the tag of the stable
  release descending from it (when several do, the one with the latest
  `promoted_at ?? published_at`). A release marked this way is treated as
  any superseded release of spec 070: it is not a candidate, the scheduler
  never promotes it, it is never the tick line's `next`, and `firmware
  promote <tag>` still promotes it. The step runs whatever
  `firmware.promotion_enabled` says and at every tick, reading tick or not.
  A release with `promoted_by` already set, or with `channel: "stable"`, is
  not changed. Given no stable release descends from a beta release, then
  its record is not changed by this step. Promotion by the scheduler or by
  `firmware promote` still marks the older beta releases in the same write
  as the promotion, as spec 070 AC-10 says. Tests, with the loop and the
  mocked GitHub of the firmware loop tests:
  - an older build published as a beta and a newer one published without
    the prerelease flag, the older with a passed `main` HIL result and a
    clean soak longer than `firmware.soak_hours`: after the tick the older
    is `promoted_by: "superseded"` and `channel: "beta"`, the newer is
    `channel: "stable"` with `promoted_at: null` and `promoted_by: null`,
    no release was edited, no `firmware.promoted` event was recorded, the
    tick's `firmware` field is `{ stable: <the newer tag>, next: null }`,
    and the service log holds one `firmware-superseded` record naming both
    tags; a second tick adds no second record;
  - the same with the stable release already in `releases.json` before the
    beta one is listed (the older build's release recorded later): the
    older is superseded at the tick that records it;
  - a beta release that descends from the stable one (a build newer than
    the hand-published one) is not superseded, and is promoted when its
    criteria hold; `firmware.stable` is then its tag;
  - with `firmware.promotion_enabled` false the older release is still
    recorded `superseded`.
- AC-3. **The scheduler promotes only at a reading tick** (amending spec
  070 AC-10's "at a tick" and "tried again at the next tick"). Given a tick
  that is not a reading tick (the read step did not run because it ran less
  than 600 seconds ago, or it threw: the listing of releases, the
  resolution of a tag, the listing of the workflow's runs or of a commit's
  HIL check runs failed), then the promotion step supersedes as AC-2 says,
  evaluates and writes every candidate's criteria and returns the tick's
  `firmware` field as today, and promotes nothing: no release is edited,
  and a candidate whose criteria all hold is reported as `next: { tag,
  waiting_on: [] }`. Given a reading tick, then promotion is as spec 070
  AC-10 says, on the records that tick's read step wrote. A release edit
  that failed is tried again at the next reading tick. `firmware promote`
  is not bound by this: it promotes when the maintainer runs it. Tests:
  - a release whose criteria all hold after a reading tick in which
    promotion was disabled; promotion is enabled and a tick runs less than
    600 seconds after the read: nothing is edited and `next` is that tag
    with `waiting_on: []`; the next tick more than 600 seconds after the
    read promotes it;
  - a tick whose release listing answers with an error, more than 600
    seconds after the last read: the error is in the tick's errors as
    today, nothing is edited, and the criteria are still written;
  - the hand publication that the stored records do not hold yet: an older
    beta release ready for promotion with promotion disabled; a newer
    release is published without the prerelease flag; promotion is enabled
    and a tick runs less than 600 seconds after the last read: nothing is
    edited; at the next reading tick the newer release is recorded, the
    older is superseded (AC-2) and nothing is edited.
- AC-4. **The documents say it.** `tools/README.md`'s firmware paragraphs
  gain: that a build older than a stable release is recorded `superseded`
  and never promoted by the scheduler, also when the newer build was
  published as stable by hand; that the scheduler promotes only at a tick
  that has just listed the releases and read the HIL results (every 600
  seconds); and that `firmware promote <tag>` still promotes a superseded
  build.

## 4. Design notes (agent's calls)

- **Both halves of the issue's option, and why each.** The issue proposes
  that a stable descendant make `latest` false and that recording a stable
  release supersede the older beta releases. The first alone would leave
  the older release a candidate forever, shown at every tick as `next` with
  `waiting_on: ["latest"]`, and it could hide the build that is really
  next, since `next` is the first candidate by publication time. The second
  alone would leave the criteria that `firmware promote` records saying
  `latest: true` for a build older than the stable one. Both are small, and
  together the record says what happened.
- **Superseding is derived from the records at each tick, not done when the
  stable release is recorded.** Marking at the moment of recording misses
  two cases: a stable release already in `releases.json` when this spec is
  built, and an older beta release recorded after the stable one (two
  releases first seen in one listing are recorded in the listing's order,
  and a draft may be published late). A sweep over the records is the same
  few lines, needs no migration and cannot be lost to a crash between two
  writes. Spec 070 AC-9 chose derivation over accumulation for `hil` and
  `soak` for the same reason.
- **A stable release counts wherever its commit is.** `firmware.stable` is
  chosen among all recorded stable releases, on `main` or not, so a hotfix
  the maintainer publishes as stable from a branch is the stable build. A
  beta build it descends from lacks the hotfix and must not replace it. A
  beta build on `main` that the hotfix does not descend from is not
  affected and is promoted when its criteria hold, as today.
- **Why the choice of `firmware.stable` is not changed.** With AC-1 to AC-3
  the scheduler cannot give a build a `promoted_at` later than the time of a
  stable release that descends from it, apart from a publication in the
  seconds between a reading tick's listing and its release edit. Ordering
  the stable releases by ancestry instead of time would also overrule the
  one case where an older build is meant to be stable: the maintainer's
  `firmware promote` of an older build. The maintainer is told of every
  promotion by the scheduler (spec 070 AC-10's message) and `firmware demote
  <tag>` undoes one.
- **Promotion waits for a read, rather than listing again before each
  promotion.** The read step already lists the releases, records them and
  derives `hil` and `soak`; a second listing inside the promotion step would
  repeat that code path for one flag. Tying promotion to the tick that read
  costs at most 600 seconds on a soak of `firmware.soak_hours` (72 hours).
  It also stops a promotion on HIL results the scheduler failed to refresh:
  today a tick whose read threw still promotes on the stored records, which
  may lack a failed soak result posted since. The step still evaluates and
  writes the criteria at every tick, so `panelator-scheduler firmware` and
  the tick line stay current.
- **A service-log record, no event and no message.** Spec 070 records and
  sends nothing for the releases a promotion supersedes; the promotion's own
  event and message cover them. A supersession by a hand-published release
  has no such event, so one log record says which release superseded which.
  The maintainer made the publication and needs no message about it.

## 5. Interfaces and files

The implementation changes these files and no other. Every path in backticks
in this section is one the implementation may change; a path it does not
change is written without them.

- `tools/scheduler/src/firmware/promote.ts` (sensitive path): the `latest`
  criterion and the releases it is given, AC-1; the sweep before the
  candidates are chosen, AC-2; no promotion outside a reading tick, AC-3.
- `tools/scheduler/src/firmware/releases.ts` (sensitive path): the read step
  tells its caller whether it listed in this call, AC-3.
- `tools/scheduler/src/firmware/tick.ts` (sensitive path): the release step
  of a tick passes that on to the promotion step, a read that threw
  counting as not read, AC-3.
- `tools/scheduler/test/firmware-loop.test.ts` (sensitive path): the loop
  tests of AC-2 and AC-3; its `world` helper gains a way to publish a
  release without the prerelease flag. Its criteria table (spec 070 AC-10)
  gains the rows of AC-1 if the table stays in this file.
- `tools/scheduler/test/firmware.test.ts` (sensitive path): the unit test of
  `criteria` for AC-1, if the implementation puts it beside the other tests
  of `criteria` there.
- `tools/scheduler/test/firmware-releases.test.ts` (sensitive path): the
  read step's answer, listed or not, AC-3.
- `tools/scheduler/test/e2e-firmware.test.ts` (sensitive path): only if a
  recorded run promotes at a tick that is not a reading tick and has to
  move its clock, AC-3.
- `tools/scheduler/test/helpers/` (sensitive path): only if the tests above
  share the publishing helper.
- `tools/README.md`: AC-4.
- `dev-logs/`: the implementation's log.

Not changed: the schemas (the value `superseded` of `promoted_by` exists in
schemas/scheduler/firmware-release.json, and the service log's records are
not schema-bound), the event kinds, the action kinds and their files under
tools/scheduler/src/actions/, tools/scheduler/src/service/loop.ts (it calls
the release step of a tick as today), tools/scheduler/bin/scheduler.ts, the
configuration and the parameters under agents/, and everything under
.github/ and firmware/.

**The tests that pin what this spec changes.** Searched on 2026-12-18: "spec
070" in every test file of the repository and "AC-10" in the files that hit;
the test files that import the three source files above; and the literals
`"superseded"`, `waiting_on`, the read step's and the release step's
function names under tools/scheduler/test/, tools/scheduler/bin/ and
web/src/.

- No existing assertion is known to become false. The firmware loop test
  listed above holds the criteria table headed "spec 070 AC-10", whose
  `latest` row uses a newer beta release with a passed HIL result and stays
  true; its promotion tests advance the clock 11 minutes a tick, so every
  tick is a reading tick, the promotion after a failed edit included; and
  its superseding test holds no stable release before the promotion. They
  gain the tests of AC-1 to AC-3.
- The read step's test listed above calls the step directly and ignores what
  it returns; it gains the assertion of AC-3. The recorded firmware run
  listed above promotes at its first tick, which is a reading tick; it is
  listed in case the implementation finds a later promotion in it.
- Hits that need no change: the firmware actions test
  (firmware-actions.test.ts), which promotes and demotes one release through
  the action kinds and asserts nothing about `latest` or a second release;
  the configuration test and the driver's firmware test, which name spec 070
  for the block and the gate.

## 6. Verification

- `pnpm test` passes (`pnpm test:affected` runs the scheduler's tests for
  this diff, as AGENTS.md says), and `pnpm -F @panelator/scheduler
  typecheck` is clean.
- The first test of AC-2 is shown to fail for the right reason: the
  implementation PR quotes its output against `main`'s
  tools/scheduler/src/firmware/promote.ts (the older release is promoted
  and one release edit is recorded), and its passing output with the
  change.
- The tests of AC-1 and AC-3 pass: `latest` is false under a stable
  descendant of either kind, nothing is promoted at a tick that did not
  read, and the hand publication inside the 600 seconds ends with the older
  release superseded and no release edited.
- No hardware check is asked for. The change is to which records the
  scheduler promotes, and the tests show it with the mocked GitHub; nothing
  is flashed and nothing on a panel is looked at.
- After the merge the scheduler restarts itself (a change under
  tools/scheduler/), and the implementation's dev-log quotes the first tick's
  service-log line with its `firmware` field, and any `firmware-superseded`
  record that tick wrote.

## 7. Open decisions

None.
