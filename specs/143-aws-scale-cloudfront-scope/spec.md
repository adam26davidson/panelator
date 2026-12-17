# 143. `aws_scale`'s CloudFront actions are scoped to the delivery account's distributions, and spec 068 AC-9 and `tools/README.md` say so per service

Status: written 2026-12-06 by the spec stage for issue #293 ("Possible
design flaw": spec 068 AC-9 scopes the CloudFront actions by a name prefix
that a distribution's ARN cannot carry). The stage's own investigation
settled it; the decision is
[ADR 0020](../../docs/decisions/0020-aws-scale-cloudfront-scope.md). A spec
derived from its parent design needs no maintainer approval of its own
(delivery-system design section 11). It marks one unit of
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md):
AC-9, whose "on resources whose names start `panelator-`" AC-1 here
amends. Spec 068 is built (issue #130 closed), so the mark is the plain one.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0020](../../docs/decisions/0020-aws-scale-cloudfront-scope.md);
spec 068 AC-6 (the scale descriptor), AC-7 (`aws_scale`'s calls) and AC-9
(the policy, and the maintainer's answer to question #7071686442 recording
what `PanelatorDelivery` carries); spec 022 section 8 (the delivery account
and its permission set); spec 129 (the console deploy's
`console/infra/pipeline-policy.json` on the same permission set).

## 1. Goal

Spec 068 AC-9 says `aws_scale`'s six policy actions are granted "on
resources whose names start `panelator-`". That works for a Lambda function
or a DynamoDB table, whose ARNs carry the name, and cannot work for a
CloudFront distribution, whose ARN is
`arn:aws:cloudfront::<account>:distribution/<id>`. The issue asked for the
CloudFront actions to be scoped another way.

`main` already scopes them: AC-9's *(agent's call, 2026-11-22)* paragraph,
the policy JSON in `tools/README.md` and the permission set the maintainer
provisioned (maintainer answer, question #7071686442) all put the
CloudFront statement on the delivery account's distributions. ADR 0020
keeps that scope and rejects the issue's two alternatives (a tag condition,
the descriptor's distribution id): both need the maintainer to rewrite the
permission set, the id on every launch, and neither narrows anything while
the same session holds `ConsoleCdn`'s `cloudfront:*` on `*`.

What is left is wording. AC-9's own sentence, and the sentence in
`tools/README.md` above the policy JSON, still say the six actions are on
resources named `panelator-*`. After this spec, AC-9 carries a mark saying
how each service is scoped, the README sentence says the same, and a test
holds the policy JSON's three resources so a later edit cannot make the
README and the criterion disagree again.

## 2. Out of scope

- **The permission set.** `PanelatorDelivery` is as the maintainer
  provisioned it; nothing asks them to change it, and no capability
  question or `credential` request is raised.
- **The policy JSON.** Its actions and its three resources stay as they are
  on `main`; only the sentence above it changes.
- **`console/infra/pipeline-policy.json` and its `ConsoleCdn` statement.**
  Unchanged (spec 129's).
- **`console/infra/stack.yaml`.** No tag is added to the distribution.
- **`agents/credentials.yaml`.** The `aws-sso` entry's `access` lists
  actions, not resources; it does not change.
- **`aws_scale` itself** (`src/actions/aws-scale.ts`, `src/aws/scale.ts`),
  the scale descriptor and infra health: unchanged.
- **The rest of spec 068 AC-9**, including the maintainer's answer it
  quotes, keeps its text.

## 3. Acceptance criteria

- AC-1. Amended by [283-aws-sso-unused-scale-actions](../283-aws-sso-unused-scale-actions/spec.md) AC-1: the same resources scope the single remaining Lambda action, the single remaining DynamoDB action and the two CloudFront actions. **How each service is scoped.** Given spec 068 AC-9 and ADR 0020,
  when a stage reads which resources `aws_scale`'s six actions are granted
  on, then the reading is: the two Lambda actions on functions named
  `panelator-*` (`arn:aws:lambda:*:*:function:panelator-*`); the two
  DynamoDB actions on tables named `panelator-*`
  (`arn:aws:dynamodb:*:*:table/panelator-*`); the two CloudFront actions on
  the delivery account's distributions
  (`arn:aws:cloudfront::*:distribution/*`, in a permission set assigned to
  that account only), since a distribution's ARN carries an AWS-assigned id
  and no name. Spec 068 AC-9 carries the mark `Amended by
  [143-aws-scale-cloudfront-scope](../143-aws-scale-cloudfront-scope/spec.md)
  AC-1: the Lambda and DynamoDB actions are scoped to names starting
  `panelator-`, the CloudFront actions to the delivery account's
  distributions.` A later stage neither tightens the CloudFront statement
  to a tag or a distribution id nor reports its scope as a finding, unless
  the account hosts a distribution that is not panelator's or `ConsoleCdn`
  is narrowed (ADR 0020, consequences).
- AC-2. Amended by [283-aws-sso-unused-scale-actions](../283-aws-sso-unused-scale-actions/spec.md) AC-2: the introduction says four actions and the JSON drops the two unused actions while preserving its resources. **The README says it per service.** Given `tools/README.md` on
  `main`, when the implementing PR merges, then the sentence above the
  policy JSON reads, word for word:

  ```
  The six policy actions `aws_scale` needs, beside spec 022's `sts:GetCallerIdentity` and `ce:GetCostAndUsage`, are added
  to the `PanelatorDelivery` permission set's inline policy: the Lambda and DynamoDB actions on functions and tables whose
  names start `panelator-`, the CloudFront actions on the delivery account's distributions (ADR 0020); nothing under
  `budgets:`, `organizations:` or `iam:` is asked for:
  ```

  (line breaks as the file wraps at 120 columns; the words are what is
  pinned). The policy JSON block and the parenthetical note after it keep
  their text, and nothing else in the file changes.
- AC-3. Amended by [283-aws-sso-unused-scale-actions](../283-aws-sso-unused-scale-actions/spec.md) AC-3: the test locates the four-action introduction and asserts the reduced action list while preserving its resource and scope-wording assertions. **A test holds the policy.** Given
  `tools/scheduler/test/credentials.test.ts`, when `pnpm test` runs, then a
  test reads `tools/README.md`, takes the first fenced `json` block after
  the line starting "The six policy actions `aws_scale` needs", parses it,
  and asserts that its one statement's `Action` is the six actions of spec
  068 AC-9 in that order and its `Resource` is exactly
  `["arn:aws:lambda:*:*:function:panelator-*",
  "arn:aws:cloudfront::*:distribution/*",
  "arn:aws:dynamodb:*:*:table/panelator-*"]`, and that the text between
  that line and the block contains "the CloudFront actions on the delivery
  account's distributions". Given a README whose block has a resource
  added, removed or changed, or whose sentence lost those words, then the
  test fails.

## 4. Interfaces and files

- `specs/068-beyond-github-aws-and-events/spec.md`: the AC-9 mark of AC-1
  (this spec PR).
- `docs/decisions/0020-aws-scale-cloudfront-scope.md`: the decision (this
  spec PR).
- `tools/README.md`: the sentence of AC-2 (implementing PR).
- `tools/scheduler/test/credentials.test.ts`: the test of AC-3
  (implementing PR). It reads the file with `readFileSync`, resolving the
  repo root from the test file's own path (`fileURLToPath(import.meta.url)`,
  which the file already imports), so the test passes from any working
  directory.

No code under `tools/scheduler/src/` changes, and no sensitive path is
touched.

## 5. Verification

- `pnpm test` from the repo root passes, with the AC-3 test among those run.
- By hand, once, before the PR: change one resource in the README's block
  (for example `function:panelator-*` to `function:*`) and see the AC-3
  test fail, then restore it.
- `git diff main -- tools/README.md` shows only the sentence of AC-2
  changed.

## 6. Open decisions

None.
