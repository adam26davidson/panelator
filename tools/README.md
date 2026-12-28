Workspace packages for automation and CI scripts. One directory per tool.

- `design-stage/`: the design package of spec 029 (the charter's "design-specific tools"). `pnpm -F @panelator/design-stage storybook` serves a Storybook of every `specs/*/design/*.stories.tsx` with Tailwind and the base tokens of `src/tokens.css`. `pnpm -F @panelator/design-stage render <spec dir> [--screen <name>]` builds that Storybook, opens each named screen's stories with Playwright at `mobile` 390x844, `tablet` 820x1180 and `desktop` 1440x900 (device scale 2) and writes `<screen>.png` (desktop), `<screen>.mobile.png`, `<screen>.tablet.png` and `<screen>--<state>.png` with their siblings beside the stories. It is the only way renders are made: each PNG carries a `panelator-render` tEXt chunk (viewport, story id, commit), and the design review rejects one without it. The toolchain versions live in the `catalog:` of `pnpm-workspace.yaml`, so `console/` and `web/` reuse them with one bump; `pnpm -F @panelator/design-stage lint` runs Biome and knip over the package, and CI runs it after the scheduler typecheck. `pnpm -F @panelator/design-stage typecheck` type-checks the package's own files (`src/`, `test/` and `.storybook/`) and, as a second project (`tsconfig.designs.json`, bundler resolution), the stories and kits under `specs/*/design/`, both under `strict`, and CI runs it after the lint. Chromium comes from `@playwright/browser-chromium`, whose install script is approved in `allowBuilds`. `pnpm test` builds and renders a fixture spec in a temporary directory, so a toolchain break fails CI.
- `hardware-check/`: a vitest test that holds `hardware/` in place (spec 119): the CERN-OHL-S v2 text's hash, the sections, notice and pin table of `hardware/README.md`, which files are there and which are not, and the root README's licence section. The package also holds the hardware evidence summary of spec 425 (`src/evidence-summary.ts`, with the reader of the public record in `src/public-record.ts`), with `renderRigContext` of `src/stage-context.ts` (the bounded rig paragraph of spec 426, rendered from the summary alone) and with its tests in the root `pnpm test`. Spec 427 adds the reader of the private order register (`src/order-register.ts`, version 2 of the summary through `summarizeV2` and `readSummaryV2`) and two read-only commands: `node tools/hardware-check/src/register-summary.ts --register <dir>` prints the version 2 summary, and `node tools/hardware-check/src/register-drill.ts --register <dir> --restored <dir>` compares a restored copy of the register directory. The scheduler, the stages and the console do not call them. Spec 428 adds version 3 of the summary (`summarizeV3`, `readSummaryV3`), the reminder plan (`src/reminder-plan.ts`) and its command, `node tools/hardware-check/src/action-reminders.ts --register <dir> --zone <zone> --hour <hour>`, which the scheduler runs as a child to remind the maintainer of outstanding hardware actions. Spec 429 adds version 4 of the summary (`summarizeV4`, `readSummaryV4`) and the offline reconciliation of supplier exports with the package and its assembly requirements (`src/supplier-reconciliation.ts`, with `hardware/carrier/assembly-requirements.yaml`) and its read-only command, `node tools/hardware-check/src/reconciliation-summary.ts --register <dir> --zone <zone> --hour <hour> [--requirements <file>]`, which nothing in CI or the scheduler runs. Spec 430 adds the unit acceptance reader (`src/unit-acceptance.ts`, version 5 of the summary through `summarizeV5` and `readSummaryV5`) and two read-only commands, `node tools/hardware-check/src/acceptance-summary.ts --register <dir> --zone <zone> --hour <hour>` (the version 5 summary) and `node tools/hardware-check/src/readiness-report.ts` (the repeat-order readiness report), which flash, reset, order and accept nothing and which nothing in CI or the scheduler runs. It runs from the root `pnpm test`; `pnpm -F @panelator/hardware-check typecheck` for types, which CI runs in the `node-e2e` job on every pull request that is not documentation only and on every push to `main`. The capability map of spec 434 (`hardware/supplier-capabilities.yaml`, parsed by `parseCapabilities` in `src/supplier-capabilities.ts`, which reads text only and nothing else) records which supplier inputs public JLCPCB pages say a program could read, and which manual step supplies each; no command, CI workflow, stage or scheduler reads the map, and its test is `test/supplier-capabilities.test.ts`.
- `hil/`: the hardware-in-the-loop harness of spec 106 (spec 070 section 8). The workflow `.github/workflows/hil.yml` runs it with `node tools/hil/src/cli.ts start|run|complete-failed` (flags `--sha`, `--soak`, `--mode`, `--build-dir`, `--build-failed`, `--check-name`, `--result`, `--state`; the GitHub variables of the job come from the environment); `pnpm -F @panelator/hil run restore` flashes the last-good image from `$PANELATOR_HIL_CACHE` (default `~/.cache/panelator-hil`) back onto the board, taking the board lock and reading the board's status line first (spec 255; it exits 1 with one line when the lock is not free), and `<cache>/soak-count.json` carries the soak reset count across flashes (deleting it is safe); under vitest the cache and the network file resolvers refuse their home defaults and need `PANELATOR_HIL_CACHE` and `PANELATOR_HIL_NET`; `pnpm -F @panelator/hil typecheck` for types, which CI runs in the `node-e2e` job on every pull request that is not documentation only and on every push to `main`. `esptool` and the serial reader run from the image of `firmware/idf-image.txt` with `docker run --device`. The flashing suite runs `boot-banner`, `panel-boot` (configured panel settings, USB-safe brightness and task cores) and `frame-rate` (two steady-state content-rate windows with bounded draw/present time and skipped frames), in that order. Since spec 128 the order is `boot-banner`, `panel-boot`, `runtime-boot` (the widget runtime started, in the mode of `--mode`), `golden-frames` (the board's frame hashes are those of `sdk/conformance/golden/`), `call-budget` (a call that never returns is ended within the budget and its slack), `frame-rate` and `runtime-steady` (the live widgets are all still running; overruns are counted, not failed). With the widgets running `frame-rate` judges no speed. `--mode interp|aot` (default `interp`) names the mode the image was built in; an `aot` run never stores the last-good image, and a dispatched one posts `hil-aot`. Expectations and timeouts live in `tools/hil/board.json`. Older status lines remain readable for soak and flash-back; the frame-rate test explicitly fails if the new counters are absent. Tests run from the root `pnpm test` with fakes and need no board. `node tools/hil/src/rig-context.ts [--rig-host] [--history <file>] [--json]` (spec 426) prints the bounded, dated rig paragraph (or with `--json` the summary) from the read-only serial listing and `hardware/status.yaml`, never opening a device; the scheduler runs it for relevant stages with `hardware.rig_host` of `agents/scheduler.yaml` and keeps `rig-observations.json` in its state directory. `node tools/hil/src/console-evidence.ts --history <file> [--rig-host] [--register <dir> --zone <zone> --hour <hour>]` (spec 446) prints the bounded hardware evidence document of the console (the version 5 summary with the host observation and the kept observations); the scheduler's step `tools/scheduler/src/hardware/console-evidence.ts` runs it every ten minutes when its configuration has a `console` block and carries the accepted document in the snapshot (see `hardware/tracking.md`). The rule for growing the result is in "Growing the HIL result" (spec 423), below. The last test, `internal-ram` (spec 444), reads the lowest `min_internal` of the status lines of every boot of the run that had WiFi up, as a station and as the portal's access point, and fails under the floors `expected.memory.station_min_internal` and `expected.memory.portal_min_internal` of `board.json`; its message carries the figures on every run. See `firmware/README.md`.

  The relay client's tests (spec 182) follow `runtime-steady`: `wifi-join` (the board reads the configuration written and joins WiFi), `net-cores` (nothing of networking on core 1), `relay-connect` (it refuses a stub with a certificate of another CA, then connects to the run's), `relay-traffic` (the configured rates both ways, with the picture's rate within 1.5 fps of what it was without traffic, spec 182 section 5) and `relay-reconnect` (after an announced close and after a silent loss, without a restart). `--relay-stub <path>` names the stub's binary (`backend/build-relay-stub.sh` builds it), which the harness starts and stops itself. `pnpm -F @panelator/hil run net-config -- --url <url> --ca <file>` writes the network configuration onto a developer's board.

  **The rig's network file**, which the maintainer puts on the runner: `$PANELATOR_HIL_NET`, default `~/.config/panelator-hil/rig-net.json`, mode 0600 in a directory of mode 0700, holding `{ "ssid": "...", "psk": "...", "host": "<IPv4>", "port": 8443 }`. `ssid` and `psk` are those of a network the board can join, `host` the laptop's reserved address on it. The laptop must accept TCP on `port` from that network's /24, and from nowhere else. The harness only reads the file; it writes the board's NVS from it at flash time, never passes it to GitHub, and replaces the name and the address with `<ssid>` and `<host>` in everything it publishes.
- `recovery/`: the catalog of persistent delivery data and the read-only inventory of spec 431 (design `data-protection-and-recovery`). `tools/recovery/catalog.yaml` names each dataset, its owner, privacy, treatment and the paths its producer writes; `node tools/recovery/src/inventory.ts --root <kind>=<path> [--root ...] [--catalog <file>] [--max-depth <n>] [--max-entries <n>] [--host-label <label>]` scans only the roots it is given, reads directory listings and file metadata only (it opens no file and follows no link) and prints one JSON report of coverage, size, unique work and gaps that holds no file name, path or content. Exit status 0 is a healthy report, 1 a report with gaps, 2 no report. `node tools/recovery/src/headroom.ts --source <path> [--source …] --staging <path> --inventory <file> [--previous-inventory <file>] [--previous <file>] [--window-s <n>] [--max-scratch-bytes <n>] [--max-scratch-inodes <n>] [--host-label <label>]` (spec 441) reads each named path's volume and the report files it is given and nothing else, deletes, writes and creates nothing, and answers `proceed` or `defer` with reason codes and the next check. Exit status 0 is `proceed`, 1 `defer`, 2 no report. A deferral for `volume-low` is explained by the scheduler's disk sweep report (specs 064 and 323), which names what holds the bytes. Running it on a real path is, like the inventory, the maintainer's separately authorized act, which no stage performs. `tools/recovery/policy.yaml` (spec 442) holds the recovery targets of each priority, the recovery points of the retention model, the contract of each snapshot method and the privacy classes that may be captured, and the catalog is checked against it. `node tools/recovery/src/plan.ts --inventory <file> --root <kind>=<path> [--root …] [--policy <file>] [--catalog <file>] [--emit summary|plan]` reads the three files it is given (the inventory report, the policy and the catalog) and touches no root. It denies by default what is unclassified, nonconforming, stale or evidenced twice, and prints either a redacted summary or a private capture plan: the summary is redacted and the plan is private. Exit status 0 is a document with `ready: true`, 1 a document with `ready: false`, 2 no document. Note that a plan authorizes no copy, and running the command on a report of a real root is the maintainer's separately authorized act, which no stage performs. `tools/recovery/custody.yaml` (spec 447) is the custody register: each class of secret, whether it is recovered or reissued, the catalog datasets that hold it, what it needs and its procedures as steps, with no value, account name or host name. `node tools/recovery/src/custody.ts [--custody <file>] [--catalog <file>] [--emit summary|checklist]` reads the two files it is given and nothing else, and prints a redacted summary or the operator checklist. Exit status 0 is a conformant register, 1 an invalid or nonconformant one, 2 a usage error. The checklist records no arrangement and approves none. The key interface (`tools/recovery/src/key-binding.ts`) holds no key, and its only implementation is test-only, under the package's tests, with dummy keys. The backup engine under `tools/recovery/src/` (spec 449) is a library that has no command: nothing calls it, and the only key runner is test-only. It is validated against restic 0.20.0, fetched by checksum for the tests alone, and by a second, key-free repository in the tests. A plan and an allow list together name what a capture copies, and a plan alone authorizes nothing. The engine removes no recovery point, and its retention and schedule models only say what would be kept and what is due. The files under `tools/recovery/examples/` are not installed and cannot be enabled as they stand. `node tools/recovery/src/s3-plan.ts --emit <estimate|options|checklist> [--inputs <file>] [--prices <file>] [--options <file>] [--now <time>]` (spec 456) reads the files it is given and prints an offline cost estimate, the region, protection and copy options, or the preflight checklist for a private S3 copy of the recovery repository, and writes nothing. Exit status 0 is a printed result, also when the estimate does not fit its cap, and 2 a bad argument, an unreadable file or problems. The template under `tools/recovery/infra/` is applied by nothing in the repository, and no option names a choice. The policies are tested against a simulated bucket, together with the pinned engine's files. The estimate reserves no spend and changes no cap, and the checklist authorizes nothing. The scheduler's checkpoint export (`tools/scheduler/src/recovery/checkpoint.ts`, spec 457) is called by nothing: it copies the files of the three `writer-checkpoint` datasets at one stable generation into a directory the caller names and writes nothing under the state directory. The `writer-checkpoint` method copies from such an export and never from the live files. A state directory laid out from a restored set is held until an operator removes the hold file `recovery-hold.json` by hand, and a scheduler does nothing while it is there. The reconciliation of a held directory with a document of current external truth the caller supplies releases nothing and executes nothing. The Git archive and the hosting export under `tools/recovery/src/` (spec 458) are a library that nothing runs: the only git runner and the only hosting transport are test-only. An archive holds only the refs an allow list names, in a complete bundle, with a restore text that needs only git; uncommitted, untracked, unpushed and stashed work is reported in a separate document and not archived unless its ref is named. The hosting export reads issue, pull request, discussion and decision metadata through an adapter that can express no write and holds no token, and writes down its unsupported objects and gaps; a partial export is never staged, and an export is for offline reading and is no authority for issue state. The restore drill under `tools/recovery/src/` (spec 465) is a library that nothing runs: it restores a recovery point into an empty work directory, checks the restored set beyond its digests, measures the loss window, the time and the coverage, and removes what it restored. A synthetic drill is never a verification, and a drill not marked synthetic is refused. No drill is scheduled. The health model of spec 472 (`src/health.ts` and `src/health-notice.ts`) judges the values and the clock value given to it and returns one bounded, sanitized event with notices in the form of the delivery notification path's: nothing calls the health model, so nothing is evaluated or sent, and the word that enables notices is one only a caller can give. Under the never-enabled and the test activations no notice is sent, and the rule is that unknown is not healthy: evidence that could not be read is a condition of its own and re-arms nothing. Its limits are those of host-only monitoring: a host that is off reports nothing, a stopped scheduler or evaluator reports nothing, a host without network evaluates but cannot deliver, an event's age is the only way to tell silence from health, the host's clock is trusted, and no off-host monitor exists. The recovery console document (spec 476) is made by `consoleSummary(input, nowMs)` in `tools/recovery/src/console-summary.ts`, a pure function that folds the health event, the inventory report, the policy summary, the drill summaries, the headroom document and the cost estimate into one closed, bounded document of at most 16384 bytes (`consoleSummaryText`), described by `schemas/scheduler/recovery-console.json`: counts, closed words, instants and whole numbers, with no key, path, dataset identifier, host label, region or statement text. Nothing calls the function, and the scheduler has no source for the document: `buildConsoleState` accepts an optional `recoveryConsole` member that no caller passes, so the snapshot carries no `recovery` key until an activation the maintainer approves separately connects a producer. The Recovery screen of the maintainer console (`/recovery`, the eighth destination) reads only the snapshot and has no control. With no `recovery` key it says that this scheduler publishes no recovery summary and that nothing is protected by it; with a refused read it says a summary was offered and could not be read; with a summary nobody renewed, or under a stale snapshot, it says since when and shows every area state as unknown with its values dated "as of"; with a never-enabled summary it says that nothing is protected; with test data it says so and shows no success mark; with unavailable health it says whether backups run is not known; and otherwise it shows the required actions, the last successful backup beside the last verified restore, coverage and gaps, capacity and cost with each figure marked measured or estimated, and what the console cannot tell. The replacement-laptop runbook (spec 483) is rehearsed on synthetic data only: its rendered text is `tools/recovery/runbook.txt` and the brief of what stays unresolved before any activation is `tools/recovery/activation.txt`, both committed and compared with their renders by the suite; no command runs a recovery, and the brief approves nothing. CI's `node-e2e` job runs `pnpm -F @panelator/recovery typecheck`; the tests run from the root `pnpm test`. Running the command on a real root is the maintainer's separately authorized act (design `data-protection-and-recovery`, section 2), which no stage performs.
- `scheduler/`: the deterministic scheduler of spec 001. `pnpm -F @panelator/scheduler typecheck` for types; tests run from the root `pnpm test`.
  Install the service: `mkdir -p ~/.config/systemd/user && ln -sf "$PWD/tools/scheduler/systemd/panelator-scheduler.service" ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now panelator-scheduler`. Logs: `~/.local/state/panelator-scheduler/log/service.jsonl` and `journalctl --user -u panelator-scheduler`. Self-update exits 75 so `Restart=on-failure` restarts it.
  While any chain stage or standing agent runs, the service holds a `systemd-inhibit --what=sleep:idle --mode=block` lock (`systemd.inhibit` in `agents/scheduler.yaml`); between runs, including a chain waiting on a quota reset, the laptop may still suspend. The service log records `inhibit-acquired`, `inhibit-released` and, once, `inhibit-unavailable`.

## Operating the scheduler

Run the service from a dedicated clone of the repository, checked out on `main` with an https `origin`, not from a development checkout. The scheduler fast-forwards that checkout before every poll and restarts itself when `tools/scheduler/` or `agents/` changes, and stages push through a credential helper that only works over https. The unit's `WorkingDirectory` points at `~/Projects/panelator`; adjust it if the clone lives elsewhere. Node 26 must be first on the unit's `PATH`, since the scheduler runs its TypeScript directly.

The scheduler acts as a GitHub App installed on the repository with the permissions of spec section 12: issues, pull requests and contents (write), checks and actions (read), metadata (read), plus repository security advisories (write) once the filing agent (design spec C) lands. Set `app.id`, `app.installation_id`, `app.private_key_path` and `app.bot_login` in `agents/scheduler.yaml`; `repo`, `maintainer`, `slots`, `poll_interval_s`, `required_checks` and `state_dir` live in the same file. A missing App id, an unreadable private key, a checkout that is not on `main` or an origin that is not https makes the scheduler log a `config-error` record and exit 78, which the unit does not restart.

These labels must exist in the repository: `validated`, `in-progress`, `needs-decision`, `abandoned`, `blocked`, `priority`, `class:product`, `class:bug`, `class:tooling`, `class:dependency`, and the reflection labels `reflection`, `reflection:delivery`, `reflection:charter` and `reflection:meta` (GitHub creates a label on its first use; the scheduler does not create labels). `needs-design-stage` may still exist in the repository but no code path applies it any more (spec 029): once per issue, the scheduler removes it from an issue parked with it and comments that the design stage now exists. The old `needs-spec`, `needs-design`, `needs-clarification`, `needs-human` and `security-review` labels are no longer applied (spec 006). Enable branch protection on `main` requiring the `test` check, so a PR the scheduler merges has passed CI.

The first run is `node tools/scheduler/bin/scheduler.ts --check-auth`, which prints the bot login and token expiry, then `--once`, which runs one tick and waits for the chains it started. Only then enable the service.

Security findings go to the fix loop and nothing waits for a human to clear a label; see spec 006 (`specs/006-no-human-stops/spec.md`) for the escalation path, the question flow and the labels.

## Which model a stage runs on under a quota limit

A strong-tier Claude stage that is not independent runs as follows (specs 013, 289 and 306). Its approved OpenAI peer is the `fallback` its definition names, `openai/gpt-6.1-sol` or `openai/gpt-6.3-astra`.

- A model-scope limit: a stage whose peer is Astra takes Astra first. When Astra is limited, and for any other stage, it takes the Claude fallback model (`quota.model_limit_fallback_model`). When that model is the stage's own or is itself limited, as for a review (`claude-opus-5-5`) under an Opus limit, the stage takes its approved OpenAI peer (`openai/gpt-6.1-sol` for a stage whose peer is Astra). With `quota.model_limit_fallback` off, the stage waits.
- A session or weekly limit on Claude: the stage's approved OpenAI peer; a stage whose peer is Astra takes `openai/gpt-6.1-sol` when Astra is limited.
- A session window the plan finds full (`quota.plan_windows`): the same peer.
- A week the plan forecasts full: the same peer, as a weekly limit routes a stage (spec 380).

ChatGPT's subscription usage limit blocks every `openai/` model at once (key `pi:openai` in the quota book). Its message names no reset, so the scheduler retries with backoff (15 minutes, doubling to 4 hours). A chain run that met a limit, or that never started (its process could not be spawned), is run again later and spends no attempt, rescue, re-plan or spec revision (spec 344).

A stage with no peer that is not limited, a rescue and a standing agent have no OpenAI route: under a session or weekly limit, or a full window, they wait (a rescue and a standing agent still take the Claude fallback model under a model limit). A full window's wait lasts to the window's end, or to the reset of a limited peer when that is sooner. An independent stage takes its own `fallback` (spec 006 AC-26). Each move is a `quota-fallback` line in the service log, with `cause: "window"` when the plan made it.

The plan measures the five-hour window and the week in the utilisation Claude reports (spec 380): a stage is deferred when the reported utilisation of either, plus a rate in points per dollar times the dollars since the last report, the runs in flight and the stage's own estimate, would pass the full window. Dollars serve only from the last report on. A week forecast full routes a stage as a weekly limit does and otherwise waits to the reported weekly reset, once per stage per week; a full five-hour window waits to its reported reset. With no rate yet, or no current report, the plan compares dollars as before, and the `quota-measure` line in the service log says which measure is in use whenever it changes.

While a Claude limit is recorded, no Claude run is in flight and the latest report is older than `quota.probe_interval` (30 minutes by default), the scheduler runs one small probe on `claude-haiku-5-5` (spec 383): a probe that succeeds drops the limit, and one that is refused moves a session or weekly limit to the reset Claude reports. Each probe is a `quota.probe` event with its cost, and a `quota-probe` line in the service log.

A review result is checked for its shape (spec 407). A review handed no earlier record (no `re_review` in its input) has `carried: false` filled into each `criteria` entry that lacks it before validation: `result.json` keeps what the model wrote, `outcome.json` notes it in `normalised`, and the log line is `review-carried-filled`. A review run that ends `result: invalid` gets one repair turn in its own session (run id `<run id>-repair`, at most 5 turns, logged as `review-repair`); a repaired result is the attempt's result and counts no failure. A repair that returns no valid result is the attempt's failure, and a lost repair session (`review-repair-lost`) starts no fresh run.

## The design stage

A `web-ui` or `widget` spec on `main` that names screens and lacks its design artifacts (three renders per named screen and a story or token prototype) starts the `design` stage (`agents/stages/design.md`, strong tier) instead of parking the issue. It runs on branch `design-<issue>`, writes Storybook stories under `specs/NNN-<slug>/design/` and renders them with the package above, and opens a design PR whose body starts with `Refs #<issue>`. The PR's scope is that `design/` directory and nothing else. It is reviewed under the `design` profile (`agents/profiles/design/`: the visual criteria in `review-criteria.md`) by an independent reviewer, goes through the fix loop on the design stage's model, and merges. The gate is then checked on `main`: if it still fails, the design stage runs again, up to `bounds.design_revisions` in `agents/scheduler.yaml` (default 2), after which the spec agent revises the UI design section. When the gate passes, the chain plans the implementation.

A spec in one of these domains whose UI design section says `Screens: none`, with its reason, has no design artifacts to lack: it passes the UI design gate with no `design/` directory, and its chain has no design stage (spec 273).

## Planned children of a design

On the service's first tick and on every tick where `origin/main` moved, the scheduler runs `fileDesignChildren` (`tools/scheduler/src/children/`) over the designs on `main`. For each `- planned: <slug>` bullet in a design's `## Children` section that has no issue, it files one issue authored by the App, labelled with the child's class and `validated`, whose body is the brief, a link to the design and the marker `<!-- panelator-child:<design>:<slug> -->`. A child whose `after:` siblings are not done is also labelled `blocked`, with a comment carrying `<!-- panelator-child-blocked:<design>:<slug> -->`; when they are done the scan removes `blocked` and comments with `<!-- panelator-child-unblocked:<design>:<slug> -->`. A sibling that is a design, or whose issue a design's bullet records, is done only when every child of that design is done (spec 209). A design's planned children are filed in dependency order (a sibling named by `after:` first, bullet order otherwise). When the App put `blocked` on the scan's own child issue and the blocked comment never arrived (it failed after the issue was filed), the scan reads the label timeline, posts the missing comment and then judges unblocking as usual (spec 078). Only issues and comments authored by the App count, and a `blocked` the scan did not add is never removed. An `issue: #<n>` on the bullet records an existing issue and nothing is filed for it. The scan logs `child-filed`, `child-blocked-comment-posted`, `child-unblocked`, `child-issue-dead`, `child-after-unknown`, `child-filing-failed` and `children-scan-failed` to the service log. The only state file is `children/failures.json` in the state directory, the count of consecutive scans on which an issue could not be filed; the third failure appends one finding and resets the count. See spec 031.

## Standing agents, actions and parameters

`agents/standing/<name>.md` is a standing agent: YAML frontmatter declares a schedule
(minimum `1h`) and/or event subscriptions, harness/model, bounds, schemas, read-only or
fresh worktree, profile and allowed action kinds. The body is its prompt. Files are
validated at startup; adding/removing one through a reviewed PR reloads the registry
at the next drained self-update. The shipped agents are `findings-filer` (daily; an abandonment at once; a queue event
once `standing.event_debounce` has passed since its last run; and a full batch of waiting
records at once, whatever the debounce, set by `filer.backlog_wake`, default 20, 0 turns it off; spec 385) and `action-audit` (weekly). They share the configured slots
with issue chains, after answered questions and before new issue claims.

Local commands run as the service user, using the same config/state directory. They do
not require the service checkout to be on main or App authentication (except workflow
undo, which needs the App). Use `node tools/scheduler/bin/scheduler.ts` followed by:

- `agent list`, `agent pause <name>`, `agent resume <name>`, `agent run <name>`.
- `action list [--since <ISO time>]`, `action undo <id>`.
- `contacts list` prints the approved parties (`contacts/parties.json`; `[]` when none) and `contacts remove <party>` removes one and writes a `removed` line to the contacts log (spec 099 AC-9). First contact on GitHub is enforced by the App installation's scope, not by the `gh` shim (ADR 0014): the scope check (`GET /app/installations`, `GET /installation/repositories`) runs at start-up, in `--check-auth` (which prints `installation scope ok` or the reason it failed) and in the credential check's pre-run.
- A wider installation scope is asked about once (spec 281, ADR 0030): the first judgement of a distinct scope sends one question with the buttons `I narrowed it` and `Keep it for 30 days`, and records it in `contacts/scope.json`. The maintainer answers by button, by a reply (`keep until YYYY-MM-DD`, `keep until #<issue>`, `narrowed`) or on the host: `contacts scope` prints the record, `contacts scope keep --until <YYYY-MM-DD>` or `--until-issue <n>` records a decision for the scope asked about, and `contacts scope clear` empties the record so the next judgement asks again. The check itself still reports the scope as failed; the question is sent again only when the scope changes or the recorded term ends.
- `credentials: [<name>, ...]` in a profile's `profile.yaml` or a standing definition's front matter lists the catalogue entries a run may use; the run gets `<run dir>/bin/<command>` shims first on `PATH`, each running `tools/scheduler/bin/cred-exec.ts <name> -- <command> [args]` (a separate entry point that loads only the configuration, the catalogue and the store, and writes nothing). `wrapper.command` is a bare name matching `^[a-z][a-z0-9._-]*$`.
- The scheduler emits `credential_expiry` (hourly step, at most once per credential per day, from the index only) and the `credential-check` standing agent (daily, or on that event) renews what `renew.command` can renew (`renew_credential`) and warns about the rest; every notification also reaches the Telegram chat (`channel` in the service log says which carried it), and a reply to one gets "Alerts take no reply".
- `contacts log [--since <ISO time>]` (the first-contact gate's log: refused calls and removed parties; writes nothing).
- `param list`, `param set <name> <value>`, `param mode <name> auto|locked` (prints the parameter's new state; recorded in the parameter history).

Numbers and booleans use JSON syntax; durations use `1h`, `12h`, `7d`, etc. Only the
maintainer commands may change a parameter's mode or resume a maintainer-paused agent.
`system_work_share` replaces the fixed feature/debt ratio; `slots` is read every tick.
`schedule.<agent>` parameters preserve their values and locks across registry changes.

`agents/actions.yaml` sets levels. Level 1 requests are checked and logged before their
effect; level 2 requests are refused and queued as findings for a reviewed PR. The log
is `actions/log.jsonl`, parameter history is `parameters/history.jsonl`, agent state is
`agents/<name>.json`, and filer decisions/cursor are `findings/triage.jsonl` and
`findings/cursor.json` under the state directory. A startup marks interrupted pending
actions failed rather than replaying external side effects. Workflow re-run and cancel
require **actions:write** on the App; with actions:read their 403 is logged as failed.
Security findings are routed to draft repository advisories, never public issues.

Wiping the state directory forgets every claim but leaves their `in-progress` labels on GitHub; remove those by hand, or the issues are never picked up again.

The shipped profiles are `backend`, `design`, `firmware`, `security`, `spec`, `web-ui` and `widget`. Each is a directory under `agents/profiles/`. The implementation profiles are `backend`, `firmware`, `web-ui` and `widget`: the plan stage names one of them as the issue's domain, and the implement, fix and review stages run under it. The other three belong to stages: `spec` to the spec stage and to the review and fix of a spec PR, `design` to the design stage and to the review and fix of a design PR, and `security` to the security review of a sensitive diff. A plan whose domain has no implementation profile fails with the reason `profile not available`; the plan result's schema already refuses a stage profile as a domain.

## Firmware: the test board and the release channels (spec 070)

The `firmware` block of `agents/scheduler.yaml` turns firmware handling on; without it the service logs
`firmware: off` once and does none of this. Its keys and defaults: `paths` (`["firmware/**"]`), `hil_check`
(`hil`), `hil_workflow` (`hil.yml`), `release_tag_prefix` (`firmware-v`). `bounds.board_bricks` (2) is how often
one issue's firmware may brick the board before the issue is abandoned. `bounds.rig_reruns` (3) is how often verify
re-runs a HIL result of outcome `rig` (below) on one head before the check counts as failed (spec 276 AC-8). It counts
the head's `rig` results, not the calls to GitHub: a re-run GitHub did not accept is asked for again at every verify,
and refusals do not count against it (spec 361). The block
is read at service start. The deployed `paths` is the twenty-one globs `firmware/**`, `tools/hil/src/**`, `tools/hil/screens/**`, `tools/hil/board.json`,
`tools/hil/package.json`, `tools/hil/rig-ca.pem`, `tools/hil/tsconfig.json`, `.github/workflows/hil.yml`,
`backend/crates/relay/**`, `backend/Cargo.lock`, `backend/crates/wire/**`, `backend/Cargo.toml`,
`backend/build-relay-stub.sh`, `sdk/rust/build-widgets.sh`, `sdk/rust/panelator-widget/**`, `sdk/conformance/**`,
`widgets/**`, `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `.cargo/config.toml`, equal to the path filter of the
`pull_request` and `push` triggers of `.github/workflows/hil.yml`; the test of spec 291 AC-2
(`tools/scheduler/test/config.test.ts`) fails when they differ. The list names the sources of the image the rig
flashes, of the relay stub and of the harness with its golden frames, so a PR that changes only a widget, the widget
SDK crate, the conformance suite, the wire crate or one of the Cargo or toolchain files listed is held to its HIL
result and waits while the board is bricked or absent, as one that changes only the harness, the workflow, the relay
crate or `backend/Cargo.lock` already is. A change that gives the image or the stub a new source adds its glob to both
lists. The harness's vitest tests, fakes and fixtures under `tools/hil/test/` are not listed, because the board run
executes none of them, so a pull request that changes only them is no firmware PR; the test of spec 564 AC-4
(`tools/scheduler/test/firmware.test.ts`) fails when a new file of `tools/hil/` outside `tools/hil/test/` has no glob.

- **The gate.** A PR touching `paths` passes verify only when the HIL check passed on its head. A head without
  the HIL workflow is rebased onto `main` when `main` has the workflow and the branch was cut before it landed, and
  otherwise waits, blocked, for `main` to change the workflow's path.
- **Releases.** A GitHub Release tagged `firmware-v<version>` is beta while it is a prerelease. The scheduler
  follows the board's results and promotes it to stable when the criteria of spec 070 AC-10 hold. Parameters:
  `firmware.soak_hours` (72h) and `firmware.promotion_enabled` (true). A build older than a stable release is
  recorded `superseded` and never promoted by the scheduler, also when the newer build was published as stable by
  hand. The scheduler promotes only at a tick that has just listed the releases and read the HIL results (every 600
  seconds).
- **State.** `board.json` and `firmware/` in the state directory. In `firmware/hil-read.json`, one entry per HIL
  result read, `rerun_at` is the time GitHub accepted the chain's re-run of that result's workflow run; an entry
  without it has no known acceptance, and verify asks again while the result needs a re-run (spec 361). Each tick's service-log line carries `board`
  and `firmware` (the stable tag, and what the next build waits on). `board.json` carries `as_of`, the time of the
  observation its status rests on (a HIL run's completion time, or the time of `board back` or `board bricked`); a HIL
  result whose run completed no later than it is still read and recorded but does not change the board (spec 295).

**Growing the HIL result.** The run also uploads the `hil-console` artifact beside `hil-result` (spec 478, "HIL console evidence" below); it is not part of the result and no schema covers it. Spec 423 sets this rule. The board job runs the harness of the commit under test, but the scheduler that reads the result is the one deployed from `main`, with `main`'s `schemas/scheduler/hil-result.json`, until the pull request has merged and the scheduler has restarted. One PR is enough for a new optional property, in the result or in an object inside it: the PR adds it to the schema, to the harness and to what the scheduler reads, and the scheduler on `main` drops the property from the PR's own results and names it in the `unread` list of the `hil.result` event. A new property is optional, because a branch cut before the change runs an older harness whose results must still validate. The scheduler's part lands first, in an earlier PR that changes nothing that triggers the board job, and is deployed (the scheduler has restarted on it) before the PR with the harness's part is verified, for a new value of an enum (`outcome`, `kind`, a status, `cause`, `host`); for a changed type, range or meaning of a property the schema already names; and for a new property of which the scheduler must read every value from the first result that carries it, because results posted between the merge and the scheduler's restart are read by the old scheduler, which drops the property, and a check run is read once. Spec 255 section 4, "Two builds", is a worked case of that rule.

Commands, on the laptop:

- `panelator-scheduler board` prints the board's state; `board back` confirms the board is back;
  `board bricked <reason>` marks it bricked by hand (for instance after unplugging it).
- `panelator-scheduler firmware` prints the releases with their channel, HIL state, soak and criteria;
  `firmware promote <tag>` promotes a beta release whatever the criteria, a superseded build included; `firmware demote <tag> <reason>` sets
  it back to beta, and the scheduler never promotes it again. The message of a promotion (Telegram, and the `notify` line with gate
  `firmware` and label `promoted-<tag>` in the service log) is made by the running service at its next tick, also for `firmware promote`,
  and waits in the outbox while the chat is down.

**When the board alert arrives** (Telegram, and the `notify` line with gate `firmware` in the service log): for `absent`, connect the
board's USB cable to the laptop. For `bricked`, follow the steps in the message (unplug and replug, enter
download mode with BOOT and RESET, restore the last-good image, wait for the boot banner). Then run
`panelator-scheduler board back`. Firmware work waits until then; other work continues. One reminder follows
after 24 hours.

**Board runs that outlast a stage (spec 406).** An implement or fix result may carry `board_runs` (one to four
entries of `mode`, `scene` and optionally `budget_us`) when its spec asks for runs of the `hil` workflow beyond the
pull request's own check. After the head's own checks (and `hil`) pass, the scheduler dispatches the runs one at a time
on the PR's branch, holding no stage slot while it waits. A run whose check does not report in 30 minutes of running
time is dispatched once more, then ends as `unreported`. When every run has ended, a fix run, the evidence run, starts
on that head without a rebase onto `origin/main` and records the results; it counts as a fix only when a run did not
succeed. Later reviews and fixes get a `Board evidence` paragraph saying whether any file matching `firmware.paths`
differs from the measured head. A PR has at most four board waits (`MAX_BOARD_WAITS`). No setting is added to
`agents/scheduler.yaml`.

## Credentials (specs 030 and 069)

- The `credentials` block of `agents/scheduler.yaml` (both keys optional): `dir`
  (default `~/.config/panelator/credentials`, created `0700` by the first `cred set`) and
  `warn_days` (default 7, at least 1; read and validated, used by the expiry producer when it is built).
  Each secret is a `systemd-creds` blob `<dir>/<name>.cred`; `<dir>/index.json` holds names, dates and
  check results, never a secret. `PANELATOR_SYSTEMD_CREDS` overrides the `systemd-creds` path (a test hook
  for the fake under `test/helpers/`).
- `agents/credentials.yaml` is the catalogue. `check` has two forms: a command run through the entry's
  wrapper (exit 0 means it works; reported `skipped: wrapper not built` until the shims exist), or
  `{ builtin: github-app | telegram-get-me | claude-auth-status | console-sign-in }` for a `wrapper: none` entry, a probe the scheduler
  runs, the first two over the stored secret. `claude-auth-status` (the entry `claude-login`, the harness's own login)
  has no stored secret: it runs `claude auth status --json`, reads only `loggedIn` and `loginExpiresAt`, and writes the
  index entry and expiry itself, so the `credential-expiry` warning arrives `warn_days` before the login ends.
  `cred set claude-login` is refused; sign in with `claude auth login`. `cred remove claude-login` drops the index entry
  and does not sign out. `console-sign-in` (the entry `console-github-oauth`, the console's OAuth app) has no stored secret
  either: given the `console` block's `github_client_id` it checks that `<url>/auth/login` redirects to GitHub with that id,
  else it is skipped; `cred set console-github-oauth` is refused, the client secret being an SSM parameter. `github-app` signs an App JWT with the stored key and calls `GET /app`; it passes only when
  GitHub answers with the configured `app.id`, and it mints no installation token.
- `panelator-scheduler cred set <name>` reads the secret from stdin, stores it, then runs the check. Exit 0:
  the stored secret works. Exit 1: it was stored but failed its check (the reason and the setup steps are
  printed), so run it again with the right secret. `cred list` (set or missing, last check),
  `cred check [<name>]` (exit 1 when any check failed), `cred import` (stores `app.private_key_path` and
  `telegram.credentials_path`) and `cred remove <name>`.
- Each of those but `cred list` is a row in the action log, kind `cred_set`, `cred_check`, `cred_import` or
  `cred_remove`, `agent: maintainer`, `args: { name }`, one row per credential.
- The scheduler reads the App key from the store once `github-app-key` is set, else from `app.private_key_path`.

## The delivery-system AWS account (spec 022)

The scheduler talks to one AWS account of its own, through the `aws` CLI only (`--profile`, `--region`, never an SDK).
Add the block to `agents/scheduler.yaml` once the account and its profile exist; without it AWS is off and the service
behaves as before.

```yaml
aws:
  profile: panelator-delivery   # AWS CLI profile (default)
  account_id: "123456789012"    # twelve digits, required
  region: us-east-2             # default
  pull_interval_h: 24           # default, minimum 6
```

- The service checks the identity (`sts get-caller-identity`) at start and before each pull; another account or a
  failure turns AWS off with one `aws-access` notification. The notification is the service's: a `panelator-scheduler`
  command that finds AWS off only prints the reason (a refused reservation is still an `aws-funds` notification).
- Once per `pull_interval_h` the tick pulls the month-to-date cost (`ce get-cost-and-usage`, about one cent, grouped by service) into
  `aws/cost.json` and an `aws.cost` event, both carrying `by_service`, the month's cost per service, and judges the forecast against `aws_cap_usd`. While the cap is 0 only the
  identity is checked.
- Code that creates a billable resource calls `reserveSpend` (`src/aws/ledger.ts`) first; a refusal is an `aws-funds`
  notification and a `maintainer.contact` event of kind `funds`.
- `panelator-scheduler aws-check` runs the identity check and the cost call and prints the SSO expiry (exit 0 only when
  both pass; at cap 0 no cost call is made). `panelator-scheduler aws [--json]` prints the cost record and the
  reservations. `panelator-scheduler aws pull` forces a pull, even at cap 0.

### The `aws-sso` credential, `aws_scale` and the funds request (spec 068)

- `agents/credentials.yaml` has the entry `aws-sso` (`provider: aws`): the secret is the profile name of the `aws`
  block (`panelator-scheduler cred set aws-sso`, then `cred check aws-sso`). Every `aws` call for it goes through
  `src/aws/cli.ts` with `--profile <the secret>`, `--region` and `--output json`: the check (`sts get-caller-identity`,
  ok only for the configured `account_id`) and `cred exec aws-sso -- aws <args>` (the shim infra health's `aws` takes;
  `--profile`, `--region` and `--output` are refused, the output is the parsed JSON). Without an `aws` block the check
  is `skipped` ("aws: off") and nothing warns.
- `panelator-scheduler claude login-expiry` prints the time the Claude harness's login ends, or exits 1 with the reason
  (`not logged in`, `login ended <time>`, `auth status unreadable` or `login has no expiry`). It writes nothing.
- An ended harness login pauses the scheduler with cause `HARNESS_AUTH` (spec 118). A run that cannot authenticate
  counts against no issue or agent; one small run of the harness (`claude-haiku-5-5`, one turn, no tool) confirms it,
  the maintainer is told once with the sign-in steps, and the scheduler resumes by itself at its next probe after the
  sign-in, at most 30 minutes later.
- `panelator-scheduler aws sso-expiry [--profile <name>]` prints the time a login is needed by, read from the AWS CLI's
  cache (`~/.aws/sso/cache/<sha1 of the session name>.json`; `AWS_CONFIG_FILE` and `AWS_SSO_CACHE_DIR` override the paths
  for tests): for an `sso_session` profile whose cache holds a refresh token, the cached `registrationExpiresAt` (the CLI
  renews the access token itself until then, so `expiresAt` says nothing about a login); otherwise `expiresAt`. It prints
  `none` for a profile that is not SSO, or exits 1 with a reason. Only those two times and the presence of a refresh token
  are read, never a token. `cred set`, `cred check` and the credential check's pre-run write the time into the credential
  index. For a renewable session the `credential-expiry` message is one heads-up per distinct time, not a daily ask; a
  failed identity check warns daily.
- The entry's `renew_steps` are what the maintainer gets in the `credential-expiry` message once the credential is set
  up: 1. `aws sso login --sso-session default`; 2. `panelator-scheduler cred check aws-sso`; 3. `aws-check` if it still
  fails.
- `aws_scale` (level 1; infra health and `action undo`) moves a ledger reservation between the two states its launcher
  wrote in the reservation's `scale` descriptor (`lambda-concurrency`, `cloudfront-distribution`,
  `dynamodb-throughput`), within the cap; infra health uses it on an `aws_forecast_over_cap` alarm.
- A refused reservation is a funds request: the `aws-funds` message lists `Amount`, `Purpose` and `Charter goal`, then the two
  steps that raise the cap (`param set aws_cap_usd <cap + shortfall>` and the budget amount in the management account),
  and, when it was sent or queued (not when it only reached the service log, spec 475), is recorded once as a
  `maintainer.contact` event of kind `funds` with the request.

The four policy actions `aws_scale` needs, beside spec 022's `sts:GetCallerIdentity` and `ce:GetCostAndUsage`, are added
to the `PanelatorDelivery` permission set's inline policy: the Lambda and DynamoDB actions on functions and tables whose
names start `panelator-`, the CloudFront actions on the delivery account's distributions (ADR 0020); nothing under
`budgets:`, `organizations:` or `iam:` is asked for:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "lambda:PutFunctionConcurrency",
        "cloudfront:GetDistributionConfig",
        "cloudfront:UpdateDistribution",
        "dynamodb:UpdateTable"
      ],
      "Resource": [
        "arn:aws:lambda:*:*:function:panelator-*",
        "arn:aws:cloudfront::*:distribution/*",
        "arn:aws:dynamodb:*:*:table/panelator-*"
      ]
    }
  ]
}
```

(CloudFront distribution ARNs carry no name, so that one statement resource is the account's distributions.)

## The maintainer console (spec 051)

A static site, a small API and a CloudFormation stack in the delivery account (`console/`), fed by a snapshot the scheduler
pushes and steering the scheduler through changes it pulls. Nothing connects in to the laptop. Without a `console` block the
console is off (logged once at start) and nothing else changes.

```yaml
console:
  url: https://d23ypwyb4ornjx.cloudfront.net   # the API base: the console's own URL
  github_client_id: Ov23liJmgHXwCbEffisp   # not a secret; the OAuth app of spec 129 section 8
  # Defaults, left out of agents/scheduler.yaml:
  # credentials_path: ~/.config/panelator/console.json   # {"api_key": "..."}, mode 0600, written by `console deploy`
  # push_min_s: 30     # at least 5: the debounce of event pushes and the longest gap between pushes
  # long_poll_s: 25    # 1 to 28: how long one change poll is held before it reconnects
```

An unknown key is a config error. The maintainer login is the top-level `maintainer`.

The snapshot carries every unanswered question and the 50 answered last, and is cut to 300000 bytes (the oldest answered
questions, then actions, then changes, then the metrics report; spec 219): a cut snapshot carries `trimmed` and is logged
once as `snapshot-trimmed` (and `snapshot-fits` when the cut ends), and a snapshot still over the bound is not sent and is
logged as `push-failed`.

`console/infra/pipeline-policy.json` is the list of permissions the maintainer grants to the `PanelatorDelivery`
permission set (added to its inline policy) so the pipeline can deploy, check and destroy the console (spec 129).

- `panelator-scheduler console state` prints the snapshot (`console-state`) as the console would receive it.
- `panelator-scheduler console deploy [--client-id <id>]` reserves 2 USD a month with
  `reserveSpend` (refused at cap 0, over the cap or with AWS off: nothing is deployed and the command exits non-zero), deploys
  `console/infra/stack.yaml`, uploads the function and the app, invalidates CloudFront and writes the API key to
  `credentials_path`. A second deploy keeps the reservation and the key. The GitHub client secret is read by the sign-in
  function from the SSM parameter `/panelator/console/github_client_secret`; it never appears on a command line.
  With a client id, the deploy is refused before anything changes unless that parameter exists (its value is never read).
- A failed `cloudformation deploy` prints each resource that failed with its reason. When it was a first create that left
  no stack (or one in `ROLLBACK_COMPLETE`), the reservation that run made is released. The next `console deploy` deletes
  a `ROLLBACK_COMPLETE` stack before it deploys.
  A deploy that stops before `cloudformation deploy` (for example a refused `describe-stacks` or a failed delete of a
  `ROLLBACK_COMPLETE` stack) releases the reservations that run made and leaves those open before it as they were.
  A deploy with uncommitted changes under console/, or with no git commit, is refused before anything is reserved or
  launched, so every deploy that runs to its end records the deployed commit in `console/deploy.json` in the state
  directory (commit it and deploy again). The charter reflection's input reads that record and runs the
  check below against the `console` block's URL. `deployed_commit` is unknown until a deploy has recorded it.
- `panelator-scheduler console check [--url <url>] [--client-id <id>]` (each defaulting to the block's value) checks a
  deployed console: the site answers with HTML, `/state` is refused without a session, a push with the API key is taken,
  the pending changes are listed (none is applied) and sign-in redirects to GitHub with the client id (or answers 503
  before there is one). One `ok` or `failed` line each; it exits non-zero when any failed and prints the key nowhere.
- `panelator-scheduler console destroy` deletes the stack, then releases the reservation. It fails with the reservation kept unless `describe-stacks` answers or says the stack does not exist.
- A custom domain is not supported (spec 129): `console deploy` refuses `--domain` and `--hosted-zone` before any `aws` call.
- The service deploys `main`'s console by itself (spec 367). On each tick whose fetch succeeded it compares the console
  tree of `origin/main` with the deploy record; when they differ it builds `main`'s console in a worktree of its own
  (`console-deploy` under the worktrees directory: `pnpm install --frozen-lockfile`, then the two build scripts, each
  with a 10-minute limit) and runs the same deploy as `console deploy`. It waits, with a reason in the service log
  (`kind: console-deploy`, `status: waiting`), when `console.auto_deploy` is `false`, AWS is off, a part of the console
  is not reserved (the service never launches the stack: the first `console deploy` is by hand; the exception is a ledger
  that holds only the earlier single console reservation, which the deploy then replaces by the three parts with no new
  spend and so without the forecast gate, spec 509), a part is scaled down,
  or a restart is pending or the service is stopping; after a failed attempt it waits 30 minutes, and it makes at most
  3 attempts for one console tree. It then runs the console check (once more after 60 seconds when it fails) and puts
  the earlier recorded console back when both fail. A deploy that fails, is rolled back or fails its check is one
  finding, on its first attempt, which names the retries that follow (no Telegram notice, and none for later attempts). Its state is `console/auto-deploy.json` in the state directory. Each console tree of
  `main` is taken up once, so a console deployed by hand from another commit stays until `main`'s console changes.
  `console.auto_deploy` set to `false` turns this off and leaves deploys to the hand-run command.

Changes made on the console are applied as the `maintainer` actor through the same paths as `param set`, `param mode` and
`agent pause|resume`; an action row's `run_id` is `console:<change id>` and every change with its outcome is recorded in
`console/changes.jsonl` in the state directory.

## Events (spec 026)

The scheduler appends every run, stage transition, merge, CI result, review, finding, action, question, pause,
slot sample, notification, parameter change, issue it files and standing-agent run as one JSON line to
`events/<YYYY-MM>.jsonl` in its state directory, through `recordEvent`; the backfill's `recordBackfillEvent` is the
only other writer. Nothing rewrites or deletes those files. `events/index.sqlite` is a derived `node:sqlite` index,
rebuilt from the JSONL whenever it is missing or unreadable and reloaded when it carries an older schema version;
every connection waits up to 30 seconds for a lock, because the service and the laptop commands open the same file.
A line that fails to parse is skipped and reported once in the service log.

- `panelator-scheduler events backfill` records the older records (`usage/`, `merges.jsonl`, the action, question,
  finding and parameter logs) as events, once. A second run records nothing. A record whose shape fails its payload
  schema is kept as it is and counted as `old_shape`. The service runs it at its first start after this code lands
  (`events/backfilled.json` holds the time and counts).

## Metrics (spec 027)

A metric is `agents/metrics/<name>.yaml`: `name` (the file name), `goal` (`speed`, `delivery`, `quality`, `spend` or
`autonomy`), `description`, `unit`, `direction` (`lower` or `higher` is better), `introduced`, `rationale` (at least 200
characters: the decision it drives and why it tracks the goal), `query`, and optionally `replaces` and `retired`. The
query is one read-only `SELECT` (or `WITH ... SELECT`) over the `events` table only, taking `:from` and `:to` and
returning `(bucket, value, n)` per ISO week (the bucket is the week's Monday, `YYYY-MM-DD`). A bad definition fails the
registry test and exits the service with 78. A definition with `replaces: <old>` keeps `<old>` computed and present for
28 days after its `introduced` date, and its rationale must differ from the old one's. Changes go through a reviewed PR.

- `panelator-scheduler metrics [--weeks <n>] [--json] [--snapshot] [--all]` prints the last `n` weeks (default 12) as a
  table or JSON; `--all` includes retired metrics; `--snapshot` records the report as a `metrics.snapshot` event.
- `panelator-scheduler metrics show <name>` prints one definition and its history from the earliest event in the index.
- `panelator-scheduler events query "<sql>"` runs one read-only `SELECT` against the index and prints the rows as JSON.

## Reflection agents and plan issues (spec 028)

Three standing agents in `agents/standing/` mirror the delivery system: `delivery-reflection` (weekly, or after thirty
merges, at most one such event run in 24 hours: `trigger.min_events: 30`, `trigger.min_interval: 24h`) looks for
bottlenecks, metric trends and design-tree gaps; `charter-reflection` (weekly) judges the system against each charter
clause and reviews every maintainer contact, filing one item per recurring kind; `meta-reflection` (monthly) judges the
metrics and the reflections themselves. `min_events` is an optional integer (at least 1, default 1) on a trigger that
has `events`: the agent is due on events only once that many are pending (a due schedule, or the retry after a first
failure, still runs it with what is pending). `min_interval` is an optional duration (between `1h` and `30d`) on a
trigger that has `events`: an agent that has run is due on events only once that long has passed since its last run
ended, whatever started that run and however it ended (a due schedule, or the retry after a first failure, still runs
it; spec 239).

The scheduler builds each agent's input (`tools/scheduler/src/reflection/input.ts`, validated against
`schemas/scheduler/reflection-input.json`) for the period from the agent's last successful run (28 days back on the
first run), and records that run's `metrics.snapshot`. Before the first attempt for a period it writes
`reflection: {period_from, plan_key}` into the agent's state record; every retry, and a rerun after the process died,
reuses it, and it is cleared only when an attempt succeeds. The agent has read-only tools and no GitHub tool.

A **plan issue** is the record of a plan: an issue the App creates, titled `<Agent> plan <date>`, labelled
`reflection` and `reflection:<delivery|charter|meta>`, never `validated`, so the shortlist ignores it. Its body carries
the summary, observations, metrics note, the open questions (built from the events, never from the agent's note), the
items with links, the direct actions applied and the deferred items, and ends with
`<!-- panelator-reflection:<plan key>:plan -->`. The plan is also written to `reflections/<agent>/<plan key>.json`.
Each item becomes a `validated` issue authored by the App (class label, `Plan: #<plan>` first line, any `Spec:` line
removed, ending `<!-- panelator-reflection:<plan key>:<index> -->`); an item pointing at an `existing_issue` gets one
comment linking the plan instead. At most `reflection_max_issues` (`agents/scheduler.yaml`, default 8) items are filed
per plan, counting those a crashed attempt already filed; the rest are listed as deferred ("over the plan bound"), as
are items with an unknown class, a body under 200 characters, or a `metric_change` without a `## Rationale`. The
previous plan issue of the same agent (the `plan_issue` of its latest `reflection.plan` event) is closed with a link
to the new one, only when it is open and authored by the App.

A plan of an agent with an entry in `reflection_ranking.agents` (`agents/scheduler.yaml`; by default
`delivery-reflection` with label `bottleneck` and kind `bottleneck`, `meta-reflection` with `ranked:meta` and
`charter-reflection` with `ranked:charter`, both for every kind, each with `max_open` 3) puts the agent's own label on
the issues of its items of those kinds, new or existing, in the plan's order, while fewer than `max_open` open issues
not labelled `abandoned` carry it; it skips an issue that is not open, is `abandoned`, or whose label someone other than
the App removed, and the plan's item lines say `ranked ahead` or why not (specs 223 and 240). When the cap is reached and
an item still waits, the label passes from an issue that this plan does not name, that is not `in-progress`, that the App
labelled (not the maintainer) and for which the later of that labelling and the agent's latest plan that named it is at
least `hold_days` (default 7) old; the plan then says `Places passed on`. The shortlist ranks an issue carrying any of
these labels inside its kind of work, after the work share and before oldest first (`issue.eligible` records `ranked_by`). The children of a split ranked issue hold its place one at a time: the children scan
passes the label of a closed ranked issue that was split into a sub-design to that sub-design's first open, unblocked
child, within `max_open`, and never back onto a child it was removed from (spec 454).

## HIL spike measurement (spec 191)

`tools/hil` runs the test `spike-load` after `relay-reconnect` and before the screen tests of spec 224: it judges one window of `spike.window_s` seconds (board.json, 120) of status lines, with the relay rig's traffic flowing, against the rule of spec 191 AC-8 and prints `spike-load mode=... scene=... budget_us=... window_s=... pass=...` with the window's numbers. `cli.ts run` takes `--scene` (default `runtime.live_scene`) and `--budget-us` (default `runtime.budget_us`); `runtime-boot` and `call-budget` expect what they name. Only a run whose check is `hil` stores a last-good image.

## HIL screen tests (spec 224)

- Wherever the harness flashes an image (a run's image, the last-good image, `restore`), it erases the `storage` partition, found in the build's partition table as `nvs` is: every run starts with no stored screen. A table without `storage` (a last-good image from before spec 224) is flashed as before.
- `tools/hil/screens/` holds the screens the five tests push, as the placements of a `ScreenConfig` (`clock.json`: one `panelator/clock` placement at the manifest's default size). A committed file holds no `panel`: the harness sets it from `expected.panel` of `board.json` when it writes the file the relay stub reads (`--push-screen`), one LED narrower for `screen-refused`.
- The tests run after `spike-load` with the stub's `--down-rate 0`: `screen-hello` (the stub's `hello` event carries `0.0.0-dev+g<sha>` and the panel, the board prints the hello line), `screen-apply`, `screen-repush`, `screen-refused` and `screen-offline` (the board is reset with every stub ended, and renders the stored screen). Each is skipped when the one before did not pass. `board.json` has the timeout `screen_apply` and `expected.screens`.
- `hil.yml`'s build job sets `PANELATOR_RELAY_UP_RATE=5`, so the rig keeps judging rendering under milestone 1's load. The filler is sent only to a backend verified against a written `ca` (the stub); on a connection trusted by the bundle none is sent, and the net line's `up_rate` is the rate in force (spec 309 AC-14).

## HIL provisioning tests (spec 235)

- **The BOOT hold.** `board.holdBoot(ms)` (`tools/hil/src/boot-hold.ts`) tells the serial reader to set the control lines to `dtr=1 rts=0`, the state in which the devkit's auto-program circuit pulls GPIO 0 low with EN high, and sets both to 0 afterwards (also when the wait fails). The board is not reset, so the firmware sees the button held after boot; at boot the same state would enter the ROM's download mode, which is why the firmware reads the button only once its content loop has started.
- **The mid-run network write.** `board.writeNetwork()` closes the console, writes the network configuration image alone (the `nvs` partition, as `net-config` makes it from the rig's network file) with the flasher, reopens the console with a reset and goes on reading. The image is generated once, before the flash; a mid-run write puts the same bytes in the file again and starts no generator container while the console reader runs. A test uses it to leave the board provisioned after a wipe emptied `net`. The write first ends every relay stub, whether or not one runs (spec 484): it resets the board twice, when the flasher finishes and when the console is reopened with a reset, and the harness does not read the boot between the two, so a stub left running could be reached by that boot and do to the board what its options say (erase its configuration, or push a screen the board then stores). A test therefore starts the stub it needs after the write.
- **The six tests** (`tools/hil/src/suite/provisioning.ts`) run after the four asset tests of spec 376 (which follow the screen tests of spec 224) and before the three time tests of spec 247, each starting from the one before and skipped when that did not pass: `identity-created` (the run's first boot prints `identity state=created key=<16 hex>` and the stub's `auth` event is valid, its `key_sha256` matching), `identity-kept` (after a reset `state=loaded` with the same key, and a valid `auth` again), `claim-code` (the stub started with `--challenge --claim-code`, `claim state=code`, `setup screen=code`, `setup=code` in three status lines with the picture's rate judged, then `setup screen=none` after the stub ends), `reset-relay` (`--factory-reset`: `reset source=relay nvs=ok storage=ok`, a restart, a new key, `portal state=up ssid=panelator-<4 hex>`), `claim-claimed` (the network is written back, `--claimed-name`: `claim state=claimed`, `setup=claimed`) and `reset-button` (a hold of `hold_short_s` prints `button state=held` and `button state=released held_ms=<n>` within `held_min_ms` to `held_max_ms` of the hold, plus or minus `held_tolerance_ms`, and wipes nothing; a hold of `hold_long_s` prints `reset source=button` (whose `stack_min`, the button task's stack the wipe left unused, must be at least 1024, `WIPE_STACK_FLOOR`; a line without it fails too) and the board restarts with a new key and the portal). The sixth test, `reset-button`, writes the network configuration back whatever its outcome, so a run ends with a provisioned board. `board.json` has `expected.provisioning` (the code `ABCD-2345`, the name `HIL board`, the holds and bounds) and the timeouts `auth` and `reset`.

## HIL time tests (spec 247)

Three tests (`tools/hil/src/suite/time.ts`) judge the board's time: it takes the time the relay stub sends, the clock screen runs on it with the offset of its rule, and the rule survives a reset. The board's side (the `time` and `tz` lines, the status fields) is in `firmware/README.md`; the stub's options and its `time` event are in `backend/crates/relay/README.md`.

- **Order and skips.** `suite` in `tools/hil/src/suite/index.ts` runs `time-set`, `time-rule` and `time-cert-dates` in that order, after the six provisioning tests and before `portal-screen`. `time-set` starts from `reset-button`, `time-rule` from `time-set` and `time-cert-dates` from `time-rule`. Each is skipped with `<name> did not pass`, naming the test it starts from, when that test did not pass, and with `the run has no relay rig` when the run has none. Every stub these tests start runs with `--down-rate 0`, so no filler is sent.
- **A failure's message** is the reason, then `lines:` with the board's last `time`, `tz`, `relay`, `screen`, `placement`, `message` and `boot` lines (at most 14) and its last status line, then `stub events:` with the last events (at most 8) of the stubs these tests started.
- **`time-set`.** The boot after `reset-button`'s wipe printed `tz source=boot state=none`. The harness ends every stub, writes the network configuration (`board.writeNetwork()`, as `claim-claimed` does), reads the boot after the write, whose `tz source=boot` and `screen source=boot` lines must say `state=none`, and only then starts its stub, with `--push-screen` (the clock screen of `tools/hil/screens/clock.json`) and `--time` with the zone and rule of `expected.time`. It ends the stubs first because a boot the harness does not read, during the write, could reach a stub an earlier test left running and store the screen, and the push would then be answered `state=unchanged`; for the same reason it starts the stub only after it has read the boot after the write, since a boot it has not read could reach the stub, store the screen and the rule, and be reset before the boot it reads. A boot that already holds a rule or a screen fails the test before the stub starts, with `the boot after the network write already holds a stored rule before time-set's stub started:` or `... a stored screen ...` and the line; and a failure after the stub started, when the lines after that boot's banner hold another banner, also says `the board booted again after time-set's stub started:` and the banner. The board prints `screen source=push state=applied` and the clock's placement line `state=running`; then `time unix_ms=<n> zone=<zone> first=1`, whose `unix_ms` equals that of the stub's `time` event, and `tz source=relay state=stored zone=<zone> utc_offset_s=<offset>`. Of the three status lines read after the tz line, the second and third say `clock=set`, `utc_offset_s=<offset>`, `screen=config` and a `unix_s` within `tolerance_s` of the host's clock when the line was read. The clock's calls rise from the first to the third by `expected.screens.hz` times the seconds between them, within `expected.screens.calls_slack`.
- **`time-rule`.** The harness builds the rule `<+00>0<+01>-1,<d>/<hh>:<mm>:<ss>,<e>/0`, whose daylight time starts at `T`, the host's time plus 60 s rounded up to a second (`d` is `T`'s day of the year counted from 0, `hh:mm:ss` its UTC time, `e` is (`d` + 182) mod 365), and restarts the stub with `--time`, that rule and the zone `Etc/Panelator-Test`. The board prints `time ... first=0` and `tz source=relay state=stored zone=Etc/Panelator-Test utc_offset_s=0`. Every status line read before `T` says `utc_offset_s=0`, and at least one must be read; the first status line read 3 s or more after `T` says `utc_offset_s=3600`; the test fails when no such line has come by 90 s after `T`. The harness then ends the stub and resets the board: the boot prints `tz source=boot state=loaded zone=Etc/Panelator-Test` and its first status line says `clock=unset`.
- **`time-cert-dates`.** The harness reads `notAfter` of the stub's `server.pem` and starts the stub with `--time`, zone `UTC`, rule `UTC0` and `--time-start-ms` one day past it. The board, just reset, connects (the first connection of a boot is not checked against the dates) and prints `time ... first=1` with a `unix_ms` at or past that start, and a `tz source=relay` line with zone `UTC` and `utc_offset_s=0`. The harness restarts the stub with the same certificate and `--time` from the host's clock: the board prints two `relay state=retry ... error=cert` lines and no `relay state=connected`, and the stub prints no `hello` event. The harness resets the board: it connects, and prints `time ... first=1` with the host's time (within `timeouts_s.time` seconds of the stub's `time` event). The harness restarts the stub once more and the board connects again, the certificate's dates now holding the clock's time. The board is left with the rule `UTC0` stored.
- **What a pass does not show.** The rig has no panel (`hardware/status.yaml`), so no test checks light. That the clock draws a given time as the golden frames say is `golden-frames`'s.
- **`board.json`.** `expected.time` has `zone` (`Asia/Kolkata`) and `rule` (`IST-5:30`), which `time-set` has the stub send; `utc_offset_s` (19800), the offset of that rule, which the tz line and the status lines must show; and `tolerance_s` (2), how far the board's `unix_s` may be from the host's clock. `timeouts_s.time` (10) is how long `time-set` and `time-cert-dates` wait for the board's `time` and `tz` lines (and the bound of `time-cert-dates`'s comparison after its reset); `time-rule` waits `timeouts_s.reconnect` (45) for its `time` and `tz` lines. The tests also use the timeouts `reconnect`, `screen_apply`, `status` and `reset`, and `expected.screens` (the clock's module, rate and slack). `loadConfig` checks only the link figures, so a `board.json` without these fields is not refused at load.
- **The stub's options.** `StubOptions` in `tools/hil/src/relay-stub.ts` has `time`, `timeStartMs`, `timeZone` and `timeRule`; `serveArgs` passes them as `--time`, `--time-start-ms`, `--time-zone` and `--time-rule`, each only when set. `time-set` uses `--push-screen`, `--time`, `--time-zone` and `--time-rule`; `time-rule` uses `--time`, `--time-zone` and `--time-rule`; `time-cert-dates` uses the same three, and `--time-start-ms` on its first stub only. The options' meaning, their defaults and the stub's `time` event are in `backend/crates/relay/README.md`.
- **Quoting a passing run's lines and events.** The board lines these tests judged and the events of their five stubs are in the run's `hil-console` artifact (spec 478, "HIL console evidence" below); the result's own log and messages are bounded and hold only a part of them.

## HIL link measurement (spec 276)

The relay tests judge the firmware by what crosses the rig's WiFi, which a slow path can spoil whatever the diff is. So the harness also reads the host kernel's own figures for the stub's TCP connection, which do not pass through the relay code under test.

- **The probe** (`tools/hil/src/link.ts`). From the moment `relay-connect` starts the run's stub until the suite ends, the harness runs `ss -H -t -i -n state established sport = :<port>` once a second (a fixed argument array, no shell; the port is the rig network file's, an integer from 1 to 65535) and keeps `{ at_ms, rtt_ms, bytes_sent, bytes_retrans }` of the connection (the one with the most `bytes_sent` when several are listed). A missing `ss`, a non-zero exit, no answer in 2 s or output it cannot parse gives no sample, silently. **The runner needs iproute2's `ss`** (`/usr/bin/ss`); without it nothing is sampled and no run is ever excused. A run without a relay rig samples nothing. Samples hold no address and no port.
- **Configuration.** `tools/hil/board.json` has `expected.link` (`retrans_share` 0.02, `rtt_ms` 500, `settle_s` 3) and `timeouts_s.link` (120); the harness refuses a board.json without them (numbers; `retrans_share` above 0 and below 1, the others above 0). A span of the run is *link-degraded* when it has at least two samples of one connection and either `bytes_retrans` rose by more than `retrans_share` times the rise of `bytes_sent`, or a sample has `rtt_ms` at or above `rtt_ms`. The first values come from reasoning, not measurement; the `link` object of each result is what corrects them.
- **The two tests.** `relay-traffic` passes over a window whose only faults are rate faults and whose span is link-degraded, and judges the next one, for at most `timeouts_s.link` seconds, then fails with `cause: "link"`. Two of its faults are not rate faults, so a degraded link excuses neither: `a read held the relay task for <n> us, less than <slot> allowed`, when the window's second status line has `relay_read_us_max` at or above one up slot of `expected.relay.up_rate` (200000 at 5 a second), and `the window's status lines lack <fields>`, when either of its lines has no `relay_send_us_max` or `relay_read_us_max` (spec 356 AC-4). The firmware's read takes only what has arrived, so a slow link does not lengthen it. `relay-reconnect` waits (at most `timeouts_s.link` seconds) for `settle_s` seconds that are not link-degraded before it sends the first SIGTERM, and a missing announced close in a link-degraded span fails with `cause: "link"`. `spike-load` fails with `cause: "link"` when the only failed conditions of its window are the rises of `rx` and `tx` and the window's span (from the arrival of its first status line to the arrival of its last) is link-degraded (spec 432); it judges one window and passes none over. A window with such a fault carries the line `link degraded: ...` or `link not degraded: ...` with the span's figures, with or without a cause. Every other failure carries no cause.
- **The result.** A test may carry `cause: "link"`; its summary line reads `<name>: fail [link] (<message>)`. The result of a run with a relay rig carries `link`: `{ samples, bytes_sent, bytes_retrans, rtt_ms_max, host, rssi }` (`host` is `wifi`, `wired` or `unknown`, read from `os.networkInterfaces()` and `/sys/class/net/<interface>/wireless` with no command; `rssi` that of the board's last `wifi state=up` line). When every failed test has `cause: "link"` the outcome is `rig`, not `fail`: the check concludes `failure` with the title `hil: rig`, stores no last-good image and flashes the last-good image back as a `fail` run does.
- **The scheduler.** Verify re-runs the workflow run of a `rig` result (`hil-rerun` with `cause: "rig"` in the service log; a refusal is `hil-rerun-error`) up to `bounds.rig_reruns` times per head and waits for it; no fix stage starts. A re-run GitHub did not accept is asked for again at every verify, and refusals do not count against `bounds.rig_reruns` (spec 361). Past the bound the check counts as failed and the fix stage gets the failures with the first line `the rig's link was degraded in <n> runs of this head; the failures below are not known to be the diff's`. A `rig` run on `main` is not re-run and is not a pass for promotion. A run's `rig` or `fail` outcome makes a release's soak unclean only when the run is a soak run or a run of the release's own commit (spec 420). On the issue track the first failed run of a head is re-run once (`hil-rerun` with `cause: "judged"`) before any fix or block on main, whatever main shows and whether or not the issue carries spec 404's label (spec 424). On a head that differs from an approved head only by the scheduler's update from main with the patch unchanged, a second failed run that fails none of the tests the first failed is run once more without a fix or block (spec 440); a repeated test or a third failed run is judged as any failure, and each failure left uncounted is filed as a finding that names its tests. Once the head's re-run has failed too and that extra run does not apply, the issue track compares the counted HIL failure with main's latest completed applicable HIL result (a run on `main` that posted the `hil` check, soaks excluded). If main's result failed with a test in common with the PR's failed tests, no fix and no rescue starts: the chain blocks with a `main_green` condition naming the check, the tests in common, main's workflow run, the SHA that run tested (`run_sha`) and `origin/main`'s SHA when the block was created (`main_sha`); it files one pipeline-stopping finding per block, comments on the issue and asks GitHub to re-run main's failing workflow run (spec 424). A main result that passed, failed only other tests, names no test or could not be read does not block, and the fix runs; an issue carrying spec 404's label is not compared with main, and at `MAX_BLOCKS` blocks the fix runs instead of a further block. The block returns the fixes already charged to that failure (the same check and a failed test in common), not below 0, with the history line `block: returned <n> fixes`; it ends a rescue only when the rescue's own first run is what blocked. While main is unchanged the tick tests the block at most once per `BLOCK_RECHECK_S`; the block ends when `origin/main` has moved past the recorded `main_sha` or main's latest applicable HIL result passes the tests or fails only other tests, never on an unknown or unreadable result. The chain then rebases the PR and verifies again; an unchanged head gets a fresh HIL run, but no second pre-fix re-run allowance. When the comparison does not block, a failed result sends the chain to the fix stage once (spec 405). On the spec and design tracks a failed result goes directly to that once-only fix, with no re-run before the fix and no comparison with main. When the failed result is still the head's latest at a later verify (a fix that pushed nothing), verify re-runs its workflow run (`hil-rerun` with `cause: "judged"`), waits, and judges the new result as a first one; the transition's `failed_step` names the failed tests. An output that does not validate cannot be re-run and counts as failed at every read.

## HIL portal screen (spec 280)

`portal-screen` (`tools/hil/src/suite/portal-screen.ts`) runs after the three time tests of spec 247 (which follow the six provisioning tests, start from `reset-button`'s wipe and write the network configuration themselves) and before `portal-join` of spec 294, and is skipped with a message (touching nothing) when `reset-button` did not pass or the run has no relay rig. It retains the `net config=ok` evidence of reset-button's actual write-back boot before the time tests replace its serial session, also waits for the current boot's `net config=ok`, holds BOOT for `hold_long_s` (a factory reset, whose reset line must carry a `stack_min` of at least 1024 as `reset-button`'s must), expects the portal's lines (`identity state=created`, `screen source=boot state=none`, `net config=missing`, `portal state=up ssid=<name>`), asks for a frame dump and decodes its QR code, which must read `WIFI:T:WPA;S:<name>;P:<p>;;` with the printed name and an 8-symbol Crockford password. That is the pass; it also fails when a line the board printed holds the portal's password, the rig's passphrase, or (a driver line) the rig's network name, naming the kind and never the value. It then tries the join once, which does not change the status, and writes the network configuration image back at its end.

- **The frame reader** (`tools/hil/src/frame.ts`) writes `panelator dump-frame` to the console (`board.writeLine`, the serial reader's `write` command), reassembles the parts, checks the length and the `sha256`, and names a missing part, a bad hash or no dump within `frame_dump` seconds. Dump lines are withheld from the log, the check run's text and every failure message (`panelator frame-dump id=<n> (withheld)`); MAC addresses are masked in every published output, flasher output included. A decoded portal password is immediately registered for retroactive redaction of all logs, messages and errors, including text captured before decoding. Raw ordinary board lines remain private evidence for disclosure detection.
- **The portal interface.** The runner's laptop has a second WiFi interface for this test, a USB adapter named `wlan1` beside `wlan0` (which carries the rig network, the scheduler and the runners); `tools/hil/board.json` names it `expected.provisioning.portal_if`. The harness touches no other interface and disconnects nothing it did not create. Every connection it makes (`portal.ts`) goes through `nmcli` with an argument array, never a shell string, is a connection of its own bound to that interface, not autoconnecting, with no default route, no DNS and no IPv6; a password is given through a file of mode 0600 in a directory of mode 0700, never on a command line; and the connection is taken down, deleted and the file removed whatever the outcome. A connection or file it could not remove fails the test, naming it. Before a join it asks the interface for a new scan until the network is listed, for up to `portal` seconds.
- **The probe** joins the rig file's own network on 2.4 GHz only with no address and leaves, which shows whether the adapter can authenticate to any access point. The message calls it "the rig's network".
- **Reading the message.** `adapter=joined chan=<n>|failed (<text>)|unlisted`; `join=ok`, `join=failed step=<scan|join> (<nmcli text>; seen signal/chan; kernel: <lines, MACs as <mac>>)` or `join=not-tried reason=<no-device|in-use|rig-host>`; `board:` the number of `client=joined` and `client=left` lines, the driver's warning lines (three quoted) and the lowest `internal`, `dma` and `largest` since `portal state=up` (`diag=off` when the image has no diagnostic lines); and for a failed join `cause=<open|adapter|board>` with a reason. The rows apply in this order: `open` (the join failed at its scan step, or the probe was `unlisted`), `adapter` (probe `failed`), `board` (probe `joined`), whose reason is `saw-client`, `driver`, `silent` or `no-diag`.
**`portal-join`** (spec 294, `tools/hil/src/suite/portal-join.ts`) runs after `portal-screen`. It is skipped with a message, touching nothing, when `portal-screen` did not pass or the run has no relay rig. Otherwise it first removes a connection of the harness's own names (`panelator-hil-portal-<uuid>`, `panelator-hil-probe-<uuid>`) that an interrupted run left, with its password directory (`hil-portal-<connection name>-*` under the temporary directory), and nothing else. It then repeats `portal-screen`'s hold, reset, boot into the portal and QR decoding (the same helper) and **requires the join**: with no device, the device in use or the rig in the board's network it fails at step `not-tried` naming the reason, and a failed join fails at `scan` or `join` after the adapter probe, with the cause of `portal-screen`'s message. Joined, it reads the IPv4 address the portal interface holds (`nmcli -g IP4.ADDRESS device show <iface>`; outside `192.168.4.0/24` it fails at `address` and makes no request) and makes exactly two requests with Node's HTTP client, each on a new TCP connection bound to that address, to the literal address `192.168.4.1` port 80, following no redirect, reading no proxy variable, waiting at most `portal` seconds and reading at most 16384 bytes: `GET /` must answer 200 with `Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store` and a form of at most 8192 bytes with `ssid`, `pass` and a required `backend` outside `<details>` (step `page`), and `GET /generate_204` must answer 302 with `Location: http://192.168.4.1/` (step `redirect`). It never sends a `POST` or any other request, resolves no name and uses nothing of the rig interface; it leaves without submitting the form (that is `provision-claim-push`'s) and writes the network configuration back at its end, whatever the outcome.

Reading its message: `portal ssid=<name>; join=ok|join=failed step=… |join=not-tried reason=…; page=<status> redirect=<status>; client=joined x<n> client=left x<n>; refused=<n> min=<bytes> max=<bytes> caps=<8 hex>` (`refused=0` when the heap refused nothing since `portal state=up`, summed from the image's `portal-diag alloc` lines) `; lowest internal=<n> dma=<n> largest=<n>` (or `diag=off` for an image without the diagnostics, which then judges neither the client line nor the memory). A failure starts with its step, one of `boot`, `hold`, `dump`, `qr`, `not-tried`, `scan`, `join`, `address`, `page`, `redirect`, `client`, `memory`, `secret`, `cleanup`, and then the board's lines of the test with dump lines withheld. The step `client` means no `client=joined` line followed the join; `memory` means a heap line had `largest` under `expected.provisioning.portal_largest_min` (2048 bytes in `tools/hil/board.json`: one full frame of the WiFi driver can be had in one block) or an `alloc` line was printed between the window's opening and the first status line after it. The message holds no password, no network name but `<name>`, no address but `192.168.4.1`, no MAC address, no dump data and nothing of the page's body but which checks failed.


## HIL asset tests (spec 376)

Four tests of a flashing run, after `screen-offline`, with the relay stub (`--push-asset`, `--drop-asset`) and the frame dump.
`A` is an asset of the panel's size, one frame, all columns different, under a name of 64 bytes; the screen is one placement of
`panelator-test` / `spike-image` over the whole panel naming `A`. `asset-store`: the stub gets `stored`, the board prints the
screen's `applied` line, a dumped frame equals `A` rotated left by whole columns (the same on every row), and after a reconnect
the hello lists `A` and no asset is sent. `asset-offline`: the stub is stopped, the board is reset, prints `panelator assets
source=boot count=1 ...` and the screen's boot line, and a dumped frame passes the same comparison with the relay never connected.
`asset-no-space`: the stub pushes `B` (at least 500001 bytes) and `C` (together over 3500000 bytes) and a screen naming `B`; `stored`
for `B`, `no_space` for `C`, the screen is applied and the next hello lists `B` only. `asset-drop`: the stub drops every listed name,
the board prints `panelator asset-drop names=<n> removed=<n>` and the next hello's `assets` is empty. The rig has no panel, so the
frame dump is the evidence; no optical check is made.

## HIL provision, claim and push (spec 309)

`provision-claim-push` (`tools/hil/src/suite/provision-claim-push.ts`) runs after `portal-join` and before `internal-ram` of spec 444, the suite's last test, and is milestone 3's proof. It runs where the `hil` workflow flashes an image (pull requests and pushes to `main` that touch its paths, and a dispatched flashing run); the scheduled soak run flashes nothing and does not run it. The frame it compares is the frame the firmware composed, read over USB by the frame dump: no light from a panel is checked.

- **The rig's CA.** `pnpm -F @panelator/hil run rig-ca` creates, when absent, `~/.config/panelator-hil/rig-ca/ca.key` (P-256, mode 0600, directory 0700) and `ca.pem`, and prints the certificate. It never prints or copies the key and never replaces one. `tools/hil/rig-ca.pem` is that public certificate, which the test image trusts. Each run issues the backend's server certificate from it (the rig file's `host` as `subjectAltName`, one day) in a temporary directory that is removed afterwards.
- **The options.** `cli.ts run --backend <panelator-backend> --test-host <panelator-test-host> --modules <dir with clock.wasm>`. All three or none: without them the test is skipped; with some, the command exits 2 naming the missing ones and touches no board. The build job uploads the three as the artifact `e2e-<sha>`.
- **The backend runner** (`backend-runner.ts`). It removes containers labelled `panelator-hil=e2e-postgres` that an interrupted run left, starts the Postgres image `backend/compose.yaml` names on a free loopback port with a `tmpfs` and a random password, then `panelator-backend serve` on the rig file's `host` and `port` with the checkout's `widgets/` as manifests, in local mail mode. The password is in the environment only. From Postgres's start to the `listening` event it waits `backend` seconds. Both are removed on every outcome; a container that cannot be removed, an interrupted run's included, is named.
- **The steps.** `rig-ca`, `backend` (every relay stub is stopped first), then `portal-join`'s own (`boot`, `hold`, `dump`, `qr`, `not-tried`, `scan`, `join`, `address`, `page`, `redirect`), `submit` (one `POST /` with the rig's network and `https://<host>:<port>`; the answer must be the connected page, then `portal state=done` and a net line with `up_rate=0` and `trust=bundle`), `connect`, `code`, `login`, `claim`, `screen` (the clock of `tools/hil/screens/clock.json`; a status line with `setup=none screen=config tx=0`), `frame`, `secret`, `cleanup`. It stops at the first that fails (a failed `page` makes no redirect request), and always leaves the access point, stops the backend, removes the certificate directory and writes the network configuration back.
- **Reading its message.** Something the harness could not remove, or a failed write-back of the network configuration, fails at `cleanup` when every step before it passed, and is otherwise added to the first failure. A failure starts with its step, then the board's name, the time of each step, the board's last lines (dump lines withheld) and the backend's last log lines that hold no token, address or link. A failed `submit` says `answer=<status|none>`, then `form=yes|no`, or with no answer `done=yes|no client=left x<n>`, which tells a lost client from a board that did not answer. Passing or failing, the message has one `step <name>:` line for each step entered, with the board's lines that step was judged by, or `none` (the console log is cut in its middle, keeping a panic's text from the dropped part up to an eighth of the limit, so AC-12's dev-log quotes these); a frame dump is named by its screen and size, never its payload. Once the frames were compared equal it gives the frame's size, `unix_ms`, `offset_s`, `sha256` and `frame=equal`, also when a later step fails. The serial lines still pending are read before `secret` and before a failure is reported; a failure to read them is added to the message. A `secret` failure quotes only the lines that hold no secret.
- **A frame that differs** is reported by its first differing pixel, both colours and the number of pixels. Both frames are kept as `board-frame.png` and `host-frame.png` in `e2e-frames/` (mode 0700) under the harness's cache directory, replacing the earlier ones, and are never published.

- `hil.yml`'s build job sets `PANELATOR_EXTRA_CA_FILE=tools/hil/rig-ca.pem`.
- `hil.yml`'s build job sets `PANELATOR_FRAME_DUMP=1` and `PANELATOR_PORTAL_DIAG=1` besides `PANELATOR_RELAY_UP_RATE=5`.

## HIL console evidence (spec 478)

`hil-result` stays the bounded, machine-read result: a 32 KiB log (the head and the tail of the console) and the check output limit. A run therefore keeps little of what its tests saw. To read the lines and events of a run, including a passing one, take the second artifact of the `hil` workflow run: `hil-console`, holding the file `hil-console.log`. The board job uploads it with `if: always()`, under the repository's ordinary artifact retention.

- **Layout.** A header names the run's `sha`, `run_id` and `kind`. Then `## console` holds the whole console text the run's log collected, in source order and with no size cap or head/tail selection, across every reset and network write-back of the image under test. `## relay stubs` holds one `### stub <n> started_by=<test>` heading for each relay stub the run started (`n` counts from 1; `started_by` names the test that was running when the stub started, `(harness)` outside the suite), with every event the stub retained, one JSON object per line in the stub's own order. A stub with no events keeps its heading. The order holds within each source only: board lines and stub events are not merged into one timeline.
- **Spec 247.** The board lines of `time-set`, `time-rule` and `time-cert-dates` (`panelator time`, `panelator tz`, status lines) are in the console section and the `time` events of their five stubs (`unix_ms`, `timezone`, `rule`) in the stub sections, so a pull request can quote them from a passing run.
- **What is replaced or withheld.** The rig's network names, passphrase and host address (also a host the board printed in `panelator net config=ok host=...`, wherever in the console that line lies) are replaced, MAC addresses are masked, frame-dump payloads are withheld, and every value registered as a secret is removed, including a value learned after the text that holds it was captured. The same applies to stub events, whose string values and the serialized lines are both scrubbed. The file is not an unredacted transcript, and it holds only what the harness read: not every serial byte.
- **Not in it.** The console of a successful flash back (a failed restore adds only its labelled, bounded tail), backend logs, HTTP bodies, frame-dump payloads and the stub's command line or stderr.
- **Partial and missing files.** A run that ends through a handled path (no board, lock timeout, failed build or flash, serial error) writes a file with its own identity and names empty sources. A run that is killed, or that fails before the harness can finalize (a bad option, the check could not be created), has no artifact; a file of an earlier run is removed when `run` starts, and the workflow clears the path after checkout and removes it after the upload. When the file cannot be written, the run reports a failed `harness` test instead of a pass. `complete-failed` neither writes nor changes it.
- **Locally.** `node tools/hil/src/cli.ts run ... --console-log <path>` selects the file (default `hil-console.log` in the working directory). It is written through `<path>.tmp` and renamed, so no partial final file is left.

## HIL host steps (spec 494)

- **A session is open once the reader is attached.** `tools/hil/src/reader.py` prints `--- hil: reader attached ---` once it has opened the port, before it pulses the board's reset line, and the harness's serial source resolves `open` on that line, within `timeouts_s.reader_attach` (120 s, `tools/hil/board.json`). So no wait for a line of the board (`timeouts_s.banner` included) holds the start of the reader's container. What the docker command printed before the line is not the console; it is kept only for the message of a reader that ended before it attached (`the serial reader ended before it attached`, with at most its last five lines).
- **The host note.** A docker command the harness stopped at its limit adds one line to the message or reason of its step, in one of two forms:
  - `host step slow: docker <step> did not finish within <n> s and was stopped; its container printed nothing`
  - `host step slow: docker <step> did not finish within <n> s and was stopped; its container had printed output`

  `<step>` is `reader`, `chip-query`, `erase-storage`, `flash`, `write-image`, `nvs-image` or `postgres`, and `<n>` is the step's limit in whole seconds, rounded up. One function (`hostNote`, `tools/hil/src/host-note.ts`) makes it.
- **How to read it.** The note is written only for a docker command the harness itself stopped at its limit, never for one that ended on its own with a failure. "Printed nothing" points at a container docker never started. Either form says the run waited on the runner host (for example, a docker daemon blocked on a busy disk) and is not known to be a failure of the board or of the diff.
- **No outcome changes.** The note is text in a message or a reason; a run that ended `fail`, `bricked` or as a harness failure ends so still, and `hil-result.json` has no new property.
