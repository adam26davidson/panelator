# 426. Dated rig evidence in stage prompts, without opening the serial port

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1196
(its planned child `hardware-rig-context`). Amends no earlier spec and marks
none.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 1 (can this test be run on this rig today), 2 (reported and observed
facts side by side, freshness, the #446 regression, who owns serial access)
and 5 (each producer exercises its summary in a fixture and updates the
tracking guide);
[spec 425](../425-hardware-evidence-summary/spec.md) (the summary, its
freshness rules and the reader of the public record);
[spec 106](../106-firmware-project-and-hil/spec.md) (the HIL harness and how
it finds the board) and
[spec 307](../307-spec-run-is-handed-what-the-issue-cites/spec.md) (the form
in which a stage's input gains a block the scheduler computes).

## 1. Goal

A stage that plans, reviews or checks a question about hardware today has to
remember to read `hardware/status.yaml`, and a stage without a shell cannot
run the read-only probe at all. In #446 a chain asked for a QR scan on a panel
that was not attached. This spec gives each stage whose input concerns the rig
one short paragraph, made on the scheduler's host from the summary of spec
425: the maintainer's last reported wiring with its date and age, what the
read-only probe saw on the rig host and when, whether optical checks can be
asked for, the conflicts between the two, and what none of it establishes.

- **One trusted reader.** A new command in the HIL package looks for a serial
  candidate with the existing `observePort` (a directory listing, never an
  open device), reads the public record, calls `summarize` and prints a
  paragraph rendered from the summary alone.
- **The host is named, not assumed.** An observation counts for the rig only
  on a host the scheduler's configuration declares the rig host, and never on
  a GitHub-hosted runner, where an empty device list says nothing about the
  rig.
- **Every stage kind, the shell-less ones included.** The scheduler runs the
  command when it builds a stage's input and puts the paragraph into the
  prompt, so plan, review and the question check get it without a shell. A
  session resumed later gets a new paragraph that replaces the old one.
- **Never a gate.** The paragraph is context. A failed, slow or refused
  reader gives a fixed sentence that says the evidence is unavailable and
  claims nothing; no stage waits or fails for it, and no HIL verdict, board
  state or check changes.

## 2. Out of scope

- Any change to `summarize`, `readSummary`, the lists, the freshness constants
  or the version of spec 425, and to hardware/status.yaml. The wiring record
  changes only by the maintainer's report, through its own pull request.
- Opening, resetting or flashing the board, selecting a port among several,
  reading a frame, a setup code or a credential, and any change to the HIL
  harness's run, its criteria, its workflow or its verdicts. The probe
  tools/hil/src/rig-status.ts and its output without flags stay as they are.
- The scheduler's board state (spec 070), the board gate and the `hil` check:
  the rig evidence is never read by them and never changes them.
- Events, notifications and the console (`hardware-action-reminders`,
  `hardware-delivery-console`). This spec keeps the observation history those
  children can read (AC-5) and gives the command a JSON output (AC-6); it
  emits no event.
- The prototype, actions and units sections of the summary in a prompt. They
  are not rig evidence; a stage that needs the prototype's state reads the
  record.
- The standing agents and the reflections, which are not stages of a chain.
- AGENTS.md, the profiles' instructions and the decision rules of any stage
  prompt. The sentences there that tell a stage to read the record stay true
  and unchanged.

## 3. Acceptance criteria

The functions, constants and files named here are those of section 4. "The
summary" is the value of spec 425's `summarize`; "the text" is what
`renderRigContext` returns for it. Every test passes its own `now` and its own
fakes for the device listing, the environment, the record and the history
file; none reads `/dev`, the system clock or the real state directory.

AC-1. **The host kind.** Given `declared` (whether the caller passed
`--rig-host`) and an environment, when `hostKind` is called, then it returns
`cloud-runner` when `RUNNER_ENVIRONMENT` is `github-hosted`, or when
`GITHUB_ACTIONS` is `true` and `RUNNER_ENVIRONMENT` is not `self-hosted`;
otherwise `rig-host` when `declared` is true; otherwise `null`. So a
declaration never makes a GitHub-hosted runner the rig host.

AC-2. **What is looked at.** Given host kind `rig-host`, when
`buildRigContext` runs, then it calls `observePort` once and adds the
observation `{ host: "rig-host", observed_at: now.toISOString(), serial }`.
Given `cloud-runner`, the device listing, the existence check and the port
override are never read, and the one entry added is
`{ host: "cloud-runner", observed_at, serial: "unknown" }`, which spec 425
counts in `other_host` and uses for nothing. Given `null`, nothing is read and
no entry is added. In every case no file under `/dev` is opened, no process is
started, and with two or more matching entries (`ambiguous`) the existence
check is not called for any of them: none is selected.

AC-3. **The summary.** `buildRigContext` returns `{ summary, text }`, where
`summary` is `summarize({ now, record, host_observations })` with the record
the caller loaded (`loadPublicRecord` of the command's own repository root)
and `host_observations` the kept history (AC-5) followed by this run's entry.
It passes no `actions` and no `units`, never throws for any record, history
or listing, and writes nothing to the standard streams.

AC-4. **The text.** Given any value `readSummary` accepts, when
`renderRigContext` is called, then it returns lines joined by a line feed, in
this order, each on one line:
1. A first line that starts with `RIG_HEADING`
   (`Rig evidence (panelator-hardware-evidence version 1`), gives
   `generated_at` and says that reported and observed facts are separate.
2. `- Reported wiring:` with the source, `reported_on`, `age_days`, the
   freshness, the devkit, the connection and both attachments (`yes`, `no` or
   `unknown`); or `unavailable` with the section's reason and the statement
   that this is not evidence of any wiring. A `stale` report adds that it is
   history and that its age attaches and detaches nothing.
3. `- Optical checks:` with the value of `optical_checks` (`unknown` when the
   wiring section is unavailable) and that value's sentence from
   `OPTICAL_SENTENCES`: for `unavailable`, that no panel is reported
   attached, that nobody is to be asked to scan a QR code on the panel, read
   a code from it or look at it, and that software questions use protected
   test-frame evidence while optical checks stay unverified; for
   `reported-available`, that this is the maintainer's current report and not
   an observation; for `unknown`, that no optical or on-panel check is
   requested on this evidence and that the wiring is asked about first if one
   is needed.
4. `- Rig host observation:` with the present `serial`, the latest
   observation's `serial`, `observed_at` and `age_s`, the freshness and the
   `last_candidate` time (or that none is recorded). When `latest` is `null`
   it says that no observation from the rig host is at hand and that this
   says nothing about what is connected, and when `other_host` is above zero,
   that a cloud runner cannot observe the rig. A `stale` observation adds
   that it is past and the present state unknown. `absent` adds that it is
   not evidence about a panel or a carrier; `ambiguous` adds that no port is
   chosen, opened or reset.
5. `- Conflicts:` with `none`, or each code of `conflicts` and the statement
   that both values stand as given and that the wiring is asked about, not
   inferred.
6. Only when the summary's `issues` hold an entry for `record`,
   `reported_wiring` or `host_observation`: `- Unread input:` with the sum of
   their counts.
7. `LIMITS_LINE`: a serial candidate does not establish board identity, an
   attached carrier, ribbon or panel, external power or visible output; a HIL
   run establishes what its commit's tests compared, never optical output;
   only the HIL workflow opens, resets or flashes the board; wiring changes
   only by the maintainer's report in the record.

Every character of the text is a line feed or matches
`[A-Za-z0-9 .,:;()'/_-]`. Every part of the text that is not a fixed sentence
of the module is a string or number of the summary, so each is a member of
spec 425's lists, a day, an instant or a bounded integer. The text is at most
`MAX_RIG_TEXT_BYTES` (3072) bytes for every summary; a test builds the longest
case of every line together and holds the bound. The text names no prototype
gate, action or unit count. `renderRigContext` imports nothing but spec 425's
summary module, reads no clock and never throws for an accepted summary.

AC-5. **The observation history.** Given `--history <file>`, when the command
runs, then it reads the file as a JSON array of
`{ host, observed_at, serial }`; a missing, unreadable or malformed file, one
longer than 65536 bytes and an entry that is not a mapping of exactly those
three keys with `host` `rig-host`, a valid instant and a listed `serial` are
read as absent, without an error. It adds this run's entry only when the host
kind is `rig-host`, drops entries more than 120 s after `now`, keeps the
newest entry whose `serial` is `candidate` and the newest of the others up to
`HISTORY_MAX` (16) entries in all, and replaces the file by writing a
temporary file beside it and renaming it. A write that fails changes nothing
else: the text and the exit status are as without it. Without `--history`
nothing is written anywhere. So when a later run cannot see a candidate, the
text still gives the time one was last seen, and an observation older than
900 s is shown as past.

AC-6. **The command.** `node tools/hil/src/rig-context.ts` with the optional
flags `--rig-host`, `--history <file>` and `--json` prints the text and a
final line feed, or with `--json` the summary as one line of JSON, to
standard output and exits 0. An unknown flag or a `--history` without a value
exits 2. Any failure exits 1 with one fixed message on standard error that
carries no path, device name or exception text. It takes its environment from
the process (`PANELATOR_HIL_PORT`, `GITHUB_ACTIONS`, `RUNNER_ENVIRONMENT`),
the port prefixes from the HIL configuration as the existing probe does, and
the record from the repository the file lies in.

AC-7. **The cases the issue names.** Tests of `buildRigContext`, with
fictional records, hold each of these on the summary and on the text:
- *USB only (#446).* The record says `usb-only`, no carrier, no panel; the
  rig host lists one matching entry. Then `serial` is `candidate`,
  `optical_checks` is `unavailable`, the text holds the `unavailable` sentence
  of AC-4 and `LIMITS_LINE`, and does not hold `reported-available`. The same
  holds with a report 400 days old and with a history of candidate
  observations over those days: neither age nor a candidate attaches a panel.
- *Disconnected.* The same record with no matching entry gives `absent` and
  the conflict `reported-usb-observed-absent`; the text gives both values and
  the conflict, and `optical_checks` stays `unavailable`.
- *Several candidates.* Two matching entries give `ambiguous`, no conflict,
  and the existence check is never called (AC-2).
- *An unreadable listing* gives `unknown`, never `absent`.
- *Stale evidence.* A report of an attached panel 31 days old gives
  `optical_checks` `unknown` and a `stale` wiring line. A history whose newest
  entry is 901 s old, on a run that adds none (host kind `null`), gives
  present `serial` `unknown`, freshness `stale`, and the last candidate's
  time.
- *A later explicit wiring change.* With the device listing unchanged, a
  record changed to `external-power`, carrier and panel attached and a
  current date gives `reported-available`; a record changed to `usb-only`
  with a panel attached gives `wiring-usb-only-with-attachment` and
  `unknown`; a `null` attachment gives `unknown`. Only the record's change
  moves `optical_checks`.
- *A cloud runner.* With `RUNNER_ENVIRONMENT` `github-hosted`, `--rig-host`
  declared and an empty listing, the summary has `latest` `null`,
  `other_host` 1 and no `reported-usb-observed-absent`, and the text says a
  cloud runner cannot observe the rig.
- *Sensitive input.* With spec 425's canary strings as device names, as the
  port override, in the record and in the history file, neither the text nor
  the JSON output holds a canary.

AC-8. **Which runs are relevant.** `rigRelevant` returns true when any of
these holds, and false otherwise:
- the run's profile is `firmware`;
- one of the run's texts (the issue's title and body, the spec text, and the
  input's `question`, `answer`, `decide_input`, `fix_input` and `findings`)
  holds a word of `RIG_WORDS` (`rig`, `hil`, `hardware`, `firmware`, `panel`,
  `board`, `devkit`, `carrier`, `wiring`, `serial`, `usb`, `qr`, `optical`,
  `flash`) as a whole word, in any case, where a whole word has no letter or
  digit directly before or after it (so `panelator` and `dashboard` do not
  count, `Panel` and `on-board` do);
- for a review, one of the changed files it is handed starts with
  `hardware/` or matches a glob of the configuration's `firmware.paths`.

AC-9. **The scheduler's reader.** Given the configuration, when
`rigEvidence` is called, then it starts
`node tools/hil/src/rig-context.ts` of the scheduler's own checkout
(`repoDir`, which follows `main`), never of an issue's worktree, with
`--history` naming `rig-observations.json` in the state directory and with
`--rig-host` only when the configuration has `hardware.rig_host: true`. The
child gets no environment but `PATH`, `HOME`, `PANELATOR_HIL_PORT`,
`GITHUB_ACTIONS` and `RUNNER_ENVIRONMENT`, at most `RIG_TIMEOUT_MS` (10000)
to finish, and at most 4096 bytes of output are read. `acceptRigText` returns
the output without its final line feed when it is at most 4096 bytes, at
most 12 lines, starts with `RIG_HEADING` and has only the characters of AC-4,
and `null` otherwise. `rigEvidence` returns the accepted text, and
`RIG_UNAVAILABLE` when the child cannot be started, exceeds the time, exits
non-zero or prints what is not accepted. It then logs `rig-evidence-failed`
with the issue and one of the reasons `spawn-failed`, `timeout`,
`exit-nonzero` and `output-refused`, and nothing the child printed. It never
throws and never rejects.

AC-10. **The prompt.** Given a stage run of a chain (`spec`, `plan`,
`design`, `implement`, `review`, `fix`, `question-check`,
`no-change-check`), when its input is built, then `rig_evidence` is the
result of `rigEvidence` when the run is relevant (AC-8), read once for that
prompt, and is left unset otherwise, in which case nothing is started. Each
of the eight stage templates holds `{{rig_evidence}}` exactly once, as a
paragraph of its own, and `renderPrompt` fills it with the field, or with
`RIG_NOT_SUPPLIED` when the field is unset, never with `(none)`.
`RIG_NOT_SUPPLIED` says that no rig evidence is supplied because nothing in
the run's input concerns the rig, and that the record is read before any
claim or request about hardware. `RIG_UNAVAILABLE` says that the evidence
could not be made for this run, that this is not evidence of any wiring or of
a disconnected board, that the record holds the last reported wiring, and
that no optical or on-panel check is requested on this run's input. The
`stage-input` schema admits the field as a string. The stage's bounds, model,
profile and tools do not depend on it.

AC-11. **A resumed session.** Given a session resumed with the maintainer's
reply (a conversation turn included) or after a usage limit, when its
continuation prompt is built and the run is relevant (AC-8, with the reply
among its texts), then the prompt holds, after the reply and the note on the
resumed tree and before the instruction to continue, a paragraph that starts
with the sentence of `RIG_RESUME_LEAD` (rig evidence at this resume, which
replaces any earlier rig evidence in the session) followed by a newly read
`rigEvidence`. Without relevance the
continuation prompt is as it is today, to the byte. So a session that asked
about wiring and resumes after the record changed on `main` is handed the
changed report, whatever its own worktree holds.

AC-12. **Never a gate.** Given any outcome of `rigEvidence`, then the stage
starts as it would have, with the same request apart from the prompt's
paragraph; no claim, bound, attempt count, board state, check, label, event
or notification changes with it, and the rig evidence is read by no code
under tools/scheduler/src/firmware/. A driver test runs one relevant stage
with a reader that returns `RIG_UNAVAILABLE` and one with a reader that
returns accepted text, and holds that both stages run and that the chain's
state after each is the same. The test of `rigEvidence` holds the time limit
with a process that never exits and a faked timer (AC-9).

AC-13. **The configuration.** `agents/scheduler.yaml` gains the block
`hardware:` with `rig_host: true`, and a comment that says the scheduler's
host is the HIL rig host and that the key lets stages receive its read-only
serial observation. `loadConfig` of the scheduler accepts an absent block
(no observation is made: `--rig-host` is not passed), refuses a block that is
not a mapping, a key other than `rig_host` and a value that is not a
boolean, each with a message naming `hardware`. *(agent's call)* The
scheduler's host is declared the rig host because the repository already says
so: the HIL job runs on the laptop's self-hosted runner, the board's recovery
steps and `panelator-scheduler board back` are run "on the laptop", and
AGENTS.md has a stage's shell run the probe on "the runner host". A scheduler
moved to another host removes the key in the pull request that moves it.

AC-14. **The guides.** The section "Hardware evidence summary" of
`hardware/tracking.md` no longer says that nothing calls the summary. It says
that the scheduler hands relevant stages the rig paragraph of this spec, how
relevance is decided, what the three host kinds are and that only the
declared rig host's observation counts, where the observation history is
kept and how many entries it holds, what a stage does with `unavailable`,
`unknown` and a conflict, and that the paragraph is context and gates
nothing. The `hardware-check/` and `hil/` entries of `tools/README.md` name
the renderer and the command.

## 4. Interfaces and files

*(agent's call)* Three packages each keep what they own. The HIL package owns
looking at the serial directory, so the command lives there and reuses
`observePort`. The hardware-check package owns the summary, so the renderer
of a summary lives beside it and stays free of any access (spec 425 AC-18
holds for it too). The scheduler owns a stage's input and knows nothing of
the summary's fields: it starts the command, fences its output by size,
shape and character set, and substitutes a fixed sentence when the fence
refuses. The command runs as a child process, not as an import, because the
scheduler restarts only for a change under its own directory or agents/
(spec 345), while its checkout follows `main` on every tick: a child always
runs the reader, the lists and the version that are on `main`, and a reader
that hangs or throws cannot take the scheduler with it. The HIL package
imports the two hardware-check modules by relative path, as no package under
tools/ exports an entry point.

Files the implementation adds or changes:

- `tools/hardware-check/src/stage-context.ts` (new): `RIG_HEADING`,
  `OPTICAL_SENTENCES`, `LIMITS_LINE`, `MAX_RIG_TEXT_BYTES` and
  `renderRigContext(summary: HardwareEvidenceSummary): string` (AC-4).
- `tools/hardware-check/test/stage-context.test.ts` (new): AC-4, with an
  import check of the new module in the form of spec 425's own.
- `tools/hil/src/rig-context.ts` (new): `hostKind`, `buildRigContext`,
  `HISTORY_MAX` and the command (AC-1 to AC-3, AC-5, AC-6).
- `tools/hil/test/rig-context.test.ts` (new): AC-1 to AC-3 and AC-5 to AC-7.
- `tools/scheduler/src/stages/rig-evidence.ts` (new): `RIG_WORDS`,
  `RIG_NOT_SUPPLIED`, `RIG_UNAVAILABLE`, `RIG_RESUME_LEAD`, `RIG_TIMEOUT_MS`,
  `rigRelevant`,
  `acceptRigText` and `rigEvidence` (AC-8, AC-9).
- `tools/scheduler/src/stages/prompt.ts`: `rig_evidence` on `StageInput` and
  on the continuation input, and its rendering (AC-10, AC-11).
- `tools/scheduler/src/chain/driver.ts` and
  `tools/scheduler/src/runner/run.ts`: the field is set when a stage's input
  and a continuation prompt are built (AC-10, AC-11); the reader is a
  dependency of the driver, so tests pass their own.
- `tools/scheduler/src/config.ts`: the `hardware` block (AC-13).
- `tools/scheduler/src/state/paths.ts`: the path of the observation history
  in the state directory (AC-9).
- No separate file builds the real reader: `DriverDeps` in
  `tools/scheduler/src/chain/driver.ts` has an optional `rigEvidence`
  (`(issue: number) => Promise<string>`), and when it is absent the driver
  builds the real reader from its own dependencies (`repoDir`, the
  observation history path, the configuration and the log). So
  `tools/scheduler/bin/scheduler.ts`, which builds the dependency object,
  stays unchanged.
- `schemas/scheduler/stage-input.json`: the field (AC-10).
- `agents/scheduler.yaml` (AC-13) and the eight stage templates (AC-10):
  `agents/stages/spec.md`, `agents/stages/plan.md`,
  `agents/stages/design.md`, `agents/stages/implement.md`,
  `agents/stages/review.md`, `agents/stages/fix.md`,
  `agents/stages/question-check.md` and `agents/stages/no-change-check.md`.
- `tools/scheduler/test/rig-evidence.test.ts` (new): AC-8 and AC-9.
- `hardware/tracking.md` and `tools/README.md` (AC-14).

```ts
// tools/hil/src/rig-context.ts
export type HostKind = "rig-host" | "cloud-runner" | null;
export function hostKind(declared: boolean, env: Record<string, string | undefined>): HostKind;
export interface RigContextDeps {
  now: Date;
  declared: boolean;
  env: Record<string, string | undefined>;
  port: PortDeps;                      // as observePort takes it
  record: RecordInput;                 // spec 425
  history?: { read(): string | null; write(text: string): void };
}
export function buildRigContext(deps: RigContextDeps): { summary: HardwareEvidenceSummary; text: string };

// tools/scheduler/src/stages/rig-evidence.ts
export function rigRelevant(run: { profile: string | null; texts: (string | undefined)[]; changedFiles: string[]; firmwarePaths: string[] }): boolean;
export function acceptRigText(output: string): string | null;
export function rigEvidence(deps: RigEvidenceDeps): Promise<string>;
```

`RigEvidenceDeps` holds the function that starts a process, the path of
`node`, `repoDir`, the history path, whether the host is declared, the issue
number and the log; its shape is the implementation's.

Sensitive paths: every file above under tools/scheduler/, tools/hil/ and
agents/ is sensitive and is listed above by its own path, or by the
scheduler's source or test directory. The implementation changes no
workflow under .github/, not AGENTS.md, no top design and no vitest
configuration.

Tests that pin what changes, found by searching the test files for the
placeholders, the stage templates, the configuration, the schema, the probe
and the guides:

- `tools/scheduler/test/stages.test.ts` renders the templates and pins
  `renderPrompt`'s defaults and the continuation prompts: it gains the
  assertions of AC-10 and AC-11 (each template holds the placeholder once;
  the default is `RIG_NOT_SUPPLIED`; a continuation without the field is
  unchanged).
- `tools/scheduler/test/stage-prompts-time.test.ts` pins the cut-resume
  prompt and gains AC-11's order for it.
- `tools/scheduler/test/schema.test.ts` pins the `stage-input` schema's
  fields and gains `rig_evidence`.
- `tools/scheduler/test/driver-plan-input.test.ts` holds how the driver sets
  the fields of spec 305 and 307 and gains the cases of AC-10: a relevant run
  of each stage kind gets the reader's text, an unrelated run starts no
  reader, and the two runs of AC-12 leave the same chain state.
  It also gains the cases of AC-11: a resumed run after a maintainer's reply,
  a conversation turn and a usage-limit resume each get one newly read
  paragraph between the reply or the resume note and `Continue`, and an
  unrelated continuation starts no reader and is the continuation as before,
  to the byte.
- `tools/scheduler/test/config.test.ts` reads agents/scheduler.yaml and gains
  AC-13.
- `tools/scheduler/test/` for a driver or runner test that an exact prompt or
  a fake dependency set makes the plan name.
- tools/hil/test/rig-status.test.ts and the two test files of spec 425 need
  no change: the probe, the summary and the public record's reader are
  unchanged, and spec 425's import test names its two files only.

## 5. Design notes (agent's calls)

- **Why a paragraph and not the JSON.** The summary is the only source of
  the paragraph, so nothing but the bounded summary reaches a stage. A stage
  acts on sentences more reliably than on a field it must interpret: #446
  was not a missing fact but a missing conclusion, and `OPTICAL_SENTENCES`
  states the conclusion for each value. `--json` keeps the summary itself
  available to the console child.
- **Why relevance is words, a profile and paths.** Before the plan a chain
  has no domain, and the question that went wrong in #446 came from a chain
  whose question, not its profile, concerned the panel. The word list is
  short and errs towards inclusion: a paragraph too many costs a few hundred
  tokens, a paragraph too few is the regression. A run with none of the
  words, the profile or the paths gets one sentence that still points to the
  record.
- **Why the scheduler fences text it did not write.** The reader is trusted
  code from `main` on the trusted host, and its text is built from list
  members. The fence is a second, independent bound that holds whatever a
  later change to the reader does: a prompt gains at most 4096 bytes of a
  fixed character set, or a fixed sentence.
- **Why the record is the checkout's and not the worktree's.** The wiring
  report is the maintainer's, merged to `main`. An issue's branch may be old
  or may itself propose a change to the record that nobody has confirmed.
- **Why three host kinds.** Spec 425 lists two hosts. A host that is neither
  declared nor a GitHub-hosted runner (a contributor's machine, an agent's
  own shell) makes no observation at all: labelling it a cloud runner would
  be false, and labelling it the rig host would let any machine speak for the
  rig.
- **Why sixteen observations.** The summary needs the latest observation and
  the latest candidate; the console child wants a short dated history. Sixteen
  entries of three short fields stay far below the summary's own input
  bounds, and the newest candidate is kept even when sixteen later runs saw
  none.

## 6. Verification

- AC-11's driver half (the field is set on a continuation, and a resumed
  prompt that lost the paragraph fails) is held by the cases of
  `driver-plan-input.test.ts` above and by the two resumed-retry assertions of
  `e2e-3.test.ts`, which require the exact paragraph.
- AC-1 to AC-9, AC-12 and the rendering half of AC-10 and AC-11 are held by
  the three new test files and the additions to the five existing ones named
  in section 4, all of which `pnpm test` runs (CI's required `test` check).
  They use fakes for the listing, the environment, the process, the clock and
  the files, and fictional records.
- AC-13 is held by the configuration test, which loads agents/scheduler.yaml
  itself, and by the review, which reads the comment.
- The types are checked by the `typecheck` scripts of the three packages,
  which CI's `node-e2e` job runs on every pull request that is not
  documentation only.
- The review checks by reading: that the new command opens no device and
  starts no process, and that with `ambiguous` nothing is selected (AC-2);
  that the renderer has no dynamic part outside the summary (AC-4); that the
  driver sets the field after everything that decides whether and how the
  stage runs (AC-12); AC-14 in the two guides; and, on the list of changed
  files it is handed, that nothing under .github/, firmware/ or
  tools/scheduler/src/firmware/ changed, that of tools/hil/src/ only the new
  file changed, and that neither hardware/status.yaml nor AGENTS.md changed.
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes hardware/tracking.md, a path outside
  tools/, agents/, web/ and the documentation set), and reports its output in
  the pull request's description.

## 7. Open decisions

None.
