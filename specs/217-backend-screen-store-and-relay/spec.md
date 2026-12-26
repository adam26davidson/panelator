# 217. Backend: Postgres, the screen store, the HTTP API and the relay that pushes a screen config to a board

Status: written 2026-12-10 for issue #439, the planned child
`backend-screen-store-and-relay` of the v0 build design; a spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). It marks as amended
[spec 111](../111-backend-workspace-and-relay-stub/spec.md) section 1 (the
relay is built beside the stub, which stays; AC-12 here) and AC-3 (the steps
of `backend/check.sh`; AC-19 here), and
[spec 210](../210-screen-config-and-type-sharing/spec.md) AC-8 (the schemas
of `schemas/product/`; AC-13 here) and AC-11 (which schemas the TypeScript
is generated from; AC-13 here). Both specs are built.
Class: product. Domain: backend (sensitive paths: everything under
`backend/crates/relay/`, matched by `backend/**/relay/**`, and
`.github/workflows/ci.yml`, under `.github/`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Rust types are the source of the wire format";
"Geometry is configuration"; "Checks arrive with the layer") and its planned
child `backend-screen-store-and-relay`;
[product spec](../../docs/product-spec.md) sections 4 (an outbound WebSocket
over TLS, CBOR, hello, config push, the offline rule), 5 (axum, tokio, sqlx
with compile-time checked queries on Postgres, tower; one workspace, crates
by domain), 5.1 (screens belong to a board), 5.4 (the Docker Compose shipped
to self-hosters, Postgres included; `tracing` logs), 6 (type sharing), 7.3
(draft by default, explicit apply, an unfinished screen never replaces a
working one), 12 (milestone 2) and 13 (sqlx offline; clippy pedantic,
cargo-deny, nextest); [design-tree](../../docs/design-tree.md) R4.Q9 (the
backend is Rust), R4.Q10 (WebSocket over TLS, CBOR, hello), R5.Q2 (axum,
tokio, tower, crates by domain) and R5.Q3 (Rust is the source of truth,
schemas checked by CI);
[spec 111](../111-backend-workspace-and-relay-stub/spec.md) (the workspace,
`backend/check.sh`, the relay crate and its stub);
[spec 210](../210-screen-config-and-type-sharing/spec.md) and
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md) (the
types, their rules, the CBOR form, `BoardScreen::from_screen_config`);
[spec 182](../182-firmware-relay-client/spec.md) (the board's client: a
`wss://` URL with a path, the stub's liveness intervals).

## 1. Goal

The backend today is a traffic stub and a crate of types. After this spec
it is a service that keeps boards and their screens and gets a screen onto
a board:

- **Postgres.** A new crate, `backend/crates/screens/`, holds the store:
  boards, their screens and each board's applied screen, in Postgres through
  sqlx with compile-time checked queries, its migrations, and the committed
  offline query data that lets the workspace build with no database.
- **The relay proper.** `backend/crates/relay/` gains the relay service: a
  WebSocket endpoint a board dials, which reads the board's hello and sends
  it a config push when it connects and whenever a screen is applied, in the
  types and CBOR form of spec 210.
- **The HTTP API.** A new crate, `backend/crates/server/`, builds the binary
  `panelator-backend`: the relay endpoint and a JSON API the web app uses to
  list boards, read and write a board's screens, and apply one. Its request
  and response types are Rust types in `panelator-wire`, emitted as JSON
  Schema and TypeScript like the rest.
- **Shipping and checks.** A `Dockerfile` and a Docker Compose file run the
  backend and Postgres, the file later given to self-hosters.
  `backend/check.sh` checks the offline query data and runs the tests
  against a real Postgres, and CI's `test` job also starts the Compose file
  once and asks it for its health.

There are no accounts: every board that connects belongs to the one local
user, and nothing is deployed.

## 2. Out of scope

- **Accounts, sessions and the API behind a login**:
  `backend-accounts-and-login`. **A board's key, its authentication,
  claiming, ownership, renaming or forgetting a board**:
  `board-identity-and-claiming`. Until then a board is known by the name in
  the URL it dials (AC-8) and nobody is authenticated (AC-6).
- **The firmware's side** (the hello encoder, the decoders, storing and
  applying a config, what a board does with a config for another panel) and
  **the HIL rig's use of this backend**: `firmware-screen-config`. Nothing
  under `firmware/`, `tools/hil/` or `.github/workflows/hil.yml` changes.
- **The relay stub.** `panelator-relay-stub`, its options, its events, its
  artifact and `backend/build-relay-stub.sh` stay exactly as spec 111 built
  them (AC-12).
- **The web app**: the editor, the simulator and every call to this API are
  `layout-editor`. Nothing under `web/` changes except the generated
  `web/src/shared/api/wire.gen.ts` and the type re-exports of
  `web/src/shared/api/index.ts` (AC-13). The Compose file does not serve the web
  app yet; the child that first ships the web app adds it.
- **A widget's module and the clock's manifest**: `first-builtin-widget`.
  This spec reads manifests from a directory (AC-15) and ships none. Serving
  WASM modules, installing a widget, the marketplace and ABI range
  enforcement are `rest-of-v0`.
- **The other relay families**, an acknowledgement of a config push, live
  editing, several screens on the board at once, switching and rotation:
  `rest-of-v0`. A board runs one applied screen.
