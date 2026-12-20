# 187. The scheduler's one schema registry reads `schemas/scheduler/`, so adding a schema file is enough

Status: written 2026-12-09 from the delivery-system design for issue #393;
specs derived from that design need no maintainer approval (design section
11). Marks
[148-result-spec-path-matches-spec-line](../148-result-spec-path-matches-spec-line/spec.md)
AC-1 as amended (its last sentence says `validate.ts` registers `spec-path`
"in `SchemaName` and `NAMES`", which this spec removes). Spec 148 is built
(issue #319 closed). Undoes the second registry that
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)'s
implementation added to `src/credentials/catalogue.ts`. No criterion of
spec 099 asks for that registry (its section 5 names `catalogue.ts` only for
the `wrapper.command` pattern), so spec 099 is not marked. *(agent's call)*
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[041-registry-validates-standing-definitions](../041-registry-validates-standing-definitions/spec.md)
(the standing registry checks that a definition's `input` and `output`
name files under `schemaDir`, the directory this spec makes the registry's
only list);
[148-result-spec-path-matches-spec-line](../148-result-spec-path-matches-spec-line/spec.md)
AC-1 (cross-file `$ref`s between scheduler schemas resolve because every
file is in the same Ajv instance);
[001-scheduler-core](../001-scheduler-core/spec.md) section 10 (the plan's
file scope, with `schemas/` always allowed by `gates/scope.ts`).

## 1. Goal

`tools/scheduler/src/schema/validate.ts` registers every scheduler schema
in one `Ajv2020` instance, but only those named in a hand-kept `SchemaName`
union and `NAMES` array. Every spec that adds a file under
`schemas/scheduler/` must therefore also edit `validate.ts`, a file the
plan's scope does not cover by default (`gates/scope.ts` always allows
`schemas/`, not the file that registers them). Spec 099's plan left
`validate.ts` out, its scope check failed twice, and the fix registered
spec 099's four schemas (`profile`, `contacts`, `credential-check-input`,
`credential-check-result`) in a second `Ajv2020` instance in
`src/credentials/catalogue.ts`, which also re-loads `standing-result`,
`action` and `finding`, with a `validateSchema` dispatcher that routes those
four names there and the rest to `validate`. The scheduler now has two
registries for one directory, and the profile and contacts schemas are
registered beside a credential catalogue they have nothing to do with.

After this spec:

1. `validate.ts` builds its registry from the directory listing of
   `schemaDir`: every `*.json` file there is registered under its file
   name, and no list of names exists anywhere in the scheduler's source.
   Adding a schema file is enough to make `validate("<name>", ...)` work.
2. `SPEC_099_SCHEMAS`, `Spec099Schema`, `extraAjv` and `validateSchema` are
   gone from `catalogue.ts`, and every caller calls `validate` from
   `schema/validate.ts`. The scheduler has one Ajv instance.

Because no list remains, the plan stage's guidance and the scope gate's
`schemas/` exception need no change: a spec that adds a schema file touches
only `schemas/`, which is always in scope. *(agent's call: the issue asks
for that change only "if a list remains".)*

## 2. Out of scope

- The content of any schema file under `schemas/scheduler/`. No schema
  changes; the four spec 099 schemas move registry, not shape.
- The standing registry's existence checks on `input` and `output`
  (`src/standing/registry.ts`, spec 041): unchanged. They already read the
  directory.
- `gates/scope.ts`, `agents/stages/plan.md`, `agents/stages/implement.md`
  and the profiles' instructions: unchanged (section 1).
