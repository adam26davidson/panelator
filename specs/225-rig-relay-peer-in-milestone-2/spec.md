# 225. The v0 build design says the rig's relay peer in milestone 2 is the stub, so `firmware-screen-config` does not wait for the backend child

Status: written 2026-12-11 for issue #968; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks no text of another spec. Its implementation PR adds one bullet to
section 4 of the v0 build design, as section 4 here gives it.
Class: product. Domain: backend *(agent's call, as in
[spec 158](../158-spec-128-check-host-mark-and-fps-wording/spec.md): the
work is text in one design; it changes no firmware, no workflow and no
pixel, so neither the firmware profile nor a screen applies)*.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 3 (milestone 2's children), section 4 ("Order is the `after:` line",
"Firmware is tested on the board", "Rust types are the source of the wire
format") and its children
[spec 217](../217-backend-screen-store-and-relay/spec.md) section 2 and
AC-12 (the stub stays, and it is the rig's traffic generator),
[spec 111](../111-backend-workspace-and-relay-stub/spec.md) (the stub),
[spec 182](../182-firmware-relay-client/spec.md) (the rig's use of the stub)
and [spec 210](../210-screen-config-and-type-sharing/spec.md) (the wire
crate); [spec 031](../031-design-files-children/spec.md) AC-5 and AC-6 (when
the scheduler blocks a planned child's issue and when it lifts the block);
[product spec](../../docs/product-spec.md) sections 12 (milestone 2) and 13
(relay round-trips, the end-to-end test).

## 1. Goal

A reader of the v0 build design learns from it which relay peer the HIL rig
runs against in milestone 2, and so why `firmware-screen-config` (issue
#440) was never ordered after `backend-screen-store-and-relay` (issue #439,
spec 217).

### What the issue found, and what has happened since

Issue #968 read the planned bullet `firmware-screen-config`, whose `after:`
names specs 210 and 216 only, beside spec 217 section 2, which leaves "the
HIL rig's use of this backend" to that child and keeps the stub as spec 111
built it (AC-12). The child's brief asks for HIL tests of push and apply,
which need a peer that sends a config push. The issue proposed adding spec
217 to the `after:` line, and asked the spec to check two things first.

**1. Does the scheduler apply a changed `after:` to an issue it has already
filed? No.** The children scan (`tools/scheduler/src/children/scan.ts`)
reads `after:` twice. When it files the child's issue it adds `blocked` if a
named sibling is not done. On later ticks it only lifts a `blocked` that it
added itself, once every named sibling is done, and then posts a comment
with an "unblocked" marker; an issue that carries that marker, or that is
not labelled `blocked`, is skipped. It never adds `blocked` to an issue that
exists. Issue #440 was unblocked on 2026-12-11 when #438 closed, and its
chain started the same day. An edit to the `after:` line would therefore
change nothing for #440.

**2. Has #440's own spec chosen another peer? Yes.** Its spec PR (#978,
open when this was written) keeps the rig on the stub and gives the stub an
option that sends a config push encoded by the wire crate; it leaves running
the rig against the backend to `hil-provision-claim-push`. The same PR
replaces the planned bullet with a file bullet, which has no `after:` line,
so the line the issue wanted to change goes away with it.

The issue says that in this case it "should be closed instead". No stage can
close an issue without a merged change, and one thing is still worth
fixing: the design itself does not say which peer the rig uses. Two
reviewers of spec 217's PR read the design, found no answer, and took the
missing `after:` for a mistake. The next reader should find the answer in
the design.

### The decision *(agent's call)*

In milestone 2 the rig's relay peer is the stub, and `firmware-screen-config`
does not wait for the backend child. The reasons:

- The HIL workflow already builds `panelator-relay-stub` and hands it to
  the harness, which starts it (spec 182). The backend of spec 217 needs a
  Postgres (its `--database-url` is required), which the workflow does not
  start.
- Spec 217 AC-12 already says it: "The stub is the HIL rig's traffic
  generator (specs 182 and 191); the relay proper is the service a board is
  configured through."
- A stub that encodes its push with the wire crate of spec 210 tests the
  board's hand-written CBOR against the Rust source of the format, which is
  what the design's rule "Rust types are the source of the wire format"
  asks of the firmware.
- No milestone 2 child needs the rig against the backend. Milestone 3 is
  where the design first asks for it: the brief of `hil-provision-claim-push`
  claims the board "on a backend running on the laptop". Which peer each
  milestone 3 child's HIL tests use, `firmware-provisioning`'s among them,
  is for that child's own spec, so the bullet binds milestone 2 only.
- A firmware child and a backend child that need nothing from one another
  can then be built in either order, whichever the scheduler picks first.

The decision is small and cheap to reverse (one bullet of a section headed
*(agent's calls)*), so it needs no ADR.

### The fix

Text only, in the implementation PR: one new bullet in section 4 of
`docs/designs/product-v0-build.md`, after "Firmware is tested on the
board." (section 4 here gives it word for word). The `## Children` section
is not changed by it, and no `after:` line gains spec 217.

This spec does not depend on PR #978 merging. The bullet is the parent
design's rule for the child. If #440's spec were to land with the backend as
the rig's peer instead, it would contradict this bullet, and a spec that
would contradict its parent is a change to the parent first (delivery-system
design section 10).

## 2. Out of scope

- **The `after:` line of `firmware-screen-config`** and every other line of
  the design's `## Children` section, apart from this spec's own bullet,
  which the spec PR adds. No `after:` is added, removed or rewritten.
- **Making an issue that already exists wait for another.** The scheduler
  has no way to do it today; issue #464 asks for one (a `waiting` result of
  the plan stage). This spec needs none, because #440 does not have to wait.
- **What the stub gains and what the HIL tests check**: the spec of issue
  #440. This spec names no option, event or test.
- **Which peer `firmware-provisioning`'s HIL tests use** in milestone 3: its
  own spec says. The new bullet speaks of milestone 2 only, says in so many
  words that it says nothing of milestone 3, and repeats only what the brief
  of `hil-provision-claim-push` already says about that child.
- **Spec 217 section 2's pointer** ("the HIL rig's use of this backend:
  `firmware-screen-config`") and **spec 182's two forward pointers** to "the
  PR that replaces the stub" (its section 2 and section 4). They are
  pointers to where a reader should look next, not criteria. Spec 217's
  leads to the spec of issue #440, which says who runs the rig against the
  backend; spec 182's criteria that change with the hello are marked by the
  spec that changes them. This spec asks nothing different of either spec,
  so it marks neither.
- **The section 3 table.** Its heading "Children, in build order" stays;
  section 4's first rule already says that order is the `after:` line.
- Any file under `firmware/`, `backend/`, `tools/`, `agents/` or
  `.github/`, the top designs and `docs/charter.md`.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as
text.

- AC-1. **The design names the rig's relay peer in milestone 2.** Given
  `docs/designs/product-v0-build.md`, when an agent reads section 4, then
  between the bullet that begins "**Firmware is tested on the board.**" and
  the bullet that begins "**Checks arrive with the layer.**" stands one new
  bullet, with the text of section 4 of this spec word for word.
- AC-2. **Nothing else changes.** Given the implementation PR's diff, then
  it touches only `docs/designs/product-v0-build.md`, adds only the lines of
  that bullet, removes or reflows no line, leaves the `## Children` section
  as `main` has it (so the entry of `firmware-screen-config`, planned or
  file bullet, is as `main` has it, and no `after:` line names spec 217 that
  did not before), and changes no text marked
  `(maintainer answer, question #<id>)`.
- AC-3. **The documentation checks pass.** Given the change, when
  `pnpm test:docs` runs from the repository root, then it passes: the diff
  is documentation only (`AGENTS.md`), and the design-tree check still
  accepts the design and this spec.

## 4. Interfaces and files

No code, schema, workflow or prompt changes. The implementation PR edits one
file.

**`docs/designs/product-v0-build.md`, section 4** (AC-1). After the bullet

```
- **Firmware is tested on the board.** `firmware-project-and-hil` brings the
  HIL workflow that spec 070 section 8 describes; every later firmware child
  adds its tests to that suite. Until the workflow is on `main`, no other
  firmware child is unblocked.
```

the implementation inserts these lines, and changes nothing else:

```
- **In milestone 2 the rig's relay peer is the stub.** The HIL suite runs
  the board against `panelator-relay-stub` (spec 111), which the HIL
  workflow already builds; the backend of `backend-screen-store-and-relay`
  needs a Postgres that the workflow does not start.
  `firmware-screen-config` adds to the stub, as test equipment, what its HIL
  tests need the peer to do, using the wire crate of
  `screen-config-and-type-sharing`, so the board's hand-written CBOR is
  checked against the Rust source of the format. It therefore does not wait
  for the backend child. Running the rig against the backend is no part of
  milestone 2; this rule says nothing of milestone 3, whose children's own
  specs choose their peers, and the brief of `hil-provision-claim-push`
  names a backend running on the laptop.
```

The spec PR itself adds `specs/225-rig-relay-peer-in-milestone-2/spec.md`
and lists it under `## Children` in `docs/designs/product-v0-build.md`.

The edited file is not a sensitive path (`agents/sensitive-paths.txt`), so
the ordinary review applies to the implementation PR. This spec plans no
change to the charter, to a protected maintainer decision, to the
sensitive-path list, to the security review criteria or instructions, or to
what decides that a sensitive diff gets the security review, that both
reviews must approve, or that a sensitive path must be listed in the spec.

## 5. Verification

- Read section 4 of the design on the implementation PR's branch against
  the block above (AC-1), and the PR's diff against AC-2:
  `git diff --stat origin/main...HEAD` lists the one file, and
  `git diff origin/main...HEAD` shows only added lines, all inside
  section 4.
- `pnpm test:docs` from the repository root passes (AC-3). The whole suite
  is left to CI's required `test` check.

## 6. Open decisions

None.
