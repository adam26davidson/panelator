# 0020. `aws_scale`'s CloudFront actions are scoped to the delivery account's distributions, not by name, tag or id

Status: accepted
Date: 2026-12-06
Decided by: the spec stage of issue #293 (a "Possible design flaw" settled by
the stage's own investigation, process-spec 4.2 step 3; one clearly right
answer, recorded with its reasoning). Carried by
[specs/143-aws-scale-cloudfront-scope/spec.md](../../specs/143-aws-scale-cloudfront-scope/spec.md).

## Context

Spec 068 AC-9 lists the six actions `aws_scale` calls
(`lambda:PutFunctionConcurrency`, `lambda:DeleteFunctionConcurrency`,
`cloudfront:GetDistributionConfig`, `cloudfront:UpdateDistribution`,
`dynamodb:DescribeTable`, `dynamodb:UpdateTable`) "on resources whose names
start `panelator-`". A Lambda function's ARN (`...:function:<name>`) and a
DynamoDB table's (`...:table/<name>`) carry the name, so `panelator-*`
scopes them. A CloudFront distribution's ARN is
`arn:aws:cloudfront::<account>:distribution/<id>`, with an id AWS assigns,
so no name pattern can scope the two CloudFront actions (issue #293).

What `main` already has (read at 0d088e0):

- Spec 068 AC-9's *(agent's call, 2026-11-22)* paragraph, added after the
  issue's filer read the spec at fa92919, already says the CloudFront
  statement is "on the delivery account's distributions, because a
  distribution's ARN carries an id and no name". It quotes the maintainer's
  reply that `PanelatorDelivery` carries the six actions "on panelator-*
  Lambda/DynamoDB and the account's CloudFront distributions" (maintainer
  answer, question #7071686442).
- `tools/README.md`'s policy JSON has the resource
  `arn:aws:cloudfront::*:distribution/*` and a note saying why; its lead
  sentence still says the six actions are "on resources whose names start
  `panelator-`".
- The delivery account (849692148420) is a member account of the
  maintainer's organization used for the delivery system only (spec 022).
- The same permission set carries `console/infra/pipeline-policy.json`
  (the `aws-sso` entry's `access` in `agents/credentials.yaml`, spec 129),
  whose `ConsoleCdn` statement allows `cloudfront:*` on `*` so the console
  deploy can create, update and delete its distribution.

## Decision

The two CloudFront actions of `aws_scale` stay scoped to the delivery
account's distributions (`arn:aws:cloudfront::*:distribution/*` in an
inline policy of a permission set assigned to that account only). Lambda
and DynamoDB keep the `panelator-*` name prefix. Spec 068 AC-9's words are
corrected to say this per service, and `tools/README.md`'s lead sentence
with them; the policy JSON and the permission set the maintainer
provisioned do not change.

## Options considered

- **The account's distributions (chosen).** Costs nothing: it is what the
  maintainer provisioned and verified, and what `main` documents. Its reach
  is no wider than the session already has: `ConsoleCdn` allows
  `cloudfront:*` on every distribution of the account, so a narrower
  `aws_scale` statement would take nothing away from the session that holds
  it. The account hosts the delivery system's resources only, so "the
  account's distributions" are panelator's.
- **A tag condition** (`aws:ResourceTag/<key>` on a tag the console deploy
  sets). Needs a tag on `console/infra/stack.yaml`'s distribution, and the
  maintainer to rewrite the permission set (a credential and access action,
  design section 3 kind 3, so a capability question). It narrows nothing in
  practice while `ConsoleCdn` grants `cloudfront:*` on `*` to the same
  session, and narrowing `ConsoleCdn` too would break the deploy's
  `CreateDistribution`, which has no existing resource to tag-match.
- **The distribution id from the reservation's scale descriptor** (spec 068
  AC-6's `id`). The id exists only after the console deploy runs, and
  changes whenever the stack is destroyed and created again, so every
  launch would need the maintainer to edit the permission set: a capability
  question per launch, for the same zero narrowing.

## Consequences

- Spec 143 marks spec 068 AC-9 as amended and has its build change the
  sentence in `tools/README.md` and add a test holding the policy JSON's
  three resources.
- Should the delivery account ever host distributions that are not
  panelator's, or `ConsoleCdn` be narrowed, this decision is revisited: a
  tag condition is then the first option to weigh.
