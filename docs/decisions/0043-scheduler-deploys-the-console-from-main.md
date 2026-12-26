# 0043. The scheduler deploys the console from main by itself

Status: accepted; amended by [ADR 0054](0054-console-deploy-rebooks-the-earlier-reservation.md) (an open earlier single reservation counts as the parts, and a deploy re-books it at the same cost)
Date: 2026-12-22
Decided by: the spec stage of issue #894 (agent's call: a decision with one
clearly right answer, delivery-system design section 3)
Relates to: [spec 367](../../specs/367-console-deploys-itself-from-main/spec.md),
[spec 051](../../specs/051-console/spec.md) AC-7,
[spec 129](../../specs/129-console-deploy/spec.md),
[spec 140](../../specs/140-console-reserves-scalable-parts/spec.md) and
[spec 324](../../specs/324-reflection-sees-the-deployed-console/spec.md).

## Context

A merged change under console/ reaches the deployed console only when someone
runs `panelator-scheduler console deploy` by hand. Nothing runs it after a
merge, and nothing says that the deployed console is behind `main`. Issue #894
puts the choice: the pipeline deploys by itself, or it only reports the lag
and the maintainer deploys.

Deploying by itself means the scheduler uses the `aws-sso` session unattended,
on code that serves the maintainer's sign-in.

## Decision

The scheduler's service deploys the console itself. On each tick it compares
the console tree of `origin/main` with the deploy record of spec 324, and when
they differ it builds that commit's console in a worktree of its own and runs
the `deployConsole` the command runs.

It is bounded this way:

- It never launches. It runs only while the console's three parts are
  reserved and none is scaled down, so it reserves nothing and changes no
  expected cost. The first launch stays with the hand-run command.
- It deploys only a commit on `origin/main`, or, going back, the commit the
  deploy record named.
- It checks the new console with `console check`'s requests and puts the
  earlier console back when the check fails.
- Each console tree of `main` is taken up once, so a rollback or a hand deploy
  from another commit holds until `main`'s console changes.
- The parameter `console.auto_deploy` turns it off, and the maintainer can
  lock it.
- A deploy that fails three times, or whose check fails, is a finding.

It is a release step of the pipeline, recorded in the service log and the
deploy record, and not a level 1 action in the action log.

## Reasons

- **The charter asks for it.** No human action is to be needed outside product
  direction and design decisions, and the interface is to be kept up to date.
  A report that ends in the maintainer typing a command is a recurring manual
  step the charter reflection would then file an issue to automate.
- **The design already deploys automatically elsewhere.** The process spec has
  the product's backend and web app deploy automatically. The scheduler
  restarts into its own merged code (spec 345), which has far more reach than
  the console's.
- **The credential is already used unattended.** The service makes the daily
  cost pull and applies `aws_scale` with the same session. The permissions a
  deploy needs are those of `console/infra/pipeline-policy.json`, granted for
  spec 129. Nothing new is asked of the maintainer.
- **The hand step was not a review.** The maintainer running `console deploy`
  on `main` reads no diff; the review of the merged pull request is the
  control either way. What the hand step did give, a person who notices a
  broken console, is replaced by the check and the rollback.
- **Reporting only leaves the gap open.** Spec 219's hosted-side guard has
  waited on "the next `console deploy`" since it merged.

## Alternatives

- **Report only.** A check that tells the maintainer once that the console is
  behind. Rejected for the reasons above; it also adds a notice that asks for
  a command the system can run itself.
- **A level 1 action kind, `console_deploy`.** Gives an entry in the action
  log with an undo. Rejected: `applyAction` applies one action at a time
  behind one lock, and a deploy can wait 30 minutes on CloudFormation, holding
  every change made on the console for that time. The firmware release step
  (spec 070) is the precedent for a release the service makes by itself.
- **Deploy on a merge event.** Rejected: it misses a merge made by hand, a
  deploy that failed and a service that was down. The comparison covers them.

## Consequences

- A merged change under console/ is live within a tick, or after the
  scheduler's own restart when one is pending.
- console/ is not a sensitive path, so a change to the console's sign-in code
  is deployed after the ordinary review alone. That was true of the hand
  deploy as well. Whether console/api/ and console/infra/ should be sensitive
  paths is recorded as a finding of this run, not decided here.