- **Deployment and its operation**: the hosted instance, its certificate or
  reverse proxy, backups, metrics, the uptime check and alerts (product spec
  5.4) are `rest-of-v0`. Duplicating a screen to another board (product spec
  5.1) is too.
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  a Vitest config, the sensitive-path list or the security review.

## 3. Acceptance criteria

Terms. *The backend* is the running `panelator-backend serve` process. *The
store* is the crate `backend/crates/screens/`. *The catalogue* is the set
of widget manifests the backend loaded at start (AC-15). *A problem* is
spec 210's: a JSON Pointer and a message. A board's *applied screen* is the
copy of a screen's config taken when it was applied; it is what the board is
sent.

**The store**

- AC-1. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-5: two more crates, `backend/crates/workers/` for decoding and transcoding and `backend/crates/assets/` for stored files. Amended by [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) AC-1: a third crate, `backend/crates/auth/`, gives the server its login routes and session check and reaches the store through a trait, the store keeping every SQL statement and migration. **Crates by domain.** Given the backend workspace, then it has two
  new members. `backend/crates/screens/` (`panelator-screens`) is a library
  that owns every SQL statement and migration and depends on no HTTP or
  WebSocket crate. `backend/crates/server/` (`panelator-backend`) is a
  library and the binary `panelator-backend`, whose `main` only calls the
  library; it holds the process (AC-5), the HTTP API (AC-13 to AC-18) and
  the wiring of the store to the relay. `backend/crates/relay/` gains the
  relay service (AC-8 to AC-11) and a dependency on `panelator-wire`; it
  depends on neither new crate nor on sqlx, and reaches the store through a
  trait the server crate implements (section 4). No directory of the two new
  crates is named `relay`, `auth`, `sandbox` or `provisioning`. All three
  inherit the workspace's package fields, lints and dependency versions.

- AC-2. Amended by [392-screen-config-json-storage](../392-screen-config-json-storage/spec.md) AC-1: the saved, applied and resolved applied config columns use PostgreSQL JSON rather than JSONB. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-7: the store also holds the uploads, the applied frames, the board's resolved applied config and the keys to delete. Amended by [233-backend-board-time](../233-backend-board-time/spec.md) AC-5: `boards` also has `timezone`, `UTC` until set. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-3: boards gain their key, their account and `claimed_at`, the name is set at the claim and unique within the account, the milestone-2 rows are deleted, and released keys are kept in `released_keys`. **The tables.** Given an empty database, when the store's
  migrations (`backend/crates/screens/migrations/`, embedded in the binary
  with `sqlx::migrate!`) have run, then it holds:
  - `boards`: an id (UUID), `name` (unique, the name of AC-8),
    `firmware_version` and the panel's `width` and `height` from the board's
    latest hello, `created_at`, `last_hello_at`, and the applied screen:
    `applied_config` (JSONB, null until a screen is applied), `applied_at`
    and `applied_screen_id` (null when that screen was deleted since).
  - `screens`: an id (UUID), `board_id` (deleting a board deletes its
    screens), `name` (1 to 64 characters, none a control character, unique
    within the board), `config` (JSONB, a screen config of spec 210 AC-2),
    `revision` (1 when created, one more on every write), `created_at` and
    `updated_at`.

  Ranges and lengths that the wire types fix are also `CHECK` constraints
  where SQL states them simply (the panel's sides, the name's length, a
  revision of at least 1). There is no account or owner column: the children
  that add accounts and claiming add theirs by a migration. A migration that
  has merged to `main` is never edited; a change is a new migration file.

- AC-3. **Compile-time checked queries, offline.** Every SQL statement in
  `backend/crates/screens/src/` goes through sqlx's checked macros
  (`query!`, `query_as!`, `query_scalar!` and their file forms); the
  unchecked function forms appear only in tests. The offline query data
  (`cargo sqlx prepare --workspace`) is committed under `backend/.sqlx/`.
  Given no `DATABASE_URL` and `SQLX_OFFLINE=true`, when the workspace is
  built, then it compiles from that data with no database. Given a query in
  the source whose data is missing or stale, when `backend/check.sh` runs,
  then it fails at AC-19's prepare check.

- AC-4. Superseded by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-9: Amended by [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) AC-12: only a signed-in caller reads the API, and every signed-in account sees every board until `board-identity-and-claiming`. **The one local user.** Given a board named `kitchen` sends its
  first valid hello, then the store creates the board with that name, and
  every later hello under the name updates the same row. Every board in the
  store is visible to every caller of the API; no request names a user.

**The process**

