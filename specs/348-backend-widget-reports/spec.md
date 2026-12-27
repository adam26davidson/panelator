# 348. Backend: a board's widget log lines and widget errors reach the web app

Status: written 2026-12-20 for issue #908, the planned child
`backend-widget-reports` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 210](../210-screen-config-and-type-sharing/spec.md) AC-6 (`BoardMessage`
gains `widget_logs` and `widget_error`; AC-1 here);
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-11 (a connected
board may also send those two; AC-3 here) and AC-13 (two more API bodies;
AC-10 here); and [spec 224](../224-firmware-screen-config/spec.md) AC-4 (the
firmware's host tests leave out the new fixtures until
`firmware-widget-storage-logs-and-overruns`; AC-2 here). All three are built.
Class: product. Domain: backend (sensitive paths: everything under
`backend/crates/relay/`, matched by `backend/**/relay/**`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Rust types are the source of the wire format") and section 6 ("A
relay family's types come with its backend child"), and its planned child
`backend-widget-reports`;
[ADR 0034](../../docs/decisions/0034-browser-live-channel-is-an-event-stream-per-board.md)
(the browser's live channel, decided with this spec);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md) (the CBOR
form; a receiver skips a type it does not know);
[product spec](../../docs/product-spec.md) sections 3.2 (repeated overruns
disable the widget and raise a visible error in the web app), 3.3 (log to the
web app), 4 (the relay), 5.6 (minimal retention) and 6 (type sharing);
[spec 231](../231-backend-accounts-and-login/spec.md) (a signed-in request)
and [spec 232](../232-board-identity-and-claiming/spec.md) (a board is its
key; an account sees only its boards; a release).

## 1. Goal

A widget on a board can fail or write a log line, and today nobody can see
it: the board has no message for either, and the backend no place for them.
When this is built:

- the wire crate defines two messages a board sends: a batch of log lines,
  and a widget error (disabled after repeated overruns, a trap, a failed
  load), with schemas and fixtures the firmware is written against;
- the relay takes them only from a connected, claimed board and only for a
  placement of the screen that board was last sent, and keeps a short capped
  buffer in memory;
- a signed-in owner reads a board's lines and errors through the API and
  follows them live, over the backend's first live channel to the browser;
- a widget error stays until the next apply clears it.

## 2. Out of scope

- **The board's side**: sending the messages, the count and window of
  overruns that disable a widget, the rate limit, and an apply enabling the
  widget again are `firmware-widget-storage-logs-and-overruns`. Section 4
  says what this spec asks of it. The relay stub is not changed.
- **The log import** a widget calls, with its own caps, is
  `abi-widget-storage-and-logs`; its planned bullet now says that the caps
  fit AC-1.
- **The screens** are `web-widget-logs-and-errors`. This spec changes in
  `web/` only the generated types and their re-export.
- **Telemetry, control and feeds** on the live channel are the children of
  milestones 6 and 7; ADR 0034 says how they join it.
- **An acknowledgement of a config push**, and a report of a screen the board
  refused as a whole: a report here is about one placement of a running
  screen.
- **Keeping reports in the database, searching or exporting them.** Nothing
  of a report is stored (product spec 5.6).

## 3. Acceptance criteria

Terms. *The relay*, *the store* and the API's error body and codes are spec
217's; *a signed-in request* is spec 231's; *a board*, *claimed*, *connected*
and *released* are spec 232's. *A report* is a `widget_logs` or a
`widget_error` message. *A push's digest* is the SHA-256 of the bytes of the
binary frame that carries a config push, as 64 lower-case hexadecimal digits:
the value the board prints as `sha256` on its `panelator screen` line (spec
224). *An apply* is spec 217 AC-17's. *A board's current screen* is the
screen of the config push the backend last sent, or is now sending, on the
board's open connection. A board has no current screen before its connection's
first push, or from the moment an apply is announced to the relay until the
push that apply causes is being sent.

**The wire messages**

- AC-1. **`widget_logs` and `widget_error`.** Given the wire crate, then by
  the rules of spec 210 AC-1 and the CBOR form of spec 210 AC-6,
  `BoardMessage` gains two variants, with these fields in this order:

  | Message | Field | Value |
  |---|---|---|
  | `widget_logs` | `screen` | text: a push's digest, `^[0-9a-f]{64}$` |
  | | `lines` | 1 to 16 lines, oldest first |
  | a line | `placement` | a placement id, by the pattern of spec 210 AC-2 |
  | | `level` | `debug`, `info`, `warn` or `error` |
  | | `text` | text of 0 to 256 bytes of UTF-8 |
  | `widget_error` | `screen` | as above |
  | | `placement` | as above |
  | | `error` | `overruns`, `trap`, `load` or `missing` |
  | | `detail` | text of 0 to 64 bytes, each 0x20 to 0x7e |

  The errors mean: `overruns`, the widget used more time than its budget and
  was stopped, after repeated overruns or in its start; `trap`, its code
  trapped; `load`, its module could not be loaded or started; `missing`, the
  board's firmware does not hold that widget and version. `detail` is the
  firmware's own word for the cause (for example `import`), empty when there
  is none.

  The crate exports the caps as `MAX_LOG_LINES` (16), `MAX_LOG_TEXT_BYTES`
  (256) and `MAX_ERROR_DETAIL_BYTES` (64). `decode_board_message` reads both
  messages with their members in any order; a member of the wrong CBOR type,
  missing or unknown is `shape`, and a value of the right type outside the
  table, a `level` or `error` the table lacks included, is `limit`. Each
  message's `validate` checks every limit of the table, so a value that
  passes it validates against the schema. The other variants are unchanged,
  and the crate gains no dependency.

- AC-2. Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-3: unsupported board report fixtures are excluded by schema and message type rather than filename prefixes until their firmware encoders land. **The fixtures.** Given the emitter, when it runs, then
  `board-message.schema.json` is emitted again with both messages, and
  `schemas/product/fixtures/` gains, listed in the index with that schema,
  an accepted `.cbor` and `.json` pair for each of:

  | Fixture | Holds |
  |---|---|
  | `widget-logs` | four lines, one of each level, of two placements, one text not ASCII and one empty |
  | `widget-error-overruns` | `overruns` with an empty `detail` |
  | `widget-error-load` | `load` with `detail` `import` |

  and a rejected `.cbor` for each of: `widget-logs-no-lines` (`limit`),
  `widget-logs-17-lines` (`limit`), `widget-logs-long-text` (a text of 257
  bytes; `limit`), `widget-logs-unknown-level` (`limit`),
  `widget-error-unknown-error` (`limit`) and `widget-error-without-screen`
  (`shape`). Every `screen` is the digest of the fixture
  `config-push-three-placements.cbor`, and every placement one of that
  screen's; a test of the relay crate, which can compute a SHA-256, holds the
  digest equal to that file's.

  The firmware's host tests do not read these yet. Their generator,
  `firmware/scripts/gen_fixture_tables.py`, reads every accepted
  `board-message.schema.json` fixture that is not an `auth` as a hello, so
  these would break the firmware host build. The generator therefore leaves
  out every index entry of that schema whose file name starts with
  `widget-logs` or `widget-error`, and changes in nothing else;
  `firmware/scripts/test_gen_fixture_tables.py` gains a case showing that
  such an entry, accepted or rejected, gives no row and that the real index
  still gives exactly one hello.
  `firmware-widget-storage-logs-and-overruns` removes the exception when it
  writes the encoders.

**What the relay accepts and keeps**

- AC-3. **Only from the board that owns the placement.** Given a connected
  board, when it sends a report, then the relay files it under the board
  whose key this connection proved, and only when all of these hold: the
  connection is still that key's current one; the board is claimed and not
  released; the board has a current screen and the report's `screen` is its
  digest; and, for each line or for the error, the current screen has the
  placement named. Otherwise the report, or only the line whose placement the
  screen lacks, is dropped, with nothing kept or sent to anyone, and logged
  at debug with the board's id and the reason. A dropped report does not
  close the connection: a report that crosses an apply on the way is no
  fault. A report names no board, so none can be filed under another one.
  Given a report that fails to decode, then spec 217 AC-11 (a) holds and the
  connection is closed with 1007; given a report in place of the hello or of
  the `auth`, it is closed with 1008.

- AC-4. **The lines.** Given accepted lines, then the relay adds them to the
  board's buffer in the order they arrived, each with the backend's time of
  arrival. The buffer holds the newest 200 lines: a line over that removes
  the oldest. A line is also removed one hour after its arrival, whether or
  not the board is connected or anyone reads: it is in no answer from then
  on, and out of memory at most one minute later. An apply or a disconnection
  removes no line.

- AC-5. **The errors.** Given an accepted `widget_error`, then the relay
  keeps it for its placement with the time of arrival: at most one error for
  each placement. Given the placement already has an error with the same
  `error` and `detail`, then the earlier one and its time stay and nothing is
  announced, so a board may send its errors again on every connection; given
  another one, the newer replaces it. Given an apply for the board, connected
  or not, then every error of the board is removed when the apply is
  announced to the relay, before the apply's request is answered. An error
  is also removed when a push with another digest than the error's is sent.
  Nothing else removes one while the backend runs: not a disconnection, a
  reboot of the board, the same screen pushed again on a reconnection, or
  time.

- AC-6. **Nothing longer, and nothing elsewhere.** Lines and errors are held
  in the backend's memory only: no migration, file or row holds them, and a
  backend that restarts begins with none. Given a board is released (a
  factory reset from the web or its account's deletion), connected or not,
  then its lines and errors are removed and its live streams end (AC-9)
  before the request is answered, and nothing its connection still delivers
  is kept. No log line of the backend holds a line's `text` or an error's
  `detail`.

**The API**

- AC-7. **Reading.** Given a signed-in `GET
  /api/v0/boards/{board}/reports` for a board the account owns, then the
  answer is 200 with a `BoardReports`: `errors`, the board's errors ordered
  by placement id in byte order, each `{ placement, error, detail,
  reported_at }`; and `logs`, the buffer's lines, oldest first, each
  `{ placement, level, text, received_at }`. Both are empty lists when there
  are none, also for a board that is not connected. Any other board is
  `not_found` 404, and an id that is not a UUID `bad_request` 400.

- AC-8. **Following.** Given a signed-in `GET
  /api/v0/boards/{board}/live` for a board the account owns, then the answer
  is 200 with `Content-Type: text/event-stream` and `Cache-Control:
  no-store`, and its body is a stream of server-sent events. Each event is
  unnamed, carries no id, and its data is one JSON `BoardLiveEvent`, an
  object tagged by `type`:

  | `type` | Field | When |
  |---|---|---|
  | `reports` | `reports`, a `BoardReports` | first on every stream, and in place of what a slow client missed (AC-9) |
  | `widget_logs` | `lines`, the lines just added, oldest first | after lines are accepted |
  | `widget_errors` | `errors`, all of the board's errors now, as in `BoardReports` | after an error is added or replaced, or errors are removed |

  Events come in the order the changes were made. Between the state that
  `reports` carries and the events after it no change is missing and none is
  given twice, whatever reports arrive while the stream opens. The removal of
  a line by AC-4 is not announced. The body's first field is `retry: 1000`,
  and a comment is sent after every 15 seconds without an event. A refusal
  (401, 403, 404, 400, 503, or 429 by AC-9) is answered before the stream
  starts, in the API's error body. The origin rule and the headers for an
  allowed origin (spec 217 AC-7, spec 231 AC-11) hold as for every route.

- AC-9. **A stream's bounds.** A stream ends, its response completing
  normally:
  - 5 minutes after it opened, so that the session and the owner are checked
    again by the request that follows;
  - at once when its board is released;
  - at once when the backend stops, so that a stop still exits within spec
    217's 5 seconds with streams open.

  Given 16 streams open on a board, when another is asked for, then it is
  answered `too_many_requests` 429. A stream counts until it ends, its client
  goes away, or its 5 minutes have passed, whichever is first. Given a client
  that reads too slowly, then at most 64 events wait for it; when one more
  comes, those waiting are dropped and the next event it is sent is `reports`
  with the state as it is then. A slow client delays neither the board's
  connection nor another stream.

**Types, documents and tests**

- AC-10. **The shared types.** `panelator_wire::api` gains `BoardReports`,
  `WidgetErrorReport`, `WidgetLogLine` and `BoardLiveEvent`, by the rules of
  spec 210 AC-1; `level` and `error` are the enums of AC-1 (`LogLevel`,
  `WidgetErrorKind`), each defined once. The emitter writes
  `api-board-reports.schema.json` and `api-board-live-event.schema.json`,
  with accepted JSON fixtures listed in the index: a `BoardReports` with
  errors and lines, an empty one, and one `BoardLiveEvent` of each `type`.
  `web/src/shared/api/wire.gen.ts` is regenerated, and
  `web/src/shared/api/index.ts` re-exports the six names as type exports
  beside what it exports today. `ApiError` gains no code.

- AC-11. **Documents.** `backend/crates/relay/README.md` describes the two
  messages, what is dropped and what is kept for how long;
  `backend/crates/server/README.md` the two routes, the events, the stream's
  bounds, that its stop ends streams, that a proxy in front must not buffer
  `text/event-stream`, and `too_many_requests` for AC-9;
  `backend/crates/wire/README.md` and `schemas/README.md` the messages and
  the API types.

- AC-12. **Tested where it is built.** Run by `cargo nextest run` in
  `backend/check.sh`, with a paused clock, a clock of the test's or explicit
  hand-offs, so that no result depends on the machine's speed:
  - the wire crate: AC-1 and AC-2 through spec 210's tests, and for each
    limit of AC-1's table both ends accepted and one past each refused as
    `limit`;
  - the relay service, with a real WebSocket client and a store of the
    test's own: each condition of AC-3 broken on its own, the connection
    still open and nothing kept; a batch with one line of an unknown
    placement; a report before the `auth` and one that does not decode; AC-4's
    201st line, and a line before and after its hour; AC-5's repeat,
    replacement, clearing by an apply of a connected and of an absent board,
    a report of the old screen arriving after the apply, and an error that
    survives a reconnection with the same screen; AC-6's release of a
    connected and of an absent board;
  - the server, against a database and a WebSocket client playing the board:
    the path of section 1 from a claimed board's report to the answer of AC-7
    and to an event of AC-8 on a stream already open, then an apply emptying
    the errors in both; a report accepted while a stream opens, seen exactly
    once; another account's board 404 on both routes, and both routes 401
    without a session; AC-9's three ends, the 17th stream, and a slow client
    sent `reports` again; and that nothing logged holds a reported text
    (AC-6).

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add
(agents/sensitive-paths.txt):

- `backend/crates/relay/` — the relay service's reading, keeping and handing
  on of reports (AC-3 to AC-6, AC-8, AC-9), its tests under
  `backend/crates/relay/tests/` (AC-2, AC-12), `backend/crates/relay/README.md`
  (AC-11). The module layout is the plan's. The stub's behaviour is not
  changed.

New, not sensitive:

- `schemas/product/api-board-reports.schema.json`,
  `schemas/product/api-board-live-event.schema.json` and the new files under
  `schemas/product/fixtures/` — generated (AC-2, AC-10).

Changed, not sensitive:

- `backend/crates/wire/` — the messages, the API types, the emitter, the
  fixtures, the README and tests (AC-1, AC-2, AC-10).
  `backend/crates/wire/tests/round_trip.rs` matches every `BoardMessage` and
  lists every API schema, so it gains both (AC-1, AC-10).
- `backend/crates/server/` — the two routes, the removal of old lines each
  minute, the README and tests (AC-4, AC-7 to AC-9, AC-11, AC-12).
  `backend/crates/server/tests/accounts.rs` lists the routes that need a
  session and gains both (AC-12); the helpers in
  `backend/crates/server/tests/common/mod.rs` read a whole body and gain one
  that reads a stream.
- `backend/Cargo.toml`, `backend/Cargo.lock` — only if a crate the workspace
  already has becomes a dependency of another member (`futures-util`, now a
  development dependency of the server). No crate new to the workspace.
- `schemas/product/board-message.schema.json`,
  `schemas/product/fixtures/index.json`, `schemas/README.md` (AC-2, AC-10,
  AC-11).
- `tools/schema-types/src/generate.ts` — the two schema files;
  `tools/schema-types/test/schema-types.test.ts` — its count of API schemas,
  19, becomes 21 (AC-10).
- `web/src/shared/api/wire.gen.ts`, `web/src/shared/api/index.ts` (AC-10).
- `firmware/scripts/gen_fixture_tables.py`,
  `firmware/scripts/test_gen_fixture_tables.py` (AC-2). No other file under
  firmware/ changes.

The relay's interface to the server (names fixed, signatures as the
implementation needs), beside spec 217's:

- `Relay::reports(key)` gives a board's errors and lines, with times as
  milliseconds since the Unix epoch, which the server writes as RFC 3339;
- `Relay::follow(key)` gives the same state and a stream of the changes after
  it, or says that 16 are open;
- `Relay::notify_applied(key)` also clears the errors (AC-5), and
  `Relay::release(key)` also removes everything (AC-6), both whether or not
  the board is connected;
- `RelayConfig` gains the one hour, the 5 minutes and the other intervals a
  test shortens.

The routes:

```
GET /api/v0/boards/{board}/reports  -> 200 BoardReports | 400 | 401 | 404 | 503
GET /api/v0/boards/{board}/live     -> 200 text/event-stream of BoardLiveEvent | 400 | 401 | 404 | 429 | 503
```

The messages and a stream's first events, in JSON (digest shortened here):

```
{ "type": "widget_logs", "screen": "3f...9c",
  "lines": [{ "placement": "weather", "level": "warn", "text": "no forecast yet" }] }
{ "type": "widget_error", "screen": "3f...9c", "placement": "weather", "error": "load", "detail": "import" }

retry: 1000
data: {"type":"reports","reports":{"errors":[],"logs":[]}}

data: {"type":"widget_logs","lines":[{"placement":"weather","level":"warn","text":"no forecast yet","received_at":"2027-01-01T00:00:00Z"}]}
```

What this asks of `firmware-widget-storage-logs-and-overruns`:

- it sends reports only after the connection's first config push, with the
  digest of the screen it runs, which it already computes (spec 224 AC-11);
- it sends its running screen's errors again after that first push, because
  the backend may have restarted; the relay ignores the repeats (AC-5);
- it makes a line's text well-formed UTF-8 of at most 256 bytes before
  sending, since a frame that does not decode ends the connection;
- an apply of an unchanged screen is a push with the same digest, which spec
  224 AC-11 has the board ignore; that child decides how such a push enables
  a disabled widget. Until the widget is enabled the board's repeat of the
  error on its next connection shows it again, which is true.

## 5. Design notes *(agent's calls)*

- **The live channel is ADR 0034's**, with the alternatives weighed there.
- **A report names its screen by the push's digest.** Placement ids are
  reused from one screen to the next, so without it an error of the old
  screen that crosses an apply would be shown against the new one, and stay.
  The board already computes this digest and the config push needs no new
  field, which today's board decoder would refuse (ADR 0027 decision 6).
- **What the digest cannot tell apart** is the same config applied twice: an
  error on its way at that moment is kept after the second apply, until the
  next one or until a restart of the backend. It takes an error in the one
  trip between the two, and what it shows did happen to this screen.
- **An error stays through a reboot of the board**, as the parent design's
  brief says: the next apply clears it. A widget that failed and came back is
  still worth the owner's attention.
- **The errors are an event per placement on the wire and a list in the
  API.** The board reports a thing that happened; the web app draws a state,
  and a whole list of at most 16 leaves it nothing to merge.
- **Four errors, with a detail.** The four are what an owner acts on
  differently: make the widget lighter or drop it, report a bug, replace the
  widget, update the firmware. The host's finer reasons (`wh_error_token` in
  the firmware) go in `detail`, so a new one changes no type.
