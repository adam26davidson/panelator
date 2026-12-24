# 434. Which supplier sources could feed the reconciliation, and what stays manual

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1201
(its planned child `hardware-supplier-capabilities`). Marks no other spec. Builds
on [spec 429](../429-hardware-supplier-reconciliation/spec.md) (built, issue
#1200) and [spec 427](../427-hardware-order-register/spec.md), and changes
neither.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 2 (evidence, not assumptions; a missing source is never success),
4 (start with local exports; investigate documented read-only interfaces
without accounts, credentials or contact; live access and any browser
fallback need separate approval) and 5 (phase 3 identifies what could be
observed automatically; the tracking guide is updated; the manual process
stays usable);
[spec 429](../429-hardware-supplier-reconciliation/spec.md) section 2 (the
mapping of a supplier's real formats and interfaces is this child's) and AC-3,
AC-4 (the three register lists and the export table);
[spec 427](../427-hardware-order-register/spec.md) (the register's dated
observations of fabrication, assembly and shipment).

## 1. Goal

Spec 429 compares supplier evidence with the package, and every piece of that
evidence reaches it by the maintainer's hand. This spec answers which of those
inputs JLCPCB's public documentation says could be read by a program, and
records the answer where a test holds it.

The answer, from the public pages read on 2026-12-24 (AC-2): **none today.**

- JLCPCB documents four APIs (PCB, SMT stencil, 3D printing, parts). None is
  named for assembly orders. Access is by an application that JLCPCB approves
  at its discretion. The endpoint reference could not be read without a
  browser session, so no endpoint, field, permission or limit is established.
- The only documented file formats are the two upload formats (BOM and
  pick-and-place list). Neither holds what a selected BOM or a final
  engineering report must show.
- Order status, production progress and shipment tracking are documented as
  pages of a signed-in account, with no export format and no list of the
  status words.

So the spec delivers:

- **A capability map**, `hardware/supplier-capabilities.yaml`: one entry per
  input, saying what was documented, what is missing and which manual step
  supplies it. Its schema has no level that claims automatic support, so the
  file cannot say more than was read.
- **Fixtures that test the map against the reader of spec 429.** A file in a
  documented upload format, offered as supplier evidence, meets nothing; the
  same rows transcribed by the manual step are read.
- **The manual steps**, written into the tracking guide.
- **Two proposals**, recorded as not approved: a reader of the PCB API's order
  status, and a reader of pages the maintainer saves. Neither is built, filed
  as an issue or started here.

## 2. Out of scope

- Any network read by the tool, its tests or the implementation; any login,
  account, credential, application, form, scrape or message to a supplier.
  The implementation reads no supplier page: the facts are those of AC-2.
- Building, filing or scheduling either proposal of AC-6. Each needs the
  maintainer's approval and its own spec (design section 4).
- Any change to the reconciliation, its export table, its nine checks, the
  register's lists, the summary (versions 1 to 5) or any command. No new
  summary section: this spec produces no observation.
- A converter from a supplier file to the export table. Nothing documented
  holds the `Assembled` state, so a converter would have to invent it.
- Suppliers other than JLCPCB, and what the parts API says of stock or price,
  which is no input of the reconciliation.
- Real order data. Every fixture is fictional and built by its test in a
  temporary directory.

## 3. Acceptance criteria

The functions, lists and constants named here are those of section 4. "The
map" is `hardware/supplier-capabilities.yaml`. "The reader" is `loadExports`
with `reconcile` of spec 429. A day is `YYYY-MM-DD`.

AC-1. **The map's form.** `parseCapabilities(text)` returns
`{ ok: true, value }` only for one YAML document that is a mapping with
exactly these keys, and `{ ok: false }` for anything else, including a key
this criterion does not name at any level, a repeated `id` and a value
outside its list. It throws nothing and reads no file, clock or environment
variable.
- `schema` `panelator-supplier-capabilities`, `version` `1`, `supplier`
  `jlcpcb`, `read_on` (a day).
- `sources`: a sequence of `{ id, kind, needs, read, label, url, updated }`.
  `id` is 1 to 32 characters of `[a-z0-9-]`; `kind` is from `SOURCE_KINDS`;
  `needs` (what using the thing the page describes takes) is from
  `SOURCE_NEEDS`; `read` is from `SOURCE_READ`; `label` is 1 to 80 characters
  of printable ASCII, the repository's own name for the page; `url` starts
  with `https://jlcpcb.com/` or `https://api.jlcpcb.com/`; `updated` is a day
  (the page's own date) or `null`.
- `formats`: a sequence of `{ id, source, file_types, columns }`. `source` is
  the `id` of a source of kind `upload-format`; `file_types` is a sequence of
  `csv`, `xls`, `xlsx`; `columns` is a sequence of `{ name, maps_to }` in the
  documented order, `maps_to` being a member of `EXPORT_TABLE_COLUMNS` or
  `null` for a column the reader skips.
- `inputs`: a sequence of `{ input, automation, sources, gaps, manual }` with
  exactly one entry for each member of `CAPABILITY_INPUTS`, in that list's
  order. `automation` is from `AUTOMATION_LEVELS`, `sources` a sequence of
  source ids, `gaps` a sequence from `CAPABILITY_GAPS` in list order without
  repeats, `manual` from `MANUAL_STEPS`.
- `proposals`: a sequence of `{ id, kind, inputs, needs, state }`. `kind` is
  from `PROPOSAL_KINDS`, `inputs` a non-empty sequence from
  `CAPABILITY_INPUTS`, `needs` from `PROPOSAL_NEEDS`, `state` only `proposed`.

AC-2. **The rules that keep the map honest.** `parseCapabilities` also refuses
a document in which:
- an input or a format names a source `id` that `sources` lacks;
- an input with `automation` `named-unspecified` cites no source of kind
  `api-overview`, or lacks the gap `reference-not-read` or
  `access-not-granted`;
- an input with `automation` `none-documented` or `not-applicable` cites a
  source of kind `api-overview` or `api-reference`;
- a source of kind `api-reference` has `read` `read` while any input carries
  `reference-not-read`;
- a proposal lacks `maintainer-approval` or `own-spec`, or is a
  `live-connector` without `credential-request` and `security-review`.

`AUTOMATION_LEVELS` has three members and none means "a program reads this
today". A map that claims so needs a new schema version from its own spec. A
test holds each refusal with a fictional document that differs from a valid
one in that point only.

AC-3. **The map's content.** The map on `main` holds `read_on` `2026-12-24`
and exactly the sources, formats, inputs and proposals of the three tables
below and of AC-6. A test loads the file, holds that it parses, and holds for
each of the twelve inputs its `automation` and `manual` values as literals,
so that a later edit that raises a claim fails until a spec changes the test.

Sources. Each was requested once, anonymously, without a browser, a login or
a form. "Page title" and "says" are what the response held; the map carries
the `id`, `kind`, `needs`, `read`, `url` and `updated` columns and a `label`
of the implementer's choosing.

| `id` | `kind` | `needs` | `read` | `url` | `updated` | Page title, and what it says |
|---|---|---|---|---|---|---|
| `api-platform` | `api-overview` | `approved-application` | `read` | `https://api.jlcpcb.com/` | `null` | "JLCPCB API Platform – Automate and Streamline PCB, SMT Stencil, and 3D Printing Orders". Names a PCB API (quotations, ordering, "order lifecycle management with real-time status tracking"), a stencil API, a 3D printing API and a components API (pricing, inventory, specifications). For enterprise users and distributors; names "real-time data sync across production, logistics, and order tracking". Steps: apply for API access, create an app, develop. Names no assembly API. |
| `api-access-article` | `api-overview` | `approved-application` | `read` | `https://jlcpcb.com/help/article/jlcpcb-online-api-available-now` | `2026-11-10` | "JLCPCB Online API Access Application". Four APIs: PCB (upload Gerber files, pricing, create orders, "track production progress"), SMT stencil, 3D printing, parts (specifications, availability, pricing). "Not all applications will be approved"; each is reviewed on the applicant's previous orders, company and business situation. An applicant needs a JLCPCB account. Partners may not use the trademark, the logo or `JLC` in a URL; a violation suspends API access and all associated accounts. Names no assembly API, permission scope, read-only key or rate limit. |
| `api-reference` | `api-reference` | `approved-application` | `not-readable` | `https://api.jlcpcb.com/docs/start` | `null` | "API Docs". The response was a page frame without documentation text. No endpoint, field, authentication scheme, permission or limit was read. |
| `bom-article` | `upload-format` | `nothing` | `read` | `https://jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly` | `2026-09-09` | "Bill of Materials(BOM) File for PCB Assembly". The BOM must contain `Comment`, `Designator` and `Footprint`; recommended types `.csv`, `.xls`, `.xlsx`. All letters of a designator are turned into capitals for production. The list names no part-number column. The sample file it links was not opened. |
| `placement-article` | `upload-format` | `nothing` | `read` | `https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly` | `2026-09-09` | "Pick & Place File for PCB Assembly". The file must contain `Designator`, `Mid X`, `Mid Y` (millimetres), `Layer` (top or bottom) and `Rotation` (degrees, positive counter-clockwise); recommended types `.csv`, `.xls`, `.xlsx`. The sample file was not opened. |
| `tracking-article` | `help-article` | `signed-in-account` | `read` | `https://jlcpcb.com/help/article/51-How-to-Track-My-Order` | `2026-11-16` | The order tracking article. A signed-in account's order history shows a file review status and an order status, an order details page, a production progress page once the order is in production, and shipment tracking; an e-mail carries the tracking number. It names no export file and lists no status word. |
| `assembly-faq` | `help-article` | `nothing` | `read` | `https://jlcpcb.com/help/article/pcb-assembly-faqs` | `null` | "PCB Assembly FAQs". The text the response held describes the placement list and says nothing of a downloadable engineering report, a placement review, a rotation correction or a production-file confirmation. |

Formats.

| `id` | `source` | `file_types` | `columns` (`name` → `maps_to`) |
|---|---|---|---|
| `bom-upload` | `bom-article` | `csv`, `xls`, `xlsx` | `Comment` → `null`; `Designator` → `Designator`; `Footprint` → `null` |
| `placement-upload` | `placement-article` | `csv`, `xls`, `xlsx` | `Designator` → `Designator`; `Mid X` → `null`; `Mid Y` → `null`; `Layer` → `null`; `Rotation` → `Rotation` |

Inputs, in the order of `CAPABILITY_INPUTS`. "none" stands for an empty
sequence.

| `input` | `automation` | `sources` | `gaps` | `manual` |
|---|---|---|---|---|
| `submitted_file:bom` | `not-applicable` | `bom-article` | `no-read-back` | `hash-own-file` |
| `submitted_file:placements` | `not-applicable` | `placement-article` | `no-read-back` | `hash-own-file` |
| `submitted_file:fabrication` | `not-applicable` | none | `no-read-back` | `hash-own-file` |
| `selected_bom` | `none-documented` | `bom-article`, `assembly-faq` | `no-assembly-interface`, `no-export-format`, `column-absent` | `transcribe-table` |
| `placement_preview` | `none-documented` | `assembly-faq` | `no-assembly-interface`, `no-export-format` | `save-unopened` |
| `final_engineering_report` | `none-documented` | `placement-article`, `assembly-faq` | `no-assembly-interface`, `no-export-format`, `column-absent`, `rotation-basis-undocumented` | `transcribe-table` |
| `confirmation:connector` | `none-documented` | `assembly-faq` | `no-assembly-interface`, `no-export-format` | `record-confirmation` |
| `confirmation:process` | `none-documented` | `assembly-faq` | `no-assembly-interface`, `no-export-format` | `record-confirmation` |
| `disposition` | `not-applicable` | none | none | `record-disposition` |
| `observation:fabrication` | `named-unspecified` | `api-platform`, `api-access-article`, `api-reference`, `tracking-article` | `status-words-undocumented`, `reference-not-read`, `access-not-granted` | `record-observation` |
| `observation:assembly` | `none-documented` | `tracking-article` | `no-assembly-interface`, `no-export-format`, `status-words-undocumented` | `record-observation` |
| `observation:shipment` | `named-unspecified` | `api-platform`, `api-reference`, `tracking-article` | `status-words-undocumented`, `reference-not-read`, `access-not-granted` | `record-observation` |

*(agent's call)* The three `observation:` inputs are the register's own
(spec 427), not the comparison's. They are in the map because the issue asks
for status sources and because they are the only inputs a documented API
names at all. `named-unspecified` says only that an overview names that kind
of data: it is not support.

AC-4. **A documented upload format is not supplier evidence.** For each entry
of the map's `formats`, a test builds a fictional file whose header row is
that entry's `columns` names, read from the map itself, with one row per
reference of a fictional package of 7, and registers it, with its true hash,
as an export of the current attempt: `bom-upload` as the `selected_bom`,
`placement-upload` as the `final_engineering_report`. Then:
- `selected_bom`, in the first case, and `all_placements`, `matching_parts`
  and `orientations`, in the second, are `open` and carry
  `export-incomplete`; none carries `omission` or `substitution`; `selected`,
  in the first case, and `assembled`, in the second, are `null`;
- the members of `EXPORT_TABLE_COLUMNS` that no column of the entry maps to
  are `LCSC Part #`, `Assembled`, `Rotation` and `Rotation basis` for
  `bom-upload`, and `LCSC Part #`,
  `Assembled` and `Rotation basis` for `placement-upload`.

A third fixture registers, as the `selected_bom`, bytes that begin as a ZIP
container and hold a NUL (the form of an `.xlsx` file): `selected_bom` is
`open`, `selected` is `null` and no reason is `omission`.

AC-5. **The manual step is read.** Given the same package and attempt, with
the same rows written as an export table (the fixture builders of spec 429),
then `selected_bom` is `met` for a table with every reference `yes`, and
`all_placements` and `matching_parts` are `met` for such a report. For that
report, `orientations` is `met` with `Rotation` equal to the package's and
`Rotation basis` `absolute`, and is `open` with `rotation-basis-unknown`
when every `Rotation basis` cell is empty, while `all_placements` stays
`met`. The supplier's rotation, copied without the maintainer saying what it
is measured from, is therefore never read as agreement.

AC-6. **The proposals.** The map holds exactly these two, each `proposed`:

| `id` | `kind` | `inputs` | `needs` |
|---|---|---|---|
| `order-status-reader` | `live-connector` | `observation:fabrication`, `observation:shipment` | `supplier-grants-access`, `reference-read`, `maintainer-approval`, `credential-request`, `security-review`, `own-spec` |
| `saved-page-reader` | `supervised-fallback` | `selected_bom`, `final_engineering_report`, `observation:assembly` | `maintainer-approval`, `security-review`, `own-spec` |

`order-status-reader` would read the PCB API's order status with a read-only
credential. `saved-page-reader` would parse pages the maintainer, signed in
themself, saves into the register directory; no agent signs in. Nothing of
either is built here. The pull request adds no network code, no credential
entry, no issue and no planned child for them. The guide says the maintainer
starts either by filing an issue, and that a proposal is not permission.

AC-7. **A2's references survive capitalisation.** Given
hardware/carrier/assembly-requirements.yaml loaded by `loadPackage`, when the
required references are read, then each equals its upper-case form. The test
asserts no count. The reason is the BOM article's rule that designators are
capitalised for production, while the reconciliation compares a reference
exactly.

AC-8. **No access beyond what is named.** `supplier-capabilities.ts` imports
nothing but `yaml`. A test reads the source file and holds that import list.
The pull request changes no file under tools/hil/, tools/scheduler/, agents/
or .github/, not hardware/status.yaml, hardware/carrier/assembly-requirements.yaml
or anything under hardware/carrier/kicad/, and no existing source or test
file of tools/hardware-check/. No CI workflow, stage or scheduler reads the
map.

AC-9. **The guides.** `hardware/tracking.md` gains a section, after the
reconciliation's, that gives:
- the finding of section 1 in plain words, with the date read, and that each
  claim is what a public page said, checked against no account;
- the seven sources with their links and what each says, and what was not
  readable or not opened;
- for each of the twelve inputs, its level, its gaps and its manual step;
- the six manual steps, each as what the maintainer does: hash the file as
  uploaded, when uploading (`hash-own-file`); write the supplier's page into
  the export table by hand, with `Assembled` for every reference and, for a
  report, the `Rotation basis` the supplier's page states, leaving the cell
  empty when it states none (`transcribe-table`); save a preview and register
  it, knowing it meets nothing (`save-unopened`); the three register entries
  (`record-confirmation`, `record-disposition`, `record-observation`), with
  a pointer to the sections that give their form;
- that a file in an upload format, an `.xls` or an `.xlsx` reads as
  incomplete, and that the reconciliation compares no position and no board
  side, so a change of `Mid X`, `Mid Y` or `Layer` is not detected;
- that references are kept upper-case (AC-7);
- that hardware/carrier/README.md recorded on 2026-09-19 that an API
  application was under review, that nothing later is recorded, and that only
  the maintainer knows its present state;
- the two proposals, what each needs, and that neither is approved or built;
- that the map is re-read by a new spec when JLCPCB's documentation changes,
  and that no tool reads a supplier page.

The `hardware-check/` entry of `tools/README.md` and the package's
`description` name the capability map and its parser.

## 4. Interfaces and files

*(agent's call)* The map is a public file beside hardware/status.yaml,
because it holds only what public pages say and the guide links to it. Its
parser lives in `tools/hardware-check/`, with the reconciliation whose inputs
it lists.

Files the implementation adds or changes:

- `hardware/supplier-capabilities.yaml` (new): the map of AC-3 and AC-6.
- `tools/hardware-check/src/supplier-capabilities.ts` (new): the exports
  below.
- `tools/hardware-check/test/supplier-capabilities.test.ts` (new): AC-1 to
  AC-8. It uses the builders of the existing fixture file of spec 429, which
  it imports and does not change.
- `hardware/tracking.md`, `tools/README.md` and
  `tools/hardware-check/package.json` (its description): AC-9.

```ts
// tools/hardware-check/src/supplier-capabilities.ts
export const SOURCE_KINDS = ["api-overview", "api-reference", "upload-format", "help-article"] as const;
export const SOURCE_NEEDS = ["nothing", "signed-in-account", "approved-application"] as const;
export const SOURCE_READ = ["read", "not-readable"] as const;
export const EXPORT_TABLE_COLUMNS = ["Designator", "LCSC Part #", "Assembled", "Rotation", "Rotation basis"] as const;
export const CAPABILITY_INPUTS = [
  "submitted_file:bom", "submitted_file:placements", "submitted_file:fabrication",
  "selected_bom", "placement_preview", "final_engineering_report",
  "confirmation:connector", "confirmation:process", "disposition",
  "observation:fabrication", "observation:assembly", "observation:shipment",
] as const;
export const AUTOMATION_LEVELS = ["not-applicable", "none-documented", "named-unspecified"] as const;
export const CAPABILITY_GAPS = [
  "no-read-back", "no-assembly-interface", "no-export-format", "column-absent",
  "rotation-basis-undocumented", "status-words-undocumented", "reference-not-read", "access-not-granted",
] as const;
export const MANUAL_STEPS = [
  "hash-own-file", "transcribe-table", "save-unopened",
  "record-confirmation", "record-disposition", "record-observation",
] as const;
export const PROPOSAL_KINDS = ["live-connector", "supervised-fallback"] as const;
export const PROPOSAL_NEEDS = [
  "supplier-grants-access", "reference-read", "maintainer-approval",
  "credential-request", "security-review", "own-spec",
] as const;

export function parseCapabilities(text: string): { ok: true; value: SupplierCapabilities } | { ok: false };
```

`SupplierCapabilities` and the types of its entries are exported and written
from AC-1. The test holds that the export kinds in `CAPABILITY_INPUTS` (the
part before a colon, for the six entries that are not `confirmation:`,
`disposition` or `observation:`) are exactly `EXPORT_KINDS` of spec 429.

What each gap means:

- `no-read-back`: nothing documented returns the files the supplier holds,
  so the hash is of the maintainer's own file.
- `no-assembly-interface`: no documented API is named for assembly orders.
- `no-export-format`: the evidence is a page of a signed-in account; no file
  format is documented for it.
- `column-absent`: the nearest documented format lacks a column the export
  table needs (AC-4).
- `rotation-basis-undocumented`: no page read says whether a rotation the
  supplier shows is an absolute angle or a correction.
- `status-words-undocumented`: no page read lists the supplier's status
  words, so none maps to the register's states.
- `reference-not-read`: the endpoint reference was not readable.
- `access-not-granted`: use needs an application the supplier approves.

Sensitive paths: none. The implementation changes no file under a sensitive
path and no CI workflow.

Tests that pin what changes: this spec amends no criterion. The searches of
the test files for the tracking guide, the tools README, the package
description and the files of hardware/ found none that needs a change: the
tests of tools/README.md in tools/scheduler/test/ read its credential policy
and a fictional copy, and the test of hardware/ (spec 119) pins the README's
headings, the pin table and the A2 manifest, none of which a new file at the
top of hardware/ touches.

## 5. Design notes (agent's calls)

- **Why the facts are fixed in this spec.** The spec stage read the pages.
  The implementation transcribes the tables and reads no page, so the review
  can check the map against this text and no stage's unreported reading
  becomes a claim.
- **Why no level means "supported".** Nothing was established that a program
  could use today. A schema that cannot state support cannot overstate it
  (design section 2: a missing source is never success).
- **Why no converter.** The upload formats hold what the maintainer sent, not
  what the supplier selected or assembled. Turning one into an export table
  would manufacture the very evidence the reconciliation exists to check.
- **Why the proposals are not planned children.** The scheduler files an
  issue for every planned child and builds it. A proposal the design says
  needs separate approval must not start by itself.
- **Why `named-unspecified` for shipment.** The platform page names logistics
  and order tracking among what its API syncs. That is a name, not an
  interface, and the level says no more.

## 6. Verification

- AC-1 to AC-8 are held by `supplier-capabilities.test.ts` under
  tools/hardware-check/test/, run by `pnpm test` (CI's required `test`
  check). Every test builds its package and register in temporary
  directories it removes and passes its own `now`.
- The types are checked by `pnpm -F @panelator/hardware-check typecheck`, an
  existing step of CI's `node-e2e` job.
- The review checks, by reading: the map at the pull request's head against
  the tables of AC-3 and AC-6, entry by entry; the guide, the tools README
  and the package description against AC-9; that every fixture is fictional;
  and, on the list of changed files it is handed, that the pull request
  changes only the six files of section 4 (AC-8).
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes a package.json and files under hardware/),
  and reports its output in the pull request's description. It requests no
  supplier page.

## 7. Open decisions

None.
