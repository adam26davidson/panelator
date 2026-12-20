# panelator-backend

The backend of spec 217: one process, `panelator-backend serve`, that keeps boards and their
screens in Postgres (`panelator-screens`), serves the HTTP API the web app uses and the relay
endpoint a board dials (`panelator_relay::service`), and pushes a board its applied screen.

> **Accounts own boards.** The API is behind a session (spec 231): a person signs in with an
> emailed link, Google or GitHub. A board is its key and is claimed into an account by a short code
> (spec 232), so an account reads and changes only its own boards. Anyone who can reach the address
> can create an account and claim any board whose code they can see, so it is not exposed to the
> internet carelessly; when `--listen` is not a loopback address it logs a warning saying so at
> start.

## `serve`

Each option can also be given as the variable named; the command line wins. An empty variable
counts as unset.

| Option | Variable | Meaning, range and default |
|---|---|---|
| `--database-url <url>` | `DATABASE_URL` | the Postgres to use; required; never printed or logged |
| `--listen <addr:port>` | `PANELATOR_LISTEN` | default `127.0.0.1:8080`; port 0 takes a free port |
| `--tls-cert <file>`, `--tls-key <file>` | `PANELATOR_TLS_CERT`, `PANELATOR_TLS_KEY` | PEM; both or neither |
| `--manifests <dir>` | `PANELATOR_MANIFESTS` | the catalogue's directory; none by default |
| `--allowed-origin <origin>` | `PANELATOR_ALLOWED_ORIGINS` (comma-separated) | zero or more web origins, each on the same site as the public URL (same scheme and registrable domain), because the session cookie is `SameSite=Lax` |
| `--max-boards <n>` | `PANELATOR_MAX_BOARDS` | open board connections, 1 to 4096, default 64 |
| `--log-level <l>` | `PANELATOR_LOG_LEVEL` | trace, debug, info, warn, error; default info |
| `--public-url <url>` | `PANELATOR_PUBLIC_URL` | the backend's origin as browsers reach it, `http` or `https`, no path; default `http://localhost:<port of --listen>` (with port 0, give it) |
| `--web-url <url>` | `PANELATOR_WEB_URL` | the web app's base URL, where links and redirects land; default the public URL |
| `--smtp-url <url>` | `PANELATOR_SMTP_URL` | `smtps://user:pass@host:port` (TLS from the start) or `smtp://user:pass@host:port` (STARTTLS required); unset: local mail mode, the login link is written to the log; never printed or logged |
| `--mail-from <address>` | `PANELATOR_MAIL_FROM` | the sender of the login mail; required with `--smtp-url` |
| `--google-client-id <id>`, `--google-client-secret <s>` | `PANELATOR_GOOGLE_CLIENT_ID`, `PANELATOR_GOOGLE_CLIENT_SECRET` | both or neither; Google login is on when both are set |
| `--github-client-id <id>`, `--github-client-secret <s>` | `PANELATOR_GITHUB_CLIENT_ID`, `PANELATOR_GITHUB_CLIENT_SECRET` | both or neither; GitHub login is on when both are set |
| `--asset-dir <dir>` | `PANELATOR_ASSET_DIR` | store uploads and frames as files under this directory |
| `--asset-s3-bucket <name>` | `PANELATOR_ASSET_S3_BUCKET` | store them in an S3 bucket instead |
| `--asset-s3-region <region>` | `PANELATOR_ASSET_S3_REGION` | required with the bucket |
| `--asset-s3-endpoint <url>` | `PANELATOR_ASSET_S3_ENDPOINT` | another S3 server; optional |

S3 credentials come from AWS's standard environment variables or the instance's role and are never
printed or logged. Both a directory and a bucket, a bucket without a region, a region or endpoint
without a bucket, and a directory that cannot be created or written exit 2 naming the option. With
neither, `serve` starts with one warning, and an upload, a frames request and the apply of a screen
that names an image answer `unavailable`.

