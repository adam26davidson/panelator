# The outage alarm names the harness login (spec 311, issue #645)

The chain's two-hour alarm (`#countTransient` in `service/loop.ts`) and the standing agent's
(`standing/run.ts`) called a `HARNESS_AUTH` outage a network error. When the failure that raises the
alarm has that cause, both now say the harness could not authenticate, point to `claude auth status`
and emit `infra_alarm` with the kind `harness_auth_outage`. Other causes keep their words. Infra
health's definition has the new kind, with no action.

Tests: `loop-3.test.ts` (AC-1, AC-3), `e2e-8.test.ts` (AC-2), `infra-health-input.test.ts` (AC-5).
The new tests failed before the change (4 failed, 1 passed: the AC-3 case that keeps the network
wording), and the three files passed after it (68 tests).
