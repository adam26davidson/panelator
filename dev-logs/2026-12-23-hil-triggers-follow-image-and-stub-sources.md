# 2026-12-23: HIL triggers follow the sources of the image and the stub (issue #988, spec 394)

## Built
- `.github/workflows/hil.yml`: `pull_request.paths` and `push.paths` hold the sixteen globs, with a comment above the first list.
- `agents/scheduler.yaml`: `firmware.paths` holds the same sixteen.
- `tools/hil/test/workflows.test.ts` asserts the sixteen; `tools/scheduler/test/firmware.test.ts` covers AC-3 and AC-4 (sixteen sources, eleven non-sources for the matcher, twenty plus six for the skip).
- `tools/README.md` and `firmware/README.md` state the rule.

## Test with only the workflow changed
`tools/scheduler/test/config.test.ts` "holds for the files on disk" failed, naming the added globs (output filtered to the relevant lines):

```
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
 FAIL   tests  tools/scheduler/test/config.test.ts > firmware.paths equals the HIL workflow's filter (spec 291 AC-2) > holds for the files on disk
+   "backend/crates/wire/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "backend/Cargo.toml is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "backend/build-relay-stub.sh is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "sdk/rust/build-widgets.sh is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "sdk/rust/panelator-widget/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "sdk/conformance/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "widgets/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "Cargo.toml is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "Cargo.lock is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "rust-toolchain.toml is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   ".cargo/config.toml is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
+   "backend/crates/wire/** is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "backend/Cargo.toml is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "backend/build-relay-stub.sh is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "sdk/rust/build-widgets.sh is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "sdk/rust/panelator-widget/** is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "sdk/conformance/** is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "widgets/** is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "Cargo.toml is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "Cargo.lock is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   "rust-toolchain.toml is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
+   ".cargo/config.toml is missing from firmware.paths of agents/scheduler.yaml (in on.push.paths)",
      Tests  1 failed | 18 passed (19)
```

After the agents/scheduler.yaml change it passes (19 of 19), and firmware.test.ts passes (27 of 27).

## HIL check
The PR changes the workflow, so it is a firmware PR and its `hil` check is required. It had not reported when this log was written. No panel check is asked for: the rig has no panel (hardware/status.yaml).

## After the merge
The scheduler restarts itself (agents/ changed). A PR open at the merge that changes only added sources gets its HIL run on its next push, or on a workflow_dispatch of its branch (spec 394 section 4).