- AC-5. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-6: `serve` also takes where assets are stored, a directory or an S3 bucket, with exit status 2 for an invalid choice. Amended by [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) AC-4: `serve` also takes the public and web URLs, the mail sender and the two OAuth clients, with the same exit status 2 for an invalid one. **`panelator-backend serve`.** Its options, each also read from the
  environment variable named, the command line winning:

  | Option | Variable | Meaning, range and default |
  |---|---|---|
  | `--database-url <url>` | `DATABASE_URL` | the Postgres to use; required; never printed or logged |
  | `--listen <addr:port>` | `PANELATOR_LISTEN` | default `127.0.0.1:8080`; port 0 takes a free port |
  | `--tls-cert <file>`, `--tls-key <file>` | `PANELATOR_TLS_CERT`, `PANELATOR_TLS_KEY` | PEM; both or neither (AC-6) |
  | `--manifests <dir>` | `PANELATOR_MANIFESTS` | the catalogue's directory (AC-15); none by default |
  | `--allowed-origin <origin>` | `PANELATOR_ALLOWED_ORIGINS` (comma-separated) | zero or more web origins (AC-7) |
  | `--max-boards <n>` | `PANELATOR_MAX_BOARDS` | open board connections, 1 to 4096, default 64 |
  | `--log-level <l>` | `PANELATOR_LOG_LEVEL` | trace, debug, info, warn, error; default info |

  Given `serve` starts, then it connects to the database, waiting up to 30
  seconds for it to accept connections, runs the migrations, loads the
  catalogue, binds the socket and prints as the first and only line on
  stdout `{"event":"listening","addr":"<ip:port>","tls":<bool>}`; logs go to
  stderr through `tracing`. Given an invalid or missing option, an
  unreadable certificate or key, an invalid catalogue, a database that does
  not answer in time or a migration that fails, then it names the cause on
  stderr and exits with status 2 without listening. Given SIGTERM or SIGINT,
  then it stops accepting, closes every board's connection with status 1001,
  lets requests in flight finish, and exits with status 0 within 5 seconds.
  `panelator-backend health [--url <url>] [--tls-cert <file>]` exits 0 when
  the URL answers 200 within 5 seconds and 1 otherwise, so a container needs
  no other tool for its health check. It reads `--listen`'s and
  `--tls-cert`'s variables as `serve` does (an option on its command line
  winning). Without a certificate its default URL is
  `http://127.0.0.1:<port>/healthz`; given a certificate, it is
  `https://127.0.0.1:<port>/healthz`, where `<port>` is the port of
  `PANELATOR_LISTEN` (8080 when unset). Over `https` it trusts exactly the
  certificate in that file: the TLS handshake succeeds only when the
  listener presents that certificate as its leaf, whatever names the
  certificate holds, so a self-hoster's certificate for their own domain
  passes on the loopback address and nothing else is trusted. An `https`
  URL given without a certificate, or a file that does not parse as a PEM
  certificate, exits 1 naming the cause. It reads no key.

- AC-6. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-5: boards are authenticated by their key. Amended by [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) AC-12: API callers are authenticated by a session, and the warning says that every account can read and change every screen and anyone who reaches the address can create an account and connect as any board. **TLS, and no authentication, said where it is seen.** Given both
  TLS options, then the one listener serves TLS 1.2 and 1.3 (rustls, ALPN
  `http/1.1`, as the stub's listener does) for the relay endpoint and the
  API alike; given neither, it serves plain HTTP, for a loopback address or
  a TLS-terminating proxy in front of it. A board connects only over TLS
  (spec 182), so a rig or a self-hoster's network gives the backend a
  certificate or a proxy. The backend authenticates neither boards nor API
  callers until the account and identity children. Given `--listen` is not a
  loopback address, then it logs one warning at start that anyone who can
  reach the address can read and change every screen and connect as any
  board; `backend/crates/server/README.md` says the same and that the
  backend is not exposed to the internet before those children.

- AC-7. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-8: the upload route takes an image body of at most 10485760 bytes, read after the session check. **Browsers.** Given a request to a path under `/api/` or to the
  relay endpoint that carries an `Origin` header, when the origin is neither
  one of `--allowed-origin` nor the request's own (`Origin`'s host and port
  equal to the `Host` header), then it is answered 403 `forbidden_origin`
  and changes nothing; a relay upgrade with any `Origin` header is refused
  the same way unless the origin is allowed, since a board sends none. An
  allowed origin's preflight and responses carry the CORS headers for it,
  never `*`. Given a request with a body whose `Content-Type` is not
  `application/json`, then 415; given a body over 1 MiB, then 413.

**The relay**

- AC-8. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-4: the endpoint is `GET /relay`, every path under `/relay/` answers 404, and a board is known by its key. **The endpoint and the board's name.** Given an HTTP/1.1 WebSocket
  upgrade for `GET /relay/<name>` where `<name>` matches
  `^[a-z0-9][a-z0-9-]{0,38}$`, then the backend accepts it with no
  subprotocol and no extension. The name is the board's identity until
  `board-identity-and-claiming` replaces it with the board's key; it is
  configured on the board as the path of its relay URL (spec 182). A name
  that does not match gets 404, a request without an upgrade a 4xx, and an
  upgrade while `--max-boards` connections are open 503. Accepting a
  connection creates no board (AC-9 does).

- AC-9. Amended by [436-relay-completes-the-closing-handshake](../436-relay-completes-the-closing-handshake/spec.md) AC-1 and AC-2: before the hello too, a board's close is answered, and after a close frame of its own the backend reads a bounded time for the board's before it ends the connection. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-5: after the hello the backend sends a challenge, and the store records the hello only after the board's `auth` verifies. **The hello.** Given an accepted connection, then the backend sends
  nothing until the board's first binary frame, which must arrive within 10
  seconds and decode with `decode_board_message` to a `hello`. Given it
  does, then the store records the board's firmware version, panel and the
  time under the connection's name, creating the board if the name is new
  (AC-4), and the board counts as connected from then until the connection
  ends. Given the 10 seconds pass, then the connection is closed with status
  1008. Given the first frame fails to decode (`malformed`, `trailing-bytes`,
  `shape`, `limit` or `unknown-type`), then it is closed with status 1007
  and the store is not touched. Given the store fails, then the connection
  is closed with status 1011 and the board may retry. The frame rules of
  AC-11 (b) hold from the upgrade on, the first frame included: given a
  text frame before the hello, the connection is closed with status 1003,
  and given a first binary frame over 65536 bytes, with status 1009, the
  frame never buffered beyond that size; the store is not touched in
  either case.

