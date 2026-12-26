# 478. Keep a HIL run's full, redacted console and relay-stub evidence

Status: proposed. Amends [spec 106](../106-firmware-project-and-hil/spec.md) AC-10 (a second, publication-safe evidence artifact); spec 106 is built (issue #428 is closed).
Class: tooling
Domain: firmware
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) sections 2 and 5 (agents resolve operational problems; firmware owns its verification); [spec 106](../106-firmware-project-and-hil/spec.md) AC-10 (the HIL result contract).

## 1. Goal

A passing HIL run must leave readable evidence of what its tests saw, not
only their pass/fail messages and the console's head and tail. Issue #1386
records that spec 247's requested time-test lines and stub events could not
be quoted from a passing run. The console is cut to 32 KiB and may be cut
further to fit the check output; most passing tests retain little in their
messages, and the stub's events are not part of the console at all.

Keep a second artifact containing the full publication-safe console and the
relay-stub events. This chooses the issue's whole-console option rather than
expanding every test message: an unexpected diagnostic in the middle must
also survive. The JSON result, its limits, the check's output and the
scheduler's reading of it stay compatible. "Full" never means raw: existing
secret redaction, MAC masking and frame-payload withholding still apply.

[Spec 309](../309-hil-claim-push-frame/spec.md) AC-6's per-step message evidence
continues unchanged. [Spec 247](../247-firmware-board-time/spec.md) section 6's
request to quote the time tests' board lines and stub events becomes possible
without changing its tests' pass rules or requiring longer messages.

## 2. Out of scope

- Firmware behaviour, test order, assertions, timeouts, flashing, resets,
  last-good selection and outcome classification (except inability to write
  the new required evidence file is a harness failure).
- Changes to schemas/scheduler/hil-result.json, result fields, LOG_LIMIT,
  cutLog, fitResult, the 65,535-character check-output limit, or summary
  fitting. The compact result remains the machine-readable check contract.
- Fetching artifacts into scheduler history, changing the failure excerpts
  addressed by issue #1255 / spec 453, or automatic artifact interpretation.
- Backend logs, HTTP bodies, page content, frame-dump payloads, private keys,
  NVS images, command environments or other new sources of captured data.
- A raw disk spool, host-side archive, new cache/state store, recovery dataset,
  new external service, or changed repository artifact-retention settings.
- Evidence for text never read by the harness, optical checks, or an artifact
  from a process killed before it can finalize safely. No local physical
  action is needed to implement or test this change.

## 3. Acceptance criteria

- AC-1. **A separate evidence contract.** Given a CLI `run` invocation reaches
  the harness, when it finishes normally or through a handled harness error,
  then it writes the compact result as before and a UTF-8 evidence file,
  default `hil-console.log` in the working directory. `--console-log <path>`
  selects that file for local use and isolated tests. The evidence file has
  a header naming the same `sha`, `run_id` and `kind` as the run, a labelled
  console section and labelled relay-stub sections. It is not embedded in
  the JSON, the check summary or the job's standard output. Given no board
  text or no relay stub was observed, then the corresponding section says
  so, rather than suggesting that another run's evidence applies.

- AC-2. **The console's middle survives.** Given the run has read console
  text, when its evidence is finalized, then the console section contains
  the whole logging representation collected for that run before any
  `cutLog`, `tailCut` for the result, or `fitResult` operation, in source
  order. No size cap or head/tail selection is applied to this section.
  The existing normalization and safety withholding by `Log` remain:
  carriage-return normalization, omission of empty lines, frame-dump
  placeholders and their existing repetition suppression are not evidence
  loss under this criterion. Flasher diagnostics already added to that log
  remain included and redacted. Board console across all resets and network
  write-backs of the image under test is included, not only the last boot.
  A successful restore's separate console stays excluded, and a failed
  restore contributes only its labelled, bounded diagnostic tail, exactly
  as [spec 262](../262-hil-log-keeps-image-under-test-console/spec.md) AC-1
  requires; this artifact is not a new capture of the restored image.
  Soak/build-failed reads retain all the text they read, with no claim that
  it came from an image flashed by that run.

- AC-3. **The stub's events survive too.** Given tests start relay stubs
  through the run's relay rig, when finalizing after stub shutdown, then the
  evidence contains every event retained by each successfully started stub,
  including events not consumed by a wait, events of stubs stopped by an
  intermediate restart or `stopAll`, and events observed during shutdown.
  Each stub has a run-local ordinal and the name of the test that started
  it (`started_by`, not a claim that every event belongs to that test).
  Its events retain source order, represented as one redacted JSON object
  per line under that stub's heading. Stubs remain represented even if
  they have no events. No event-count or byte tail is taken. In particular,
  all five stub lifetimes of the three passing time tests are represented,
  with their `time` events wherever those were observed. This requires no
  change to those tests' assertions or messages and no capture of command
  arguments, certificate generation output or stderr as a new data source.

