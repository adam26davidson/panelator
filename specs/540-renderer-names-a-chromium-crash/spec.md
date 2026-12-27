# 540. The design renderer names a crash of Chromium as a crash, not a story error

Status: written 2026-12-27 for issue #1632. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks no other spec: spec 029 AC-5 still holds as written (a story that
throws and a screen with no story still exit non-zero naming it), and this
spec adds the case AC-5 does not describe, a browser that crashes. Not a
correction of a landed spec (spec 200): no landed criterion asks how a crash
of Chromium is reported.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (agents resolve every blocker that is not the maintainer's) and 9
("Design first"); [029-design-stage](../029-design-stage/spec.md) AC-5 (the
renderer) and AC-6 (the fixture test);
[461-rustc-crash-on-the-pipeline-host](../461-rustc-crash-on-the-pipeline-host/spec.md),
the record of the same host's compiler crashes in the same weeks.

## 1. Goal

On 2026-12-23 `tools/design-stage/test/render.test.ts` failed its first test
with `page.evaluate: Target crashed`, raised at
`tools/design-stage/src/render.ts:178`, in three runs of the `pi` fallback
harness, also when the file ran alone. The issue asks three things: whether
the fallback harness or a state of the host crashed Chromium; that the
renderer be usable from every harness a stage may run on; and that a crash
say what it is.

### What was checked

By the spec stage on the pipeline host (`adam-t480`) on 2026-12-27, in the
worktree of this issue at `main` bf40cbca, itself a run of the fallback
harness on Claude. Times are UTC unless marked.

- **The core dumps** (`coredumpctl`). On 2026-12-23 the host kept 48 core
  dumps of `chrome-headless-shell` from the Playwright cache
  (`chromium_headless_shell-1248`), the first at 11:41:30 and the last at
  20:19:57. Every one is a renderer process (`--type=renderer`) that died
  with SIGSEGV (`SEGV_MAPERR`). 34 lie in the systemd scopes of stage runs
  without the `-fallback` suffix, all of the Claude harness, 14 in the scopes
  of `-fallback` runs of the `pi` harness. The first of them is in
  `panelator-stage-907-fix-1-20261223T113156`, a Claude run, before any of
  the three runs the issue names had started its suite.
- **An earlier episode.** On 2026-12-18, between 12:35 and 18:18, the host
  kept 108 dumps of the same binary, 106 of them renderers that died with
  SIGTRAP, all in the scopes of Claude runs. Those are the days of spec 461's
  compiler faults; on 2026-12-19 and 2026-12-20 `node` died with SIGILL,
  SIGSEGV and SIGABRT and `rust-lld` with SIGBUS. The host has run one boot
  (kernel 7.3.8) since 2026-12-14 20:36, so neither episode began or ended
  with a reboot or a kernel change.
- **The runs' records.** Of the stage runs of 2026-12-23 whose records hold
  the error at `render.ts:178` as a test failure, Claude runs (among them
  981-implement at 14:00, 988-implement at 14:49, 987-fix at 15:28 and
  1011-implement at 19:03, which also ran the file alone with the same
  result) fail with it as the three `pi` runs do. After 20:19 the whole suite passes
  on both harnesses: 1627-fix at 21:22 (Claude, 214 files),
  1046-implement at 22:12 and 1061-implement at 22:12 (`pi`, 214 and 212
  files).
- **Today.** `pnpm exec vitest run tools/design-stage/test/render.test.ts`
  passes in this run (2 passed, 12 s), and again with `CI=1`. `CI` and the
  stage deadline are the variables the `pi` adapter's runs name in their
  command records; this run's record names both too.
- **The launch.** The dumps' command lines show that Playwright's default
  launch already passes `--no-sandbox` and `--disable-dev-shm-usage`, so
  neither the sandbox nor `/dev/shm` is in play, and no launch option of
  `chromium.launch()` at `render.ts:131` would remove one.

So it is the host, not the harness. Chromium's renderer crashed on the host
from 11:41 to 20:19 on 2026-12-23 for every harness, and has rendered on
both since. Like spec 461, this spec does not name the cause: the evidence
narrows it to the host (its memory or kernel, or a state such as a full
temporary directory) and rules out the harness, the renderer's code and its
launch options. The renderer is already usable from every harness, so no
harness and no launch option changes.

What remains is the third ask. Today a crash reaches the design agent and
the test's reader as Playwright's own words, `page.evaluate: Target
crashed`, with no story or viewport and nothing that tells it from a fault
of the story. A design agent that reads it may change a story that has no
fault. This spec makes the renderer name the crashed process, the story and
the viewport, say that the story is not at fault, and point at the host's
core dumps.

## 2. Out of scope

- The cause of the host's crashes, and any change to the host.
- A retry of a crashed render *(agent's call)*. On 2026-12-23 every render
  in the window crashed, the isolated runs included, so a retry would have
  doubled each run's time and passed none; and a retry that passes would
  hide the next episode, which the named error is there to show.
- A change to `chromium.launch()`'s options, to the harnesses or to the
  stage prompts. The error's own text tells the agent what it is, so the
  design stage's instructions do not change.
- Extending spec 461's host check (`rustc-faults.ts`) to Chromium's dumps.
- A test that crashes a real Chromium *(agent's call)*. Every crash writes a
  core dump on the pipeline host, where the CI runner also runs, and those
  dumps are the evidence the new error points to; a test that crashed
  Chromium on every `pnpm test` would fill that record with its own crashes.
  The classification is tested as a function instead (AC-2), and its wiring
  into `shoot` is judged by reading (AC-3).

## 3. Acceptance criteria

- AC-1. **A named error.** Given `tools/design-stage/src/render.ts`, then it
  exports a class `RendererCrashError` that extends `Error`, whose `name` is
  `"RendererCrashError"`, and which carries `process` (`"renderer"` or
  `"browser"`), `story` (the story id) and `viewport` (the viewport's name,
  as in `tools/design-stage/src/viewports.ts`). Its message:
  - starts with `Chromium's renderer process crashed while rendering story
    <story> at viewport <viewport>` for `process: "renderer"`, or with
    `Chromium's browser process exited while rendering story <story> at
    viewport <viewport>` for `process: "browser"`;
  - then holds `this is not an error in the story`;
  - then holds Playwright's own message of the failure that revealed the
    crash (for example `page.evaluate: Target crashed`);
  - then holds `coredumpctl list chrome-headless-shell` and `spec 540`, as
    where to look when the crash repeats, since a repeated crash is a state
    of the host;
  - and, apart from the carried Playwright message (or the carried story
    error `story <id> threw: <detail>` when the page crashed after the
    story check, which is quoted as it is), the text the error adds holds
    neither `threw` nor `has no story`, the words of spec 029 AC-5's two
    story errors.
- AC-2. **The classification.** Given the exported function
  `renderFailure(error: unknown, ctx: { story: string; viewport: string;
  pageCrashed: boolean; browserConnected: boolean }): unknown` in
  `tools/design-stage/src/render.ts`, then:
  - with `browserConnected: false` it returns a `RendererCrashError` with
    `process: "browser"`, whatever the error;
  - else with `pageCrashed: true`, or with an `Error` whose message contains
    `Target crashed`, it returns a `RendererCrashError` with `process:
    "renderer"`; the message test covers a crash whose `crash` event Node has
    not yet received when the rejected call returns;
  - else it returns `error` itself, unchanged, so a story error, a timeout
    and every other failure keep their message.
  The returned error's message carries the original error's message (its
  `String(error)` when it is no `Error`) as AC-1 says.
- AC-3. **The wiring.** Given `render` and `shoot` in
  `tools/design-stage/src/render.ts`, then each page that `shoot` opens
  records its `crash` event, and every failure from the page's steps
  (`goto`, both `evaluate` calls, `waitForFunction`, the error-message
  locator and `screenshot`) is passed through `renderFailure` with the
  story's id, the viewport's name, whether that page emitted `crash`, and
  `browser.isConnected()`, and the result is thrown. The error `story <id>
  threw: <detail>` that `shoot` throws itself for a story error reaches the
  caller with the message it has today (`renderFailure` returns it unchanged
  while the page has not crashed and the browser is connected). When the browser has
  disconnected, `render`'s `finally` still closes the server and removes the
  build directory, and a failure of `browser.close()` there does not replace
  the `RendererCrashError`. `tools/design-stage/src/cli.ts` prints the
  error's message and exits 1, as it does for every error today.
- AC-4. **The tests.** Given `tools/design-stage/test/render.test.ts`, then it
  holds, beside its two tests, which stay as they are, tests of
  `renderFailure` and `RendererCrashError` that start no browser:
  - an `Error("page.evaluate: Target crashed")` with `pageCrashed: false` and
    `browserConnected: true`, for story `sample--default` at viewport
    `desktop`, gives a `RendererCrashError` with `process: "renderer"` whose
    message starts with `Chromium's renderer process crashed while rendering
    story sample--default at viewport desktop`, holds `this is not an error in
    the story`, `page.evaluate: Target crashed`, `coredumpctl list
    chrome-headless-shell` and `spec 540`, and does not match `/threw|has no
    story/`;
  - an `Error("page.screenshot: Timeout 30000ms exceeded")` with
    `pageCrashed: true` gives `process: "renderer"`;
  - any error with `browserConnected: false` gives `process: "browser"`, whose
    message starts with `Chromium's browser process exited while rendering
    story`;
  - an `Error("story sample--default threw: boom")` with `pageCrashed: false`
    and `browserConnected: true` is returned as the same object.

## 4. Interfaces and files

- `tools/design-stage/src/render.ts`: `RendererCrashError` (AC-1),
  `renderFailure` (AC-2) and the wiring in `shoot` and `render` (AC-3). The
  rendering itself, the launch, the viewports and the PNGs' `panelator-render`
  chunk do not change.
- `tools/design-stage/test/render.test.ts`: the tests of AC-4. Its two
  existing tests keep their titles and assertions.

No path of the implementation is sensitive, and the knip configuration of
the package already takes its test files as entries, so the two new exports,
used by the tests, need no change there. The searches for tests that pin the
change (the file name render.ts, `render(`, `story .* threw`, `Target crashed`, across
`tools/`, `web/` and `agents/`) find only
`tools/design-stage/test/render.test.ts`, whose existing assertions stay
true; the HIL workflow test names the package's commands and is unaffected,
since no command changes.

## 5. Verification

- `pnpm test` runs `tools/design-stage/test/render.test.ts`, whose AC-4 tests
  hold AC-1 and AC-2 without a browser, and whose first test still renders
  the fixture on a host where Chromium runs, as on CI's runners. CI's
  required `test` check carries both.
- The package's `typecheck` and `lint` scripts (CI's `node-e2e` job) hold
  the new exports' types and that knip finds them used.
- The review checks AC-3 by reading `shoot` and `render`: the `crash`
  listener on each page, the steps whose failures pass through
  `renderFailure`, the story error's unchanged message, and the `finally` that closes the server and
  removes the build directory when `browser.close()` fails.
- The review checks, on the list of changed files it is handed, that the
  implementation changes only the two files of section 4.
- The implement stage may, as a check of its own, crash a page by hand once
  (for example `page.goto("chrome://crash")` in a scratch script) to see the
  message; it reports that in the pull request's description, and no
  criterion rests on the report.

## 6. Open decisions

None.