- AC-10. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-16: the assets the board lacks are sent before the push, and the push carries the resolved config. Amended by [233-backend-board-time](../233-backend-board-time/spec.md) AC-9: the board is also sent `time` after the push, or alone when no push is sent. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-6: a claimed board is sent `claimed` before the push, and an unclaimed one a claim code and no push. **Config push when a board connects.** Given a board whose hello
  was recorded and which has an applied screen whose panel equals the
  hello's panel, then the backend sends it one binary frame: the encoding
  (`panelator_wire::encode`) of `BackendMessage::config_push` carrying
  `BoardScreen::from_screen_config` of the applied config. This is the push
  on reconnect: every connection gets it after its hello, whatever the board
  held before. Given no applied screen, or one laid out for another panel
  (the board was changed since), then nothing is sent, and the second case
  is logged as a warning naming the board and both geometries. A config that
  no longer converts (it cannot happen for one AC-17 stored) is logged as an
  error and not sent; the connection stays.

- AC-11. Amended by [436-relay-completes-the-closing-handshake](../436-relay-completes-the-closing-handshake/spec.md) AC-1 and AC-2: a board's close is answered, and after a close frame of its own the backend reads a bounded time for the board's before it ends the connection, the board no longer counting as connected meanwhile. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-17: a push waits for the assets it needs, and by AC-18 there an `asset_result` is accepted after the handshake. Amended by [348-backend-widget-reports](../348-backend-widget-reports/spec.md) AC-3: a connected board may also send `widget_logs` and `widget_error`, which are read and never close the connection unless they fail to decode. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-5: a second `auth` also closes with 1007, and (d) applies to the board's key, not a name. **A connection after its hello.** (a) Given a binary frame that
  decodes to a second `hello`, or one that fails as `malformed`,
  `trailing-bytes`, `shape` or `limit`, then the connection is closed with
  status 1007; given `unknown-type`, then the frame is counted, logged at
  debug with the type's name and otherwise ignored (ADR 0027 decision 4).
  (b) Given a text frame, status 1003; given a binary frame over 65536
  bytes, status 1009, the frame never buffered beyond that size. The
  WebSocket's frame and message size limit is set to 65536 bytes when the
  connection is accepted, so it holds for the first frame too (AC-9). (c) The
  backend pings every 10 seconds and closes a connection on which no frame
  of any kind arrived for 30 seconds, the stub's intervals, constants a
  test may shorten. (d) Given a board name already connected, when a second
  connection under that name completes its hello, then the earlier
  connection is closed with status 4001 and the newer one is the board's.
  (e) Config pushes to one board are sent one at a time in the order they
  were decided, at most one waits unsent (a newer one replaces it), and
  after any interleaving of hellos and applies the last config push sent on
  the board's open connection carries the board's applied screen as the
  store holds it. A peer that stops reading costs the backend a bounded
  amount of memory and ends by (c). No log line contains a config's content.

- AC-12. **The stub stays.** Given this spec is built, then
  `panelator-relay-stub`, its tests, `backend/build-relay-stub.sh` and CI's
  `relay-stub` artifact behave as before, and the stub's code is changed
  only where a module is shared with the relay service (the TLS listener,
  the liveness constants) without changing what spec 111's criteria ask.
  The stub is the HIL rig's traffic generator (specs 182 and 191); the
  relay proper is the service a board is configured through.
  `backend/crates/relay/README.md` describes both and says which is which.

**The HTTP API**

- AC-13. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-20: the codes gain `library_full` 409, `in_use` 409 and `busy` 503, and the API types gain `Asset`, `AssetList` and `AssetBudget`, with schemas for `ImageAsset` and `ImageFrames` too. Amended by [348-backend-widget-reports](../348-backend-widget-reports/spec.md) AC-10: the API types gain `BoardReports`, `WidgetErrorReport`, `WidgetLogLine` and `BoardLiveEvent` with the schemas of the two that are whole bodies. Amended by [233-backend-board-time](../233-backend-board-time/spec.md) AC-13: the API types gain `BoardTimezone`, `TimezoneResult`, `TimezoneList` and `TimezoneZone` with their schemas. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-14: the API types gain `ClaimRequest` and `FactoryResetResult` with their schemas. Amended by [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) AC-16: the codes gain `unauthenticated` 401, `invalid_token` 401 and `too_many_requests` 429, and the API types gain `EmailLoginRequest`, `EmailVerifyRequest`, `LoginMethods` and `Account` with their schemas. **Conventions, and the types are shared.** Every path is under
  `/api/v0/`; bodies are JSON (UTF-8); ids are UUIDs in their hyphenated
  lower-case form; times are RFC 3339 in UTC. A failure's body is
  `{ "error": "<code>", "message": "<text>" }` with `problems` (a list of
  `{ "pointer", "message" }`) beside it for `invalid` and `revision` (the
  current one) for `stale`. The codes: `bad_request` 400 (a body that is not
  the request type, unknown fields included; a path id that is not a UUID),
  `forbidden_origin` 403, `not_found` 404 (also a screen asked for under a
  board it does not belong to), `stale` 409, `name_taken` 409, `too_many`
  409, `payload_too_large` 413, `unsupported_media_type` 415, `invalid` 422,
  `unavailable` 503 (the store cannot be reached; nothing was changed). A
  path or method the API lacks gets 404 or 405 in the same body shape.

  Every request and response body is a type of a new module
  `panelator_wire::api`, by the rules of spec 210 AC-1 (`snake_case`,
  unknown fields refused, `JsonSchema`): `BoardList` and `Board`,
  `ScreenList` and `ScreenSummary`, `Screen`, `ScreenWrite`, `ApplyRequest`,
  `ApplyResult`, `AppliedScreen`, `WidgetList` and `ApiError`. The emitter
  writes one schema per type that is a whole body
  (`api-board-list.schema.json`, `api-board.schema.json`,
  `api-screen-list.schema.json`, `api-screen.schema.json`,
  `api-screen-write.schema.json`, `api-apply-request.schema.json`,
  `api-apply-result.schema.json`, `api-applied-screen.schema.json`,
  `api-widget-list.schema.json`, `api-error.schema.json`) and at least one
  accepted JSON fixture for each, listed in the index; spec 210's
  `committed` and `round_trip` tests and the test of `tools/schema-types/`
  cover them as they cover the rest. The regenerate command writes
  `web/src/shared/api/wire.gen.ts` from every committed schema of the
  directory, a definition several schemas share exported once, and the file
  is committed regenerated. `web/src/shared/api/index.ts`, the web app's
  shared `api` segment, re-exports by name, as a type export, every type the
  generator emits for the API schemas (`BoardList`, `Board`, `ScreenList`,
  `ScreenSummary`, `Screen`, `ScreenWrite`, `ApplyRequest`, `ApplyResult`,
  `AppliedScreen`, `WidgetList`, `ApiError`, and each shared definition they
  name that the segment does not already re-export), beside the names it
  re-exports today; it gains no other export and no code. The wire crate
  gains no dependency.

