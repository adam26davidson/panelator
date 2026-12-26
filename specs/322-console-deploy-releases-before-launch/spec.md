# 322. A console deploy that stops before the launch gives back its reservations

Status: written 2026-12-19 from the delivery-system design for issue #705;
specs derived from that design need no maintainer approval (design section
11). Amends [129-console-deploy](../129-console-deploy/spec.md) AC-3 and
[140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
AC-4, each marked in this spec's PR. Both are built (issues #463 and #291 are
closed).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": the cap, enforced in code) and
section 9 ("The console"); [129-console-deploy](../129-console-deploy/spec.md)
AC-3 (a failed deploy says why and leaves nothing behind);
[140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
AC-3 (the parts are reserved before the launch) and AC-4 (the earlier
reservation is replaced); [022-delivery-aws-account](../022-delivery-aws-account/spec.md)
AC-6 (`reserveSpend`, `releaseSpend`).

## 1. Goal

`console deploy` reserves the console's parts in the AWS ledger, then reads
the stack and, when its first create had failed, deletes it, and only then
runs `aws cloudformation deploy`. Spec 129 AC-3 releases what the invocation
reserved only when that last command fails. An error before it (a denied
`describe-stacks`, an expired SSO session, a failed delete of a
`ROLLBACK_COMPLETE` stack) exits with the reservations open and nothing
deployed. The next deploy takes them as held before it started, so it does not
release them either, even when its own first create fails.

After this spec, an invocation that stops before the launch releases the parts
it reserved and no others, so the ledger holds what it held before. The one
hazard of doing so is the earlier single reservation, which the deploy releases
before it reads the stack: giving back the parts after that would leave a
running stack with no reservation. So that release moves to just before the
launch.

## 2. Out of scope

- What happens once `aws cloudformation deploy` has started: the failure
  report, when a failed create releases the parts and when it keeps them
  (spec 129 AC-3), and every step after the launch.
- `console destroy`. It keeps every reservation while `describe-stacks` is
  refused, because it cannot then tell whether a stack is running (spec 051
  AC-7, spec 140 AC-6).
- Reservations an earlier failed deploy left open before this fix. No code can
  tell them from those of a running stack without reading it; `console
  destroy` releases them once `describe-stacks` answers.
- A deploy process that is killed between reserving and launching, and a
  `reserveSpend` that throws after writing its own reservation, whose id the
  deploy never receives.
- The ledger's functions, the cap, the stack template and the permissions in
  `console/infra/pipeline-policy.json`.

## 3. Acceptance criteria

"Given" states use the fake `aws` command and the temporary ledger of
`tools/scheduler/test/console.test.ts`. "Before the launch" means before
`deployConsole` runs `aws cloudformation deploy`.

- AC-1. **An error before the launch releases what this invocation
  reserved.** Given `deployConsole` has reserved one or more parts, when an
  error ends it before the launch and before the release of AC-2, then it
  releases with `releaseSpend` every part this invocation reserved, leaves
  every reservation that was open before the invocation open, runs no
  `cloudformation deploy`, and throws the error that stopped it, so the command
  exits non-zero with that reason. This holds whatever step failed; in
  particular:
  - Given `describe-stacks` is refused with `AccessDenied` ("not authorized to
    perform: cloudformation:DescribeStacks"), or fails for any reason other
    than a stack that does not exist, then a ledger that held no console
    reservation holds no open one afterwards.
  - Given the stack is in `ROLLBACK_COMPLETE` and `delete-stack` fails, or the
    wait for its deletion fails, then the same.
  - Given the file at `credentialsPath` is not valid JSON, then the same.
  - Given `reserveSpend` throws for a later part, then the parts already
    reserved are released.
  - Given some parts were open before the invocation and it reserved the
    others, then only the others are released.
- AC-2. Amended by [509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md) AC-6: when no part was open, the parts are reserved and the earlier reservation released together by `replaceSpend` at this point. **The earlier reservation is released only just before the launch.**
  Given an open `EARLIER_CONSOLE_WHAT` reservation and all three parts
  reserved, when `deployConsole` has read the stack and, where it was in
  `ROLLBACK_COMPLETE`, deleted it, then it releases the earlier reservation
  and then launches. Given an error ends the deploy before that point, then
  the earlier reservation is still open and the parts this invocation reserved
  are released (AC-1). Given the release of the earlier reservation itself
  throws, then the parts stay open and nothing is launched: the ledger may then
  count the console twice, which the next deploy corrects, but a running
  stack is never unreserved.
- AC-3. **A release that fails hides nothing.** Given an error before the
  launch and a `releaseSpend` that throws while AC-1 gives the parts back, then
  the release of each remaining part is still tried, one line is printed for
  each that threw, naming the part and the release's error, and the error
  thrown is still the one that stopped the deploy.
- AC-4. **A deploy after such a failure starts clean.** Given a deploy stopped
  by AC-1 on an empty ledger, when the next deploy's first create fails and
  leaves no stack or one in `ROLLBACK_COMPLETE`, then no console reservation is
  open afterwards (spec 129 AC-3 releases them, this invocation having made
  them). Given the next deploy succeeds instead, then the three parts are open,
  once each.
- AC-5. **The README says so.** The sentences of `tools/README.md` on a failed
  console deploy also say that a deploy that stops before `cloudformation
  deploy` releases the reservations that run made.

## 4. Design notes and amendments (agent's calls)

**Release on error, not read the stack first** *(agent's call)*. The issue
names both fixes. Reading the stack before reserving would cover
`describe-stacks` alone; the delete of a failed stack would have to move too,
and then a deploy refused at the cap would already have changed the account,
which spec 140 AC-3 and its test (no `cloudformation` call on a refusal) do not
expect. Any other error between the two points, such as an unreadable
credentials file, would still leave the parts open. One release around the
whole stretch covers every step in it, and steps added there later.

**Releasing though the stack's state is unknown** *(agent's call)*. Spec 129
AC-3 keeps the parts when the stack cannot be read after a failed
`cloudformation deploy`, because that command may have created something.
Before the launch this invocation has created nothing, so giving back only
what it reserved returns the ledger to what it was. If a stack was running, the
reservations it had are untouched, the earlier one included (AC-2).
A failed delete of a `ROLLBACK_COMPLETE` stack is the same case: spec 129 AC-3
already counts a stack in that state as holding nothing.

**Marks.** In this spec's PR:
- [129-console-deploy](../129-console-deploy/spec.md) AC-3: an error before
  `cloudformation deploy` also releases the parts this invocation reserved
  (AC-1 here).
- [140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
  AC-4: the earlier reservation is released after the stack is read and a
  failed one deleted, not as soon as the parts are reserved (AC-2 here).

## 5. Interfaces and files

- `tools/scheduler/src/console/deploy.ts`: `deployConsole` releases the parts
  it reserved on an error before the launch (AC-1, AC-3) and releases the
  earlier reservation after the stack is read and cleared (AC-2). No exported
  name or signature changes.
- `tools/scheduler/test/console.test.ts`: the new cases of AC-1 to AC-4.
- `tools/scheduler/test/helpers/fake-aws`: may gain fixtures for a denied
  `describe-stacks` and a failed `delete-stack` or wait; a wrapper command in
  the test file, as the existing failed-deploy case uses, serves as well.
- `tools/README.md`: the sentences of AC-5.

The searches for specs 129 and 140, for deploy.ts and for its exports found
console deploy and destroy cases only in the console test file above, and no
assertion in them that this spec makes false: they stay as they are. All of
tools/scheduler/ is a sensitive path, so the security review runs on the
implementation PR.

## 6. Verification

`pnpm test` runs these in the console test file, so CI's required `test` check
carries them:

- AC-1: one case each for a `describe-stacks` refused with the recorded
  `AccessDenied` text, a failed `delete-stack`, a failed deletion wait, a
  malformed credentials file and a `reserveSpend` that throws on a later part.
  Each asserts the error thrown, that no console reservation is open and that
  no `cloudformation deploy` was called. One more starts with one part open
  and asserts that this one alone is open after the refusal.
- AC-2: with the earlier reservation open, a refused `describe-stacks` and a
  failed delete each leave it as the only open reservation; when the release
  of the earlier reservation throws, the three parts are open and no
  `cloudformation deploy` was called. The existing case of a successful
  replacement still passes.
- AC-3: with every release throwing after the refusal, the error thrown is the
  refusal, a line is printed for each of the three parts, and all three
  releases were tried.
- AC-4: a refused `describe-stacks`, then a failed first create, ends with no
  open reservation; a refusal, then a success, ends with the three parts open.

The implement stage runs the new AC-1 cases for `describe-stacks` and the
failed delete against `deploy.ts` as it is on `main` and reports in the pull
request that they fail there. The review reads the diff for AC-5 and that the
steps after the launch and `destroyConsole` are unchanged. No live deploy is
needed.

## 7. Open decisions

None.
