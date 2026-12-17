# 283. Remove the two unused AWS scaling permissions

Status: written 2026-12-17 for issue #605. Amends built spec
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1 (the catalogue's action count) and AC-9 (the required scaling actions
and the one-time narrowing request), and built spec
[143-aws-scale-cloudfront-scope](../143-aws-scale-cloudfront-scope/spec.md)
AC-1 (action counts, not resource scopes), AC-2 (the README policy and its
introduction) and AC-3 (the policy test). Their building issues #130 and #293
are closed. This changes acceptance criteria and requires a permission-set
change, so it is not a correction-track issue.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 (credentials and access require the maintainer), 6.2 (reviewed
repository changes) and 8 (least-privilege credentials);
[ADR 0020](../../docs/decisions/0020-aws-scale-cloudfront-scope.md)
(the existing service-specific resource scopes).

## 1. Goal

Make the declared and provisioned scale-and-monitoring grant match the calls
it supports. `applyScale` in tools/scheduler/src/aws/scale.ts calls only
`lambda put-function-concurrency`, `cloudfront get-distribution-config`,
`cloudfront update-distribution` and `dynamodb update-table`. Every valid
Lambda setting specifies an integer reserved concurrency, including zero;
neither direction removes the reservation. DynamoDB scaling directly updates
the table without describing it. Neither `lambda:DeleteFunctionConcurrency`
nor `dynamodb:DescribeTable` is needed for these operations.

Remove those two explicit actions from the catalogue and documented scaling
policy, update both assertions that pin them, and obtain the maintainer's
permission-set change through a credential request. Do not equate an edited
catalogue or a passing identity check with a narrowed live policy.

The `aws-sso` credential also carries spec 129's console-deployment policy.
The six retained scale-and-monitoring actions are not the complete permission
set: the console policy remains alongside them. Its `lambda:*` and
`dynamodb:*` statements can still authorize these two operations on the
console's own resources. This issue removes the unnecessary explicit grants
for scaling, not those separate deployment grants.

## 2. Out of scope

- Changing `aws_scale`, its descriptors, scale/undo behaviour, ledger,
  forecast, cap, or infra-health instructions.
- Changing the resource scopes settled by spec 143 and ADR 0020: Lambda
  functions and DynamoDB tables named `panelator-*`, and the delivery
  account's CloudFront distributions.
- Narrowing or otherwise changing console/infra/pipeline-policy.json or its
  catalogue reference, or removing any permission needed for console deploy,
  check or destroy.
- Adding IAM inspection/simulation permissions, generating a policy-management
  tool, or changing the credential-check agent or scheduler request handling.