- AC-4. **Only publication-safe content reaches disk.** Given any evidence
  collected earlier in the run, when it is published, then it passes through
  the same publication policies as result messages and logs: the rig's
  network names, passphrase and host address are replaced, MAC addresses
  are masked, dump payloads are withheld, and every value registered with
  `registerSecret` is retroactively removed, including values learned
  after capture. Host discovery uses the full collected console, not only
  the compact result's head/tail, so a `panelator net config=ok host=...`
  line in the discarded middle still protects that address everywhere in
  the artifact. The final known secret set applies to every console and
  stub section, also when a later test or cleanup fails. Stub-event values
  containing JSON escapes must be scrubbed too; serialization is not a
  way around redaction. Non-secret diagnostic fields such as `unix_ms`,
  timezone/rule, status counters and test/stub identities remain readable.
  Raw `Board.lines()` and raw stub events remain private test inputs;
  redaction neither mutates them nor changes what the tests judge.
  Only finalized sanitized text may be written to the evidence file or
  any staging file. No raw tee, raw attachment, raw fallback, or printing
  of file contents to the job log is introduced.

- AC-5. **Current-run lifecycle and failures.** Given the self-hosted runner
  reuses its checkout, when a new invocation starts, then any prior file at
  the selected evidence path is removed before configuration validation,
  check creation or board work can fail. The workflow also clears its fixed
  output path immediately after checkout, before dependency setup and the
  first harness command. Given a handled early exit (absent board, lock
  timeout, failed build, failed flash or serial error), then finalization
  publishes only that invocation's safely collected evidence and identity,
  explicitly noting an empty source where appropriate. Finalization occurs
  after cleanup and restoration for paths that perform them; when the
  board lock was obtained, the evidence write is inside its lifetime.
  Given writing the evidence file fails, then the run cannot report pass:
  it uses the existing harness-failure result/check path with a redacted
  diagnostic, releases its resources, and leaves no partial final evidence
  file. Given validation/check setup fails before the harness can finalize,
  or the process is killed, then no artifact is promised; stale or raw
  evidence must not be published in its place. `complete-failed` preserves
  an already finalized current-run file and neither reconstructs full
  evidence from the compact JSON nor copies an old file into it.

- AC-6. **A second artifact on success and failure.** Given the board job
  reaches its upload steps, when it uploads artifacts, then it still uploads
  only `hil-result.json` as `hil-result` and additionally uploads only
  `hil-console.log` as `hil-console`, with `if: always()` for both. The new
  upload tolerates an absent file on paths unable to finalize; it uploads
  no directory, wildcard, temporary file or private input. It uses the
  existing artifact action and ordinary repository retention. A final
  always-run cleanup removes the new output and any sanitized staging
  file from the checkout after the upload attempt; the existing git-prune
  step stays last. This is a worktree-local transient output, not a
  persistent store on the delivery host: nothing writes it into the HIL
  cache, scheduler state or another host directory for future runs. The
  only retained copy is the ordinary GitHub run artifact. Trigger filters,
  fork exclusion, check naming, permissions and concurrency stay unchanged.

- AC-7. **Regressions hold the publication boundary.** Given the existing
  board/relay fakes, when CI's required `test` check runs the harness tests,
  then tests cover all of the following without opening physical hardware:
  1. A passing run whose consumed console exceeds 32 KiB retains distinctive
     early, middle and late lines in the evidence file; the middle line is
     absent from its compact result. Its JSON still validates and its posted
     check text equals the written JSON within OUTPUT_LIMIT, including an
     escaping-heavy case which exercises `fitResult`'s further reduction.
  2. A passing scripted time-test sequence leaves the board lines used by
     `time-set`, `time-rule` and `time-cert-dates` and the events of all their
     stubs readable, independent of the compact log's cut. Assert actual
     time/tz/status and event values, not just section headings. A repeated
     stop/restart does not lose an earlier stub's events; a shutdown event
     and an event not requested by a wait are kept in source order.
  3. Network values, a MAC, frame-dump data and a secret captured before its
     late registration are absent from actual files and staging outputs,
     result messages, check output and CLI output, on pass and handled
     failure paths. A host-discovery line exists only in the console's
     dropped middle. Escaped event string values receive the same protection.
     Useful time evidence remains. Raw test inputs remain available unchanged.
  4. An early handled failure produces current identity/partial evidence;
     startup failure cannot expose a seeded stale output. An injected
     evidence-write failure cannot pass, publish a partial final file or
     bypass secret redaction, and does not strand a lock or live stub.
     `complete-failed` does not overwrite finalized evidence.
  5. Workflow assertions pin the two exact artifact paths/names, unconditional
     upload and cleanup, startup clearing before setup, preservation of the
     old result upload and the existing final prune step.

- AC-8. **Finding the evidence is documented.** Given a person reading the
  HIL documentation, when they need lines from a passing run, then it names
  the `hil-console` artifact and file, their console/stub layout and run
  identity, `--console-log`, the redaction/withholding rules, ordinary run
  retention and the limits of partial or interrupted runs. It distinguishes
  this full evidence from the still-bounded `hil-result` and explains that
  spec 247's time-test evidence can be quoted from the former. It promises
  neither an unredacted transcript nor that every serial byte was read.