- AC-14. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-9: the list holds only the caller's boards, and the API claims and releases boards (AC-8, AC-10 there). **Boards.** `GET /api/v0/boards` returns `{ "boards": [...] }`,
  ordered by name, each a `Board`: `id`, `name`, `firmware_version`,
  `panel` (`{ width, height }`), `connected` (whether a connection that
  completed its hello is open now), `last_hello_at`, and `applied`, null or
  `{ "screen_id": <id or null>, "applied_at" }`.
  `GET /api/v0/boards/{board}` returns the one `Board`, or `not_found`.
  Given a board connects, disconnects or is replaced (AC-11 d), then the
  next read shows `connected` accordingly. The API creates, renames and
  deletes no board.

- AC-15. **The catalogue.** Given `--manifests <dir>`, when the backend
  starts, then it reads every file named `manifest.json` in `<dir>` or in a
  directory directly under it, and each must parse as a `WidgetManifest`,
  pass `WidgetManifest::validate`, and carry a `config_schema` that compiles
  as a JSON Schema of draft 2020-12 using no reference outside itself (the
  validator fetches nothing from the network or the file system); two
  manifests with the same namespace, name and version, or any file that
  fails, stop the start with status 2 naming the file. With no option the
  catalogue is empty. `GET /api/v0/widgets` returns `{ "widgets": [...] }`,
  the manifests ordered by namespace, name and version. The catalogue never
  changes while the process runs.

- AC-16. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-14: a write also checks the shape of an image reference. **Reading and writing a screen.**
  - `GET /api/v0/boards/{board}/screens` returns `{ "screens": [...] }`
    ordered by name, each a `ScreenSummary`: `id`, `name`, `revision`,
    `updated_at` and `applied` (whether it is the board's
    `applied.screen_id`).
  - `POST /api/v0/boards/{board}/screens` with a `ScreenWrite`
    (`{ "name", "config" }`) creates a screen at revision 1 and returns 201
    with the `Screen`: `id`, `board_id`, `name`, `revision`, `config`,
    `created_at`, `updated_at`. A board holds at most 32 screens
    (`too_many`).
  - `GET /api/v0/boards/{board}/screens/{screen}` returns the `Screen`.
  - `PUT` on that path with a `ScreenWrite` that also carries `revision`
    replaces name and config when `revision` equals the stored one, and
    returns the `Screen` at the next revision; otherwise `stale` and nothing
    changes. Of two writers who read the same revision, exactly one wins.
  - `DELETE` on that path removes the screen and returns 204. Given it was
    the applied screen, then the board keeps its applied config and
    `applied.screen_id` becomes null: deleting a screen sends nothing to a
    board.

  A write is checked before anything is stored, and every problem found is
  returned (`invalid`): the name's rule of AC-2 (`/name`);
  `ScreenConfig::validate` (its problems under `/config`); the config's
  `panel` equals the board's panel (`/config/panel`); each placement's
  widget is in the catalogue by namespace, name and version
  (`/config/placements/<i>/widget`); `check_placement_size` against that
  manifest; and the placement's `config` validates against the manifest's
  `config_schema` (a problem under `/config/placements/<i>/config`). A name
  another screen of the board holds is `name_taken`. A write never changes
  the board's applied screen and sends nothing to a board: a saved screen
  is a draft until it is applied (product spec 7.3).

