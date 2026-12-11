# panelator-backend

The backend of spec 217: one process, `panelator-backend serve`, that keeps boards and their
screens in Postgres (`panelator-screens`), serves the HTTP API the web app uses and the relay
endpoint a board dials (`panelator_relay::service`), and pushes a board its applied screen.

> **No authentication yet.** The backend authenticates neither boards nor API callers until the
> account and board identity children. Anyone who can reach its address can read and change every
> screen and connect as any board. It is not exposed to the internet before those children; when
> `--listen` is not a loopback address it logs a warning saying so at start.

## `serve`

Each option can also be given as the variable named; the command line wins. An empty variable
counts as unset.

| Option | Variable | Meaning, range and default |
|---|---|---|
| `--database-url <url>` | `DATABASE_URL` | the Postgres to use; required; never printed or logged |
| `--listen <addr:port>` | `PANELATOR_LISTEN` | default `127.0.0.1:8080`; port 0 takes a free port |
| `--tls-cert <file>`, `--tls-key <file>` | `PANELATOR_TLS_CERT`, `PANELATOR_TLS_KEY` | PEM; both or neither |
| `--manifests <dir>` | `PANELATOR_MANIFESTS` | the catalogue's directory; none by default |
| `--allowed-origin <origin>` | `PANELATOR_ALLOWED_ORIGINS` (comma-separated) | zero or more web origins |
| `--max-boards <n>` | `PANELATOR_MAX_BOARDS` | open board connections, 1 to 4096, default 64 |
| `--log-level <l>` | `PANELATOR_LOG_LEVEL` | trace, debug, info, warn, error; default info |

At start it connects to the database (waiting up to 30 seconds), runs the migrations, loads the
catalogue, binds, and prints one line on stdout:
`{"event":"listening","addr":"<ip:port>","tls":<bool>}`. Logs go to stderr. An invalid or missing
option, an unreadable certificate or key, an invalid catalogue, a database that does not answer in
time or a failing migration is named on stderr and exits 2 without listening. SIGTERM or SIGINT
stops accepting, closes every board's connection with 1001, lets requests in flight finish and
exits 0 within 5 seconds. A failure while running exits 1.

With both TLS options the one listener serves TLS 1.2 and 1.3 (ALPN `http/1.1`) for the API and the
relay alike; with neither, plain HTTP, for a loopback address or a TLS-terminating proxy in front.
A board connects only over TLS, so a board's network gives the backend a certificate or a proxy.

**The catalogue.** Every `manifest.json` in `--manifests` or in a directory directly under it must
parse as a widget manifest, pass its validation and carry a `config_schema` that compiles as JSON
Schema draft 2020-12 with no reference outside itself (nothing is fetched). A duplicate namespace,
name and version, or any failing file, stops the start with status 2 naming the file.

## `health`

```
panelator-backend health [--url <url>] [--tls-cert <file>]
```

Exits 0 when the URL answers 200 within 5 seconds, 1 otherwise. It reads `PANELATOR_LISTEN` and
`PANELATOR_TLS_CERT` as `serve` does. The default URL is `http://127.0.0.1:<port>/healthz`, or
`https://...` when a certificate is given, `<port>` being `PANELATOR_LISTEN`'s (8080 when unset).
Over https it trusts exactly that certificate as the listener's leaf, whatever names it holds. An
https URL without a certificate, or a file that is not a PEM certificate, exits 1 naming the cause.
It reads no key.

## The HTTP API

Every path is under `/api/v0/`; bodies are JSON (`Content-Type: application/json`, at most 1 MiB);
ids are lower-case hyphenated UUIDs; times are RFC 3339 in UTC. The body types are
`panelator_wire::api`'s, generated as TypeScript into `web/src/shared/api/wire.gen.ts`.

