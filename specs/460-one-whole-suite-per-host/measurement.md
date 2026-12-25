# Measurement: cross-run contention before admission (spec 460 AC-1, AC-2)

Taken once on the pipeline host by `node tools/test-affected/src/measure-suite-contention.ts`, before any admission
code existed in the tree. These are observations, not a flake rate.

## Setup

- Commit under test: `cf607df6d6ecb5f4b99d22046c9026bdaa157c53` (the helper and its tests; no gate, `pnpm test` still
  `vitest run`). Two independent scratch clones of the invoking worktree under `target/suite-contention/c1` and `c2`,
  each on that detached head, installed with `pnpm install --frozen-lockfile`. Both heads equalled the commit, the paths
  differed, and each had spec 278's three groups (`tests` 0, `after` 1, `web` 2).
- Node v26.15.0, Vitest 3.2.7, 8 cores, worker setting `maxWorkers: "50%"` (4 workers per run), unchanged.
- Preparation: 8.9 s, recorded apart from the phases (the pnpm store was warm).
- Each runner had its own short `TMPDIR` (`t1`, `t2`) under `target/suite-contention/` and its own process group;
  `PANELATOR_TEST_PART` was removed from the environment.
- An earlier launch of the helper ended at once as inconclusive (`spawn ENOEXEC`: the pnpm launcher file has no
  shebang, so it must run through a shell as `tools/test-affected/src/cli.ts` does). It ran no test. The helper was
  fixed (second commit) and then run again; this report is that run. No result was selected among several.

## Targeted phase (one checkout, the six named scheduler files)

All six files exist at the commit: `tools/scheduler/test/bin.test.ts`, `loop-3.test.ts`, `loop-5.test.ts`,
`loop-6.test.ts`, `loop-spec-195.test.ts` and `standing-wakes.test.ts`.
Command: `pnpm exec vitest run --project tests <the six files>`.

- Window 0 s to 52.5 s; the run completed: exit code 0, 6 files and 215 tests passed (Vitest's own duration 51.2 s).
- No timeout or assertion message. Per-test timings: unknown (the reporter's non-TTY output did not carry them).
- Load average (1 minute) 2.0 to 2.8 throughout, 15-minute average about 10.5: other work had run on the host
  shortly before.

## Whole-suite observation window (two checkouts together, unfiltered `pnpm exec vitest run`, no gate)

- Both started at the same moment and overlapped for the whole window, 0 s to 180.2 s. Both were cut off at the
  180 s ceiling: incomplete runs, neither passes nor Vitest timeouts. Neither reached the `after` or `web` groups.
- No `timed out in ...ms` message appeared in either log.
- Two assertion failures appeared in each run, in two console-state tests (spec 324: "gives null for what git cannot
  say" and "is null with a modified or an untracked file under console/, and outside a repository"), 127 ms and
  129 ms. They take no time to fail and are not load symptoms; they are likely a property of the scratch clones
  (a clone's git state), and are recorded as seen, not diagnosed.
- About 490 tests had completed per run when it was cut off.
- Load average (1 minute) rose from 2.0 to about 5.5 within 35 s and stayed between 5.5 and 6.7 to the end; the host
  has 8 cores. This is below the 12 to 14 of the issue's reports.
- Other visible suite or build processes: the sampler ran after the runners had started and listed only the
  runners themselves; the 15-minute load average (about 10) shows other work had run shortly before. The host was
  not exclusive.

## Limitations

- 180 seconds is a small part of a complete whole run (about 20 minutes when loaded, per the issue). The scheduler's
  slowest, timeout-bound files may not have started yet in the window; this is not evidence about them.
- One host, one pair of runs, a shared host, and a commit that is not the one the reports used.
- Scratch clones may differ from a scheduler worktree (the two console failures above).
- Per-file timings are unknown; the helper reads only what Vitest's output carries.

## Conclusion supported by the observations

No reproduction within the 180 s window: neither timeout of 30 s nor of 60 s was emitted by two simultaneous
whole-suite runs at 4 workers each, and the targeted phase passed alone. That is no evidence that complete concurrent
suites cannot time out, and no flake rate is stated. The window is inconclusive on the issue's reports; the gate is
justified by the structural reason in spec 460 section 1, not by this measurement.

## Raw output (ignored by git, in the invoking worktree)

`target/suite-contention/record.json`, `report.md`, `run.log`, `p1.log` (targeted), `p2-1.log` and `p2-2.log`
(whole-suite runners).
