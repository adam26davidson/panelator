# 2026-12-18: the deployed firmware.paths is the HIL workflow's filter (issue #624, spec 291)

## What was built

- `agents/scheduler.yaml`: `firmware.paths` lists the five globs of `.github/workflows/hil.yml`'s `pull_request` and
  `push` filters, with a comment saying a test keeps them equal.
- `tools/scheduler/test/config.test.ts`: `compareHilPaths` and its tests (files on disk, made-up lists, the loader's default).
- `firmware.test.ts`: `isFirmwarePr` and `specNamesFirmware` with the deployed list. `firmware-driver.test.ts`: a
  harness-only PR waits, runs fix on `fail`, blocks with the `board` condition on `bricked`.
- `tools/README.md`: the deployed value and what it means.

## Test output

With `paths` still `["firmware/**"]`, the test "holds for the files on disk" failed with:

```
tools/hil/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)
.github/workflows/hil.yml is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)
backend/crates/relay/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)
backend/Cargo.lock is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)
(the same four for on.push.paths)
```

With the five globs: `Tests 19 passed (19)` in `config.test.ts`.

## To check after the merge

The scheduler restarts itself after the merge (a change under `agents/`). The first tick's service-log line must carry
the `board` and `firmware` fields (firmware on, not `firmware: off`). That line exists only after the merge, so it
could not be quoted in this PR.
