# 186. A run whose profile or definition lists credentials gets its shims, or fails: tested from a chain stage and a standing run

Status: written 2026-12-08 from the delivery-system design for issue #392;
specs derived from that design need no maintainer approval (design section
11). Builds what
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-2 already says ("Given a stage or standing run whose profile or
definition lists credentials, then ... writes one executable shim per listed
entry ... and the run's `PATH` is `<run dir>/bin:<scheduler bin dir>:...`")
in the one case the code skips without a word, and adds the tests that
drive it through a run. Spec 099 is built (issue #257 closed); this spec
changes none of its text, so it marks nothing: the criterion already says
every credentialed run gets its shims, and this spec makes the code refuse
the case where it cannot. *(agent's call)*
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Credentials": an agent reaches a credential only through its
wrapper) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-1 (`credentials` on a profile and a standing definition) and AC-2 (the
shim directory, `cred-exec.ts`, only the wrapped child sees the secret);
[185-command-checks-run-through-the-shim](../185-command-checks-run-through-the-shim/spec.md)
AC-4 (the same `configPath`, `binDir` and `cataloguePath` for a check,
which this spec does not touch);
[001-scheduler-core](../001-scheduler-core/spec.md) section 12 (the stage
environment, `stageEnv`).

## 1. Goal

Spec 099 AC-2 gives a run whose profile (chain stage) or definition
(standing agent) lists credentials a shim directory first on its `PATH`.
The wiring that gets it there runs from `entriesFor(deps.catalogue,
profile?.credentials)` in `src/chain/driver.ts` and `entriesFor(d.catalogue,
def.credentials)` in `src/standing/run.ts`, through the runner context's
`configPath`, `binDir` and `cataloguePath`, to `writeShims` and `stageEnv`
in `src/runner/run.ts`. Two things are wrong with it today:

1. `runStage` writes shims only `if (req.credentials?.length &&
   ctx.configPath)`. A run that lists a wrapped credential but whose
   context has no `configPath` starts without the shim, without the
   credential, and without an error, a log line or a failed run. Only
   `bin/scheduler.ts` sets `configPath`, so a mistake there, or a new
   caller of `runStage` that forgets it, passes every test.
2. `cataloguePath` is never set. `DriverDeps.cataloguePath` exists, but
   `bin/scheduler.ts` does not fill it, and neither the driver's nor the
   standing run's runner context passes it on. So every shim omits
   `--catalogue` and `cred-exec.ts` reads its built-in default,
   `agents/credentials.yaml` beside the scheduler's source, and not the file
   the service loaded its catalogue from (`join(agentsRoot,
   "credentials.yaml")`, which `--agents-dir` can move). The standing run's
   action context (`shim: { ..., cataloguePath: d.cataloguePath }`, used by
   `renew_credential`) has the same gap.

No test catches either problem. `test/credentials.test.ts` calls
`writeShims`, `cred-exec.ts` and `stageEnv` directly. No test runs a stage or
a standing agent through `runStage` with a non-empty `credentials` list. The
one live credentialed agent is `infra-health`, whose definition lists
`aws-sso`.

This spec makes the gap loud and closes it. `runStage` refuses a
credentialed request it cannot shim, `bin/scheduler.ts` sets
`cataloguePath`, both runner contexts pass it on, and two tests, one for a
chain stage and one for a standing run, drive a fixture credential from the
profile or definition all the way to the wrapped child's environment.

## 2. Out of scope

- `writeShims`, `runThroughShim`, `cred-exec.ts` and `stageEnv` themselves:
  unchanged. Their unit tests in `test/credentials.test.ts` stay as they are.
- The command check's shim options (`CheckContext.shim`): spec 185 AC-4.
  That spec also edits `bin/scheduler.ts`, in the two places that build a
  `CheckContext`. This spec edits the service's `DriverDeps` object.
  The two specs build independently and in either order.
- `cred-exec.ts`'s own `agentsDir` for the catalogue's name check
  (`profileNames(agentsDir)`, the `standing/` listing). With `--agents-dir`
  pointing elsewhere, those names still come from the default agents
  directory. `--agents-dir` is a development flag, and the names only
  validate `used_by`. Unchanged.
- Which profiles and agents list which credentials (all profiles list `[]`
  today; `infra-health` lists `aws-sso`): unchanged.
- The standing run's `safeProfile` (a standing agent's profile is given
  `credentials: []`, and its credentials come from the definition):
  unchanged.
- Making `configPath` a required field of `RunnerContext` or `DriverDeps`.
  Many tests build contexts for uncredentialed runs, and the check of
  AC-1 covers the case that matters. *(agent's call)*

## 3. Acceptance criteria

**`runStage` refuses what it cannot shim**

- AC-1. **A credentialed request without the shim paths fails before
  anything runs.** Given a `StageRequest` whose `credentials` holds at least
  one entry whose `wrapper` is not `"none"`, and a `RunnerContext` whose
  `configPath` or `cataloguePath` is unset or empty, when `runStage` is
  called, then it throws `Error("credentials <names> need shims but the
  runner context has no <field>")` before it makes the run directory,
  writes any file or spawns anything. Here `<names>` is the wrapped
  entries' names joined with `, `, and `<field>` is `configPath`,
  `cataloguePath` or `configPath and cataloguePath`. The check sits with
  the harness-mismatch check at the top of `runStage` and is thrown the
  same way. The existing paths then make it loud:
  - in a chain stage, the throw leaves `exec` through its `finally` (the
    claim's `run_id` is cleared) and is a chain error, as any other throw
    from a step is (`chain-error` in the service log, counted toward the
    chain-error release);
  - in a standing run, it is the run's error, logged `{ kind:
    "standing-error", agent, error }` as any other throw from
    `runStandingAgent` is.

  Given a request whose `credentials` is absent, empty, or holds only
  entries with `wrapper: "none"`, then `runStage` neither checks the paths
  nor writes a shim directory, and the run's environment is the
  environment of spec 001 as it is today. When the paths are set,
  `writeShims` is called as today, now with the context's
  `cataloguePath`.
  *(agent's call: a throw and not a failed `StageOutcome`, because the
  missing path is the scheduler's wiring fault and not the model's. A
  failed outcome would be retried on another model and charged as an
  attempt. A throw matches what `runStage` already does for a harness
  mismatch and an invalid stage input. `cataloguePath` is required along
  with `configPath` because without it the shim silently reads another
  catalogue than the service loaded.)*

**The catalogue path reaches every credentialed run**

- AC-2. **`bin/scheduler.ts` sets `cataloguePath`, and both runner contexts
  pass it on.** The service's `DriverDeps` in `bin/scheduler.ts` gains
  `cataloguePath: join(agentsRoot, "credentials.yaml")`, the file
  `loadCatalogue` read the service's `catalogue` from, beside the existing
  `configPath: flag("--config") ?? defaultConfigPath`. The runner context
  that `exec` in `src/chain/driver.ts` builds and the `context` in
  `src/standing/run.ts` each gain `cataloguePath: deps.cataloguePath`
  (`d.cataloguePath`), beside the `configPath` they already pass. The
  standing run's action-context `shim` (for `renew_credential`) already
  reads `d.cataloguePath` and now receives the path. In the service, each
  shim a run writes therefore carries `--config <configPath> --catalogue
  <agentsRoot>/credentials.yaml`.

**Tests drive a credential through a run**

- AC-3. **A chain stage with a credentialed profile.** Given a driver test
  (the `test/helpers/driver-harness.ts` setup) whose `agentsDir` is a copy
  of the repository's `agents/` directory in which the profile of the stage
  the test drives lists `credentials: [fake-token]`, with
  `deps.catalogue` loaded from `test/fixtures/test-catalogue.yaml`,
  `deps.cataloguePath` that fixture's path, and `deps.configPath` a
  configuration file whose `credentials.dir` is a fake store that holds
  `fake-token`. `deps.binDir` is a directory where `cred-exec.ts` can be
  reached: the scheduler's `bin/` directory, or a directory with a link to
  it. The process environment for the test has
  `PANELATOR_SYSTEMD_CREDS` set to `test/helpers/fake-systemd-creds` and
  `test/helpers` on `PATH` after everything else, so that `cred-exec.ts`
  finds `fakecmd` past the shim directory. When the stage runs through
  `step`, then:
  1. `<run dir>/bin/fakecmd` exists and is executable, and its text holds
     `--config <deps.configPath>` and `--catalogue <fixture path>`;
  2. the stage process's `PATH` begins with `<run dir>/bin:` followed by
     `deps.binDir`;
  3. `fakecmd --env`, run by the stage process through its `PATH`, prints
     `FAKE_SECRET=set`, and the stage process's own environment has no
     `FAKE_SECRET`;
  4. the secret's text is in no file under the run directory and in no
     file of the state directory after the run (spec 099 AC-2's "in no log
     line, run record or file").

  The same test with the profile's `credentials: []` finds no `<run
  dir>/bin` and a stage `PATH` that begins with `deps.binDir`.

- AC-4. **A standing run with a credentialed definition.** Given a
  `runStandingAgent` test with a standing definition whose `credentials`
  is `[fake-token]` (an existing definition copied with that key), and the
  same catalogue, configuration, store, `binDir` and environment as AC-3,
  when the agent runs, then items 1 to 4 of AC-3 hold for the standing
  run's directory and process.

- AC-5. **The refusal is tested from both callers.** Given the setups of
  AC-3 and AC-4 with `configPath` removed from the deps, then:
  - the chain step throws an error whose message names `fake-token` and
    `configPath`, and the claim's `run_id` is `null` afterwards;
  - the standing run logs one `standing-error` whose `error` names
    `fake-token` and `configPath`;
  - in both cases no run directory for that run exists and nothing was
    spawned.

  A runner-level test in `test/run.test.ts` calls `runStage` directly
  and covers the message for each of the three `<field>` forms, plus a
  request whose only entry has `wrapper: "none"`, which runs with no shim
  directory and no error.

**How the stage process reports what it saw**

- AC-6. **The fake harness script can probe its environment.**
  `test/fixtures/stage-script.ts` gains one case: when `SHIM_PROBE_FILE`
  is set in its environment, it writes to that file
  `{ path: <its PATH>, own_secret: <"set" or "unset"
  for FAKE_SECRET>, wrapped: <trimmed stdout of fakecmd --env, run with
  spawnSync through its PATH> }` as JSON, and then carries on as before. The
  test sets `SHIM_PROBE_FILE` to a path outside the state directory and the
  run directory, and AC-3 and AC-4 read items 2 and 3 from that file. Item
  1 is read from the run directory. Because the script only ever reports
  `fakecmd --env`'s `set` or `unset` and never the secret itself, item 4
  can scan every file.

## 4. Marks on earlier specs

None. Spec 099 AC-2 already requires a shim directory for every
credentialed run. This spec makes the code refuse a request it cannot
honour, threads a path the spec's own interfaces already named
(`cataloguePath` on `writeShims`), and adds tests. No criterion's text
changes.

## 5. Interfaces and files

Changed by the implementation, all under `tools/scheduler/`:

- `src/runner/run.ts`: AC-1's check at the top of `runStage`, and
  `cataloguePath: ctx.cataloguePath` in the `writeShims` call (unchanged
  in form).
- `src/chain/driver.ts`: `cataloguePath: deps.cataloguePath` in `exec`'s
  runner context (AC-2).
- `src/standing/run.ts`: `cataloguePath: d.cataloguePath` in `context`
  (AC-2).
- `bin/scheduler.ts`: `cataloguePath: join(agentsRoot, "credentials.yaml")`
  in the service's `DriverDeps` (AC-2).
- `test/fixtures/stage-script.ts`: the `SHIM_PROBE_FILE` case (AC-6).
- `test/credentialed-runs.test.ts` (new): AC-3, AC-4 and AC-5's chain and
  standing cases.
- `test/run.test.ts`: AC-5's runner-level cases.
- Any existing test that, once AC-1 is built, runs a credentialed agent (a
  `deps.catalogue` that resolves a wrapped entry for a profile or definition
  that lists it, such as `infra-health` with `aws-sso`) without
  `configPath`: it sets `configPath` and `cataloguePath` in its deps, or it
  leaves `catalogue` unset if the test is not about credentials. The
  implementation lists every such file in its plan.

`src/credentials/shims.ts`, `bin/cred-exec.ts`, `src/runner/credentials.ts`,
`test/helpers/fakecmd`, `test/fixtures/test-catalogue.yaml`,
`agents/credentials.yaml` and every profile and standing definition under
`agents/` are unchanged.

`tools/scheduler/` is a sensitive path, so the security review runs on the
implementation PR (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, what routes a sensitive diff to the security
review, design section 3, or any text marked as a maintainer answer. The
change narrows what a run can do: a credentialed run either gets exactly
its listed shims or does not start. No agent gains a credential, and the
secret stays out of every log line, run record and stage environment, as
AC-3 item 4 asserts.

## 6. Verification

- `pnpm test` from the repository root passes, and `pnpm -F
  @panelator/scheduler typecheck` is clean, with the tests of section 5.
- Removing the `configPath` from `exec`'s runner context in
  `src/chain/driver.ts` (as a local experiment, not committed) makes AC-3's
  test fail. Removing it from `src/standing/run.ts`'s context makes AC-4's
  fail. Removing `cataloguePath` from either makes item 1 of the matching
  test fail. The implementation PR's description says it tried these.
- On the laptop after deploy, the next `infra-health` run's directory under
  `runs/` holds `bin/aws`, whose text names `--catalogue` and the
  agents directory's `credentials.yaml`. This is checked once by reading the
  file and is not recorded beyond the deploy's dev log.

## 7. Open decisions

None.