- AC-17. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-15: an apply also checks and resolves the images the screen names, and transcodes what is missing. **Apply.** `POST /api/v0/boards/{board}/screens/{screen}/apply`
  with an `ApplyRequest` (`{ "revision" }`): given `revision` is the
  screen's, then the backend checks the stored config again by AC-16's
  rules against the board's panel and the catalogue as they are now, and in
  one transaction copies it into the board's applied screen with the time
  and the screen's id. After the commit, given the board is connected, it is
  sent a config push as in AC-10. The response is an `ApplyResult`:
  `{ "applied_at", "pushed" }`, `pushed` true when the push was handed to an
  open connection and false when the board is not connected, in which case
  it receives the screen when it next connects (AC-10). Given a stale
  `revision`, then `stale`; given the check fails, then `invalid` with its
  problems; in both the applied screen is unchanged and nothing is sent.
  Applying the same revision again is allowed and pushes again.

- AC-18. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-15: the route returns the config as written, while the board is sent the resolved one. **The applied screen.** `GET /api/v0/boards/{board}/applied`
  returns an `AppliedScreen`: `{ "screen_id": <id or null>, "applied_at",
  "config" }`, the config as it was applied, or `not_found` when the board
  has none. Given a screen is edited after it was applied, then this still
  returns what the board was sent. `GET /healthz` (outside `/api/`) returns
  200 `{ "status": "ok" }` when the store answers a query and 503 otherwise.

**Checks and shipping**

- AC-19. **`backend/check.sh` with a database.** The script keeps its steps
  and gains these: it builds, lints and release-builds with
  `SQLX_OFFLINE=true`; before the tests it needs a Postgres, taking
  `DATABASE_URL` when it is set and otherwise starting a throwaway one with
  the new `backend/dev-db.sh`, which runs the Postgres image of AC-21 in
  Docker under a unique name on a free loopback port, waits until it
  accepts connections, prints its URL, and is stopped and removed when the
  script exits, however it exits; it runs the migrations and
  `cargo sqlx prepare --workspace --check` (with the arguments that cover
  all targets), then `cargo nextest run --workspace` with the URL. Two runs
  at once on one machine do not disturb each other. Given neither
  `DATABASE_URL` nor a usable Docker, then it exits non-zero naming both; no
  test that needs the database is skipped. It also needs `sqlx-cli` at the
  version CI pins, and fails naming it when absent. `pnpm test` runs none
  of this, as before.

- AC-20. Amended by [244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md) AC-6: the `sqlx-cli` install, `backend/check.sh` and `backend/compose-smoke.sh` run in the `backend` job, which the `test` job needs. **CI.** The `test` job of `.github/workflows/ci.yml` installs
  `sqlx-cli` at one pinned version (with only the Postgres and rustls
  features, cached with the other cargo tools) before `backend/check.sh`,
  and after it runs `backend/compose-smoke.sh` (AC-22). The job's other
  steps, the `relay-stub` artifact and the required check `test` stay as
  they are. It adds no secret, no permission and no trigger, and any
  third-party action it adds is pinned by commit SHA.

- AC-21. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-21: the Compose file also has a volume for assets and passes the storage options through. **The image and the Compose file.** `backend/Dockerfile`, built
  with the repository root as its context, builds `panelator-backend` in
  release mode with `--locked` and `SQLX_OFFLINE=true` on the toolchain
  `rust-toolchain.toml` pins, and produces an image that holds the binary,
  the manifests found as `widgets/*/manifest.json` (none today) in the
  directory `PANELATOR_MANIFESTS` names there, and no compiler or source;
  it runs as a user that is not root and links no OpenSSL. Base images are
  pinned by digest. A root `.dockerignore` keeps `target/`, `node_modules/`,
  `.git/` and the firmware's build output out of the context.
  `backend/compose.yaml` has two services: `postgres`, an official Postgres
  image pinned by version and digest (the newest stable major when this is
  built), its data in a named volume, its port published nowhere, with a
  health check; and `backend`, built from the Dockerfile, started once
  `postgres` is healthy, with `DATABASE_URL` pointing at it, a health check
  that runs `panelator-backend health` with no option, so that it reaches
  the listener over plain HTTP when the TLS variables are unset and over TLS,
  trusting the mounted certificate, when they are set (AC-5), `restart: unless-stopped`, and its
  port published on `${PANELATOR_PUBLISH:-127.0.0.1:8080}`. The database
  password comes from `POSTGRES_PASSWORD`, which Compose requires to be set
  (`${POSTGRES_PASSWORD:?...}`); no password, key or certificate is in the
  repository. The TLS options, the allowed origins and the log level pass
  through from the environment, and the README of AC-24 says how to mount a
  certificate.

- AC-22. Amended by [515-compose-passes-s3-credentials](../515-compose-passes-s3-credentials/spec.md) AC-2: before `up` the smoke also checks that the rendered configuration passes AWS's three credential variables to the backend. Amended by [231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md) AC-17: the smoke checks that `GET /api/v0/boards` answers 401 `unauthenticated` and `GET /api/v0/auth/methods` names email only, in place of the empty board list. **The Compose file is run.** `backend/compose-smoke.sh`, from any
  directory: with a generated password, a project name of its own and a
  free loopback port, it runs `docker compose up --build --wait`, checks
  that `/healthz` answers 200 and `GET /api/v0/boards` answers
  `{"boards":[]}`, and in every case, failure included, ends with
  `docker compose down --volumes` for its project. It exits non-zero when
  any step fails, printing the services' logs.