| Route | Body | Answer |
|---|---|---|
| `GET /api/v0/boards` | | 200 `BoardList` `{ "boards": [Board] }`, ordered by name |
| `GET /api/v0/boards/{board}` | | 200 `Board`: `id`, `name`, `firmware_version`, `panel`, `connected`, `last_hello_at`, `applied` (`null` or `{ screen_id, applied_at }`) |
| `GET /api/v0/boards/{board}/screens` | | 200 `ScreenList` of `ScreenSummary` (`id`, `name`, `revision`, `updated_at`, `applied`), ordered by name |
| `POST /api/v0/boards/{board}/screens` | `ScreenWrite` `{ name, config }` | 201 `Screen` at revision 1 |
| `GET /api/v0/boards/{board}/screens/{screen}` | | 200 `Screen`: `id`, `board_id`, `name`, `revision`, `config`, `created_at`, `updated_at` |
| `PUT /api/v0/boards/{board}/screens/{screen}` | `ScreenWrite` with `revision` | 200 `Screen` at the next revision |
| `DELETE /api/v0/boards/{board}/screens/{screen}` | | 204 |
| `POST /api/v0/boards/{board}/screens/{screen}/apply` | `ApplyRequest` `{ revision }` | 200 `ApplyResult` `{ applied_at, pushed }` |
| `GET /api/v0/boards/{board}/applied` | | 200 `AppliedScreen` `{ screen_id, applied_at, config }` |
| `GET /api/v0/widgets` | | 200 `WidgetList` `{ "widgets": [WidgetManifest] }` |
| `GET /healthz` | | 200 `{ "status": "ok" }` when the store answers, else 503 |

A write (POST, PUT) is checked before anything is stored and every problem is returned: the name
(1 to 64 characters, no control character; `/name`), the config's own rules (under `/config`), its
panel equals the board's (`/config/panel`), each placement's widget is in the catalogue
(`/config/placements/<i>/widget`), its size against the manifest, and its `config` against the
manifest's `config_schema` (`/config/placements/<i>/config...`). A saved screen is a draft: a write
never changes what the board runs and sends nothing. Apply checks the stored config again against
the board and the catalogue as they are then, copies it into the board's applied screen in one
transaction and, when the board is connected, pushes it (`pushed: true`); otherwise the board gets it
on its next hello. Deleting the applied screen keeps the board's applied config and clears its
`screen_id`. A board holds at most 32 screens. The API creates, renames and deletes no board.

Failures have the body `ApiError` `{ "error", "message" }`, with `problems` (`[{ pointer, message }]`)
for `invalid` and `revision` (the current one) for `stale`:

| Code | Status | When |
|---|---|---|
| `bad_request` | 400 | a body that is not the request type (unknown fields included), a path id that is not a UUID, a POST with `revision` or a PUT without |
| `forbidden_origin` | 403 | an `Origin` that is neither allowed nor the request's own |
| `not_found` | 404 | no such board, screen (also one of another board), applied screen or path |
| `method_not_allowed` | 405 | a method the path lacks |
| `stale` | 409 | the revision is not the screen's |
| `name_taken` | 409 | another screen of the board has the name |
| `too_many` | 409 | the board holds 32 screens |
| `payload_too_large` | 413 | a body over 1 MiB |
| `unsupported_media_type` | 415 | a body that is not `application/json` |
| `invalid` | 422 | the write's or the apply's check failed |
| `unavailable` | 503 | the store cannot be reached; nothing was changed |

**Browsers.** A request under `/api/` with an `Origin` that is neither one of `--allowed-origin` nor
its own (`Origin`'s host and port equal to `Host`) is answered 403 and changes nothing. A relay
upgrade with any `Origin` is refused the same way unless the origin is allowed; a board sends none.
An allowed origin's preflight and responses carry the CORS headers for it, never `*`.

## The relay endpoint

`GET /relay/{name}` over the same listener; the rules are in `backend/crates/relay/README.md`
("The relay service"). In short:

| Event | Close status |
|---|---|
| a name not matching `^[a-z0-9][a-z0-9-]{0,38}$` | HTTP 404 |
| no upgrade / `--max-boards` connections open | HTTP 4xx / 503 |
| no first frame within 10 s | 1008 |
| a first frame that is not a valid hello; after the hello, a second hello or a frame that fails to decode (an unknown type is ignored) | 1007 |
| the store fails on the hello | 1011 |
| a text frame | 1003 |
| a frame over 65536 bytes (never buffered beyond that) | 1009 |
| a newer connection under the same name completes its hello | 4001 |
| no frame for 30 s (pings every 10 s) | 1000 |
| the backend stops | 1001 |

After every hello the board is sent its applied screen as one `config_push`, when it has one laid
out for the hello's panel; after an apply, it is pushed again.

## Tests

`tests/api.rs` (the routes against a database and a WebSocket client playing the board) and
`tests/binary.rs` (the process: the listening line, start failures, TLS, the signalled stop and
`health`) need `DATABASE_URL`; `backend/check.sh` provides one.
