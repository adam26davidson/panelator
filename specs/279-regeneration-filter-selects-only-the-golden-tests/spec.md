# 279. The golden frames' regeneration command selects only the per-scene golden tests, and a test keeps it so

Status: written 2026-12-15 for issue #546; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks no spec: no criterion of a landed spec is superseded or amended.
Not a correction of a landed spec (spec 200): no landed criterion says which
tests the regeneration command selects, so AC-2's check is behaviour that no
landed spec's criteria describe.
Class: bug. Domain: widget (the work lies in `sdk/`). No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": the golden frames belong to the ABI child;
"Checks arrive with the layer");
[design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance and golden
pixel tests);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-12 (a host test checks
the conformance directory's consistency) and AC-15 (one golden test per
scene, which writes the golden files under `PANELATOR_BLESS=1`);
[spec 116](../116-widget-abi-host-rules/spec.md) AC-10 and
[spec 216](../216-first-builtin-widget/spec.md) AC-13 (what the conformance
README's "Regenerating frames" section says of the command).

## 1. Goal

`sdk/conformance/README.md` gives this command for regenerating the golden
frames:

```
PANELATOR_BLESS=1 cargo nextest run -p panelator-test-host golden_
```

A positional filter of `cargo nextest run` selects every test whose name
contains the filter's text. In `sdk/rust/test-host/tests/golden.rs` that is
the eight per-scene tests (`golden_spike_clock` to `golden_clock_zones`; the
issue counted four, before spec 216 added the clock's) and also
`the_golden_directory_is_consistent_with_the_scenes`, whose name contains
`golden_` in the middle.

Under `PANELATOR_BLESS=1` each per-scene test removes `golden/<scene>/` and
writes it again. nextest runs each test in its own process, several at a
time. The consistency test has no check of `PANELATOR_BLESS`: for each scene
it reads `frames.json`, lists the directory and reads each PNG, unwrapping
every result. So while the command runs, the consistency test can find a
directory missing or half written and fail, and the command that the README
gives for regenerating frames then exits non-zero although the frames it
wrote are right. Whether it fails depends on timing.

After this spec the command selects the eight per-scene tests and no other
test. The consistency test has a name the filter does not match, and a test
fails when any function or module of the package gets a name that the filter
would match.

### What was checked (spec agent, 2026-12-15, `main` at 4ec60f91)

Read, not run: `rustc` crashed in the spec stage's session, so
`cargo nextest list` could not be run there. The test names, the removal and
rewrite under bless (`golden_test`) and the consistency test's unguarded
reads are as the issue says, in `sdk/rust/test-host/tests/golden.rs`. A
search of `sdk/rust/test-host/src/` and `sdk/rust/test-host/tests/` finds
three kinds of name containing `golden_`, all in that file: the eight
per-scene tests, the consistency test, and the helper `golden_test`, which is
not a test. The consistency test's name appears nowhere else in the
repository. The implementation records what the command selects before and
after its change (section 5).

## 2. Out of scope

- **A check of `PANELATOR_BLESS` in the consistency test** (the issue's
  second direction). It would make the test pass without checking anything
  whenever the variable is set, which narrows what spec 107 AC-12 asks of it,
  and it would leave the command reporting a ninth test that did nothing. The
  rename removes the test from the command instead.
- **A different filter in the README** (the issue's third direction).
  `golden_spike` would leave out the four clock scenes, and an expression
  filter would change the command that spec 116 AC-10 and spec 216 AC-13
  describe, and the README sentence about the filter beside it. The command
  and the README stay as they are.
- **A run with `PANELATOR_BLESS=1` and another filter, or none.** The README
  gives one command for regenerating frames; this spec makes that command
  select what it should. A run that sets the variable and selects the
  consistency test as well can still fail on it.
- **The golden frames, the scenes and the assets.** Nothing under
  sdk/conformance/ changes.
- **What the consistency test checks.** Its body and its assertions stay; only
  its name changes.
- **The other hosts' readers of the golden directory** (the browser engine's
  Node test, the firmware's table generator). They are run by other commands.

## 3. Acceptance criteria

Definitions. *The package* is `panelator-test-host`; *its sources* are the
`.rs` files under `sdk/rust/test-host/src/` and `sdk/rust/test-host/tests/`,
subdirectories included. *The per-scene name* of a scene is `golden_`
followed by the scene's name with each `-` replaced by `_` (`spike-clock`
gives `golden_spike_clock`). *The scenes* are those of the `SCENES` constant
in `sdk/rust/test-host/tests/golden.rs`, eight today.

- AC-1. **The command selects the per-scene tests only.** The consistency
  test of `sdk/rust/test-host/tests/golden.rs` is named
  `the_committed_frames_are_consistent_with_the_scenes` *(agent's call: the
  name says what the test reads and does not contain `golden_`)*; its body is
  unchanged. Given the package's tests listed with
  `cargo nextest list -p panelator-test-host golden_`, then the list holds
  the per-scene name of each scene, each once, and no other test. Given the
  README's regeneration command, when it runs with the widget modules built,
  then it runs those eight tests and no other, and exits 0. Given
  `cargo nextest run -p panelator-test-host` without `PANELATOR_BLESS`, then
  the consistency test runs under its new name and passes, as before.

- AC-2. **A test keeps the filter's selection.** A test in
  `sdk/rust/test-host/tests/golden.rs` named
  `only_the_per_scene_tests_match_the_regeneration_filter` reads the
  package's sources, collects every name that follows the keyword `fn` or
  `mod` and contains `golden_`, and requires the set of those names to equal
  the set of the scenes' per-scene names. Given a function or a module in the
  package's sources whose name contains `golden_` and is not a per-scene
  name, or a scene with no function of its per-scene name, when the test
  runs, then it fails; the message lists the names that differ and says that
  the regeneration command of sdk/conformance/README.md selects every test
  whose name contains `golden_`. The test's own name does not contain
  `golden_`. The helper `golden_test` gets a name without `golden_`, so that
  the test passes. *(Agent's calls: the check reads the sources because a
  test cannot list the tests of the package's other binaries. It counts every
  function and module, test or not, and need not parse Rust, so a helper or a
  commented-out function with such a name fails it too: a check that is
  stricter than the filter is simple and cannot miss a test, and the cost is
  choosing another name. Modules count because nextest matches the filter
  against a test's whole name, its module path included.)*

- AC-3. **The naming rule is written where the tests are.** The comment at
  the head of `sdk/rust/test-host/tests/golden.rs` says that the regeneration
  command selects by the text `golden_`, that only the per-scene tests may
  have it in their names, and which test checks this.

- AC-4. **Nothing else changes.** Given the pull request, then nothing under
  sdk/conformance/ differs from `main`, the README included; the eight
  per-scene tests keep their names and what they do, with and without
  `PANELATOR_BLESS`; no test of the package is removed, and no assertion of
  one is removed or loosened; and no test reads `PANELATOR_BLESS` that did
  not read it before.

## 4. Interfaces and files

- `sdk/rust/test-host/tests/golden.rs`: the consistency test's name (AC-1),
  the new test and the helper's name (AC-2), the head comment (AC-3). It is
  the only file the implementation changes.

The tests that pin what this spec changes: the change is to a test file, and
a search of the repository's test files, scripts and workflows for the
consistency test's name and for `golden_test` finds them only in that file,
so no other test changes. No criterion of an earlier spec is amended.

No sensitive path (per agents/sensitive-paths.txt).

## 5. Verification

- `pnpm test` from the repository root (through `pnpm test:affected`, which
  runs the whole suite for a diff under sdk/) and `sdk/rust/check.sh` pass;
  both outputs are in the implementation's final message.
- The implementation's PR description quotes the output of
  `cargo nextest list -p panelator-test-host golden_` on `main` (nine tests,
  the consistency test among them) and on its branch (the eight of AC-1).
- The README's regeneration command is run once on the branch, after
  `sdk/rust/build-widgets.sh`: it runs eight tests and exits 0 (AC-1), and
  the PR description says so. `git status --porcelain sdk/conformance` is
  expected to be empty afterwards, since the frames it writes are the
  committed ones; were a file to differ, the implementation restores it,
  commits no such change (AC-4) and records the difference as a finding.
- The test of AC-2 fails when it should: the PR description records two
  deliberate breaks, each made locally and reverted, with the failing test's
  message: the consistency test given back its old name, and one per-scene
  test renamed.
- `git diff --stat main -- sdk/conformance` is empty (AC-4).

## 6. UI design

Screens: none

The spec changes the names of test functions and adds a test over the
package's sources. No widget, scene or host changes, so every frame a widget
or a scene draws is as it was, and no golden frame under sdk/conformance/
changes (AC-4).

## 7. Open decisions

None.