- Rewriting the historical maintainer reply in spec 068 AC-9 (question
  #7071686442). It records what was provisioned then, not evidence that the
  permission set has already been narrowed now.

## 3. Acceptance criteria

- AC-1. **The catalogue asks only for used scaling actions.** Given the
  `aws-sso` entry and the existing scale operations, when this implementation
  merges, then its individually listed IAM actions are exactly these six,
  in this order:

  1. `sts:GetCallerIdentity`
  2. `ce:GetCostAndUsage`
  3. `lambda:PutFunctionConcurrency`
  4. `cloudfront:GetDistributionConfig`
  5. `cloudfront:UpdateDistribution`
  6. `dynamodb:UpdateTable`

  The next access item remains the existing reference to the statements of
  console/infra/pipeline-policy.json, word for word. No other catalogue field
  or credential changes. Spec 068 AC-9 now requires four scaling actions,
  six with spec 022's identity and cost actions, instead of six and eight.
  Spec 143 AC-1's resource rules apply to the single remaining Lambda
  action, the single remaining DynamoDB action and the two CloudFront
  actions; none of those resources changes. The implementation must obtain
  the one-time narrowing in AC-4 even if existing calls succeed: the old
  AC-9 rule to ask again only on a live refusal does not waive this request.
  Its historical reply stays intact; it does not authorize an agent to edit
  the live permission set.

- AC-2. **The README documents the same four-action scaling policy.** Given
  the AWS scaling policy block in tools/README.md, when the implementation
  updates it, then the introduction starts with `The four policy actions`
  instead of `The six policy actions`, replacing only `six` with `four`
  in that sentence. The block's single
  statement has exactly the four scaling actions of AC-1, in their existing
  relative order, with the two unused entries removed. Its version, effect
  and three resource strings remain unchanged. The rest of the introduction
  and the CloudFront note after the block remain unchanged. This replaces
  spec 143 AC-2's six-action wording and its requirement to keep that block
  unchanged; it does not change the service-specific scope.

- AC-3. **Both pinned lists reject a regression.** Given the catalogue test
  and the spec 143 AC-3 README-policy test in
  tools/scheduler/test/credentials.test.ts, when they run, then the first
  asserts the exact six-action list plus the unchanged console-policy
  reference of AC-1, and the second locates the `The four policy actions`
  introduction and asserts exactly the four scaling actions of AC-2. It
  continues parsing the JSON and asserting one statement, the same three
  resource strings, and the wording about the delivery account's CloudFront
  distributions. Reintroducing either removed action in either file makes
  the corresponding test fail, as does losing a retained action or the
  console-policy reference. Existing scaling tests continue to pass without
  changing the source calls or granting either action to their fake AWS.

- AC-4. **The live grant is narrowed by the maintainer, not inferred.** Given
  the repository changes pass their tests, when the implement stage reaches
  live verification, then it raises one capability question with a
  `credential` request (`type: credential`, `name: aws-sso`, `provider: aws`).
  The request's `access` array is exactly the six action strings of AC-1;
  its question explicitly says this is the scale-and-monitoring portion,
  not a replacement for the console-deployment policy. Its ordered `setup`
  array tells the maintainer to:

  - Open IAM Identity Center's `PanelatorDelivery` permission set for the
    delivery account `849692148420` and inspect its inline policy.
  - Remove `lambda:DeleteFunctionConcurrency` and `dynamodb:DescribeTable`
    from the explicit scaling grant corresponding to the README policy.
    Keep the four remaining scaling actions, spec 022's identity/cost
    actions, and all their existing resource scopes; keep every separate
    console-deployment statement unchanged. If a redundant explicit copy
    of the same scaling grant exists, remove these two entries there too,
    without editing the console statements.
  - Save and provision the updated permission set to that account, then
    refresh the `panelator-delivery` SSO session if necessary.
  - Run `panelator-scheduler cred check aws-sso` and
    `panelator-scheduler aws-check`, and reply confirming that the two
    explicit scaling grants were removed, the retained and console grants
    are unchanged, and provisioning and the checks succeeded; report any
    error instead of confirming success.

  The stage builds and tests offline before asking and pauses through the
  normal question mechanism until answered. Completion requires that
  confirmation (or equivalent non-secret evidence of the resulting scaling
  statement and provisioning) and successful existing credential/AWS checks.
  A generic `check ok` for `sts` alone is not evidence that these grants were
  removed. The stage must not claim global denial of the removed actions:
  the unchanged console wildcard grants can still allow them on console
  resources. It requests no new credential value or policy-inspection
  permission, makes no destructive permission probe and changes no live
  resource merely to verify this issue. If the maintainer reports a
  conflicting dependency, the stage reports that blocker rather than
  silently deleting a used permission or declaring narrowing complete.

## 4. Interfaces and files

Implementation changes:

- `agents/credentials.yaml`: remove only the two explicit `aws-sso` access
  entries (AC-1). This is a sensitive path.
- `tools/README.md`: change the scaling introduction's count and remove
  the two JSON action entries (AC-2).
- `tools/scheduler/test/credentials.test.ts`: update the catalogue access
  assertion and the README parser anchor/action assertion, preserving the
  existing resource assertions (AC-3). This is a sensitive path.

Spec-PR changes only: this spec, the parent's Children entry, and amendment
marks on specs/068-beyond-github-aws-and-events/spec.md AC-1 and AC-9 and
specs/143-aws-scale-cloudfront-scope/spec.md AC-1, AC-2 and AC-3. The earlier
text, including the maintainer reply, is preserved. No source, schema,
fixture or request-pipeline change is required. The permission-set change
is a maintainer operation through AC-4, not a repository file.

Repository-wide searches for specs 068/143 in tests, the changed filenames,
and the action names and README heading found the two affected assertions
in the single test file listed above. Other catalogue users assert checks,
expiry, or other credentials; existing AWS scale and fake-CLI tests assert
the retained calls, not these unused grants, and need no change.

## 5. Verification

- Run the credentials test file, including the catalogue assertion and
  README-policy test, and the existing AWS test file with its scaling
  cases. Use the repository's affected/docs-only test selection rules for
  the final verification run; do not weaken the full CI check.
- Confirm the catalogue has the six named actions plus the unchanged
  console-policy reference, and the README JSON has the four scaling
  actions and unchanged resources. Temporarily restore each removed action
  in each file separately and observe the appropriate assertion fail;
  restore the intended edits before committing.
- Search production scheduler and agent sources for the corresponding CLI
  operations; neither `delete-function-concurrency` nor `describe-table`
  should acquire a caller as part of this work. Review the diff for no
  changes to scale operations, the console policy, or resource scopes.
- Complete AC-4 using the normal credential-request conversation and retain
  its confirmation/check evidence. Do not inspect secrets or perform live
  scaling, deletion, or table changes to manufacture evidence.

## 6. Open decisions

None.
