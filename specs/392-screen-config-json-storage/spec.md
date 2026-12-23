# 392. Store screen configs without narrowing their JSON character set

Status: written 2026-12-23 for issue #984. Amends [spec 217](../217-backend-screen-store-and-relay/spec.md) AC-2 (the config column types); spec 217 is built (issue #439 closed). This spec's implementation carries out the amendment.
Class: bug. Domain: backend.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md) section 4 (one ABI, Rust wire types, checks with the layer); [ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md) decision 1 (canonical config bytes); [ADR 0046](../../docs/decisions/0046-screen-configs-in-postgres-json.md) (retain the config character set by changing storage); [spec 217](../217-backend-screen-store-and-relay/spec.md) AC-2, AC-16 to AC-18 (stored drafts and applied snapshots); [spec 349](../349-backend-assets/spec.md) AC-7 and AC-15 (the resolved applied snapshot).

## 1. Goal

Make the screen store capable of retaining the JSON values that the wire and
widget ABI already accept. A placement config may contain U+0000 in a string
value or an object member name, at any nesting level allowed by the existing
rules. PostgreSQL JSONB cannot represent that character. Today such a config
can pass the catalogue check and fail in the database with a 500 `internal`.
The failure also affects the raw and resolved applied snapshots.

Use PostgreSQL `json` for all three config columns, rather than forbidding
U+0000 across the wire and hosts. This is the issue's storage alternative:
when the config is otherwise valid, the write and apply succeed, not 422.
When an existing validation rule fails, the response remains 422 `invalid`
with its existing problem pointers. Neither silently removing the character
nor disguising a database failure as a validation result fixes the mismatch.

The cited backend implementation now exists on main; the issue's original
dependency on the then-unmerged issue #439 is satisfied. This is not the
correction track: spec 217 AC-2 explicitly requires JSONB and must be amended.

## 2. Out of scope

- A new character restriction in `ScreenConfig::validate`, the catalogue,
  a manifest, or the widget ABI; changing schema or API body shapes.
- Changes to canonicalization, config size/depth limits, the Rust test host,
  the browser simulator, firmware, the relay implementation or widget code.
- Changing the database engine, changing unrelated column types, querying
  config subfields in SQL, adding config indexes, or preserving the spelling
  and whitespace of the caller's JSON text. The contract is the parsed value
  and its existing canonical bytes, not its submitted textual spelling.
- Changes to authentication, ownership, revision checks, draft/apply
  semantics, asset resolution, frame transfer or error classification.

## 3. Acceptance criteria

- AC-1. **A storage type that holds the accepted character set.** Given a
  database at the current schema, when the store's new forward migration
  runs, then `screens.config`, `boards.applied_config` and
  `boards.applied_resolved` are PostgreSQL `json`, not `jsonb`. The migration
  converts each existing value with a JSONB-to-JSON cast; it preserves SQL
  nulls, the config values, and all other row values, constraints and
  relationships. It does not edit any previously merged migration. The
  store crate's `backend/crates/screens/README.md` then gives all three
  columns as `json` (its table description and its Assets section) and
  names the new migration, so spec 217 AC-24 stays true. Given an
  empty database, when all embedded migrations run, then the same final
  schema results. The nullable applied columns and the non-null screen
  column keep their existing nullability.

- AC-2. **Create and replace round-trip U+0000.** Given an authenticated
  owner, the board's panel, and a catalogue manifest whose schema permits
  the config, when the owner creates or replaces a screen containing
  U+0000 in placement config strings or object member names, then the route
  succeeds as spec 217 AC-16 specifies (201 on create, 200 on replace),
  returns the exact parsed config, and a subsequent screen read returns the
  same value. This holds for top-level config properties, nested objects
  and values inside arrays, including objects inside arrays. A create is at
  revision 1 and a replace increments its checked revision once. The
  literal six-character sequence `\u0000` is distinct from U+0000 and is
  preserved distinctly. Other valid controls such as U+0001, newline, and
  ordinary non-ASCII text still round-trip. No path strips, substitutes or
  double-escapes characters in the parsed value, or routes it through a
  JSONB cast. Existing validation still runs: a schema-invalid value that
  also contains U+0000 returns 422 `invalid` with a config problem pointer,
  and changes no screen or applied state.

- AC-3. **Both applied snapshots and a reconnect preserve the value.** Given
  a valid saved screen as in AC-2, when its current revision is applied,
  then apply succeeds and atomically records both the config as written
  and the resolved config. The applied-screen route returns the exact raw
  config. The store's applied-by-key and hello reads return the resolved
  config (or the existing raw fallback when the resolved column is SQL
  null). A connected test board receives a config push whose placement
  config bytes equal the existing wire canonicalizer's output, including
  the escaped U+0000; reconnecting receives the same config. Cover both a
  screen with no images and one whose image reference becomes frames while
  its other config properties contain U+0000. Saving an edit sends no push
  and leaves the applied snapshots unchanged; deleting the source screen
  keeps those snapshots and clears only the applied screen id, as before.