At start it connects to the database (waiting up to 30 seconds), runs the migrations, loads the
catalogue, binds, and prints one line on stdout:
`{"event":"listening","addr":"<ip:port>","tls":<bool>}`. Logs go to stderr. An invalid or missing
option, an unreadable certificate or key, an invalid catalogue, a database that does not answer in
time or a failing migration is named on stderr and exits 2 without listening. SIGTERM or SIGINT
stops accepting, closes every board's connection with 1001, lets requests in flight finish and
exits 0 within 5 seconds. A failure while running exits 1. One of a pair of client options without the other, `--mail-from`
missing or not an address while `--smtp-url` is set, an SMTP URL of another scheme or without a host,
or a public or web URL that does not parse, has another scheme or (public URL) carries a path, query
or fragment, is named on stderr and exits 2 without listening; no secret is printed or logged. At
start the backend logs at info which login methods are on and, in local mail mode, one warning that
login links are written to the log. Every hour, and once at start, it deletes expired sessions,
login links made over an hour ago and expired OAuth attempts.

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
| `GET /api/v0/boards` | | 200 `BoardList` `{ "boards": [Board] }`: the account's boards, ordered by name |
| `POST /api/v0/boards/claim` | `ClaimRequest` `{ code, name }` | 201 `Board`; 422 `invalid` (pointers `/code`, `/name`), 404 `not_found` (no connected board shows the code), 409 `name_taken` (another board of the account has the name; the code stays valid), 429 `too_many_requests` (10 codes answered `not_found` in an hour; nothing is looked up) |
| `POST /api/v0/boards/{board}/factory-reset` | none | 200 `FactoryResetResult` `{ sent }` (`true` when handed to an open connection, `false` when the board gets it on its next connection); 404 |
| `GET /api/v0/boards/{board}` (and every route below it) | | 200 `Board`: `id`, `name`, `firmware_version`, `panel`, `connected`, `last_hello_at`, `applied` (`null` or `{ screen_id, applied_at }`) |
| `GET /api/v0/boards/{board}/reports` | | 200 `BoardReports` `{ errors: [{ placement, error, detail, reported_at }], logs: [{ placement, level, text, received_at }] }`: the errors by placement id, the lines oldest first; both empty when there are none, also for a board that is away; 404, 400 |
| `GET /api/v0/boards/{board}/live` | | 200 `text/event-stream` of `BoardLiveEvent` (below); 404, 400, 429 `too_many_requests` (16 streams are open on the board) |
| `GET /api/v0/boards/{board}/screens` | | 200 `ScreenList` of `ScreenSummary` (`id`, `name`, `revision`, `updated_at`, `applied`), ordered by name |
| `POST /api/v0/boards/{board}/screens` | `ScreenWrite` `{ name, config }` | 201 `Screen` at revision 1 |
| `GET /api/v0/boards/{board}/screens/{screen}` | | 200 `Screen`: `id`, `board_id`, `name`, `revision`, `config`, `created_at`, `updated_at` |
| `PUT /api/v0/boards/{board}/screens/{screen}` | `ScreenWrite` with `revision` | 200 `Screen` at the next revision |
| `DELETE /api/v0/boards/{board}/screens/{screen}` | | 204 |
| `POST /api/v0/boards/{board}/screens/{screen}/apply` | `ApplyRequest` `{ revision }` | 200 `ApplyResult` `{ applied_at, pushed }` |
| `GET /api/v0/boards/{board}/applied` | | 200 `AppliedScreen` `{ screen_id, applied_at, config }` |
| `GET /api/v0/boards/{board}/timezone` | | 200 `BoardTimezone` `{ "timezone": "<zone name>" }`, `UTC` until set; 404 `not_found` (no such board, or not the account's) |
| `PUT /api/v0/boards/{board}/timezone` | `BoardTimezone` | 200 `TimezoneResult` `{ timezone, sent }` (`sent` is `true` when `time` was handed to an open connection, `false` when the board gets it on its next connection); 400 `bad_request` (not a `BoardTimezone`), 404, 422 `invalid` (one problem at `/timezone`: not a zone of the tz database, names compared exactly), 503 `unavailable` |
| `GET /api/v0/timezones` | | 200 `TimezoneList` `{ "zones": [{ name, utc_offset_s }] }`: every zone name the PUT accepts, once, in byte order, with its offset from UTC in seconds (east positive) at the time of the request |
| `GET /api/v0/widgets` | | 200 `WidgetList` `{ "widgets": [WidgetManifest] }` |
| `GET /healthz` | | 200 `{ "status": "ok" }` when the store answers, else 503 |

Every route under `/api/v0/` except those under `/api/v0/auth/` needs a signed-in request: a
`panelator_session` cookie the backend accepts. Without one the answer is `unauthenticated` 401 and
nothing is read or changed (the origin rule, 415 and 413 come first). `/healthz` and the relay
endpoint need no session.

### Accounts and login (spec 231)

| Route | Body | Answer |
|---|---|---|
| `GET /api/v0/auth/methods` | | 200 `LoginMethods` `{ email: true, google, github }` |
| `POST /api/v0/auth/email` | `EmailLoginRequest` `{ email }` | 202 `{}`, the same whether or not an account has the address; mails (or, in local mail mode, logs) `<web URL>/login/email#token=<token>`, valid once for 15 minutes; 422 `invalid` (problem at `/email`), 429 `too_many_requests` (5 an hour per address, 500 in all), 503 `unavailable` when the mail cannot be handed over within 10 seconds |
| `POST /api/v0/auth/email/verify` | `EmailVerifyRequest` `{ token }` | 200 `Account` and the session cookie; 401 `invalid_token` for an unknown, used or expired token |
| `GET /api/v0/auth/{google\|github}/start` | | 302 to the provider, with the cookie `panelator_oauth`; 404 `not_found` when the provider is off |
| `GET /api/v0/auth/{google\|github}/callback` | | 302 to `<web URL>/` with the session cookie, or to `<web URL>/login?error=<code>`, `<code>` one of `state`, `denied`, `provider`, `no_verified_email` |
| `POST /api/v0/auth/logout` | | 204, clearing the cookie; also without a session |
| `GET /api/v0/account` | | 200 `Account`: `id`, `email`, `created_at`, `logins` (`email` and the providers it has an identity for) |
| `DELETE /api/v0/account` | | 204, clearing the cookie: the account, its sessions, identities and login links are deleted in one transaction |

The session cookie is `panelator_session` (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` 30 days,
`Secure` when the public URL is `https`); a session expires 30 days after it was last used, and a
request more than an hour after the last use sends the cookie again. Responses to an allowed origin
carry `Access-Control-Allow-Credentials: true`, which lets the cookie be sent only from an allowed
origin on the same site as the public URL (the same scheme and registrable domain, as the Vite dev
server on `http://localhost:5173` is to the API on `http://localhost:8080`). A browser withholds a
`SameSite=Lax` cookie from a cross-site `fetch` whatever the CORS headers say, so the web app and
the API must be served from one site, and a deployment never puts them on different registrable
domains. The flows are described in `backend/crates/auth/README.md`.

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
| `unavailable` | 503 | the store cannot be reached; nothing was changed; or the login mail could not be sent |
| `unauthenticated` | 401 | the request carries no accepted session |
| `library_full` | 409 | the board holds 32 uploads, or their files would pass 67108864 bytes |
| `in_use` | 409 | the applied screen names the image |
| `busy` | 503 | other images were being decoded for 30 seconds; nothing was changed |
| `invalid_token` | 401 | the login link's token is unknown, used or expired |
| `too_many_requests` | 429 | too many login links were asked for, too many claim codes were not found, or 16 live streams are open on the board |

**Browsers.** A request under `/api/` with an `Origin` that is neither one of `--allowed-origin` nor
its own (`Origin`'s host and port equal to `Host`) is answered 403 and changes nothing. A relay
upgrade with any `Origin` is refused the same way unless the origin is allowed; a board sends none.
An allowed origin's preflight and responses carry the CORS headers for it, never `*`.

## Images (spec 349)

| Route | Body | Answer |
|---|---|---|
| `POST /api/v0/boards/{board}/assets?name=<name>` | the file, `image/png`, `image/jpeg` or `image/gif` | 201 `Asset`; 422 `invalid` (the name at `/name`, 1 to 64 characters; or the file), 413, 415, 409 `library_full`, 503 `unavailable` or `busy` |
| `GET /api/v0/boards/{board}/assets` | | 200 `AssetList` `{ assets, budget }` |
| `DELETE /api/v0/boards/{board}/assets/{asset}` | | 204; 409 `in_use` when the applied screen names it |
| `GET /api/v0/boards/{board}/assets/{asset}/frames?width=&height=&fit=&still=` | | 200 the RGB frames as `application/octet-stream`; 422 `invalid` for a size outside 1 to 4096 or over 3000000 bytes, 503 |

An upload is the one body that is not JSON and may be larger than 1 MiB; the origin rule, the session
and the board's owner are checked before any of it is read.

**The image property.** A property at the top level of a manifest's `config_schema` with
`"x-picker": "image-asset"` holds `{ "asset": "<id>", "fit": "contain" | "cover" | "stretch" }` or
`null`. A write checks its form only. An apply also checks that the board has the asset and that the
frames at the placement's size fit, makes the missing ones, and sends the board the config with each
reference replaced by its frames (`ImageFrames`); `GET .../applied` returns the config as written.

**Limits.** An upload: 10485760 bytes, 8192 pixels a side, 25000000 pixels, 512 gif frames,
500000000 pixels over a gif's frames. A board: 32 uploads of 67108864 bytes together. Frames: 3000000
bytes an asset, and 3500000 bytes and 32 distinct frames for the applied screen. At most two
decodes or transcodes run at once, one an account; a request waiting 30 seconds answers `busy`.

## A board's reports (spec 348)

A board's widget log lines and widget errors are held in memory only (the relay crate's README says
what is kept and for how long): nothing of them is in the database, and a restart begins with none.
`GET .../reports` reads them. `GET .../live` follows them (ADR 0034): the response has
`Content-Type: text/event-stream` and `Cache-Control: no-store`, begins with `retry: 1000`, and each
event is unnamed, has no id and carries one JSON `BoardLiveEvent` as its data, tagged by `type`:

| `type` | Field | When |
|---|---|---|
| `reports` | `reports`, a `BoardReports` | first on every stream, and in place of what a slow client missed |
| `widget_logs` | `lines`, the lines just added | after lines are accepted |
| `widget_errors` | `errors`, all the board's errors now | after an error is added or replaced, or errors are removed |

No change is missing or given twice between the state and the events after it. A line that expires
is not announced. A comment is sent after every 15 seconds without an event.

**A stream's bounds.** It ends, its response completing, 5 minutes after it opened (the next request
checks the session and the owner again), at once when the board is released, and at once when the
backend stops. At most 16 are open on a board. At most 64 events wait for a slow client; one more
drops them, and the next event is `reports`; a slow client delays neither the board nor another
stream. A proxy in front of the backend must not buffer `text/event-stream`.

## The relay endpoint

`GET /relay` over the same listener (a board names nothing; every path under `/relay/` is 404); the
rules are in `backend/crates/relay/README.md` ("The relay service"). The sequence: the board sends
`hello`, the backend sends `challenge`, the board answers `auth`, then the backend sends `claim_code`
(an unclaimed board) or `claimed` and, when it has an applied screen, `config_push`.

| Event | Close status |
|---|---|
| no upgrade / `--max-boards` connections open | HTTP 4xx / 503 |
| no first frame within 10 s | 1008 |
| a first frame that is not a valid hello; a frame that fails to decode, before or after `auth`; a second hello or `auth` | 1007 |
| no `auth` within 10 s of the challenge, or another message (an unknown type too) in its place | 1008 |
| a key that is not a point on the curve, or a signature that does not verify | 4003 |
| the store fails | 1011 |
| the key was released (`factory_reset` is sent first), or an account's factory reset | 1000 |
| a text frame | 1003 |
| a frame over 65536 bytes (never buffered beyond that) | 1009 |
| a newer connection of the same key passes `auth` | 4001 |
| no frame for 30 s (pings every 10 s) | 1000 |
| the backend stops | 1001 |

After every connection's `auth` an applied screen is sent as one `config_push`, when it has one
laid out for the hello's panel; after an apply, it is pushed again.

## Delete-account and retention (spec 232 AC-12, AC-13)

`DELETE /api/v0/account` releases every board of the account in its transaction: the keys go into
`released_keys`, the boards and their screens are deleted. After the commit each connected board is
sent `factory_reset` and closed, and then the files of its images are deleted. A request waits at
most 5 seconds for files to be deleted; the hourly sweep deletes the rest. The hourly sweep also deletes unclaimed boards not connected
whose last hello is over 30 days old, and released keys whose reset was sent over 30 days ago.

## Tests

`tests/api.rs` (the routes against a database and a WebSocket client playing the board),
`tests/accounts.rs` (the session, the account routes and the milestone path), `tests/boards.rs`
(claiming, ownership, factory reset and delete-account), `tests/assets.rs` (images) and
`tests/binary.rs` (the process: the listening line, start failures, TLS, the signalled stop and
`health`) need `DATABASE_URL`; `backend/check.sh` provides one.