- A compile-time check of schema names. `SchemaName` becomes `string`
  (AC-1); a misspelt name throws `unknown schema: <name>` at the call, as
  an unregistered name does today. Generating a union type from the
  directory would be one more file to keep in step, the debt this spec
  removes. *(agent's call)*
- The error format of `validate` (`<instance path> <message> <params>`):
  unchanged, and the same for the four spec 099 schemas, whose formatter in
  `catalogue.ts` was a copy of `validate`'s.
- Other schema directories (`schemas/` holds only `scheduler/` today).

## 3. Acceptance criteria

- AC-1. **The registry is the directory.** Given
  `tools/scheduler/src/schema/validate.ts` after the change, when the
  module loads, then it reads `schemaDir` with `readdirSync`, keeps the
  entries ending in `.json`, sorts them, and adds each to its one
  `Ajv2020` instance (options unchanged: `allErrors: true`, `strict: true`,
  with `ajv-formats`) under the key `<file name>` (for example
  `profile.json`), parsed from the file's text. The module has no `NAMES`
  array and no list of schema names in any other form.
  `export type SchemaName = string` stays exported, so importers compile
  unchanged; `validate(name: SchemaName, data, fragment?)` keeps its
  signature, behaviour and error strings, and throws
  `unknown schema: <name>` for a name with no file. A file that is not
  valid JSON, or that Ajv rejects in strict mode, makes the module's load
  throw, as a listed file does today. Entries not ending in `.json` are
  ignored.
- AC-2. **Every file validates by its name.** Given the schema files
  checked in under `schemas/scheduler/` (50 on `main` when this spec was
  written, among them `profile.json`, `contacts.json`,
  `credential-check-input.json` and `credential-check-result.json`), when
  a test lists the directory and, for each `<name>.json`, calls
  `validate("<name>", ...)` with any value, then no call throws (a `false`
  result is allowed: the test checks registration, not shape). And when
  each file is read, its `$id`, where it has one, equals its file name, so
  a `$ref` such as `standing-result.json` resolves to the same registered
  schema whichever file refers to it. All 50 files carry such an `$id`
  today.
- AC-3. **One Ajv instance in the scheduler.** Given
  `tools/scheduler/src/credentials/catalogue.ts` after the change, then it
  exports no `SPEC_099_SCHEMAS`, `Spec099Schema` or `validateSchema`, has no
  `extraAjv` function or `extra` variable, and imports neither
  `ajv/dist/2020.js` nor `ajv-formats`; its remaining exports and their
  behaviour are unchanged. And when a test reads every `.ts` file under
  `tools/scheduler/src/` and `tools/scheduler/bin/`, then only
  `src/schema/validate.ts` contains the text `new Ajv2020(` or imports
  `ajv/dist/2020.js`.
- AC-4. **Callers use `validate`.** Given the callers of `validateSchema`
  on `main` (`src/profiles/resolve.ts` with `"profile"`,
  `src/contacts/approve.ts` and `src/contacts/gate.ts` with `"contacts"`,
  `src/runner/run.ts` with a standing or stage definition's `output`, and
  `src/standing/run.ts` with a standing definition's `input`), when the
  change is built, then each imports `validate` from
  `../schema/validate.ts` and calls `validate(<the same name>, <the same
  data>)` in place of `validateSchema`, and the result is used as before.
  Given the same inputs as before the change, each caller gets the same
  `Validation` (`{ ok: true }`, or `{ ok: false, errors }` with the same
  strings): the existing tests of these callers pass unchanged except for
  the import (AC-5).
- AC-5. **The tests follow.** Given `tools/scheduler/test/credentials.test.ts`,
  when the change is built, then its three `validateSchema(...)` calls
  (spec 099 AC-12's tests) become `validate(...)` imported from
  `../src/schema/validate.ts`, with the same arguments and expectations.
  Given `tools/scheduler/test/schema.test.ts`'s "reports unknown schema
  names" test, then its `// @ts-expect-error` line is removed (with
  `SchemaName = string` the call type-checks, and an unused
  `@ts-expect-error` fails the type check) and the test still expects
  `validate("nope", {})` to throw `/unknown schema/`. No other test changes
  except the additions of AC-2 and AC-3.
- AC-6. **Adding a schema needs no source edit.** Given a copy of the
  schema directory in a temporary directory with one extra file
  `zz-probe.json` (`{"$id": "zz-probe.json", "type": "string"}`), when a
  test builds a registry from that directory with the same function
  `validate.ts` uses at load, then `zz-probe` validates `"x"` as
  `{ ok: true }` and `1` as `{ ok: false, ... }`, with no other change. To
  make this testable, `validate.ts` exports
  `loadSchemas(dir: string): Ajv2020` (the directory-reading registration
  of AC-1), and the module's registry is `loadSchemas(schemaDir)`. The
  module's `validate` keeps using the registry built from `schemaDir`.
  *(agent's call: a test cannot add a file to the checked-in directory
  without racing other tests, so the function takes the directory.)*

## 4. Marks on earlier specs

- [148-result-spec-path-matches-spec-line](../148-result-spec-path-matches-spec-line/spec.md)
  AC-1: amended by AC-1 here. `validate.ts` registers `spec-path` because
  `spec-path.json` is in `schemaDir`, not through `SchemaName` and `NAMES`;
  the rest of spec 148 AC-1 (the schema, the `$ref`s, `validate("spec-path",
  p)` working) is unchanged.

Specs 026, 027, 028, 029, 064 and 070 name `validate.ts`'s `SchemaName`
and `NAMES` in their interfaces sections as the files their own builds
edited. Those lists record what each build changed and are left as they
are; they are not marked. *(agent's call)*

## 5. Interfaces and files

All under `tools/scheduler/`:

- `src/schema/validate.ts`: `SchemaName` becomes `string`; `NAMES` is
  removed; `loadSchemas(dir)` is added and exported; the module's `ajv` is
  `loadSchemas(schemaDir)` (AC-1, AC-6). `schemaDir`, `Validation` and
  `validate` keep their exports and signatures.
- `src/credentials/catalogue.ts`: remove `SPEC_099_SCHEMAS`,
  `Spec099Schema`, `extra`, `extraAjv`, `validateSchema`, the doc comment
  above them, and the imports only they use (`Ajv2020`, `ajv-formats`,
  `addFormats`, `schemaDir`, `SchemaName`, `Validation` where unused) (AC-3).
- `src/profiles/resolve.ts`, `src/contacts/approve.ts`,
  `src/contacts/gate.ts`, `src/runner/run.ts`, `src/standing/run.ts`:
  `validateSchema` becomes `validate` from `../schema/validate.ts` (AC-4).
  `src/runner/run.ts` already imports `validate`; it keeps importing
  `CredentialEntry` from `catalogue.ts`.
- `test/credentials.test.ts`: the import and the three calls (AC-5).
- `test/schema.test.ts`: the `@ts-expect-error` line (AC-5); the tests of
  AC-2, AC-3 and AC-6.

No file under `schemas/`, `agents/`, `docs/` or any other package changes.

`tools/scheduler/` is a sensitive path, so the security review runs on the
implementation PR (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, what routes a sensitive diff to the security
review, design section 3, or any text marked as a maintainer answer. The
change validates the same data against the same schemas: it moves four
schemas between two registries of the same directory and removes a list.
The contacts schema, which guards first contact (ADR 0022), keeps the same
shape and the same errors (AC-4).

## 6. Verification

> Amended by [354-verification-results-match-the-completed-tree](../354-verification-results-match-the-completed-tree/spec.md) AC-3: the absence search covers only source and bin directories, excluding the absence test's own pattern.

- `pnpm test` from the repository root passes, and `pnpm -F
  @panelator/scheduler typecheck` is clean, with the tests of section 5.
- Reading check (review): no match for `validateSchema`, `SPEC_099_SCHEMAS` or
  `extraAjv` is under `tools/scheduler/src/` or `tools/scheduler/bin/`.
  `tools/scheduler/test/` is excluded, because the absence test's own regex
  names those identifiers. That AC-3 test, in
  `tools/scheduler/test/schema.test.ts`, runs in CI and checks the catalogue
  source; this reading check covers the wider source directories.
- Removing one name's file from the directory list in `loadSchemas` (as a
  local experiment, not committed: for example filtering out
  `contacts.json`) makes AC-2's test fail; adding a second `new Ajv2020(`
  to `catalogue.ts` makes AC-3's test fail. The implementation PR's
  description says it tried both.

## 7. Open decisions

None.
