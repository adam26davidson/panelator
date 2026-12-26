# 129. Deploy the maintainer console, and close what its build left open

Status: written 2026-12-05 from the delivery-system design for issue #463;
specs derived from that design need no maintainer approval (design section 11).
Amends [051-console](../051-console/spec.md) AC-2, AC-6, AC-7 and sections 2,
5, 6 and 9, each marked in this spec's PR as section 4 records (spec 039).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (what agents cannot do: credentials and access, funds; a capability
question carries the exact access and the steps), section 8 ("AWS for the
delivery system": the cap, enforced in code) and section 9 ("The console":
hosted in the delivery account, sign-in only for the maintainer's GitHub
login, nothing connects in to the laptop);
[charter](../../docs/charter.md) (a secure, hosted, mobile-friendly
interface); [ADR 0005](../../docs/decisions/0005-console-static-site-small-api.md)
(static site, small API); [051-console](../051-console/spec.md) (the console
this spec deploys: AC-1 the `console` block, AC-3 the pushes, AC-5 sign-in,
AC-7 the stack and `console deploy`, sections 5, 6 and 9);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-6
(`reserveSpend`, and that no `aws` process is spawned outside
`tools/scheduler/src/aws/`) and section 8 (the `PanelatorDelivery` permission
set and the pattern for setup only the maintainer can do);
[030-beyond-github](../030-beyond-github/spec.md) AC-2 (the credential
catalogue) and AC-6 (a capability question for a credential or funds carries
a `request` object, and a request under a new name has its catalogue entry
added by the implementing PR);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-9 (a permission added to the `PanelatorDelivery` set is asked for as a
`credential` request named `aws-sso`).

## 1. Goal

