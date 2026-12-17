# 2026-12-17: hil-portal-screen (spec 280, issue #1220): the two runs of the implementation PR

Status: **incomplete**. `portal-screen` did not run on the rig in either run, so AC-11's attempt, cause, *D* and *M* are not recorded. This log says what the two runs showed, so the next stage starts from it.

## The runs

Both are workflow run 50098746358, head `ee2f504ee609b1294b0854803dcec9db7e7f00be` (PR #1234); the second is a re-run of the board job on the same artifacts. The first push's build job (run 50097446435, head `188a0e7`) failed to compile `main.c` (`net_portal_diag_open` undeclared, a missing include); the head above corrects it, and its build with `PANELATOR_FRAME_DUMP=1` and `PANELATOR_PORTAL_DIAG=1` passed.

| test | run 1 | run 2 |
| --- | --- | --- |
| boot-banner to spike-load (thirteen tests) | pass | not read |
| screen-hello to screen-offline (five tests) | pass | pass |
| identity-created | **fail** | pass |
| identity-kept | skipped | **fail** |
| claim-code to reset-button | skipped | skipped |
| portal-screen | skipped (`reset-button` did not pass) | skipped |

The image with the two options boots, joins the rig's network and passes the tests before the provisioning tests, so the frame dump's task and the diagnostic code do not stop the board from starting.

## What failed

In both runs the failing test's message is `the stub printed no auth event within 45 s`. The stub's events show, for each connection, `hello` and then `disconnected reason=auth_failed sent=0 received=2 received_bytes=172`: the stub received the hello (106 bytes) and one 66-byte frame (the filler of `PANELATOR_RELAY_UP_RATE=5`) and closed the connection, having sent nothing. The board's own lines in the same window say `auth key=<key> bytes=209`, so a later connection did send an auth message; the stub's event for it is not among those quoted. The rig's first run in this stage (`identity-created`) and the second (`identity-kept`) fail in different tests, so the cause is intermittent. Main's last two `hil` checks pass the same tests.

This spec's code does not touch the relay, the identity or the stub, and the two options are off in the build that main's runs use; but the test image differs from main's in exactly the two options, and this log cannot say that the options are not the cause. What would decide it: a `hil` run on this head with the build job's two variables removed (spec 280 AC-10 reversed for one run), or a second pair of runs on main, which shows whether the stub's `auth_failed` is intermittent without them.

## What is left of AC-11

The implementation PR's `hil` run must pass with `portal-screen` passing and its attempt made; then this log needs the run's id and head, each step of AC-6 with its lines, the attempt's message, the cause, *D*, and *M* with (b) or (c) for `cause=board`.
