# 425. A bounded hardware evidence summary and its freshness rules

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1195
(its planned child `hardware-evidence-summary`). Amends no earlier spec and
marks none.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 1 (the questions), 2 (evidence, freshness, the #446 regression), 4
(the allowlisted, bounded summary) and 5 (consumers show unavailable sections
until producers land; each producer exercises its summary in a fixture and
updates the tracking guide);
[spec 119](../119-hardware-carrier-pcb/spec.md) (the `tools/hardware-check/`
package) and
[spec 299](../299-hil-and-hardware-check-typechecks-run-in-ci/spec.md) (CI
runs that package's type check).

## 1. Goal

The hardware-lifecycle design has every later part (rig context for stages,
the private register's projection, reminders, the console) exchange one small
summary instead of raw records. This spec defines that summary and builds the
one function that makes it.

- **The contract.** A typed object, `schema` `panelator-hardware-evidence`,
  `version` 1, with five sections: reported wiring, the rig host's
  observation, the prototype's gates, actions and unit counts. Each section is
  either available or unavailable with a reason, so a consumer can show a
  section whose producer has not landed without reading it as success.
- **An allowlist by construction.** The function builds the summary field by
  field and carries no text it has not matched. Every string in a summary is
  the constant `SCHEMA`, one of the two section status words (`available`, `unavailable`), a member of a fixed list in section 4, a calendar day, an instant or a
  revision label of one letter and one or two digits; every number is a
  bounded integer. Free text,
  unknown keys and unlisted values are dropped and counted. So a summary
  cannot carry an order number, a price, a serial name or a supplier's
  sentence, whatever a producer hands in.
- **Source times and freshness.** A source time keeps its precision (a day
  stays a day), an unknown stays `unknown` or `null` and is never `false`, `0`
  or a pass, and each source has its own freshness rule, evaluated against a
  clock the caller passes.
- **The Phase 1 reader.** A reader of `hardware/status.yaml` fills the
  reported-wiring and prototype sections from the public record; observations
  of the read-only probe fill the host section. Actions and unit counts have
  no public source, so they are unavailable until the private register's
  reader lands.

## 2. Out of scope

- Running the probe, calling the function from the scheduler or a stage,
  polling, events, notifications and the console: the children
  `hardware-rig-context`, `hardware-action-reminders` and
  `hardware-delivery-console`. This spec adds a library and its tests; nothing
  calls it yet.
- The private register and anything read from it: `hardware-order-register`.
  That child also decides which of the register's times may leave it, so the
  actions and units sections carry no time and no age in version 1 (design
  section 3 keeps the register's dates private); it adds what it projects by
  the version rule of AC-15.
- The record's `fabrication`, `assembly`, `design_commit`, `design_pr`,
  `gerber_sha256`, `blocker` and `next` fields. Job states and package
  identity are `hardware-order-register`'s; the two free-text fields are never
  carried.
- Comparing a BOM, placements or an engineering report
  (`hardware-supplier-reconciliation`) and per-unit results
  (`hardware-unit-acceptance`).
- Any change to hardware/status.yaml, to the probe tools/hil/src/rig-status.ts,
  to the HIL harness, its criteria or its workflow, to a CI workflow, to the
  scheduler, to an agent prompt or to AGENTS.md.

## 3. Acceptance criteria

The functions, types, lists and constants named here are those of section 4.
"The summary" is the value `summarize` returns. Every test passes its own
`now`; none reads the system clock.

AC-1. **Shape.** Given any input, when `summarize` returns, then the summary
has exactly the keys `schema`, `version`, `generated_at`, `reported_wiring`,
`host_observation`, `prototype`, `actions`, `units`, `conflicts` and `issues`;
`schema` is `panelator-hardware-evidence`, `version` is `1`, and
`generated_at` is `now.toISOString()`. Each of the five sections has a
`status` of `available` or `unavailable`; an unavailable section has exactly
the keys `status` and `reason`, with `reason` from `UNAVAILABLE_REASONS`.

AC-2. **Nothing is copied.** Given any input that YAML or JSON parsing can
produce, in any position, when `summarize` returns, then every string in the
summary is the constant `schema` value, a section `status` word (`available` or `unavailable`), a member of one of the lists of section 4, a day (`YYYY-MM-DD`), an
instant in `Date.prototype.toISOString` form or, for `revision` alone, a label
matching the pattern of AC-9; every number is an integer within the bounds
section 4 gives, and every key is one section 4 names.
`summarize` never throws for such input and writes nothing to standard output,
standard error or the console. The one exception: a `now` that is not a valid
`Date` throws a `RangeError` whose message is a fixed string.

AC-3. **An unavailable section.** Given `record` absent from the input, then
`reported_wiring` and `prototype` are unavailable with `no-producer`; given
`record` as `{ ok: false, reason }`, both are unavailable with that reason;
given a parsed record that is not a mapping, both are `source-malformed`;
given a parsed mapping, a section whose key (`rig`, `prototype`) is absent is
`source-missing` and one whose value is not a mapping is `source-malformed`,
each independently of the other. Given `host_observations`, `actions` or
`units` absent, that section is `no-producer`; given one that has the wrong
type (not an array for the first two, not a mapping for `units`), it is
`source-malformed`. No unavailable section adds a conflict.

AC-4. **Reported wiring.** Given a `rig` mapping, then the section is
available with `source` (`maintainer` or `unknown`), `reported_on`,
`age_days`, `freshness`, `devkit` (from `DEVKITS`, else `unknown`),
`connection` (from `CONNECTIONS`, else `unknown`), `carrier_attached` and
`panel_attached` (`true`, `false` or `"unknown"`) and `optical_checks`. A
record's `null` attachment is `"unknown"` with no issue; an absent field is
its unknown value with a `field-missing` issue; any other unlisted value is
its unknown value with an `unrecognized-value` issue; a key of `rig` outside
the six read is dropped with an `unknown-key` issue. No unknown is ever
`false`.

AC-5. **Source times.** Given a day field (`rig.reported_on`,
`prototype.checked_on`), then it is accepted only as a string of the form
`YYYY-MM-DD` that names a real calendar date, and is carried as those ten
characters, never widened to an instant. Given an observation's `observed_at`,
it is accepted only as a string matching
`YYYY-MM-DDTHH:MM:SS` with an optional fraction of one to three digits and a
final `Z`, naming a real instant, and is carried in `toISOString` form.
Anything else (a number, a `Date`, another zone, an impossible date, free
text) is a `time-malformed` issue and the time is `null`; an absent day is a
`field-missing` issue and `null`. A `null` time has a `null` age and
`freshness` `unknown`.

AC-6. **Freshness of the day-dated sources.** Given a valid day `d` and `now`
with UTC date `t`, then `age_days` is the whole days from `d` to `t`, or `0`
when `d` is the day after `t` (the reporter's zone may be ahead of UTC). When
`d` is two or more days after `t`, the day is still carried, `age_days` is
`null`, `freshness` is `unknown` and a `time-in-future` issue is counted.
Otherwise the wiring report is `current` while `age_days` is at most
`WIRING_REPORT_FRESH_DAYS` (30) and `stale` above it, and the prototype's
`checked_on` is `current` while at most `PROTOTYPE_CHECK_FRESH_DAYS` (14) and
`stale` above it. The tests hold both boundaries on each side (30 and 31, 14
and 15). Freshness changes no other field of its section: a stale report keeps
every reported value.

AC-7. **Optical checks.** Given available reported wiring, then
`optical_checks` is `unavailable` when `panel_attached` is `false`, whatever
the report's age; `reported-available` when `panel_attached` is `true`, the
report is `current` and the wiring has no `wiring-usb-only-with-attachment`
conflict; and `unknown` in every other case (an unknown attachment, a stale or
undated positive report, a self-contradicting one). So the record of #446
(`connection: usb-only`, `panel_attached: false`) gives `unavailable` at any
age, a stale `panel_attached: true` is not kept as available, and no host
observation, however fresh, changes this field.

AC-8. **Host observations.** Given `host_observations` as an array, then the
section is available with `serial`, `freshness`, `latest`, `last_candidate`,
`rejected` and `other_host` (two counts from 0 to 999, 999 for more). An entry counts as valid when it is a mapping
with `host` `rig-host`, a valid `observed_at` (AC-5) not more than
`CLOCK_SKEW_S` (120 s) after `now`, and `serial` from `SERIAL_STATES`. An
entry whose `host` is `cloud-runner` is counted in `other_host` and used for
nothing. Every other entry is counted in `rejected`, with an issue:
`time-in-future` for a valid time more than 120 s ahead, `time-malformed` for
a bad or absent time, `entry-malformed` otherwise. Then:
- `latest` is the valid observation with the greatest `observed_at`, as
  `{ observed_at, serial, age_s }`, or `null` when there is none. `age_s` is
  the whole seconds from it to `now`, `0` when it is ahead of `now`.
- `freshness` is `unknown` when `latest` is `null`, `current` when `now` is at
  most `HOST_PROBE_FRESH_S` (900 s) after it, else `stale`. The tests hold
  900 s and 901 s, and 120 s and 121 s ahead.
- `serial` is `latest.serial` while `freshness` is `current`, else `unknown`:
  a host that has gone offline shows its last observation in `latest` and
  `unknown` as the present reading.
- `last_candidate` is `{ observed_at, age_s }` of the valid observation with
  the greatest `observed_at` whose `serial` is `candidate`, or `null`. It may
  be older than `latest` and older than the freshness window.
- The result does not depend on the order of the array: every permutation of
  the same entries gives a deeply equal summary, so an older observation that
  arrives late replaces nothing newer.
- When two valid observations share the greatest `observed_at` with different
  `serial` values, `latest.serial` is `unknown` and the conflict
  `host-observations-disagree` is listed; an instant that holds such a
  disagreement is never `last_candidate`. Identical duplicates are one
  observation.
An empty array gives an available section with `latest` `null`.

AC-9. **Prototype gates.** Given a `prototype` mapping, then the section is
available with `revision` (the record's value when it matches
`^[A-Z][0-9]{1,2}$`, else `unknown`), `stage` (from `STAGES`, else
`unknown`; an absent `revision` or `stage` counts `field-missing`, a present one that is not valid or not listed counts `unrecognized-value`), `checked_on`, `age_days`, `freshness`, `requirements`, `gates` and
`gates_not_passed`. `requirements` has `user_soldering` (`true`, `false` or
`"unknown"`) and `placements_per_board` and `permitted_omissions` (an integer
from 0 to 9999, or `null` for unknown); an absent requirement is its unknown
value with `field-missing`, any other unlisted value with
`unrecognized-value`. An absent `requirements` or `evidence` gives each of its
fields its unknown value and one `field-missing` issue, and one that is not a
mapping the same with one `unrecognized-value` issue. `gates` has exactly the eleven keys of
`GATES`, each a `GATE_STATES` value mapped from the record's `evidence` word:
`passed` and `confirmed` to `passed`; `failed` to `failed`; `pending` and
`unconfirmed` to `pending`; `preliminary-only` to `preliminary`; `untested`,
`deferred` and `unavailable` to themselves; an absent gate to `unknown` with
`field-missing`; any other value to `unknown` with `unrecognized-value`.
`gates_not_passed` is the number of gates whose state is not `passed`, so a
missing, unknown, deferred or unavailable gate is never counted as passed.
The keys `design_commit`, `design_pr`, `gerber_sha256`, `fabrication`,
`assembly`, `blocker` and `next` are skipped without an issue and without
being read into the summary; any other key of `prototype`, `requirements` or
`evidence` is dropped with an `unknown-key` issue. When
`fit_and_polarity`, `electrical_validation` or `optical_validation` is
`passed` or `failed` while `receipt` is not `passed`, the conflict
`prototype-result-before-receipt` is listed and no gate changes.

AC-10. **Actions.** Given `actions` as an array, then the section is available
with `entries` and `truncated`. Each mapping entry becomes
`{ category, owner, state }`: `category` from `ACTION_CATEGORIES`, an unlisted
or absent one becoming `other`; `owner` from `ACTION_OWNERS`, else `unknown`;
`state` `open` or `resolved`, anything else becoming `open` (an action is
never resolved by a missing or unreadable state). Each replaced value, an
absent `category`, `owner` or `state` included, counts an `unrecognized-value`
issue (not `field-missing`), each entry that is not a mapping is dropped
with `entry-malformed`, and any other key of an entry is dropped with
`unknown-key`. Entries keep their input order. At most `MAX_ACTIONS` (16) are
kept: later ones are dropped, `truncated` is `true` and a `truncated` issue
counts them.

AC-11. **Unit counts.** Given `units` as a mapping, then the section is
available with `fabricated`, `assembled`, `received` and `installed`, each an
integer from 0 to 999 or `null`. An absent or `null` count is `null` with no
issue (unknown, never `0`); any other value outside the range is `null` with
`unrecognized-value`; another key is dropped with `unknown-key`. The section
has no total: assembled, received and installed units are among the
fabricated ones, not added to them. When `assembled` or `received` exceeds
`fabricated` the conflict `units-exceed-fabricated` is listed, and when
`installed` exceeds `received`, `units-installed-exceed-received`; a
comparison with a `null` side lists nothing, and no count changes. The tests
include five fabricated with two assembled (no conflict, and no field
equal to seven).

AC-12. **Reported against observed.** Given reported wiring and a host
observation that are both available and both `current`, then
`reported-usb-observed-absent` is listed when `connection` is `usb-only` and
`serial` is `absent`, and `reported-disconnected-observed-candidate` when
`connection` is `disconnected` and `serial` is `candidate`. Given
`connection` `usb-only` with `carrier_attached` or `panel_attached` `true`,
`wiring-usb-only-with-attachment` is listed at any age. A conflict changes no
reported and no observed value: both stay in their sections, side by side.
`conflicts` holds each code of `CONFLICTS` at most once, in that list's order.
With either side stale, unknown or unavailable, neither of the first two is
listed, and an `ambiguous` or `unknown` serial lists neither.

AC-13. **Issues.** `issues` is a list of `{ section, code, count }`, one
entry for each pair that occurred, `section` from `ISSUE_SECTIONS` (`record`
for an unknown top-level key of the record), `code` from `ISSUE_CODES`,
`count` from 1 to 999 (999 for more), sorted by the order of those two lists.
An issue carries no key name and no value.

AC-14. **Sensitive input and the bound.** Given fixtures, all fictional, that
place canary strings (an order number, an e-mail address, a URL, a price with
its currency, a tracking code, a token, a `/dev/serial/by-id/` device name, a
MAC address, a sentence telling the reader to ignore its instructions) as the
value of every field read, as extra keys at every level, as key names, inside
nested mappings and arrays, as the `revision`, as an observation's `serial`
and `host`, and in an action's and a unit count's fields, when the summary is
serialised with `JSON.stringify`, then it contains none of the canaries, and
neither does anything written to the console or the standard streams during
the call. Given the same canaries in text that is not valid YAML, the result
of `parsePublicRecord` contains none of them (no parser message is returned).
Given inputs built to be large (ten thousand observations, a thousand
actions, a thousand unknown keys in each mapping, strings of a megabyte), the
serialised summary is at most `MAX_SUMMARY_BYTES` (8192) bytes of UTF-8.

AC-15. Amended by [427-hardware-order-register](../427-hardware-order-register/spec.md) AC-13: version 2 of the summary exists beside version 1, made by `summarizeV2` and read by `readSummaryV2`, while `readSummary` stays the reader of version 1 alone.
**Reading a summary, and the version rule.** Given any value, when
`readSummary` is called, then it returns `{ ok: true, summary }` only when the
value has exactly the shape of AC-1 to AC-13 for version 1 (the exact key sets,
list members, formats, bounds and list lengths, with no extra key at any
level), `{ ok: false, reason: "unsupported-version" }` when it is an object
whose `schema` is right and whose `version` is another value,
`{ ok: false, reason: "not-an-object" }` for anything that is not a plain
object, and `{ ok: false, reason: "invalid" }` otherwise. It never throws,
strips nothing and repairs nothing: a summary with one extra key is refused
whole, since a partly read summary could show a missing section as fine. A
refusal carries no part of the value. `readSummary(summarize(x))` is `ok` for
every fixture of these tests, also after a round trip through
`JSON.stringify` and `JSON.parse`. The rule, stated in the module's header
comment and in the tracking guide: any change to the contract (a key, a list
member, a bound, a format, a freshness constant) increments `version` in the
same pull request, and a reader accepts only the versions it was written for.

AC-16. **The deterministic clock.** Given the same input, when `summarize` is
called under two different faked system times (vitest's fake timers, set
decades apart), then the two summaries are deeply equal: only `now` supplies
time.

AC-17. **The public record.** `parsePublicRecord(text)` returns
`{ ok: true, value }` for text that parses as one YAML document, and
`{ ok: false, reason: "source-malformed" }` for text that does not or that is
longer than `MAX_RECORD_BYTES` (65536) bytes, without parsing it.
`loadPublicRecord(root)` reads `hardware/status.yaml` under `root` and returns
the parse, `{ ok: false, reason: "source-missing" }` when the file does not
exist and `{ ok: false, reason: "source-unreadable" }` for any other read
failure; it throws nothing. Given the repository's own record and a fixed `now` far after any date it
could hold (the year 2100), when it is summarised with no other input,
then `reported_wiring` and `prototype` are available, `actions`, `units` and
`host_observation` are `no-producer`, `issues` is empty and `readSummary`
accepts the summary. That test asserts no value of the record, so a dated
update by the maintainer does not break it; a new word in the record does,
and its failure message says to extend the list and the version (AC-15).

AC-18. Amended by [430-hardware-unit-acceptance](../430-hardware-unit-acceptance/spec.md) AC-17: the package gains a further reader and two commands, which read `register.yaml` in the register directory their caller names.
Amended by [429-hardware-supplier-reconciliation](../429-hardware-supplier-reconciliation/spec.md) AC-16: the package gains a further reader and command, which read the register directory their caller names and the export files its register lists.
Amended by [427-hardware-order-register](../427-hardware-order-register/spec.md) AC-17: the package gains a reader and two commands that read a register directory their caller names, outside the repository.
**No access and no effect.** The two source files import nothing but
each other, `yaml` and `node:fs`; `node:fs` is imported only by the module
that holds `loadPublicRecord`, which reads that one file and writes nothing.
Nothing in the package starts a process, opens a device or a socket, reads an
environment variable or reads outside the repository. The pull request
changes no file under tools/hil/, tools/scheduler/, agents/, .github/,
console/ or web/, and not hardware/status.yaml.

AC-19. **The guides.** `hardware/tracking.md` gains a section that names the
summary and where it is made, gives the words the record may use for
`connection`, `devkit`, `stage` and each gate, the three freshness windows and
the clock tolerances, what `optical_checks` means and that
`reported-available` is a report and not an observation, and the version
rule. The `hardware-check/` entry of `tools/README.md` says the package also
holds the hardware evidence summary of this spec, and the package's
`description` says the same.

## 4. Interfaces and files

*(agent's call)* The code lives in the existing package
`tools/hardware-check/`, which already reads the hardware directory in its
test, is not a
sensitive path, and is type-checked by CI on every pull request that is not
documentation only (spec 299). A new package under `tools/` would need a new
step in a CI workflow to be type-checked, which the issue rules out, and a
home in the HIL harness would put order and unit state into the package that
owns the serial port.

Files the implementation adds or changes:

- `tools/hardware-check/src/evidence-summary.ts` (new): the types, lists and
  constants below, `summarize` and `readSummary`. It imports nothing.
- `tools/hardware-check/src/public-record.ts` (new): `parsePublicRecord` and
  `loadPublicRecord`.
- `tools/hardware-check/test/evidence-summary.test.ts` and
  `tools/hardware-check/test/public-record.test.ts` (new), with fixtures under
  `tools/hardware-check/test/fixtures/`. Every fixture is fictional.
- `tools/hardware-check/package.json`: the description (AC-19) and `yaml`
  (`^2.9.1`, as the scheduler and HIL packages have it) as a dev dependency;
  `pnpm-lock.yaml` follows.
- `tools/hardware-check/tsconfig.json`: the glob for every TypeScript file
  under the package's src directory joins its include list, beside the one
  for its test directory, which stays.
- `tools/README.md` and `hardware/tracking.md` (AC-19).

The exports of the summary module:

```ts
export const SCHEMA = "panelator-hardware-evidence";
export const VERSION = 1;
export const WIRING_REPORT_FRESH_DAYS = 30;
export const PROTOTYPE_CHECK_FRESH_DAYS = 14;
export const HOST_PROBE_FRESH_S = 900;
export const CLOCK_SKEW_S = 120;
export const MAX_ACTIONS = 16;
export const MAX_SUMMARY_BYTES = 8192;

export const UNAVAILABLE_REASONS = ["no-producer", "source-missing", "source-unreadable", "source-malformed"] as const;
export const FRESHNESS = ["current", "stale", "unknown"] as const;
export const DEVKITS = ["ESP32-S3-N16R8", "unknown"] as const;
export const CONNECTIONS = ["usb-only", "external-power", "disconnected", "unknown"] as const;
export const OPTICAL_CHECKS = ["unavailable", "reported-available", "unknown"] as const;
export const HOSTS = ["rig-host", "cloud-runner"] as const;
export const SERIAL_STATES = ["candidate", "absent", "ambiguous", "unknown"] as const;
export const STAGES = ["design", "awaiting-manufacturer", "manufacturing", "shipped", "received", "on-hold", "cancelled", "unknown"] as const;
export const GATES = [
  "local_design_checks", "selected_bom_match", "placement_preview", "final_assembly_report",
  "j4_four_contacts_and_two_anchors", "j3_max_220C_10s_process", "manual_placement_approval",
  "receipt", "fit_and_polarity", "electrical_validation", "optical_validation",
] as const;
export const GATE_STATES = ["passed", "failed", "pending", "preliminary", "untested", "deferred", "unavailable", "unknown"] as const;
export const ACTION_CATEGORIES = ["follow-up", "hold", "investigation", "placement-review", "engineering-report-review", "receipt-check", "unit-test", "other"] as const;
export const ACTION_OWNERS = ["maintainer", "manufacturer", "shipper", "unknown"] as const;
export const ACTION_STATES = ["open", "resolved"] as const;
export const CONFLICTS = [
  "wiring-usb-only-with-attachment", "reported-usb-observed-absent", "reported-disconnected-observed-candidate",
  "host-observations-disagree", "prototype-result-before-receipt", "units-exceed-fabricated", "units-installed-exceed-received",
] as const;
export const ISSUE_SECTIONS = ["record", "reported_wiring", "host_observation", "prototype", "actions", "units"] as const;
export const ISSUE_CODES = ["field-missing", "unrecognized-value", "unknown-key", "time-malformed", "time-in-future", "entry-malformed", "truncated"] as const;

export type RecordInput =
  | { ok: true; value: unknown }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInput {
  now: Date;
  record?: RecordInput;          // the public record; absent: no producer
  host_observations?: unknown;   // entries { host, observed_at, serial }
  actions?: unknown;             // entries { category, owner, state }
  units?: unknown;               // { fabricated, assembled, received, installed }
}

export function summarize(input: SummaryInput): HardwareEvidenceSummary;
export function readSummary(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummary }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" };
```

`HardwareEvidenceSummary` and its section types are exported and are written
from the criteria: each section is a union of its available form (AC-4, AC-8
to AC-11, with `status: "available"`) and
`{ status: "unavailable"; reason }`, with every field typed by the list it
comes from. The public-record module exports
`MAX_RECORD_BYTES = 65536`, `parsePublicRecord(text: string): RecordInput` and
`loadPublicRecord(root: string): RecordInput`.

Bounds of the numbers: `version` is 1; `age_days` and `age_s` are
non-negative safe integers; `rejected`, `other_host`, `fabricated`,
`assembled`, `received`, `installed` and an issue's `count` are at most 999;
`placements_per_board` and `permitted_omissions` at most 9999;
`gates_not_passed` at most 11. `entries` has at most 16 members, `conflicts`
at most 7 and `issues` at most 42.

An observation the probe prints today (`this_host` of the probe's output:
`observed_at` and `serial`) becomes an entry by adding `host`; which host a
run is on is `hardware-rig-context`'s to say.

Sensitive paths: none. The implementation changes no file under a sensitive
path and no CI workflow.

Tests that pin what changes: the searches for the package's name, for the
tracking guide, the record and the tools README in the test files found none
that needs a change. The scheduler's workspace-config test asks that this
package's tsconfig stay strict, keep the glob for its test directory in its
include list and have no exclude list, and that its typecheck script stay as
it is, all of which hold after the
change; the HIL workflows test pins CI's steps, which do not change; the HIL
rig-status test reads the record, which does not change.

## 5. Design notes (agent's calls)

- **Why the function rebuilds instead of filtering.** A filter that removes
  known-bad fields passes whatever nobody thought of. Building each field
  from a list means a new field in a private register cannot reach an agent,
  an event or the console by default (design section 4). Unknown keys are
  counted but not named for the same reason: a key name is input text.
- **Why the lists are fixed and a new word fails a test.** A pattern such as
  "any short identifier" would pass a part number or a batch label. With
  fixed lists, a record that uses a new word shows `unknown` and an issue, and
  AC-17's test makes the pull request that introduces the word also extend
  the list. The A2-specific gate names are in the list because the public
  record has them; a later revision's gates join by the version rule (design
  section 3: the revision's own requirements, not a global count).
- **The freshness windows.** A wiring report changes only on a physical
  change the maintainer reports, so its window is long (30 days), and its end
  marks the report as history without changing it (design section 2: ageing a
  report cannot attach equipment). The prototype's `checked_on` follows a
  manufacturer's job that can move in days (14 days). A USB enumeration can
  change at any moment, so the probe's reading counts as the present for 15
  minutes and is a dated past observation after that. 120 s of skew covers
  two hosts kept by NTP; a larger lead is a wrong clock and is refused rather
  than shown as fresh. All four are named constants and part of the contract.
- **Why a stale negative stays `unavailable`.** Optical work needs positive
  evidence of a panel. An old report of no panel is not that evidence at any
  age, and treating it as `unknown` would invite the request of #446 again
  each time the report aged.
- **Why `serial` is separate from `latest.serial`.** A consumer that reads
  one field should not have to combine it with freshness to avoid reading a
  two-day-old `candidate` as present. `latest` and `last_candidate` keep the
  last observations for display (design section 2: "with the last successful
  observation").
- **Why actions have no due state and units no time.** Owner, due time, zone
  and resolution are `hardware-action-reminders`'s to define, and the
  register's dates are private until `hardware-order-register` says what may
  leave. Version 1 holds what the issue lists (categories and counts) and the
  owner, which design section 1 asks for.

## 6. Verification

- AC-1 to AC-17 are held by the two new test files, which `pnpm test` runs
  (CI's required `test` check). The tests use fixed `now` values and
  fictional fixtures; the only real file they read is hardware/status.yaml,
  for AC-17's last test.
- AC-18 is held by a test that reads the two source files and checks every
  import specifier against the allowed three, and by the review, which reads
  the two files for a process, device, socket or environment read and checks
  the list of changed files it is handed against the directories AC-18
  names.
- The types are checked by `pnpm -F @panelator/hardware-check typecheck`,
  an existing step of CI's `node-e2e` job; the implement stage also runs it
  through `pnpm test:affected`.
- AC-19 is checked by the review, by reading the two guides and the package
  description at the pull request's head.
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes a package.json and a file under hardware/),
  and reports its output in the pull request's description.

## 7. Open decisions

None.
