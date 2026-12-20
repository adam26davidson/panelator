# 320. Console deploy prefers the explicit client id

Status: written for issue #703. Amends [129-console-deploy](../129-console-deploy/spec.md) AC-3, whose build is complete (issue #463 is closed).
Class: bug
Domain: backend
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) section 9 (hosting and access for the maintainer console); [129-console-deploy](../129-console-deploy/spec.md) AC-3 (deploy's client-id sources) and AC-4 (check's flags default to the console block).

## 1. Goal

Make an explicit `console deploy --client-id <id>` override the configured console client id, just as `console check` already does. An operator can select a replacement OAuth app for this deployment without first editing the YAML.

Spec 129 AC-3 names both sources but does not order them. This spec adds that ordering; it is not a correction that an existing acceptance criterion already requires. The precedence is a small CLI consistency decision, not a change to the console's sign-in or hosting design.

## 2. Out of scope

- Changing `console check`, `console destroy`, CLI flag parsing or validation.
- Writing the selected id back to agents/scheduler.yaml, or changing the checked-in id, URL or any other configuration.
- Rotating or storing the OAuth client secret, changing secret checks, sign-in permissions, the stack template, reservations, build/upload steps or deployment cleanup.
- Performing a live deployment or changing any console screen.

## 3. Acceptance criteria

- AC-1. **Explicit flag wins.** Given a console block whose `github_client_id` is `old-id` and a command `panelator-scheduler console deploy --client-id new-id`, when the command selects the client id, then it passes `new-id`, not `old-id`, to `deployConsole`. Given deployment reaches the CloudFormation command, then its `GithubClientId` parameter is `new-id`. This amends only the client-id selection in spec 129 AC-3; its secret-presence check and all other deploy behavior remain unchanged.
- AC-2. **Existing defaults remain.** Given no `--client-id`, when `console deploy` selects the id, then it uses the console block's `github_client_id` if present, or the empty string if neither source supplies an id. Given a flag and no configured client id, when selection occurs, then it uses the flag. Selection uses the same flag-first, nullish fallback semantics as `console check`; it neither edits nor persists configuration.
- AC-3. **Regression coverage crosses the CLI boundary.** Given isolated temporary configuration and state, stubbed AWS calls and no live service access, when automated tests invoke the actual scheduler CLI's `console deploy` branch, then they observe the selected id in the resulting CloudFormation deploy arguments for all four cases: both sources with different ids, configuration only, flag only, and neither source. The both-sources case must fail with the existing config-first implementation. The tests stop or stub subsequent build/upload work, do not deploy infrastructure, use no real credentials and assert behavior rather than matching the source expression.

## 4. Interfaces and files

- `tools/scheduler/bin/scheduler.ts`: change only deploy's client-id selection to prefer the explicit flag before the configured value and the empty-string fallback (AC-1, AC-2).
- `tools/scheduler/test/console.test.ts`: add CLI-level precedence and fallback coverage (AC-3). Existing tests here cover spec 129 AC-3's secret checks and deployment failures, as well as direct `deployConsole` calls; those direct calls do not exercise flag/config selection. The new CLI tests can keep their isolated fixtures and stubs in this file, without changing shared helpers.

Repository-wide searches for spec 129, scheduler.ts, console deploy, --client-id and GithubClientId found no existing assertion that requires config-first selection and no other test file requiring a change. Configuration, credential-probe and service-entry tests exercise unrelated behavior and stay unchanged. Both implementation paths above are sensitive under tools/scheduler/.

## 5. Verification

- Automated tests in the existing console test file, included in `pnpm test`, hold AC-1 to AC-3 by checking the CLI's emitted CloudFormation arguments against the four source combinations. Existing deploy and check tests continue to pass.
- The implement stage runs the changed console test file while working and the repository-required affected-test command when finished. CI's required `test` check carries the automated coverage; no verification requires real AWS, GitHub OAuth access or a live deployment.
- Review reads the diff to confirm the flag-first expression, unchanged `console check` behavior, no configuration-writing code, and isolated CLI regression tests. Review reads the required check conclusions; it runs no commands.

## 6. Open decisions

None.