- **The caps.** 200 lines of 256 bytes are about 50 KB of text a board at
  most, enough to read what just happened, and one hour covers the time from
  noticing to looking; neither is a log store. Sixteen lines of 256 bytes
  make a frame of some 5 KB, small beside the 65536 the relay accepts.
- **Times are the backend's**, taken at arrival. The board may not know the
  time yet, and it sends lines within moments of writing them.
- **No count of lines the board dropped.** A board that limits a flood can
  say so in a line of its own; the wire needs nothing for it.
- **No rate limit in the relay.** The limit is the board's. A board that
  ignores it costs what any frame costs today, and every store of its lines
  is bounded (AC-4, AC-9).
- **The list of boards** shows a board's errors by reading AC-7 for each
  board as it refreshes. `Board` is not changed: an account has few boards,
  and the answer is small.

## 6. Verification

- `backend/check.sh` passes with the tests of AC-12 (CI's `test` check).
- `pnpm test` passes: `tools/schema-types/test/schema-types.test.ts`
  with the new schemas, fixtures and count, and the web checks with the
  regenerated types (CI's `test` check).
- `firmware/scripts/check-host.sh` passes: the firmware host build with
  the new fixtures in the index. CI runs it in the `firmware-host` job,
  part of the required `test` check; `pnpm test` does not run it.
- The review checks by reading: that the documents say what AC-11 asks; that
  no migration or file write was added for reports; that no `tracing` call
  holds a line's text or an error's detail; and that the diff changes nothing
  under `firmware/` but the two scripts.

## 7. Open decisions

None.