Spec 051 was built and merged (PR #457) against fakes only. Nothing is
deployed, `agents/scheduler.yaml` has no `console` block, and the maintainer
was never asked for the permissions or the GitHub OAuth app, because spec 051
let the implementation choose between asking (its section 9) and writing "built
and untested in the cloud" in the PR (its sections 2 and 6). So the charter's
interface does not exist yet for its one user.

This spec gets the console online at its CloudFront URL and makes the deploy
something an agent can carry through:

- one rule for what stops the deploy: whatever only the maintainer can lift
  is asked as a capability question, in two sittings (the pipeline's
  permissions, then the OAuth app once the URL exists), and the PR is opened
  only when the console is deployed and checked;
- the permission list the maintainer is asked for is one file, checked
  against the stack by a test, because spec 051 section 9 step 2's list was
  written before the stack existed and is wrong for it (API Gateway and
  CloudFront ARNs carry generated ids, not names; the log group is
  `/aws/lambda/panelator-console-api`);
- `console deploy` cleans up after a failed first create and says which
  resource failed and why, since the first real deploy is where a missing
  permission will show;
- `console check` verifies a deployed console from the laptop without the
  API key ever appearing on a command line;
- the domain path leaves the stack: it cannot work as spec 051 AC-7
  describes it (section 4 below), and the first deploy does not need it.

What the issue lists and `main` already has, checked at 802ca4b:

- **AC-3's pushes outside the tick are built.** `watchConsoleSources`
  (`tools/scheduler/src/console/watch.ts`) watches the questions log, the
  claims directory, the action log and the parameter history and calls
  `ConsolePusher.notify()`; `tools/scheduler/bin/scheduler.ts` wires it at
  service start, and `tools/scheduler/test/console.test.ts` covers both. This
  spec builds nothing there; section 5 records the file.
- **`console/api/` is one `handlers.ts`**, and the snapshot carries `repo`
  and `GET /state` a `login`. The code stays as it is; spec 051's text is
  marked (section 4).

## 2. Out of scope

- A custom domain. It is withdrawn here and is a later spec's when the
  maintainer asks for one (section 4, "The domain").
- The scale descriptors of spec 068 for the console's reservation (#291), the
  snapshot's size (#481), the console's screens and design kit (#489, #479)
  and how the console's tests reach `pnpm test` (#461).
- The screens, the API's routes, the snapshot and the change kinds of spec
  051: nothing in `console/src/` or `console/api/` changes.
- Any sign-in, session or change made by an agent in the maintainer's name.
  The implement stage never signs in, never reads or writes a session or a
  change in the table, and never reads the client secret.
- Raising or changing `aws_cap_usd`. It is 5 and locked by the maintainer
  (2026-11-20) with nothing reserved, which covers the console's 2 USD a
  month.
- The sensitive-path list, the security review criteria, and what routes a
  sensitive diff to the security review.

## 3. Acceptance criteria

"Given" states use the fake `aws` command and the in-memory worlds of
`tools/scheduler/test/console.test.ts`, as spec 051 does. AC-5 to AC-8 are
steps the implement stage takes against the real delivery account; they have
no test and are shown by the dev-log of AC-8.

**The deploy's code**

- AC-1. **The permissions the pipeline needs are one file.**
  `console/infra/pipeline-policy.json` is the IAM policy document of section
  8 step 1: the statements the `PanelatorDelivery` permission set needs, on
  top of what it has, to deploy, check and destroy the console. A test in
  `tools/scheduler/test/console.test.ts` (replacing "stays inside the IAM
  actions of spec 051 section 9 step 2") asserts:
  - every resource type in `console/infra/stack.yaml` belongs to a service
    (`AWS::S3::*` to `s3`, `AWS::CloudFront::*` to `cloudfront`,
    `AWS::DynamoDB::*` to `dynamodb`, `AWS::IAM::*` to `iam`,
    `AWS::Lambda::*` to `lambda`, `AWS::ApiGatewayV2::*` to `apigateway`)
    that an `Allow` statement of the file names, and a type outside that
    table fails the test until the table and the file cover it;
  - every `aws` call `deploy.ts` makes (`cloudformation`, `s3`, `lambda`,
    `cloudfront`, `ssm`) has a statement for its service;
  - no statement's action is `*` or `iam:*`; every `iam:` action is on
    `role/panelator-console*` only, and `iam:PassRole` carries the condition
    `iam:PassedToService` `lambda.amazonaws.com`; no statement allows
    `ssm:GetParameter` or `ssm:GetParameters` (the pipeline never reads the
    client secret);
  - the account id and region in the file's ARNs equal `aws.account_id` and
    `aws.region` of `agents/scheduler.yaml`.

  `tools/README.md` names the file as the list the maintainer grants.
- AC-2. Amended by [140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md) AC-1: removing `DOMAIN_MONTHLY_USD` also removes its addition to the console's distribution part's figures. **No domain in the stack.** `console/infra/stack.yaml` has no
  `DomainName` or `HostedZoneId` parameter, no `HostedZone`, `Certificate`
  or `DnsRecord` resource and no `AWS::Route53::*` or
  `AWS::CertificateManager::*` type; the distribution uses the CloudFront
  default certificate and `ConsoleUrl` is the distribution's address.
  `deployConsole` takes no `domain` or `hostedZoneId` and
  `DOMAIN_MONTHLY_USD` is removed. Given `panelator-scheduler console deploy`
  is run with `--domain` or `--hosted-zone`, then it exits non-zero before
  any `aws` call and before reserving, saying that a custom domain is not
  supported and naming this spec. `tools/README.md` loses its two domain
  sentences.
- AC-3. Amended by [322-console-deploy-releases-before-launch](../322-console-deploy-releases-before-launch/spec.md) AC-1: an error before `cloudformation deploy` starts also releases the parts this invocation reserved. Amended by [320-console-deploy-client-id-precedence](../320-console-deploy-client-id-precedence/spec.md) AC-1: an explicit `--client-id` takes precedence over the console block's `github_client_id`. Amended by [140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md) AC-4: the reservation a failed first create releases is the console's parts this invocation reserved. **A failed deploy says why and leaves nothing behind.**
  - Given `aws cloudformation deploy` fails, then `console deploy` reads the
    stack's events (`describe-stack-events`) and prints, for each event of
    this attempt whose status ends `_FAILED`, the resource type, the logical
    id and the status reason (the line that names a denied action), other
    than the "Resource creation cancelled" lines that only follow the first
    failure; it exits non-zero. Given the events cannot be read, it prints
    the deploy's own error.
  - Given that failure leaves no stack or a stack in `ROLLBACK_COMPLETE`
    (the first create failed), and this invocation made the reservation,
    then the reservation is released before the exit. A reservation that
    existed before the invocation, or a stack in any other state, keeps it.
  - Given `console deploy` finds the stack in `ROLLBACK_COMPLETE`, then it
    deletes that stack and waits for the deletion before it deploys, since
    `aws cloudformation deploy` cannot update a stack in that state.
  - Given a client id is passed (`--client-id` or the block's
    `github_client_id`) and `aws ssm describe-parameters` finds no parameter
    named `/panelator/console/github_client_secret`, then the deploy exits
    non-zero before reserving or changing anything, saying the client secret
    is not stored and giving the command of section 8 step 2. The value is
    never read.
- AC-4. **`console check`.** `panelator-scheduler console check [--url
  <url>] [--client-id <id>]` (each defaulting to the `console` block's
  value; without a URL from either it exits non-zero saying so) reads the
  API key from `credentials_path` and makes these requests, printing one
  line per check with `ok` or `failed` and the status it got, and exits
  non-zero when any failed:
  1. `GET <url>/` answers 200 with HTML;
  2. `GET <url>/state` with no cookie and no key is refused with the status
     spec 051 AC-5 gives a request without a session, and returns no
     snapshot;
  3. `PUT <url>/state` with the key and the snapshot of `buildConsoleState`
     answers 2xx;
  4. `GET <url>/changes?after=<the cursor of console/changes.jsonl, or
     0>&wait=1` with the key answers 200 with a list, and applies none of it;
  5. `GET <url>/auth/login`: given a client id, a 302 to
     `https://github.com/login/oauth/authorize` whose `client_id` equals it;
     given none, the 503 of an unconfigured sign-in, reported as `ok (sign-in
     not configured yet)`.

  The key appears in no output line and no argument; a test asserts it over
  a run with a fake `fetch`, with one test per failing check. The requests
  go through an injected `fetch`, as `ConsolePusher`'s do.

**The deploy itself**

- AC-5. **One rule for what stops the deploy.** The implement stage builds
  AC-1 to AC-4, gets `pnpm test` passing, and then deploys from its worktree
  in the order of AC-6. Given a step cannot proceed for a reason only the
  maintainer can lift, then the stage commits its work and returns a
  `capability` question carrying a `request` (spec 030 AC-6) for everything
  still missing that the maintainer can do at that point, with the steps of
  section 8 copied in and the real values filled in; resumed with the
  answer, it continues from the step that stopped. A reply naming a step
  that failed is worked on (a fix, or a follow-up question), not taken as
  done. There is no "built and untested in the cloud" outcome: the PR is
  opened when AC-6 has run to its end, with one exception, a maintainer's
  reply declining the deploy, after which the stage runs `console destroy`
  if a stack exists, leaves the `console` block out, and opens the PR with
  the code of AC-1 to AC-4 and the reply quoted. A failure that is the
  stage's own to fix (a template error, a bug in the command, a statement
  the policy file lacks) is fixed in the same PR and never put to the
  maintainer as a choice.
- AC-6. **The order.**
  1. `panelator-scheduler aws-check`. Given it fails on the SSO session,
     then the question's request is `credential`, `name: aws-sso`, `provider:
     aws`, with the login step of spec 022 section 8 as `setup`.
  2. `panelator-scheduler console deploy` with no client id. Given the
     reservation is refused, then the request is `funds` with the shortfall
     as `amount_usd`, the console as `purpose` and the charter's interface
     clause as `charter_goal`. Given AC-3 prints a denied action, then the
     request is `credential`, `name: aws-sso`, `provider: aws`, `access` the
     actions and resources of `console/infra/pipeline-policy.json`, `setup`
     section 8 step 1; given the denied action is one the file already
     grants, the question says so and quotes the line; given the file lacks
     it, the stage adds the statement (AC-1's test passing), and a follow-up
     question asks for that statement alone.
  3. `panelator-scheduler console check --url <the printed URL>` passes,
     check 5 reporting sign-in not configured.
  4. The second question: `credential`, `name: console-github-oauth`,
     `provider: github`, `access` and `setup` those of the catalogue entry
     of AC-9 with the URL filled in. The answer is
     the client id. A client id is not a secret; the client secret is never
     asked for in a reply.
  5. `panelator-scheduler console deploy --client-id <id>` (AC-3 refuses it
     while the secret is not stored, which is a follow-up question quoting
     the refusal), then `console check --url <url> --client-id <id>` passes
     in full.
  6. `agents/scheduler.yaml` gains the block (AC-7) and the dev-log is
     written (AC-8).

  The stage asks the first question only after trying step 2, because the
  maintainer may have granted the permissions already; it does not ask for
  what a command shows is in place.
- AC-7. **The block.** `agents/scheduler.yaml` gains

  ```yaml
  console:                      # spec 051 AC-1; deployed under spec 129
    url: <the console URL>
    github_client_id: <the client id>
  ```

  with `credentials_path`, `push_min_s` and `long_poll_s` left at their
  defaults. Given the PR merges, then the scheduler pushes and polls from
  its next start; the PR body says that the console shows live state only
  from then.
- AC-8. **The dev-log.** `dev-logs/<date>-console-deploy.md` holds: the URL;
  the output of both `console check` runs; the reservation as the ledger
  records it (`panelator-scheduler aws --json`); the stack's resources by
  type and name; each question asked with the date of its answer; every
  correction made to `pipeline-policy.json` after a real denial; what was
  not verified and why (a sign-in and a change round trip need the
  maintainer's browser and the block on `main`); and that `panelator-scheduler
  console destroy` undoes the deploy and releases the reservation. It holds
  no API key, no client secret and no session id.

**The credential catalogue**

- AC-9. **Both requests name a catalogue entry.** Spec 030 AC-6 has the
  implementing PR add the entry of a credential asked for under a new name,
  and the catalogue lists what each credential may reach. In
  `agents/credentials.yaml`:
  - the `aws-sso` entry's `access` gains one line, "the statements of
    `console/infra/pipeline-policy.json` (deploying, checking and destroying
    the maintainer console, spec 129)", so the list has one source; the
    assertion of the entry's `access` in
    `tools/scheduler/test/credentials.test.ts` gains the line;
  - a new entry `console-github-oauth`: `provider: github`; `purpose` "The
    GitHub OAuth app the maintainer console signs in with (spec 051 AC-5);
    its client secret is an SSM parameter of the delivery account, never in
    the store"; `access` one line, "an OAuth app owned by the maintainer's
    account; sign-in requests the `read:user` scope and reads only the
    login"; `used_by: [scheduler]`; `wrapper: none`; `expiry: none`; `check:
    { builtin: console-sign-in }`; `renew: manual`; `setup` the three steps
    of section 8 step 2, with `<url>` standing for the console's URL.

  `console-sign-in` joins `BUILTINS` in
  `tools/scheduler/src/credentials/catalogue.ts`, the `builtin` enum of
  `schemas/scheduler/credential-catalogue.json` and `PROBES` in `check.ts`,
  whose context gains the `console` block: given no block or no
  `github_client_id`, then the result is `skipped` with the reason "console
  sign-in is not configured"; otherwise it makes check 5 of AC-4 (the same
  function `console check` calls), `ok` on the 302 carrying the configured
  client id and `failed` with the status otherwise. It reads nothing from
  the store, which holds no secret for this entry, as for `claude-login`
  (spec 118): on `ok` the probe records the entry as held
  (`store.recordHeld`), as the `claude-auth-status` probe does, so the
  entry is not reported as a credential that was never set; and
  `panelator-scheduler cred set console-github-oauth` is refused as it is
  for `claude-login` (`tools/scheduler/src/actions/cred-set.ts`), with the
  reason "the client secret is an SSM parameter of the delivery account;
  see the entry's setup". Tests cover the refusal, the
  probe's three results and that the catalogue in `agents/credentials.yaml`
  loads.

## 4. Design notes and amendments (agent's calls)

**Two sittings, not one question.** Spec 051 section 9 wanted one question
carrying all that is missing. Without a domain the OAuth app's callback is the
CloudFront URL, which exists only after a first deploy, and the first deploy
needs the permissions. One question would have the maintainer run the first
deploy by hand and debug a permission list that no deploy has ever tested. So
the stage deploys: the first question is the permissions, the second is the
OAuth app with the real URL in its steps. Each is one sitting of a few
minutes.

**The stage tries before it asks, and never writes the deploy off.** Spec 051
section 2 and section 6 let the implementation state "built and untested in
the cloud" when AWS was off, the cap 0 or the reservation refused, while its
section 9 told it to ask for the same things; the build of #101 took the
first reading and nobody was asked. For a spec whose whole point is the
deploy, only asking makes sense, so AC-5 is the single rule and the earlier
text is marked. The cap case of section 9 step 1 is done: `aws_cap_usd` is 5.

**The policy as a file with a test.** The capability question copies the
permission list to the maintainer, so a wrong list costs a maintainer round
trip. The list is derived from the stack on `main`: where a service's ARNs
carry the resource's name (CloudFormation, S3, Lambda, DynamoDB, CloudWatch
Logs, IAM, SSM) the statement is scoped to `panelator-console*`; where they
carry a generated id (the HTTP API, the CloudFront distribution and origin
access control) it is scoped to the service in the account, for API Gateway
in the one region. The delivery account holds nothing but the delivery
system, so that scope is the least the service allows. `iam:AttachRolePolicy`
is not needed, the role's log permissions being inline in the stack. The
maintainer stores the client secret with the `panelator-delivery` profile,
so the set gets `ssm:PutParameter` on that one parameter and
`ssm:DescribeParameters` (names and types only) so the deploy can tell a
missing secret from a stored one; it gets no action that reads the value.
The function's role reads it under the account's default `aws/ssm` key.

**The OAuth app is a catalogue entry with a probe.** The second question
needs a `credential` request (spec 030 AC-6), and a request under a new name
needs its entry. An entry with `wrapper: none` must have a builtin check, so
the entry gets the one probe that needs no secret: the sign-in redirect that
`console check` already makes. That also means a deleted or re-created OAuth
app shows up in the credential check as a failed entry rather than as a
maintainer who cannot sign in. The permissions go under the existing
`aws-sso` entry, as spec 068 AC-9 did for `aws_scale`.

**The domain.** With a domain, spec 051 AC-7 puts the ACM certificate in the
one stack. CloudFront takes certificates from us-east-1 only, the delivery
account's region is us-east-2, so the certificate the stack creates can never
be attached; `console deploy --domain` on `main` refuses for exactly that
reason, which means the path cannot be reached today. The same path creates
the hosted zone and a DNS-validated certificate in one deploy, which cannot
finish before the registrar points at a zone whose name servers nothing
prints, and it reserves the zone's 0.50 USD only on a first deploy (#503).
None of it has run in the cloud. The console works at its CloudFront URL, so
the path is removed rather than left refusing. When the maintainer wants a
domain, its spec is: a second stack in us-east-1 holding the hosted zone and
the certificate, deployed first and printing the zone's name servers, the
maintainer delegating the name, and the console stack taking the validated
certificate's ARN as a parameter; the reservation then grows by the zone's
cost, and the OAuth app's two URLs change. Choosing a domain stays the
maintainer's alone. With the path gone, #503 no longer applies; the
implementation PR says so.

**`handlers.ts` stays one file.** Spec 051 section 5 names `auth.ts`,
`state.ts` and `changes.ts`; the build wrote one 234-line `handlers.ts` whose
routes share the session, key and cookie helpers. Splitting it to match a
file list would change nothing a test or a user can see, so the text is
marked instead.

**Amendments to spec 051,** each a mark in this spec's PR:

- AC-2: the snapshot also carries `repo` (section 5 here).
- AC-6: `GET /state` also returns the session's `login` (section 5 here).
- AC-7: the stack has no domain, zone or certificate (AC-2 here); a failed
  deploy reports the failed resources and releases a reservation it made when
  the first create failed, and a `ROLLBACK_COMPLETE` stack is cleared before
  the next deploy (AC-3 here).
- Section 2: its hosting bullet's fallback is replaced by AC-5 here.
- Section 5: the API's handlers are `api/handlers.ts` and the scheduler side
  has `console/watch.ts` and `console/check.ts` (section 5 here).
- Section 6: the cloud deploy, its checks and the dev-log are AC-6 to AC-8
  here.
- Section 9: superseded by section 8 here.

## 5. Interfaces and files

- `console/infra/pipeline-policy.json` (new, AC-1) and
  `console/infra/stack.yaml` (AC-2).
- `tools/scheduler/src/console/deploy.ts`: no domain; the failure report,
  the release of a reservation it made, the `ROLLBACK_COMPLETE` delete and
  the secret-present check (AC-2, AC-3). Its `aws` calls go through
  `tools/scheduler/src/aws/cli.ts` as today.
- `tools/scheduler/src/console/check.ts` (new): `checkConsole({ url,
  clientId, readKey, build, cursor, fetch })` returning the lines and
  whether all passed (AC-4).
- `tools/scheduler/bin/scheduler.ts`: `console check`; `console deploy`
  refusing `--domain` and `--hosted-zone`.
- `tools/scheduler/test/console.test.ts`: the tests of AC-1 to AC-4; the
  domain tests are replaced by the refusal's.
- `tools/README.md`: the console section (the policy file, `console check`,
  no domain, the block's real example).
- `agents/scheduler.yaml`: the `console` block (AC-7).
- `agents/credentials.yaml`: the `aws-sso` line and the
  `console-github-oauth` entry (AC-9).
  `tools/scheduler/src/credentials/catalogue.ts` and `check.ts`,
  `schemas/scheduler/credential-catalogue.json` and
  `tools/scheduler/src/actions/cred-set.ts`: the `console-sign-in` builtin,
  its context wherever a check is run, and the `cred set` refusal.
  `tools/scheduler/test/credentials.test.ts`: its tests.
- `dev-logs/<date>-console-deploy.md` (AC-8).

As built by #101 and recorded here for spec 051's text: the API's handlers
are `console/api/handlers.ts` (with `table.ts` and `lambda.ts`); the pushes
outside the tick come from `tools/scheduler/src/console/watch.ts`; the
`console-state` schema requires `repo` (the `owner/name` the scheduler
serves, so the app can build GitHub links) and `GET /state` returns `login`
(the session's login, shown in the app) beside the snapshot and its age. Both
additions are in `schemas/scheduler/console-state.json` and the handler's
tests on `main`.

No file outside `console/infra/`, `tools/`, `agents/scheduler.yaml`,
`agents/credentials.yaml`, `schemas/scheduler/credential-catalogue.json` and
`dev-logs/` is changed by the implementation. `tools/scheduler/` and
`agents/` are sensitive paths, so the security review runs on the PR as spec
006 AC-9 says.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  including: the policy file's test of AC-1; a deploy with `--domain`
  refused before any `aws` call; a failed first create printing the failed
  resource's reason, releasing the reservation it made and leaving an
  earlier reservation alone; a deploy over a `ROLLBACK_COMPLETE` stack
  deleting it first; a deploy with a client id and no stored secret refused
  before reserving; `console check` passing, and failing on each of its five
  checks in turn, with the key in no output; the `console-sign-in` probe
  skipped without a client id, `ok` on the redirect and `failed` otherwise;
  the recorded chains of the `e2e-*.test.ts` files unchanged.
- The console is deployed in the delivery account and `console check --url
  <url> --client-id <id>` passes, its output in the dev-log and the PR.
- `agents/scheduler.yaml` carries the block and `config.test.ts` accepts it.

## 7. Open decisions

None.

## 8. Setup the maintainer does (the capabilities this spec needs)

Two things are the maintainer's alone (design section 3, item 3). The
implement stage asks for each as AC-5 and AC-6 say, with these steps copied
into the request's `setup` and the real values filled in.

**1. Permissions for the pipeline.** In IAM Identity Center, Permission sets,
`PanelatorDelivery`, Inline policy, Edit: add the statements of
`console/infra/pipeline-policy.json` to the `Statement` list that is there,
save, and let the set provision to the `panelator-delivery` account. Then
`aws sso login --sso-session default`. Reply "done". The file, as this spec
derives it from the stack (a real denial corrects it, AC-6 step 2):

```json
{ "Version": "2012-10-17", "Statement": [
  { "Sid": "ConsoleStack", "Effect": "Allow", "Action": "cloudformation:*",
    "Resource": "arn:aws:cloudformation:us-east-2:849692148420:stack/panelator-console/*" },
  { "Sid": "ConsoleTemplate", "Effect": "Allow",
    "Action": ["cloudformation:GetTemplateSummary", "cloudformation:ValidateTemplate"], "Resource": "*" },
  { "Sid": "ConsoleBucket", "Effect": "Allow", "Action": "s3:*",
    "Resource": ["arn:aws:s3:::panelator-console-*", "arn:aws:s3:::panelator-console-*/*"] },
  { "Sid": "ConsoleCdn", "Effect": "Allow", "Action": "cloudfront:*", "Resource": "*" },
  { "Sid": "ConsoleFunction", "Effect": "Allow", "Action": "lambda:*",
    "Resource": "arn:aws:lambda:us-east-2:849692148420:function:panelator-console*" },
  { "Sid": "ConsoleApi", "Effect": "Allow", "Action": "apigateway:*",
    "Resource": ["arn:aws:apigateway:us-east-2::/apis", "arn:aws:apigateway:us-east-2::/apis/*",
                 "arn:aws:apigateway:us-east-2::/tags/*"] },
  { "Sid": "ConsoleTable", "Effect": "Allow", "Action": "dynamodb:*",
    "Resource": "arn:aws:dynamodb:us-east-2:849692148420:table/panelator-console" },
  { "Sid": "ConsoleLogs", "Effect": "Allow",
    "Action": ["logs:DescribeLogStreams", "logs:GetLogEvents", "logs:FilterLogEvents", "logs:DeleteLogGroup"],
    "Resource": ["arn:aws:logs:us-east-2:849692148420:log-group:/aws/lambda/panelator-console*",
                 "arn:aws:logs:us-east-2:849692148420:log-group:/aws/lambda/panelator-console*:*"] },
  { "Sid": "ConsoleRole", "Effect": "Allow",
    "Action": ["iam:CreateRole", "iam:GetRole", "iam:DeleteRole", "iam:PutRolePolicy", "iam:GetRolePolicy",
               "iam:DeleteRolePolicy"],
    "Resource": "arn:aws:iam::849692148420:role/panelator-console*" },
  { "Sid": "ConsolePassRole", "Effect": "Allow", "Action": "iam:PassRole",
    "Resource": "arn:aws:iam::849692148420:role/panelator-console*",
    "Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } } },
  { "Sid": "ConsoleSecretStore", "Effect": "Allow", "Action": "ssm:PutParameter",
    "Resource": "arn:aws:ssm:us-east-2:849692148420:parameter/panelator/console/github_client_secret" },
  { "Sid": "ConsoleSecretPresent", "Effect": "Allow", "Action": "ssm:DescribeParameters", "Resource": "*" } ] }
```

**2. The GitHub OAuth app,** asked once the first deploy has printed the
console's URL:

1. GitHub, Settings, Developer settings, OAuth Apps, New OAuth App:
   application name `panelator console`, homepage URL `<url>`, authorization
   callback URL `<url>/auth/callback`. Register.
2. On the app's page, Generate a new client secret, and store it where only
   the delivery account reads it:

   ```
   aws ssm put-parameter --name /panelator/console/github_client_secret \
     --type SecureString --value <secret> \
     --profile panelator-delivery --region us-east-2
   ```

   (add `--overwrite` to replace an earlier one).
3. Reply with the app's client id, and nothing else from that page.

Sign-in works a few minutes after the reply, when the second deploy has run;
the console shows live state once this issue's PR has merged and the
scheduler has restarted with the `console` block.