## 4. Interfaces and files

Implementation scope (paths here authorize changes, not raw evidence files
to commit):

- `tools/hil/src/run.ts`: AC-1 to AC-5; collect pre-cut logging text and
  every started stub, associate the starting test, finalize after cleanup,
  reuse final publication redaction, and expose an injected evidence writer
  alongside the result writer. Existing callers without a writer may keep
  their test-only behaviour; CLI runs always supply one.
- `tools/hil/src/evidence.ts`: optional new helper for AC-1 to AC-5's format,
  structured event sanitization and safe file publication. No raw spool.
- `tools/hil/src/cli.ts`: AC-1, AC-5; the output-path flag, startup clearing,
  evidence writer and fail-closed write handling without changing check JSON.
- `.github/workflows/hil.yml`: AC-5 and AC-6's clearing, upload and removal.
- `tools/hil/test/run.test.ts`: AC-2, AC-3, AC-5 and AC-7; full-console and
  stub-lifetime evidence, early failures, restoration separation and locks.
- `tools/hil/test/cli.test.ts`: AC-1, AC-4, AC-5 and AC-7; actual output files,
  current-run lifecycle, output fitting and evidence-write failures.
- `tools/hil/test/network.test.ts`: AC-3, AC-4 and AC-7; full-context network
  redaction and structured/escaped event values.
- `tools/hil/test/portal-publication.test.ts`: AC-4 and AC-7; extend the
  existing late-secret/error publication regressions to the evidence sink.
- `tools/hil/test/fakes.ts`: AC-3 and AC-7; fake evidence capture, multiple
  stub lifetimes, shutdown events and long consumed console fixtures as needed.
- `tools/hil/test/evidence.test.ts`: optional new focused tests of AC-1 to
  AC-5 and AC-7's format, sanitization and file publication.
- `tools/hil/test/workflows.test.ts`: AC-6 and AC-7; extend the existing
  board-job result-upload assertions to distinguish the two exact artifacts
  and pin clearing/cleanup order without weakening the current assertions.
- `tools/README.md`: AC-8; document full evidence beside the HIL instructions.

The searches for spec 106 AC-10 and for run.ts, cli.ts, hil.yml and their
current result/upload literals found the result/check tests in cli.test.ts
and the board workflow tests in workflows.test.ts; these gain assertions.
The existing Log/LiveBoard, network and portal publication tests establish
the redaction boundary. Other suites' imports of these sources require no
changed assertions: board/test interfaces and test decisions are preserved.
The existing pure result-cutting/fitting tests continue unchanged; the new
CLI tests demonstrate that those cuts do not touch the second file. There
is no implementation change to tools/hil/src/suite/time.ts,
tools/hil/src/result.ts, tools/hil/src/board.ts or the relay binary/interface.
No recovery catalog/register change is needed: no persistent delivery-host
store is added, moved or reclassified.

## 5. Technical choices

- **Full evidence rather than enlarged messages** *(agent's call)*. The
  issue allows either. Per-test selections would require maintaining a
  selection for every diagnostic and still discard unexpected middle lines.
  A second artifact preserves these without risking `fitResult` replacing
  an oversized collection of test messages with a harness failure.
- **Retain stub objects at the run boundary** *(agent's call)*. The run
  already mediates the relay rig. Keeping references across stop/restart
  and reading their event collections after shutdown needs no backend
  change and covers passing tests as well as failures. Source-labelled
  sections promise order within each source, not a fabricated global
  ordering of board and process events.
- **Publish at the end, not by raw tee** *(agent's call)*. The harness can
  learn secrets late. Final sanitization over the complete evidence is
  necessary; an interrupted run may lack the artifact rather than exposing
  raw values. The existing Log representation already withholds frames
  and masks MACs, but full network and registered-secret redaction is still
  required before any output is written.

## 6. Verification

- CI's required `test` check runs AC-7's fake-hardware regressions and the
  existing result/schema, time-suite, publication and workflow tests. The
  implementation runs the repository-prescribed test command and reports
  its selected mode and outcome in the PR description. Typechecking of the
  HIL package remains part of CI as before.
- The existing HIL workflow on the implementation PR exercises the added
  artifact path on its configured rig. The implement stage may quote a
  finalized artifact's identity and redacted time lines/events in the PR
  description when a run is available; if the run never reaches those
  tests, it records that limitation, not inferred time evidence. Automated
  tests, not the presence of that prose, hold the new artifact contract.
  No manual serial access, flash, wiring or optical/on-panel action is
  requested. hardware/status.yaml remains the dated source for rig wiring.
- Review reads the supplied diff, tests and required-check conclusions to
  verify the full evidence is captured before compact cutting, stub
  lifetimes survive intermediate cleanup, all disk publication uses the
  final redaction boundary, and upload scope includes no private files.
  It reads the documentation and verifies no schema, scheduler, test
  assertion or safety-withholding contract was relaxed. Review runs no
  commands and treats PR command reports as claims, not independent proof.

## 7. Open decisions

None.
