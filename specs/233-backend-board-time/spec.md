# 233. Backend: the board's time and timezone sent over the relay, and the timezone as a board setting

Status: written 2026-12-12 for issue #994, the planned child
`backend-board-time` of the v0 build design; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks as amended
[spec 210](../210-screen-config-and-type-sharing/spec.md) AC-6 (`BackendMessage`
gains `time`; AC-1 here);
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-2 (`boards` gains
`timezone`; AC-5 here), AC-10 (the board is also sent `time` when it
connects; AC-9 here) and AC-13 (three more API types; AC-13 here); and
[spec 232](../232-board-identity-and-claiming/spec.md) AC-6 (`time` follows
the frames a board is sent after its key; AC-9 here); and
[spec 224](../224-firmware-screen-config/spec.md) AC-4 (the firmware's host
tests leave out the `time` fixtures until `firmware-board-time`; AC-2 here).
Specs 210, 217, 224 and 232 are built. Revised 2026-12-13: the
implementation may change the firmware's fixture-table generator so the
`time` fixtures do not break the firmware host tests (AC-2, sections 2
and 4).
Class: product. Domain: backend (sensitive paths: everything under
`backend/crates/relay/`, matched by `backend/**/relay/**`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 7 (the board's time) and section 4 ("Rust types are the source of
the wire format"; "Checks arrive with the layer"), and its planned child
`backend-board-time`;
[ADR 0028](../../docs/decisions/0028-board-time-from-its-relay.md) decisions 1
and 2 (the time comes from the relay after the hello, every hour and with
every timezone change; the timezone is a board setting, an IANA name, `UTC`
until set, sent with its POSIX TZ rule, the footer of the zone's TZif data in
the tz database the backend ships);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md) (the CBOR
form; a receiver skips a type it does not know);
[product spec](../../docs/product-spec.md) sections 4 (the relay), 6 (type
sharing) and 11 (the clock); [design-tree](../../docs/design-tree.md) R3.Q8
(the timezone is a board setting), R4.Q10 and R5.Q3;
[spec 210](../210-screen-config-and-type-sharing/spec.md) (the wire crate, its
schemas and fixtures), [spec 217](../217-backend-screen-store-and-relay/spec.md)
(the store, the API, the relay service),
[spec 231](../231-backend-accounts-and-login/spec.md) (a signed-in request) and
[spec 232](../232-board-identity-and-claiming/spec.md) (what a board is sent
after its key) and [spec 224](../224-firmware-screen-config/spec.md) AC-4
(the firmware's host tests read the fixtures of `schemas/`).

## 1. Goal

The clock of milestone 2 needs the board to know the time and its owner's
timezone, and ADR 0028 decided that both come from the backend over the
relay. After this spec:

- **The message.** The wire crate has a backend-to-board message `time`
  carrying the backend's UTC time in milliseconds, the board's timezone as an
  IANA zone name and that zone's POSIX TZ rule, with its schema and CBOR
  fixtures for a zone with daylight saving, one without and one with a
  half-hour offset.
- **The setting.** Every board has a timezone in the store, `UTC` until set,
  and the API reads it, sets it (refusing a name the backend's tz database
  lacks) and lists the names it accepts.
- **The sending.** The relay sends `time` right after a board connects,
  every hour while the connection lasts, and at once to a connected board
  whose timezone is set.

The board's side, and the relay stub's part on the rig, are
`firmware-board-time`; the setting in the web app is `web-board-timezone`.

## 2. Out of scope

- **The firmware** (the decoder, the clock, the rule's evaluation, the
  certificate dates) and **the relay stub** sending `time` on the rig:
  `firmware-board-time`. `panelator-relay-stub`, its options and its tests
  stay as spec 217 AC-12 leaves them; nothing under `firmware/`,
  `tools/hil/` or `.github/` changes, except the one exception of AC-2:
  `firmware/scripts/gen_fixture_tables.py` leaves out the `time` fixtures
  and `firmware/scripts/test_gen_fixture_tables.py` tests that it does.
- **The web app's setting**: `web-board-timezone`. Nothing under `web/`
  changes except the generated `web/src/shared/api/wire.gen.ts` and the type
  re-exports of `web/src/shared/api/index.ts` (AC-13).
- **Any other time source** (SNTP, a time server, the backend serving NTP):
  ADR 0028 decision 1 rules them out for now.
- **Updating the tz database on its own.** A newer tz release reaches the
  backend when its dependency is bumped and the backend is rebuilt, as any
  dependency does (ADR 0028 decision 2).
- **A timezone in `Board`** (spec 217 AC-14) and any other board setting of
  R3.Q8 (brightness, schedules, dwell, update policy): later children.
- Any change to `AGENTS.md`, the root `package.json`,
  `pnpm-workspace.yaml`, a Vitest config, the sensitive-path list or the
  security review.

## 3. Acceptance criteria

Terms. *The backend*, *the store*, *the relay*, *a problem* and the API's
error body and codes are spec 217's, with spec 231's additions. *The tz
database* is the compiled tz database built into the backend's binary
(section 4); the backend never reads the host's `/usr/share/zoneinfo`. *A
zone name* is a name the tz database has, links included, compared exactly
(byte for byte). *A zone's rule* is the footer of the zone's TZif data in the
tz database: the text between the last two newline bytes of a TZif file of
version 2 or later (RFC 9636). *A board becomes connected* when it passes
spec 232 AC-5. *A connected board* is one that became connected and whose
connection is open. *A signed-in request* is spec 231's.

**The wire message**

- AC-1. **`time`.** Given the wire crate, then by the rules of spec 210 AC-1
  and the CBOR form of spec 210 AC-6, `BackendMessage` gains one variant,
  `time`, whose fields are, in this order:

  | Field | Value |
  |---|---|
  | `unix_ms` | an unsigned integer, 0 to 9007199254740991: milliseconds since 1970-01-01T00:00:00Z, leap seconds not counted |
  | `timezone` | text of 1 to 64 bytes matching `^[A-Za-z0-9/_+-]+$`: a zone name |
  | `rule` | text of 1 to 64 bytes, each 0x21 to 0x7e: the zone's rule |

  The crate exports the two lengths as `MAX_TIMEZONE_BYTES` and
  `MAX_TZ_RULE_BYTES` and the largest `unix_ms` as `MAX_UNIX_MS`.
  `decode_backend_message` reads `time` with its members in any order; a
  member of the wrong CBOR type, missing or unknown is `shape`, and a value
  of the right type that breaks a limit of the table is `limit`. Its
  `validate` checks every limit of the table, so a value that passes it also
  validates against the schema. The other variants are unchanged.

- AC-2. Amended by [247-firmware-board-time](../247-firmware-board-time/spec.md) AC-2: the firmware's generator no longer leaves out the `time-` entries, and the firmware's host tests read them. **The fixtures.** Given the emitter, when it runs, then
  `backend-message.schema.json` is emitted again with `time`, and
  `schemas/product/fixtures/` gains, listed in the index with
  `backend-message.schema.json`, an accepted `.cbor` and `.json` pair for
  each of these, all with `unix_ms` 1798761600000 (2027-01-01T00:00:00Z):

  | Fixture | `timezone` | `rule` |
  |---|---|---|
  | `time-europe-berlin` (daylight saving) | `Europe/Berlin` | `CET-1CEST,M3.5.0,M10.5.0/3` |
  | `time-america-sao-paulo` (no daylight saving) | `America/Sao_Paulo` | `<-03>3` |
  | `time-asia-kolkata` (a half-hour offset) | `Asia/Kolkata` | `IST-5:30` |

  and a rejected `.cbor` for each of: a `time` whose `rule` is 65 bytes
  (`limit`), one whose `rule` holds a space (`limit`), and one whose
  `unix_ms` is text (`shape`). Spec 210's `committed` and `round_trip` tests
  cover them as they cover the rest.

  The firmware's host tests (spec 224 AC-4) do not read them yet: the
  board's decoder of `time` is `firmware-board-time`'s, and today's
  generator, `firmware/scripts/gen_fixture_tables.py`, turns every
  `backend-message.schema.json` fixture into a config-push row and reads
  `screen` from each accepted twin, which a `time` fixture lacks. So the
  generator leaves out every index entry whose file name starts with
  `time-`, as it leaves out spec 232's identity messages through
  `RELAY_AUTH_PREFIXES`, and it changes in nothing else;
  `firmware/scripts/test_gen_fixture_tables.py` gains a case showing that an
  index holding a `time-` entry, accepted or rejected, gives no row for it,
  and that the real index (with this AC's fixtures) still generates. The
  firmware host build (`firmware/scripts/check-host.sh`, run by CI's `firmware-host` job, part
  of the required `test` check, and not by `pnpm test`)
  passes with the new fixtures in the index.

- AC-3. **The rules come from the tz database.** Given the backend's tz
  module, then for each zone of AC-2's table and for `UTC` (whose rule is
  `UTC0`) the rule it gives is the one written there, and the test that
  says so reads the accepted fixtures of AC-2 and compares the rule of each
  fixture's `timezone` with the fixture's `rule`, so a tz release that
  changes one of them fails the test and the fixture is changed with it.

- AC-4. **Every zone fits the message.** Given the tz database, then every
  zone name it has meets AC-1's `timezone` limits, its TZif data is of
  version 2 or later, and its rule is not empty and meets AC-1's `rule`
  limits; a test checks every zone, so a tz release that breaks one fails
  the build's tests rather than a board. `UTC` is a zone name.

**The setting**

- AC-5. **The column.** Given the store's migrations have run, then a new
  migration file (the earlier ones unedited, its version later than every
  migration on `main` when it is built) has given `boards` the column
  `timezone` (`TEXT`, not null, default `'UTC'`, a `CHECK` that its length
  is 1 to 64 bytes): every board present is `UTC`, and so is every board the
  store creates from then on. The store reads and writes it with sqlx's
  checked macros, and `backend/.sqlx/` is refreshed.

- AC-6. **Reading it.** Given a signed-in `GET
  /api/v0/boards/{board}/timezone`, then the answer is 200 with a
  `BoardTimezone`, `{ "timezone": "<zone name>" }`, the board's timezone as
  the store holds it, or `not_found` when the board does not exist. The route
  follows every rule of the other routes under `/api/v0/boards/{board}` (spec
  217 AC-7 and AC-13, spec 231's session, and spec 232
  AC-9: `not_found` for a board the account does not own).

- AC-7. **Setting it.** Given a signed-in `PUT
  /api/v0/boards/{board}/timezone` with a `BoardTimezone`, under the same
  rules as AC-6:
  - given `timezone` is a zone name, then the store sets the board's
    timezone to it, and after the commit, given the board is connected, it
    is sent `time` at once (AC-10); the answer is 200 with a
    `TimezoneResult`, `{ "timezone", "sent" }`, `sent` true when the message
    was handed to an open connection and false when the board is not
    connected, which then receives it when it next connects (AC-9). Setting
    the timezone the board already has is allowed and sends again;
  - given `timezone` is not a zone name (`europe/berlin`, `Mars/Olympus`,
    an empty text), then `invalid` with one problem at `/timezone` saying it
    is not a zone of the backend's tz database, the store is unchanged and
    nothing is sent;
  - a body that is not a `BoardTimezone` (a missing `timezone`, a field more,
    `timezone` not text) is `bad_request`, and a store that cannot be
    reached is `unavailable`, nothing changed or sent.

- AC-8. **The zones.** Given a signed-in `GET /api/v0/timezones`, then the
  answer is 200 with a `TimezoneList`, `{ "zones": [ { "name",
  "utc_offset_s" } ] }`: every zone name, each once, in byte order, with
  the offset from UTC in seconds (east positive) that the zone's TZif data
  gives at the time of the request. A name is in the list exactly when AC-7
  accepts it. The route has the access rule of `GET /api/v0/widgets` and no
  board in its path.

**The sending**

- AC-9. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-16: when assets have to be sent first, `time` comes right after `claimed`, before them and the config push. **When a board connects.** Given a board becomes connected, then
  right after the frames it is sent on connecting (the frames of spec 232
  AC-6), the
  backend sends it one binary frame, the encoding of `time` with the
  board's timezone as the store held it when the board became connected and
  that zone's rule. No other frame sent on that connection after the board
  became connected comes before it.

- AC-10. **What every `time` carries, and its order.** (a) `unix_ms` is the
  backend's system clock in UTC, read when the frame is encoded for writing
  to the connection, after every frame queued before it has been written, so
  a message that waited behind another is not stale by the wait. (b) A
  `time` sent at once because the timezone was set (AC-7) carries the
  timezone set. (c) At most one `time` waits unsent on a connection; a newer
  one replaces it. (d) After any interleaving of connections and timezone
  writes, the last `time` sent on the board's open connection carries the
  board's timezone as the store holds it. (e) `time` frames and config
  pushes share the connection's order of writes; neither replaces or delays
  the other beyond its own write, and spec 217 AC-11 (e) still holds for
  config pushes. No log line contains a `unix_ms`; a log line may name the
  timezone.

- AC-11. **Every hour.** Given a connected board, then while its connection
  stays open the backend sends it `time` again every 3600 seconds, counted
  from the connection's first `time` (AC-9), with the timezone the
  connection last carried; a `time` sent because the timezone was set does
  not move this schedule. The interval is a constant a test may shorten.
  Given the connection ends, then nothing more is sent and the schedule
  stops; a new connection starts its own.

- AC-12. **The relay asks the store, the server knows the zones.** The relay
  service learns the board's timezone and its rule from the server through
  spec 217's `BoardStore` trait and `Relay` interface (section 4), and
  depends on no tz crate; the tz database is the server crate's. A store
  failure while reading the timezone at connection closes the connection
  with 1011, as spec 217 AC-9 says of a failed hello.

**The shared types, documents and tests**

- AC-13. **The API types.** `panelator_wire::api` gains `BoardTimezone`
  (`timezone`, with AC-1's limits in its schema), `TimezoneResult`
  (`timezone`, `sent`), `TimezoneList` (`zones`) and `TimezoneZone` (`name`,
  `utc_offset_s`, an integer from -86400 to 86400), by the rules of spec 210
  AC-1. The emitter writes `api-board-timezone.schema.json`,
  `api-timezone-result.schema.json` and `api-timezone-list.schema.json`,
  each with at least one accepted JSON fixture listed in the index; the
  regenerate command writes `web/src/shared/api/wire.gen.ts` again, and
  `web/src/shared/api/index.ts` re-exports `BoardTimezone`,
  `TimezoneResult`, `TimezoneList` and `TimezoneZone` as type exports beside
  what it re-exports today. The wire crate gains no dependency.

- AC-14. **Documents.** `backend/crates/server/README.md` gives the three
  routes with their bodies and error codes; `backend/crates/relay/README.md`
  gives the three moments `time` is sent and what it carries;
  `backend/crates/screens/README.md` the column; `backend/crates/wire/README.md`
  and `schemas/README.md` the message and the API types; `backend/README.md`
  which crate holds the tz database, and that a tz release reaches boards
  when that dependency is bumped and the backend rebuilt.

- AC-15. **Tested where it is built.** Run by `cargo nextest run` in
  `backend/check.sh`:
  - the wire crate: AC-1 and AC-2 through spec 210's tests, and `validate`
    and `decode_backend_message` for each limit of AC-1's table (both ends
    of each range accepted, one past each end refused as `limit`);
  - the server's tz module: AC-3 and AC-4, and AC-8's list equal to the set
    AC-7 accepts;
  - the relay service, on loopback with a real WebSocket client and a store
    of the test's own behind the trait, on tokio's paused clock or with
    explicit hand-offs so no result depends on the machine's speed: AC-9
    (with and without a config push, the `time` frame after it and decoding
    to the store's timezone and rule), AC-10 (a `unix_ms` taken from a clock
    the test sets, read at the write; the newer of two waiting `time`
    messages replacing the older; (d) after a timezone write racing a
    reconnection), AC-11 (a second and third `time` at the shortened
    interval, none after the connection closes, the schedule unmoved by a
    timezone write) and AC-12's 1011;
  - the server, against a database and a WebSocket client playing the board:
    AC-5 (a board created before and after the migration reads `UTC`),
    AC-6, AC-7 (a zone name accepted and the connected board receiving
    `time` with it at once, `sent` true; a board not connected, `sent` false,
    receiving the new timezone when it connects; each refused name of AC-7,
    the store unchanged and no frame sent; `bad_request`; `not_found`) and
    AC-8.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add
(`agents/sensitive-paths.txt`):

- `backend/crates/relay/` — the relay service's sending of `time` (AC-9 to
  AC-12), the trait and interface below, the service's tests under
  `backend/crates/relay/tests/` and `README.md` (AC-14). The module layout is
  the plan's. The stub's modules are not changed.

New, not sensitive:

- `backend/crates/screens/migrations/<timestamp>_board_timezone.sql` (AC-5).
- `backend/crates/server/src/tz.rs` (or a module of the plan's naming) — the
  tz database: zone names, a zone's rule, a zone's offset at a time (AC-3,
  AC-4, AC-8).
- `schemas/product/api-board-timezone.schema.json`,
  `schemas/product/api-timezone-result.schema.json`,
  `schemas/product/api-timezone-list.schema.json` and the new fixtures under
  `schemas/product/fixtures/` — generated (AC-2, AC-13).

Changed, not sensitive:

- `backend/crates/wire/` — `src/message.rs`, `src/api.rs`, `src/emit.rs`,
  `src/fixtures.rs`, `src/lib.rs`, `README.md`, tests (AC-1, AC-2, AC-13).
- `backend/crates/screens/` — `src/`, `tests/`, `README.md` (AC-5).
- `backend/crates/server/` — `src/` (the routes, the store behind the
  relay's trait), `tests/`, `README.md`, `Cargo.toml` (AC-6 to AC-8, AC-14,
  AC-15).
- `backend/.sqlx/` — refreshed (AC-5).
- `schemas/product/backend-message.schema.json`,
  `schemas/product/fixtures/index.json`, `schemas/README.md`,
  `tools/schema-types/src/generate.ts` and its test where they name the API
  schemas, `web/src/shared/api/wire.gen.ts`, `web/src/shared/api/index.ts`
  (AC-2, AC-13).
- `backend/Cargo.toml`, `backend/Cargo.lock` — a crate that embeds the
  compiled tz database and gives each zone's TZif bytes and the list of
  names (`jiff-tzdb`), and one that reads a zone's offset at a time from its
  TZif data (`jiff`), or others that do the same; each the newest release
  that passes `cargo deny check`, used by the server crate only.
  `deny.toml` changes only by spec 111 AC-4's rule.
- `backend/README.md` (AC-14).
- `firmware/scripts/gen_fixture_tables.py` — leaves out the index entries
  whose file name starts with `time-` (AC-2), nothing else;
  `firmware/scripts/test_gen_fixture_tables.py` — the case of AC-2. No other
  file under `firmware/` changes.

The relay's interface (names fixed, signatures as the implementation needs):

- `panelator_relay::service::Zone` — `{ timezone: String, rule: String }`.
- `panelator_relay::service::BoardStore` (spec 217, keyed as it is when this
  is built): the result of `hello` also carries the board's `Zone` (AC-9);
  `zone(board) -> Result<Zone, StoreError>` reads it again for AC-10 (d).
- `panelator_relay::service::Relay`: `notify_timezone(board) -> bool` asks
  for a `time` with the board's current zone and says whether an open
  connection took it (AC-7).

The routes, beside spec 217's, 231's and 232's:

```
GET /api/v0/boards/{board}/timezone                 -> 200 BoardTimezone | 404
PUT /api/v0/boards/{board}/timezone  BoardTimezone  -> 200 TimezoneResult | 400 | 404 | 422 | 503
GET /api/v0/timezones                               -> 200 TimezoneList
```

The message, in its JSON form (the `.json` fixture of `time-europe-berlin`):

```json
{
  "type": "time",
  "unix_ms": 1798761600000,
  "timezone": "Europe/Berlin",
  "rule": "CET-1CEST,M3.5.0,M10.5.0/3"
}
```

## 5. Design notes *(agent's calls)*

- **No new ADR.** ADR 0028 made the decisions of this child (the source of
  the time, the three moments, the setting, the rule); what is left is
  ordinary detail recorded here.
- **The tz database is a crate's embedded data.** The backend's image holds
  no `zoneinfo` directory, a self-hoster's host may have an older one, and
  the rule a board evaluates must be the same wherever the backend runs. A
  crate that embeds the compiled tz database (`jiff-tzdb` gives every zone's
  TZif bytes and the list of names; it is updated with each tz release)
  makes the rule a function of the backend's build. The footer is read from
  the TZif bytes directly (it is the text after the last newline but one),
  so no crate's private API is needed. AC-3 and AC-4 catch a tz release that
  changes a fixture zone or produces a rule the board cannot hold.
- **Exact names, links included.** The web app picks a name from AC-8's
  list, so case-folding or alias resolution would only hide a client's
  mistake. Links (`Asia/Calcutta`, `US/Pacific`) are kept, since a board
  set to one before a tz release keeps working; their rules are their
  targets'.
- **The list of zones is this child's.** `web-board-timezone` lies in the web
  app and changes no backend file, yet its picker must offer exactly the
  names the backend accepts, with offsets the board will show; a browser's
  own list (`Intl`) can differ from the backend's tz release. One route
  serves both and keeps AC-7's refusal from surprising the owner.
- **The limits.** The longest zone name today is 32 bytes and the longest
  rule under 40, so 64 each leaves room and keeps the board's buffers small;
  AC-4 makes a release that exceeds them fail the tests. `unix_ms` stops at
  2^53 − 1 so the JSON form is exact in a browser.
- **`time` after the push.** A board's first frames are what spec 217
  AC-10 and spec 232 AC-6 already send; putting `time` after them changes
  neither, whichever of this spec and spec 232 is built first, and a clock
  drawn a few milliseconds before the time arrives is redrawn at once.
- **Sent before the firmware reads it.** A board built before
  `firmware-board-time` skips `time` as an unknown type (ADR 0027 decision
  4), so this child can merge first, as the design's order has it.
- **The firmware's fixture tables skip `time` until the board reads it.**
  The shared fixture index is read by the firmware's host tests too, and
  their generator assumes every backend message is a config push, so the
  `time` fixtures this spec adds break the firmware host build unless the
  generator leaves them out. Every earlier implementation of this spec
  failed CI's `test` check there (`KeyError: 'screen'`). Leaving them out
  by file-name prefix is the way spec 232's messages are already left out;
  the rejected `time` fixtures must go too, since today's decoder answers
  an unknown type rather than `limit` or `shape`. The change keeps the
  shared fixtures readable and adds no firmware behaviour, so the domain
  stays `backend`; `firmware-board-time` removes the prefix when it builds
  the decoder and tests the `time` fixtures there.
- **The time is read at the write**, not when the message is queued, so a
  `time` waiting behind a large config push on a slow link still carries
  the backend's time within the link's one-way delay (ADR 0028 decision 1).
- **The relay holds no tz database.** The server already holds the store
  and the API; giving it the tz module and handing the relay a `Zone` keeps
  the relay crate's dependencies to the wire crate, as spec 217 AC-1 wants.

## 6. Verification

- `backend/check.sh` passes, with the tests of AC-15.
- `SQLX_OFFLINE=true cargo build --locked -p panelator-backend` in
  `backend/` succeeds with no database reachable.
- `firmware/scripts/check-host.sh` passes: the firmware host build and
  tests with the `time` fixtures in the index. CI runs it in the
  `firmware-host` job, part of the required `test` check; `pnpm test`
  runs none of these.
- `pnpm test` passes, including
  `tools/schema-types/test/schema-types.test.ts` with the new schemas and
  `web/checks.test.ts` with the regenerated types; running the regenerate
  command on the finished tree leaves `git status` clean.
- `cargo deny check` passes with the tz crates.
- The implementation PR's description gives the message, the routes and the
  three moments as built, for `firmware-board-time` and `web-board-timezone`
  to read.

## 7. Open decisions

None.