- AC-23. **Tested where it is built.** Run by `cargo nextest run`:
  - the store, each test in a database of its own (`#[sqlx::test]` with the
    migrations): AC-2's constraints, AC-4, the revision rule and the
    two-writers case of AC-16, the screen limit, apply's transaction and
    AC-18 after an edit and after a delete;
  - the relay service, on loopback with a real WebSocket client and a store
    of the test's own behind the trait (no database): AC-8, AC-9 (the
    decode failures `malformed`, `trailing-bytes`, `shape` and
    `unknown-type` from the rejected fixtures of `schemas/product/fixtures/`;
    `limit` from a frame the test builds itself, the encoding of a hello
    whose `firmware_version` is the empty string, since no committed
    rejected fixture is a hello that breaks a limit and this spec adds
    none; the timeout with a shortened interval; a store failure; a text
    first frame closed with 1003 and a first binary frame of more than
    65536 bytes closed with 1009, the store untouched in both), AC-10 (the
    bytes received equal the committed `.cbor` fixture of the config push
    converted from the same accepted screen config; nothing for another
    panel), and AC-11 (a) to (e), the ordering of (e) on tokio's paused
    clock or with explicit hand-offs so no result depends on the machine's
    speed;
  - the server, against a database and a WebSocket client playing the
    board: every route of AC-14 to AC-18 with each of its error codes,
    AC-7, AC-15 (the accepted manifest fixtures as the catalogue; a
    duplicate and an invalid file stop the start), and the path of the
    milestone: a board says hello, a screen is created and applied, the
    board receives its config push, disconnects, reconnects and receives it
    again, and a screen applied while the board is away arrives on its next
    hello;
  - the binary: AC-5's listening line with port 0, each start failure's
    status 2, TLS with a certificate from the relay crate's `gen-cert` code
    (AC-6), the signalled stop, and `health` (AC-5): exit 0 against a plain
    listener with no TLS variable; with `PANELATOR_TLS_CERT` and
    `PANELATOR_TLS_KEY` set to a generated pair and no option, exit 0 against
    the TLS listener started from the same variables; exit 1 against that
    TLS listener when `health` is given another generated certificate, when
    it is given none and the URL is `http`, and when nothing listens.

- AC-24. **Documents.** `backend/README.md` lists the two crates, the new
  scripts, Docker and `sqlx-cli` among what a developer needs, how to add a
  migration and refresh `backend/.sqlx/`, and how to run the Compose file.
  `backend/crates/server/README.md` gives the options of AC-5, the routes
  with their bodies and error codes, the relay endpoint's rules (AC-8 to
  AC-11, with the close statuses) and AC-6's warning.
  `backend/crates/screens/README.md` describes the tables and the applied
  screen. `backend/crates/wire/README.md` and `schemas/README.md` name the
  API types.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add
(`agents/sensitive-paths.txt`):

- `backend/crates/relay/` — the relay service's modules and their tests
  (AC-8 to AC-11, AC-23), `Cargo.toml` (the dependency on `panelator-wire`
  and what the service needs), `README.md` (AC-12), and the stub's modules
  only as AC-12 allows. The module layout is the plan's.
- `.github/workflows/ci.yml` — AC-20.

New, not sensitive:

- `backend/crates/screens/` — `Cargo.toml`, `README.md`, `src/`,
  `migrations/`, `tests/` (AC-1 to AC-4, AC-23).
- `backend/crates/server/` — `Cargo.toml`, `README.md`, `src/` (the
  process, the API, the catalogue, the store behind the relay's trait),
  `tests/` (AC-5 to AC-7, AC-13 to AC-18, AC-23).
- `backend/.sqlx/` — the committed offline query data (AC-3).
- `backend/crates/wire/src/api.rs` — the API types (AC-13).
- `schemas/product/api-*.schema.json` and their fixtures under
  `schemas/product/fixtures/` — generated (AC-13).
- `backend/dev-db.sh`, `backend/compose-smoke.sh` (executable),
  `backend/Dockerfile`, `backend/compose.yaml`, `.dockerignore`.

Changed, not sensitive:

- `backend/Cargo.toml`, `backend/Cargo.lock` — `sqlx` (Postgres, the tokio
  runtime, rustls, migrations, JSON, UUID and time support; no other
  database driver enabled), a UUID crate, a JSON Schema validator with its
  network and file resolvers off, an HTTP client for the tests if one is
  needed, and `panelator-wire` as a workspace dependency. Each is the newest
  release that passes `cargo deny check`; `deny.toml` changes only by spec
  111 AC-4's rule (a permissive licence, on its own line, naming the crate).
- `backend/check.sh` (AC-19), `backend/README.md` (AC-24).
- `backend/crates/wire/` — `src/lib.rs`, `src/emit.rs`, `src/fixtures.rs`,
  `README.md` and the tests, for the API types (AC-13).
- `schemas/product/fixtures/index.json`, `schemas/README.md`.
- `tools/schema-types/src/generate.ts` and its test where they name the
  four schemas, and the generated `web/src/shared/api/wire.gen.ts` with
  `web/src/shared/api/index.ts`'s re-exports (AC-13).
- `deny.toml` only as above.

The relay's interface to the rest (names fixed, signatures as the
implementation needs):

- `panelator_relay::service::BoardStore`, the trait the server implements:
  `hello(name, &Hello) -> Result<Option<ScreenConfig>, StoreError>` records
  a hello and returns the applied config (AC-9, AC-10), and
  `applied(name) -> Result<Option<ScreenConfig>, StoreError>` reads it again
  for AC-11 (e).
- `panelator_relay::service::Relay`: `router()` gives the axum routes of
  AC-8; `is_connected(name)`; `notify_applied(name) -> bool` asks for a push
  of the board's applied screen and says whether a connection took it
  (AC-17); `shutdown()`.

