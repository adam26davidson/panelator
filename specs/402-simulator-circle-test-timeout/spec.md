# 402. Give the simulator's analytic-circle test explicit timeout headroom

Status: written for issue #1028; test-only reliability fix, with no change to rendering or existing drawing contracts.
Class: bug
Domain: web-ui
Parent: docs/product-spec.md
Derives from: [product specification](../../docs/product-spec.md) sections 7.1 (the simulator) and 13 (per-layer Vitest checks), and [design-tree](../../docs/design-tree.md) R5.Q4 (frontend tooling) and R5.Q6 (cross-cutting tests).

## 1. Goal

Keep the simulator's analytic-circle clipping comparison from depending on Vitest's default five-second timeout. The issue reports a normal duration of 4407 ms and a timeout at 5000 ms under concurrent suite load. Give this one expensive reference-loop test more time without reducing its coverage or widening the timeout of unrelated tests.

The local choice is an explicit 20,000 ms timeout: over four times the reported normal duration, still bounded, and reversible in one test declaration. This is headroom for the reported load variation, not a guarantee under arbitrary host contention. No new rendering behavior is requested, so this spec does not amend the simulator engine's pixel-correctness criteria.

## 2. Out of scope

- Optimizing the reference loop or the simulator's circle implementation.
- Reducing iteration counts, changing random ranges or seeds, replacing randomized comparisons, or dropping filled or outlined coverage.
- Changing package-wide or root Vitest configuration, global timeout defaults, workspace scripts, CI, or scheduler concurrency. The general suite-load issue is #545.
- Any user-visible change, drawing API change, new dependency, or hardware verification.

## 3. Acceptance criteria

- AC-1. **Explicit timeout on the expensive test.** Given the test named `of any radius, centred inside or outside the layer, equal the loop when clipped (analytic clipping)` in the simulator's shape tests, when Vitest registers it, then its declaration specifies a timeout of 20,000 ms using Vitest's per-test timeout argument, with a short comment explaining the expensive reference-loop comparison and headroom for concurrent suite load. It no longer relies on the default 5000 ms timeout.
- AC-2. **All existing comparisons remain.** Given that test, when it runs, then it still performs 60 iterations, obtains each centre coordinate from `rnd(-70, 90)` and each radius from `rnd(0, 120)`, and compares both filled and outlined `Layer.circle` results against `clip(refCircle(...))` using the existing pixel-set equality assertion. Its title, random generator, initial seed, reference helpers, clipping helper, and test body stay unchanged; it is neither skipped nor made conditional.
- AC-3. **The relaxation is local.** Given the implementation diff, when its changed paths and contents are read, then only the named test's declaration and its explanatory comment change. All other tests, simulator runtime sources, scripts, and Vitest configurations remain unchanged, and the simulator's existing shape tests remain enabled in the required suite.

## 4. Interfaces and files

- `web/simulator/src/shapes.test.ts`: AC-1 adds the explicit timeout and explanation to the named test; AC-2 and AC-3 preserve its body and the rest of the file.

There is no public interface change and no sensitive implementation path. In particular, web/simulator/vitest.config.ts and the root vitest.config.ts are unchanged and are not authorized implementation paths.

Repository-wide searches for the changed file's name and the test's title and analytic-clipping wording found no external test asserting their contents that needs to change. The affected regression test is the existing comparison itself; no additional test file is required. The root web checks already invoke the simulator package's test script and need no change.

## 5. Verification

- CI's required `test` check runs the root suite, whose existing web checks invoke the simulator's test script. The simulator shape tests, including the 60-case analytic-clipping comparison in both modes, must pass. This uses the existing equality assertions rather than a new timing benchmark.
- The implementation stage runs the repository-prescribed affected-test command before completion and reports its chosen mode and output. A package-local run of the existing shape-test file is suitable while editing; no acceptance criterion depends on a one-off timing measurement.
- Review reads the supplied changed-path list and diff: the implementation changes only the named declaration and explanatory comment, passes 20,000 ms as the per-test timeout, preserves the full test body and helpers, and does not change any configuration, other timeout, assertion, or runtime source. Review reads the required check conclusions; it has no command to run.

## 6. UI design

Screens: none

This spec needs no design decision: it changes only a test's execution allowance. Every page, state, viewport, simulator frame, and interaction remains as it was.

## 7. Open decisions

None.
