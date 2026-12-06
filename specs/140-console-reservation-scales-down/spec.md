# 140. The console's reservation says how it gets smaller

Status: written 2026-12-06 from the delivery-system design for issue #291;
specs derived from that design need no maintainer approval (design section 11).
Amends [051-console](../051-console/spec.md) AC-7 (the console deploy's
reservation carries a spec 068 `scale` descriptor) and
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-6 and AC-7 (a `lambda-concurrency` setting may be `null`, meaning no
reserved concurrency, applied with `delete-function-concurrency`), each marked
as section 4 records (spec 039). Needs spec 068 implemented (issue #130),
which it is on `main` (`tools/scheduler/src/aws/scale.ts`); spec 051 (issue
#101, PR #457) is implemented too, so nothing blocks the build.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": the system forecasts the month's
spend and acts early, "shrinking or stopping what it does not need") and
section 6.2 (level 1: "scale resources within the AWS cap");
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
section 2 (whether the console deploy passes descriptors "is spec 051's to
add (a finding of this spec's run asks for it)"), AC-6 (the descriptor), AC-7
(`aws_scale`), AC-8 (infra health scales down what has a descriptor and files
"cannot scale: no descriptor" for what has none) and AC-9 (the permission set,
which already carries `lambda:DeleteFunctionConcurrency`);
[051-console](../051-console/spec.md) AC-7 (the deploy and its reservation);
[129-console-deploy](../129-console-deploy/spec.md) AC-2 (a reservation this
invocation made is released when the first create fails; one that existed
before is kept); [022-delivery-aws-account](../022-delivery-aws-account/spec.md)
AC-6 (`reserveSpend`, `releaseSpend`, a refusal) and AC-5 (the forecast);
[ADR 0005](../../docs/decisions/0005-console-static-site-small-api.md) (the
console's static site and small API); [ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
and [039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

Once spec 068 was built, infra health could scale down a reservation that
carries a `scale` descriptor, and file "cannot scale: no descriptor" for one
that does not. The console's deploy is the only launcher, and its one
reservation (2 USD a month, open in the ledger since 2026-12-05) carries no
descriptor. So when the forecast goes over the cap, infra health cannot make
the console cheaper; it can only say so. After this spec, the console's
reservation carries a `lambda-concurrency` descriptor for the API function
`panelator-console-api`. `up` is the function as the stack creates it, with
no reserved concurrency, at the console's full 2 USD. `down` is reserved
concurrency 0, at 0.50 USD. With the function at 0, the API runs nothing, the
table is read and written by nothing, and what is left costs about 0.50 USD.
`aws_scale` can then move the console down and back up within the cap. An
existing reservation without a descriptor is replaced on the next deploy.

### One descriptor, on the function *(agent's call)*

The issue proposes one descriptor per resource: each Lambda function, the
CloudFront distribution and the DynamoDB table. This spec writes one, for the
function, for these reasons, read from `main` at e17e355:

1. **A reservation carries at most one descriptor.** Spec 068 AC-6 gives
   `reserveSpend` "an optional `scale: { kind, id, up, down }`", singular, and
   `aws_scale` moves one reservation's one descriptor. A descriptor per
   resource would split the console into one reservation per resource. The
   stack has one Lambda function (`ApiFunction`, `FunctionName:
   panelator-console-api` in `console/infra/stack.yaml`). The two
   `AWS::CloudFront::Function` resources are CloudFront Functions, not Lambda
   functions, and `lambda-concurrency` cannot reach them.
2. **The function is where the console's cost is, and stopping it stops the
   rest.** The scheduler's change poller holds one request open at a time,
   back to back (`tools/scheduler/src/console/poll.ts`, `#loop`). Each request
   runs the function for up to `long_poll_s` (25 s by default) at 256 MB and
   reads the table every 2 seconds (spec 051 AC-6). Lambda duration, API
   Gateway requests and the table's on-demand reads and writes all come
   through the function. At reserved concurrency 0, Lambda refuses every
   invocation. The table, billed per request (`BillingMode:
   PAY_PER_REQUEST`), then costs only its storage. The poller backs off to one
   attempt a minute (`backoff` up to 60 s). What is left (S3 storage,
   CloudFront at one user's traffic, the table's storage, the refused API
   requests, logs) is what `down` reserves.
3. **The table has no cheaper state.** On demand, the table costs what it is
   asked to do, and with the function at 0 it is asked nothing. The other
   setting `dynamodb-throughput` allows is `PROVISIONED`. It is billed by the
   hour whether used or not: one read unit and one write unit cost about 0.57
   USD a month at list price, more than the on-demand table costs at the
   console's traffic. A table descriptor would have a `down` no cheaper than
   its `up`, and spec 068 AC-6 refuses that.
4. **Disabling the distribution saves almost nothing, and its id comes too
   late.** A static site served to one user stays within CloudFront's
   always-free monthly allowance, so `enabled: false` would cut the
   maintainer off from the console for a saving of cents. CloudFront also
   generates the distribution's id when the stack is first created, after the
   reservation that spec 051 AC-7 requires before anything is launched.
   `reserveSpend` writes a descriptor only when the reservation is made. A
   distribution descriptor would need a second reservation made after the
   launch, or a new ledger operation, to save cents.

The issue also asks to add spec 068's issue (#130) to the dependency header
of spec 051. That header records what spec 051's build waited on, and that
build is done (PR #457). This spec needs spec 068, so the dependency is
written in this spec's status line. Spec 051's header is left as it is: it
is not a criterion, paragraph or section that a mark could amend.

### `up` is "no reserved concurrency" *(agent's call)*

As spec 068 AC-6 is written, a `lambda-concurrency` setting is `{
reserved_concurrency: <integer ≥ 0> }`. That cannot describe the function as
the stack creates it: `ApiFunction` has no `ReservedConcurrentExecutions`, so
it uses the account's unreserved pool. An integer `up` would make the first
scale-up change the function into something the deploy never made, and it
could fail. Lambda refuses a reservation that would leave the account's
unreserved concurrency below its minimum, and a new account's concurrency
quota can be as low as 10. So this spec lets the setting be `{
reserved_concurrency: null }`, meaning no reserved concurrency, applied with
`aws lambda delete-function-concurrency --function-name <id>`. That action is
already in the `aws-sso` entry's `access` and the `PanelatorDelivery` policy
(spec 068 AC-9, `agents/credentials.yaml`, `tools/README.md`). No new
permission is asked for.

## 2. Out of scope

- The console's cost figure. `CONSOLE_MONTHLY_USD` stays 2, the reservation
  stays one, and its `what`, `why` and `by` are unchanged. The maintainer set
  the cap at 5 with the console's 2 USD in view (spec 129 section 2). Whether
  2 USD covers the function's held-poll duration is reported as a finding of
  this spec's run, not changed here.
- Descriptors for the distribution and the table (section 1), and any new
  scaling kind or ledger operation. Spec 068 section 2 leaves a new kind to
  the launcher that needs it. This spec needs none.
- What infra health decides and when (spec 068 AC-8), `aws_scale`'s checks,
  its refusals, its event and its undo (spec 068 AC-7), apart from the `null`
  setting of AC-2 below.
- The stack, the screens, the API, `console check`, the permissions file and
  the custom domain (specs 051 and 129). Nothing in `console/` changes.
- Spec 051's status paragraph (section 1).

## 3. Acceptance criteria

"Given" states use the fake `aws` command and the in-memory worlds of
`tools/scheduler/test/console.test.ts` and `aws.test.ts`, as specs 051, 068
and 129 do.

- AC-1. **The console's reservation carries the function's descriptor.**
  `tools/scheduler/src/console/deploy.ts` gains `CONSOLE_FUNCTION =
  "panelator-console-api"` and `CONSOLE_DOWN_MONTHLY_USD = 0.5`, each with a
  comment giving its derivation (section 1, reasons 2 and 3).
  Given `console deploy` finds no open reservation whose `what` is
  `CONSOLE_WHAT`, when it reserves, then `reserveSpend` gets the same `what`,
  `expected_monthly_usd`, `why` and `by` as before, plus `scale: { kind:
  "lambda-concurrency", id: CONSOLE_FUNCTION, up: { expected_monthly_usd: <the
  reservation's figure>, setting: { reserved_concurrency: null } }, down: {
  expected_monthly_usd: CONSOLE_DOWN_MONTHLY_USD + <the domain's
  DOMAIN_MONTHLY_USD when a domain is deployed, else 0>, setting: {
  reserved_concurrency: 0 } } }`. The hosted zone keeps costing while the
  function is at 0, so a domain's line is in `down` as well as `up`; spec 129
  withdraws the domain, and with it this term. The ledger then shows the
  reservation with `scale.state: "up"`. A test asserts that the
  `FunctionName` of `ApiFunction` in `console/infra/stack.yaml` equals
  `CONSOLE_FUNCTION`, so the descriptor names the function the stack makes.
  Given the reservation is refused (AWS off, cap 0, over the cap), then
  nothing changes from spec 051 AC-7: nothing is deployed and the command
  exits non-zero with the reason.
- AC-2. **A `null` concurrency is "no reserved concurrency".** In spec 068
  AC-6's shape, the `lambda-concurrency` setting is `{ reserved_concurrency:
  <integer ≥ 0> | null }`. `settingProblem` in
  `tools/scheduler/src/aws/scale.ts` accepts `null`, and
  `schemas/scheduler/aws-ledger.json` allows it. Given `aws_scale` moves a
  reservation to a state whose setting is `{ reserved_concurrency: null }`,
  then `applyScale` runs `lambda delete-function-concurrency --function-name
  <id>` through `src/aws/cli.ts` instead of `put-function-concurrency`. Every
  other rule of spec 068 AC-6 and AC-7 is unchanged: the ledger rewrite, the
  event, the undo, the refusal to scale up over the cap, and a failed call
  leaving the ledger as it was. A setting of `{}`, a negative or
  non-integer number, or a string still fails the reservation with `{ ok:
  false, reason }`.
- AC-3. **A reservation without a descriptor is replaced on the next
  deploy.** Given `console deploy` finds an open `CONSOLE_WHAT` reservation
  with no `scale` (such as the one in the ledger since 2026-12-05), then,
  before any `aws` call of the deploy, it reserves anew as AC-1 says. If that
  succeeds, it releases the old reservation with `releaseSpend` and carries
  on as spec 051 AC-7 says. The new reservation is made first, so that at no
  point is the console unreserved. While both are open, the ledger counts
  both, and `reserveSpend` refuses the new one if that puts the forecast over
  the cap. Given that reservation is refused, then the old reservation is
  kept, nothing is deployed, and the command exits non-zero with `cannot add
  the scale descriptor: <reason>`. The refusal is recorded and notified as
  spec 022 AC-6 and AC-7 record any refusal. For spec 129 AC-2, the
  replacement stands for a reservation that existed before the invocation:
  a failed deploy keeps it. Given the open reservation already has a
  `scale`, then it is kept as it is and no reservation is made (spec 051
  AC-7: "a second deploy keeps the reservation").
- AC-4. **A deploy while scaled down leaves the scaling alone.** Given the
  console's open reservation has `scale.state: "down"`, when `console
  deploy` runs, then the deploy proceeds and changes neither the function's
  concurrency nor the ledger. CloudFormation does not manage the function's
  reserved concurrency, and `update-function-code` works on a function at 0.
  Before the URL, the deploy prints one line: `the console's API is scaled
  down by infra health (reserved concurrency 0); it answers nothing until
  scaled up: panelator-scheduler action undo <the aws_scale action's id>`.
  The id is that of the latest `applied` `aws_scale` action in the action log
  for this reservation with `direction: "down"`. When none is found, the line
  ends at `scaled up`.
- AC-5. **Destroy releases what the deploy reserved.** `console destroy`
  releases every open `CONSOLE_WHAT` reservation, with or without a
  descriptor and in either state, after the stack is deleted, as spec 051
  AC-7 says. Nothing scales the function up before the stack is deleted.

## 4. Marks

Spec 039 requires these marks, each prepended in this spec's PR to the
smallest unit it applies to, with the earlier text following unchanged:

- Spec 051 AC-7, after `AC-7.` and before spec 129's mark: `Amended by
  [140-console-reservation-scales-down](../140-console-reservation-scales-down/spec.md)
  AC-1: the reservation carries a lambda-concurrency scale descriptor for
  the API function (up no reserved concurrency, down 0), and a reservation
  without one is replaced on the next deploy.`
- Spec 068 AC-6, after `AC-6.`: `Amended by
  [140-console-reservation-scales-down](../140-console-reservation-scales-down/spec.md)
  AC-2: a lambda-concurrency setting's reserved_concurrency may also be null,
  meaning no reserved concurrency.`
- Spec 068 AC-7, after `AC-7.`: `Amended by
  [140-console-reservation-scales-down](../140-console-reservation-scales-down/spec.md)
  AC-2: a reserved_concurrency of null is applied with lambda
  delete-function-concurrency.`

## 5. Interfaces and files

- `tools/scheduler/src/console/deploy.ts`: `CONSOLE_FUNCTION`,
  `CONSOLE_DOWN_MONTHLY_USD`, the descriptor (AC-1), the replacement (AC-3),
  the scaled-down line (AC-4) and the release of every open console
  reservation (AC-5). `held` returns the open `CONSOLE_WHAT` reservation
  (the newest when two are open), not only its id.
- `tools/scheduler/src/aws/scale.ts`: `ScaleSetting`'s
  `reserved_concurrency: number | null`, `settingProblem` and `applyScale`
  (AC-2).
- `schemas/scheduler/aws-ledger.json`: `reserved_concurrency` allows `null`
  (AC-2).
- `tools/scheduler/test/console.test.ts`: a first deploy writing the
  descriptor; the stack's `FunctionName` equal to `CONSOLE_FUNCTION`; a
  deploy over a reservation without a descriptor replacing it, and keeping
  it when the new reservation is refused; a second deploy keeping a
  reservation with a descriptor; a deploy while `down` printing the line,
  with no `put-function-concurrency` or `delete-function-concurrency` call;
  destroy releasing the open console reservations.
- `tools/scheduler/test/aws.test.ts`: `null` accepted and other shapes
  refused (AC-2); a scale up to `null` making one
  `delete-function-concurrency` call and the ledger `up`.
- `tools/README.md`: the console paragraph says the reservation carries the
  function's descriptor and that infra health can scale the console down.

No file outside `tools/scheduler/`, `tools/README.md` and `schemas/scheduler/`
is changed by the implementation. `tools/scheduler/` is a sensitive path, so
the security review runs on the PR as spec 006 AC-9 says. No `aws` process is
spawned outside `tools/scheduler/src/aws/` (spec 022 AC-6's test), and the
only new `aws` call is `delete-function-concurrency`, in `src/aws/scale.ts`.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the tests of section 5. The recorded runs of spec 068 AC-10 (its
  fixture reservation A with an integer `up`) still pass unchanged.
- No cloud step is needed. The next real `console deploy` replaces the
  open reservation (AC-3), and `panelator-scheduler aws` then lists it with
  `scale.kind` `lambda-concurrency` and `scale.state` `up` (spec 068 AC-6).
  The implement stage does not run that deploy: when it is run is spec 129's
  business.

## 7. Open decisions

None.