- AC-4. **Regression and upgrade evidence.** Given the backend's automated
  checks, when they run, then real-Postgres tests cover AC-1 to AC-3. Tests
  cover strings and member names independently, not only one document in
  which either defect could mask the other. The HTTP tests use a temporary
  manifest with an unrestricted string and open/nested properties, not the
  clock's enums, and assert response values and subsequent reads, not only
  status codes. Store tests also exercise the raw applied fallback with
  `applied_resolved` null. An upgrade test starts with all existing
  migrations before this spec's new one, seeds ordinary configs in all
  three JSONB columns, including a raw/resolved pair with different values,
  a board with no applied screen and an applied snapshot whose source was
  deleted, then runs the full migrator. It checks final column types,
  nullability, decoded config values, revisions, timestamps and applied
  ids/nulls, and verifies that U+0000 can subsequently be written and read
  in each converted column. A fresh-database test checks the same three
  final column types. Existing tests of validation, stale writes and
  applies, applied snapshot independence and asset resolution remain true.

- AC-5. **Checked queries agree with the new schema.** Given the final
  schema, when sqlx prepares the workspace queries, then the committed
  offline metadata records `json` for parameters and result columns that
  carry these configs. Typed `Json<ScreenConfig>` binds and reads continue
  to work, with only necessary adaptations in the existing store queries;
  there is no intermediate JSONB conversion. The existing offline build,
  prepare check and real-database tests in `backend/check.sh` and CI remain
  enabled and pass; no query check or test is skipped to accommodate the
  type change.

## 4. Interfaces and files

Implementation files:

- `backend/crates/screens/migrations/`: one new forward migration for the
  three columns (AC-1). The previously merged migrations remain unchanged.
- `backend/crates/screens/src/lib.rs` and
  `backend/crates/screens/src/assets.rs`: only any typed bind/read/query
  adaptations needed for the new storage types (AC-2, AC-3 and AC-5).
- `backend/crates/screens/README.md`: change the table descriptions
  (`screens.config`, `boards.applied_config`) and the Assets section
  (`boards.applied_resolved`) from JSONB to `json`, and name the new
  migration (AC-1).
- `backend/.sqlx/`: regenerate affected query metadata against the migrated
  schema (AC-5), including queries whose SQL text is unchanged.
- `backend/crates/screens/tests/store.rs`: store round trips, applied
  snapshots, raw fallback and final-schema assertions (AC-1 to AC-4).
- `backend/crates/screens/tests/config_migration.rs`: new upgrade test
  using a prefix of the shipped embedded migrations, then the complete
  migrator, following the existing timezone migration test's approach
  (AC-4). Its old-schema setup uses test SQL, not the new schema's
  compile-time checked store queries before the upgrade.
- `backend/crates/server/tests/api.rs`: temporary permissive manifest and
  HTTP create/replace/read/apply/reconnect regressions, with schema-invalid
  controls and draft/snapshot assertions (AC-2 to AC-4).
- `backend/crates/server/tests/assets.rs`: image-resolved config regression
  and push/read assertions, using the existing image-test catalogue's open
  properties (AC-3 and AC-4).

Searches for spec 217 and AC-2/AC-16, the config columns and the existing
store/migration/query paths found the store and HTTP tests above. Their
existing assertions remain valid and gain the new cases. The existing
asset HTTP tests supply the resolved-image path. No test asserts that
these columns must remain JSONB. The existing canonicalization/conformance
vectors and host tests do not change, since no ABI or canonical bytes
change. No sensitive implementation path is needed; relay behavior is
exercised through its existing public test-client interfaces, not changed.

## 5. Verification

- **CI:** the existing backend job runs `backend/check.sh`, including the
  new and extended real-Postgres tests through workspace nextest, the sqlx
  prepare check and the offline builds. These tests hold AC-1 to AC-5;
  they are not added to the Node-only `pnpm test` runner. The existing
  required `test` check depends on the backend job. No workflow edit is
  needed.
- **Implement stage:** regenerate offline query metadata against the full
  migrated database with the existing sqlx preparation procedure. Run the
  relevant store, migration and HTTP tests during development; the
  existing backend check provides the final CI coverage. Do not hand-edit
  metadata to label a still-JSONB query as JSON.
- **Review stage, by reading:** check that only a new migration changes the
  three column types; that it preserves nulls and constraints; that binds,
  reads and snapshot copies introduce no JSONB conversion; that generated
  metadata matches those types; and that tests compare actual decoded
  values and pushed canonical configs. Check the upgrade fixture includes
  distinct raw/resolved values and the null/deleted-source cases. Read the
  required check conclusions; a command report alone is not regression
  evidence.

## 6. Open decisions

None.