The command line:

```
panelator-backend serve --database-url <url> [--listen <addr:port>]
    [--tls-cert <file> --tls-key <file>] [--manifests <dir>]
    [--allowed-origin <origin>]... [--max-boards <1..4096>]
    [--log-level <trace|debug|info|warn|error>]
panelator-backend health [--url <url>] [--tls-cert <file>]
```

Exit status: 0 after a signalled stop or a healthy `health`; 2 for a
configuration, file, catalogue, database or migration error before
listening; 1 for a failure while running or an unhealthy `health`.

## 5. Design notes *(agent's calls)*

- **One spec, not a split.** The store, the API and the relay meet in one
  path, apply, and none of them can be shown working without the others;
  the parts that could stand alone (the Compose file, the CI step) are
  small. The design's rule for a child larger than one chain is not needed.
- **A board is named by the URL it dials.** Milestone 2 has no board
  identity: spec 210's hello carries a firmware version and a geometry, and
  keys and claiming are milestone 3. Screens belong to a board and a push
  on reconnect needs the same board to be recognised, so something has to
  name it. The board already holds a full relay URL with a path (spec 182),
  so a name in the path costs the firmware nothing and changes no wire
  type; a field in the hello would change spec 210's types, schemas and
  fixtures for something milestone 3 replaces. The name is not a
  credential, and AC-6 says so.
- **The stub stays beside the relay.** The design's brief puts the relay
  proper "in place of the stub", and spec 111 expected the stub to be
  replaced in its crate. The relay is built in that crate and is from now
  on the backend's relay, but the binary `panelator-relay-stub` is what the
  HIL suite of specs 182 and 191 starts on every run to load the board with
  traffic at a set rate, which the real relay never does. Removing it would
  break a suite in another domain that this child may not change, so it
  stays as test equipment; spec 111 section 1 is marked.
- **A screen, and the board's applied copy.** Product spec 7.3 wants a
  draft that never replaces the working screen by accident. So saving and
  applying are two acts and two places: `screens.config` is what the editor
  saved, the board's `applied_config` is what the board runs, and only
  apply copies one to the other. A reconnecting board is sent the applied
  copy, never a draft. A revision on every write keeps two browser tabs
  from overwriting each other silently.
- **Every hello is answered with the applied screen.** The wire has no
  acknowledgement and no version of a config (spec 210 leaves both out), so
  the backend cannot know what a board holds; sending it again is cheap,
  and the board applying the same config twice is `firmware-screen-config`'s
  to make harmless.
- **The backend checks a config against the manifest.** Spec 210 left this
  check to this child. The manifests come from a directory because the
  first one (`first-builtin-widget`) is a file in `widgets/`, and the
  marketplace that will hold them in the store is far off; `GET
  /api/v0/widgets` gives the editor the same manifests the backend checks
  against. With no directory only an empty screen can be saved, which is
  the right answer for a backend that knows no widget.
- **The API's types live in the wire crate.** Product spec 6 makes Rust the
  source of every shared type, and the editor is the API's client; a second
  emitter or hand-written TypeScript would be a second source. The crate
  keeps its rule of no runtime dependency, since the types are plain data.
- **One listener, TLS optional.** A board needs TLS; a browser on the same
  machine and a proxy in front do not. One listener with optional rustls
  serves the rig (certificates from `gen-cert`), a self-hoster behind a
  proxy and the tests, and leaves the hosted instance's choice to the
  hosting child, as spec 111 foresaw.
- **A real Postgres for the tests, started by the script.** sqlx's offline
  data proves the queries compile, not that the constraints, the
  transaction of apply or the migrations work. `backend/check.sh` therefore
  starts its own database when none is given, the same way on a developer's
  machine, on the scheduler's host and on CI's runner (all have Docker), so
  CI needs no service container and the workflow changes by two steps.
- **The Compose file is started in CI.** A file shipped to self-hosters
  that no check ever starts would rot; one start and two requests are the
  smallest check that the image builds, the migrations run and the two
  services find each other.
- **The Origin rule.** An unauthenticated API on a user's own machine can
  be reached by any web page the user visits, and a WebSocket is not
  covered by CORS at all. Refusing foreign origins and non-JSON bodies
  closes the plain cross-site cases at no cost to boards, which send no
  `Origin`; accounts and sessions bring the real protection.

## 6. Verification

- `backend/check.sh` passes on a machine with Docker and no `DATABASE_URL`,
  and leaves no container behind; it also passes with `DATABASE_URL` set to
  an existing Postgres. Changing a query in `backend/crates/screens/src/`
  without refreshing `backend/.sqlx/` makes it fail at the prepare check.
- `SQLX_OFFLINE=true cargo build --locked -p panelator-backend` in
  `backend/` succeeds with no database reachable.
- `backend/compose-smoke.sh` passes and leaves no container or volume.
- `pnpm test` passes, including `tools/schema-types/test/schema-types.test.ts`
  with the API schemas and `web/checks.test.ts` with the regenerated types;
  running the regenerate command on the finished tree leaves `git status`
  clean.
- CI's `test` job is green on the implementation PR with the two new steps,
  and still uploads `relay-stub`.
- The implementation PR's description gives the routes and the relay
  endpoint's rules as built, for `firmware-screen-config` and
  `layout-editor` to read.

## 7. Open decisions

None.
