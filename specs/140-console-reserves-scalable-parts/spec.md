# 140. The console deploy reserves its parts with scale descriptors

Status: written 2026-12-06 from the delivery-system design for issue #291;
specs derived from that design need no maintainer approval (design section
11). Amends [051-console](../051-console/spec.md) AC-7 and its status
paragraph (the dependency header),
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-6 and [129-console-deploy](../129-console-deploy/spec.md) AC-2 and AC-3, each
marked in this spec's PR as section 4 records (spec 039). Revised
2026-12-06: this spec is built on `main` as it is, on spec 051's
`tools/scheduler/src/console/deploy.ts`, and does not wait for spec 129's
implementation (issue #463); section 4, "Building before spec 129's
implementation", says why and how the two meet. Spec 068's implementation
(issue #130, `src/aws/scale.ts` and the `scale` field of `reserveSpend`)
and spec 051's (issue #101) are on `main`.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.2 (level 1: "scale resources within the AWS cap"), section 8
("AWS for the delivery system": the cap, enforced in code) and section 9
("The console"); [ADR 0005](../../docs/decisions/0005-console-static-site-small-api.md)
(the console's static site and small API: CloudFront, Lambda, DynamoDB);
[051-console](../051-console/spec.md) AC-7 (the stack and `console
deploy`); [068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-6 (the `scale` descriptor), AC-7 (`aws_scale`) and AC-8 (infra health
scales down what has a descriptor) and section 2 (the descriptors are spec
051's to add); [129-console-deploy](../129-console-deploy/spec.md) AC-3 (a
failed deploy releases what it reserved) and AC-5 (what stops a deploy the
implement stage runs); [022-delivery-aws-account](../022-delivery-aws-account/spec.md)
AC-6 (`reserveSpend`, `releaseSpend`) and AC-10 (`panelator-scheduler aws`).

## 1. Goal

Spec 068 lets a reservation carry a `scale` descriptor, the two states its
launcher wrote down, and lets infra health move it to the cheaper state with
`aws_scale` when the forecast is over the cap. The only launcher, the
console deploy of spec 051 AC-7, makes one reservation of 2 USD a month with
no descriptor. So once the console is deployed, infra health can only file
"cannot scale: no descriptor" for it.

After this spec the console deploy reserves the console as three parts, one
per resource kind spec 068 can scale, each carrying its descriptor: the API
function (Lambda), the table (DynamoDB) and the distribution (CloudFront).
The three `up` figures add up to the console's 2 USD, so the ledger holds the
console to the same total as before.

Two facts shape how. A reservation carries at most one descriptor (spec 068
AC-6), so one descriptor per resource means one reservation per resource.
And a reservation is made before the launch, while the distribution's id is
known only once the stack exists; the function's and the table's names are
fixed in `console/infra/stack.yaml`. So the distribution's descriptor is
attached after the stack deploys, through one new ledger function.

## 2. Out of scope

- Any change to `console/infra/stack.yaml`, to `aws_scale`, to infra
  health's prompt or to the ledger's rules for reserving and releasing. The
  stack keeps its one Lambda function, its on-demand table and its enabled
  distribution as launched.
- A scale descriptor for the S3 bucket or the HTTP API. Spec 068 has no kind
  for them (its section 2); their cost is counted in the part that drives it
  (section 4).
- Changing the console's total, `CONSOLE_MONTHLY_USD` (2), or the cap.
- An event for attaching a descriptor. The descriptor is in the ledger and
  shown by `panelator-scheduler aws` (spec 068 AC-6); `schemas/scheduler/event.json`
  does not change.
- Undoing a scale-down from the deploy. A deploy refuses while a part is
  down (AC-2); scaling up is `aws_scale`'s.

## 3. Acceptance criteria

- AC-1. Amended by [509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md) AC-4: the `up` figures are 0.70 for the API, 1.00 for the table and 0.30 for the distribution. **The three parts.** `tools/scheduler/src/console/deploy.ts`
  exports `CONSOLE_PARTS`, three entries in this order, each with its `what`,
  its `up` and `down` figures (USD a month) and settings:

  | part | `what` | kind, `id` | `up` | `down` |
  |---|---|---|---|---|
  | API | `maintainer console: API function (Lambda, HTTP API)` | `lambda-concurrency`, `panelator-console-api` | 0.80, `{ reserved_concurrency: 5 }` | 0.10, `{ reserved_concurrency: 0 }` |
  | table | `maintainer console: table (DynamoDB)` | `dynamodb-throughput`, `panelator-console` | 0.80, `{ billing_mode: "PAY_PER_REQUEST" }` | 0.60, `{ billing_mode: "PROVISIONED", read_capacity_units: 1, write_capacity_units: 1 }` |
  | distribution | `maintainer console: distribution (CloudFront, S3)` | `cloudfront-distribution`, the stack's `DistributionId` output | 0.40, `{ enabled: true }` | 0.05, `{ enabled: false }` |

  A comment beside `CONSOLE_PARTS` gives each figure's derivation (section
  4). `CONSOLE_MONTHLY_USD` stays 2 and equals the sum of the `up` figures.
  The function's and the table's ids are the constants
  `CONSOLE_FUNCTION_NAME` and `CONSOLE_TABLE_NAME`. Given the test reads
  `console/infra/stack.yaml`, then the `ApiFunction`'s `FunctionName` equals
  `CONSOLE_FUNCTION_NAME` and the table's `TableName` equals
  `CONSOLE_TABLE_NAME`; given each part's descriptor, then spec 068's
  `scaleProblem` returns null for it with the part's `up` figure. While
  `deployConsole` takes a `domain` (spec 051 AC-7 as built, until spec 129
  AC-2 removes it), a deploy given a domain adds `DOMAIN_MONTHLY_USD` (0.50,
  the hosted zone, billed whether the distribution is enabled or not) to
  both the distribution part's `up` and `down` figures, in its reservation
  and its descriptor alike; without a domain the figures are the table's.
- AC-2. **A deploy while a part is down is refused.** Given an open
  reservation whose `what` is one of `CONSOLE_PARTS` has `scale.state`
  `down`, when `panelator-scheduler console deploy` runs, then it exits
  non-zero before reserving and before any `aws` call that changes
  anything, saying which parts are scaled down and that the console is
  brought back with `aws_scale` (direction `up`) once the forecast allows,
  or by `panelator-scheduler console destroy` and a new deploy. A deploy
  would otherwise put a resource back in its `up` state behind the ledger's
  back.
- AC-3. Amended by [509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md) AC-6: with no part open, an earlier reservation open and the parts' sum at most its figure, the deploy reserves nothing here and reserves the parts through `replaceSpend` at the release point. **The parts are reserved before the launch.** Given no part is
  down, when `console deploy` reaches the point where spec 051 AC-7 reserved,
  then for each part in order with no open reservation of its `what`, it
  calls `reserveSpend` with that `what`, `expected_monthly_usd` the part's
  `up` figure, the `why` of spec 051 AC-7 and `by: "console deploy"`; the
  API and table parts pass their `scale` descriptor (spec 068 AC-6), the
  distribution part none. Given a part is refused (the cap 0 included, or
  AWS off), then the parts this invocation reserved are released with
  `releaseSpend`, nothing is deployed and the command exits non-zero with
  the refusal's reason. Given every part is already held, then nothing is
  reserved (a second deploy keeps the reservations).
- AC-4. Amended by [509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md) AC-6: with no part open and the parts' sum at most the earlier reservation's figure, the deploy replaces the earlier reservation by the parts with `replaceSpend` instead of reserving them beside it. Amended by [322-console-deploy-releases-before-launch](../322-console-deploy-releases-before-launch/spec.md) AC-2: the earlier reservation is released only after the stack is read and a `ROLLBACK_COMPLETE` one deleted, just before the launch. **The earlier reservation is replaced.** Given an open reservation
  whose `what` is the earlier layout's `maintainer console (CloudFront,
  Lambda, DynamoDB)` (the constant `EARLIER_CONSOLE_WHAT`, spec 051 AC-7 as
  built), when `console deploy` has reserved all three parts (AC-3), then it
  releases that reservation before it deploys the stack. Given a part is
  refused, then the earlier reservation stays open, so the running stack is
  never unreserved, and the refusal's message adds that the parts were
  reserved beside the earlier reservation and that `console destroy` then
  `console deploy` reserves them with nothing held. Given `aws
  cloudformation deploy` fails, then the parts stay open, as spec 051 AC-7
  as built keeps its reservation on a failed deploy (the stack that was
  running keeps running), and an earlier reservation already released stays
  released. Spec 129 AC-3, as marked, later narrows this: when the first
  create failed, the parts this invocation reserved are released, and no
  other reservation.
- AC-5. **The distribution's descriptor is attached after the launch.**
  `src/aws/ledger.ts` exports `describeScale(ctx, id, scale): Promise<{ ok:
  true } | { ok: false; reason: string }>`. Under the ledger's lock it
  refuses, with the reason and writing nothing: an `id` not open in the
  ledger; a descriptor that `scaleProblem` rejects against the
  reservation's `expected_monthly_usd`; a reservation whose `scale.state` is
  `down`. Otherwise it writes `scale` with `state: "up"`, replacing a
  descriptor already `up` (a replaced distribution has a new id), and writes
  nothing when the descriptor is unchanged. It makes no `aws` call and
  records no event. Given the stack deployed and reported its outputs
  (spec 051 AC-7), then `console deploy` calls `describeScale` on the open
  distribution part with the descriptor of AC-1 whose `id` is the
  `DistributionId` output, before it builds and uploads the app; given it
  refuses, then the command exits non-zero with the reason (the stack
  stays; the next deploy attaches it).
- AC-6. **Destroy releases every part.** Given `panelator-scheduler console
  destroy` has deleted the stack (or found none), then it releases every
  open reservation whose `what` is one of `CONSOLE_PARTS` or
  `EARLIER_CONSOLE_WHAT`, whatever their `scale.state`. Given the stack's
  deletion fails, then none is released (spec 051 AC-7).
- AC-7. **The deployed console carries the descriptors.** After `pnpm test`
  passes, given spec 129's implementation is on the implement stage's base
  (`console/infra/pipeline-policy.json` exists), `agents/scheduler.yaml`
  has a `console` block and the ledger holds an open
  `EARLIER_CONSOLE_WHAT` reservation, then the implement stage runs `panelator-scheduler console deploy` from its
  worktree (the block's client id passed) and then `panelator-scheduler
  aws`, and copies into the PR the lines showing the three parts with
  `scale.kind` and `scale.state up`, and that the earlier reservation is
  gone. Given a step stops for a reason only the maintainer can lift, then
  spec 129 AC-5's rule applies (a `capability` question carrying a
  `request`, resumed from that step). Given spec 129's implementation is
  not on the base, or there is no `console` block, or no such reservation,
  then it deploys nothing and the PR says which, and that the next `console
  deploy` (spec 129 AC-6's, once its branch carries this spec's code)
  reserves the parts and replaces the earlier reservation by AC-3 to AC-5.
  Spec 051's stack on `main` without spec 129 is not deployed over the
  running console, which issue #463's run deployed from its own branch.

## 4. Design notes and amendments (agent's calls)

**One reservation per part** *(agent's call)*. Spec 068 AC-6 gives a
reservation one `scale` field; the issue asks for one descriptor per
resource. Splitting the reservation keeps spec 068's ledger, action and
prompt as built and lets infra health pick the largest saving first (the API,
then the distribution, then the table). An array of descriptors on one
reservation would change spec 068's schema, `aws_scale`'s arguments and the
prompt, for the same effect.

**Attaching after the launch** *(agent's call)*. The cap is checked when the
reservation is made, which must precede the launch (spec 022 AC-6); the
distribution's id exists only after the stack is created. `describeScale`
writes only what `reserveSpend` would have accepted (the same
`scaleProblem`), so it adds no way around the cap: the reservation's figure
does not change. Reserving the distribution after the launch instead would
launch it unreserved.

**The figures** *(agent's call)*. Amended by [509-console-storage-under-its-reservation](../509-console-storage-under-its-reservation/spec.md) AC-4: the figures are 0.70, 1.00 and 0.30, with new derivations. The total stays spec 051's 2 USD and is
split by what drives each part's cost at one user's traffic. The API part
carries the Lambda invocations, the HTTP API requests (the held change poll,
about 90,000 requests a month at 1 USD a million) and the logs: 0.80. At
reserved concurrency 0 the function runs nothing, but the scheduler's push
and poll still reach the HTTP API and are billed; the poller backs off to 60
seconds on failure (`src/console/poll.ts`), at most about 45,000 requests a
month: 0.10. The table on demand carries about 1.2 million reads a month for
the poll and the snapshot writes: 0.80. Provisioned at 1 read and 1 write
capacity unit it lists at about 0.57 USD a month without the free tier:
0.60, a cost that no longer grows with traffic. The distribution carries
CloudFront and the bucket's reads: 0.40; disabled it serves nothing and the
bucket's storage of the app remains: 0.05. The `up` concurrency 5 covers one
held poll and the maintainer's own requests. The deploy leaves the function
unreserved as the stack creates it; `up` is what scaling up restores. In an
account whose concurrency quota is 10, AWS refuses any reserved concurrency
above 0, so a scale-up fails there (`aws_scale` reports AWS's error and the
ledger is unchanged); AC-2's message names `console destroy` and a new
deploy as the way back.

**Refusing a deploy while down** *(agent's call)*. `cloudformation deploy`
sends the distribution's whole configuration, `Enabled: true` included,
whenever that resource changes, so a deploy could re-enable a distribution
the ledger counts at its `down` figure. Refusing keeps the ledger true; the
maintainer or infra health scales up through `aws_scale`, which checks the
cap first.

**Replacing the earlier reservation** *(agent's call)*. The parts are
reserved before the earlier reservation is released, so the running stack is
never unreserved. The cost is that the reservation is briefly counted twice:
near the cap the parts can be refused (and spec 022 AC-7's funds request
sent) though the total does not change. That happens at most once, and AC-4's
message gives the way out that needs no funds.

**Building before spec 129's implementation** *(agent's call)*. An
earlier revision of this spec waited for #463's implementation to merge.
Three plan stages on `main` at 1ae00f3 then returned `spec_gap` for it, and
the pipeline has no way for this issue to wait on another (`blocked` is
lifted by code only for the findings filer's issues, spec 066 AC-7). #463
itself waits on a maintainer `capability` question (the console's OAuth
app), for as long as the maintainer takes. A spec that cannot be planned
until then fails its plan stage again on every run. So this spec is built
on spec 051's `deploy.ts` as it is on `main`:
- What this spec changes in `deployConsole` and `destroyConsole` is the
  reservation step, a check before it, a `describeScale` call after the
  outputs are read, and the release in destroy. Each has the same place in
  spec 051's code as in spec 129's, so the criteria read the same against
  either. The two differences are named where they apply: the domain's
  figure (AC-1, gone with spec 129 AC-2) and a failed deploy's release
  (AC-4, spec 129 AC-3).
- #463's branch (`issue-463`) rewrites the same `deployConsole` and
  `test/console.test.ts`, and is already many commits behind `main`, so it
  merges `main` before it lands whatever this spec does. The conflict this
  spec adds is in the reservation lines and their tests; the marks on spec
  129 AC-2 and AC-3 say how they resolve (the parts replace the single
  `CONSOLE_WHAT` reservation, the domain's figure goes, and a failed first
  create releases the parts this invocation reserved). That merge is the
  cost of this choice; waiting costs every run of this issue until #463
  lands.
- The live deploy (AC-7) waits for spec 129's code, since spec 051's stack
  on `main` differs from the stack #463's run deployed. Until then the
  ledger keeps the one `EARLIER_CONSOLE_WHAT` reservation, and the first
  deploy with both specs' code replaces it (AC-4).
- On #463's branch, `CONSOLE_WHAT` is
  `maintainer console (CloudFront, Lambda, DynamoDB)` and
  `CONSOLE_MONTHLY_USD` is 2, the same as on `main`: the
  `EARLIER_CONSOLE_WHAT` and the total this spec assumes.

**Marks.** In this spec's PR:
- [051-console](../051-console/spec.md) AC-7: the deploy reserves the
  console as the three parts of this spec, the API and table parts with
  their descriptors and the distribution's attached after the launch,
  refuses while a part is down, and destroy releases every part (AC-1 to
  AC-6 here).
- [051-console](../051-console/spec.md) status paragraph (the dependency
  header): the console deploy also needs spec 068's implementation (issue
  #130), which is on `main`.
- [068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
  AC-6: a launcher may attach the descriptor to its open reservation after
  the launch with `describeScale` (AC-5 here).
- [129-console-deploy](../129-console-deploy/spec.md) AC-2: removing
  `DOMAIN_MONTHLY_USD` also removes its addition to the distribution part's
  figures (AC-1 here).
- [129-console-deploy](../129-console-deploy/spec.md) AC-3: the
  reservation a failed first create releases is the parts this invocation
  reserved (AC-4 here).

Spec 129 is not yet built and its own build carries out both of its marks,
so they are plain marks (spec 141 AC-1 keeps the `applying once` form for
text the new spec's build carries out).

## 5. Interfaces and files

- `tools/scheduler/src/console/deploy.ts`: `CONSOLE_PARTS`,
  `CONSOLE_FUNCTION_NAME`, `CONSOLE_TABLE_NAME`, `EARLIER_CONSOLE_WHAT` (the
  old `CONSOLE_WHAT`, which goes); `CONSOLE_MONTHLY_USD` unchanged;
  `deployConsole` and `destroyConsole` as AC-2 to AC-6 say.
- `tools/scheduler/src/aws/ledger.ts`: `describeScale` (AC-5).
- `tools/scheduler/test/console.test.ts`: the deploy and destroy cases.
- `tools/scheduler/test/aws.test.ts`: the `describeScale` cases.
- No change to `console/infra/stack.yaml`, `console/infra/pipeline-policy.json`
  (`describeScale` makes no `aws` call), the schemas or `agents/`.

## 6. Verification

`pnpm test` from the repo root, with these tests against the fake `aws` CLI
and ledger the existing tests use:

- `console.test.ts`: `CONSOLE_PARTS`' `up` figures sum to
  `CONSOLE_MONTHLY_USD`; each descriptor passes `scaleProblem`; the template's
  `FunctionName` and `TableName` equal the constants (AC-1). A ledger with a
  part `down` makes the deploy exit non-zero with no `cloudformation` call
  and no new reservation (AC-2). A first deploy writes three reservations,
  the API and table ones with `scale.state up`, and after the stack's outputs
  the distribution one carries the `cloudfront-distribution` descriptor with
  the output's id; a second deploy writes none (AC-3, AC-5). A refusal of the
  third part leaves the first two released and nothing deployed (AC-3). A
  ledger holding the earlier reservation ends with it released and the three
  parts open; refused, it ends with the earlier one open and no part open
  (AC-4). A failed `cloudformation deploy` leaves the parts open and the
  earlier reservation released (AC-4). A deploy given a domain reserves the
  distribution part at 0.90 with `down` 0.55, and its descriptor passes
  `scaleProblem` (AC-1). Destroy releases the three parts and an
  earlier reservation, one of them `down` (AC-6).
- `aws.test.ts`: `describeScale` refuses an unknown or released id, a bad
  descriptor, a `down` reservation, writing nothing; writes `state: "up"`;
  replaces an `up` descriptor with a new id; leaves the file untouched when
  unchanged (AC-5).
- AC-7 by the `panelator-scheduler aws` lines in the PR.

## 7. Open decisions

None.
