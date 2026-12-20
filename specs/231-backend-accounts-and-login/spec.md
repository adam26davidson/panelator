# 231. Backend: accounts with email magic link, Google and GitHub login

Status: written 2026-12-12 for issue #442, the planned child
`backend-accounts-and-login` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-1 (a third
crate gives the server its login routes; AC-1 here), AC-4 (every signed-in
account sees every board; AC-12 here), AC-5 (the options of `serve`; AC-4
here), AC-6 (API callers are authenticated; AC-12 here), AC-13 (two error
codes and the account types; AC-16 here) and AC-22 (what the Compose smoke
asks; AC-17 here). Spec 217 is built.
Class: product. Domain: backend (sensitive paths: everything under
`backend/crates/auth/`, matched by `backend/**/auth/**`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Rust types are the source of the wire format";
"Credentials, the board and outside parties are asked for by the child that
first needs them"; "Checks arrive with the layer") and its planned child
`backend-accounts-and-login`;
[product spec](../../docs/product-spec.md) sections 5 (axum, sqlx on
Postgres, tower; crates by domain; accounts among the backend's
responsibilities), 5.1 (login: email magic link, Google OAuth, GitHub OAuth;
integrations are a separate subsystem; an account owns boards), 5.4 (the
same Docker Compose for self-hosters; SES for email; nothing else
AWS-specific), 5.6 (minimal retention; delete-account wipes everything), 6
(type sharing) and 12 (milestone 3); [design-tree](../../docs/design-tree.md)
R4.Q9 (the backend is Rust), R5.Q2 (axum, tokio, tower, crates by domain)
and R5.Q3 (Rust is the source of truth, schemas checked by CI);
[spec 217](../217-backend-screen-store-and-relay/spec.md) (the store, the
API, its conventions and origin rule, the process and the Compose file);
[spec 210](../210-screen-config-and-type-sharing/spec.md) (the wire crate's
rules and the schema emitter).

## 1. Goal

Today anyone who can reach the backend can read and change every screen.
After this spec a person signs in, and the API answers only a signed-in
caller:

- **Three ways in.** A person signs in with a link mailed to their address,
  with Google or with GitHub. Each ends in the same account, found by the
  provider's own id for the person or by a verified address.
- **Sessions.** Signing in sets a session cookie; every route of spec 217's
  API asks for one. Signing out ends it.
- **Delete-account.** One request removes the account and everything it
  owns, and every later child that gives an account something to own is held
  to the same rule by a test.
- **A local mode.** With no mail server and no OAuth client configured, the
  backend still lets a person in: the sign-in link is written to its log,
  where the operator reads it. The tests and a self-hoster's first run need
  no credential.

Boards still belong to no account: every signed-in account sees every board,
as the one local user of spec 217 did, until `board-identity-and-claiming`
binds boards to accounts.

## 2. Out of scope

- **Boards in accounts**: a board's key, claiming, ownership, a board shown
  only to its owner, and delete-account removing the account's claims and
  what its boards hold are `board-identity-and-claiming`. The relay endpoint
  stays as spec 217 built it, unauthenticated.
- **Connected integrations** (Google Calendar, per-integration consent,
  stored provider tokens, refresh and revoke): `rest-of-v0`
  (`backend-integrations-and-google-calendar`). Login keeps no provider
  token after the callback (AC-10).
- **The screens** (the login page, the page a mailed link opens, the
  account page, delete-account's confirmation): `web-login-and-boards`.
  Nothing under `web/` changes except the generated
  `web/src/shared/api/wire.gen.ts` and the type re-exports of
  `web/src/shared/api/index.ts` (AC-16).
- **The real credentials.** The OAuth clients registered at Google and
  GitHub and the mail sender's credentials are configured by the operator
  (AC-4). Those of the hosted instance are asked for by
  `hosted-instance-deploy`, the first child that runs an instance anyone
  signs in to (section 5). No pipeline run of this child holds one.
- **Passkeys** (product spec 5.1, "welcome later"), changing an account's
  address, merging two accounts, an administrator role, closing sign-up.
- The hosted instance, its domain, its mail identity and the privacy page:
  `rest-of-v0`.
- Any change to `AGENTS.md`, the root `package.json`,
  `pnpm-workspace.yaml`, a Vitest config, `.github/`, the sensitive-path
  list or the security review.

## 3. Acceptance criteria

Terms. *The backend*, *the store*, *a problem* and the error body are spec
217's. *The auth crate* is `backend/crates/auth/`. *A secret token* is 32
bytes from the operating system's random source, written base64url without
padding; the store keeps only its SHA-256 digest, never the token. *The
public URL* is `--public-url` and *the web URL* is `--web-url` (AC-4). *A
signed-in request* carries a session cookie that AC-11 accepts.

**The crates and the store**

- AC-1. **One more crate, and the store keeps every statement.** Given the
  backend workspace, then it has one new member, `backend/crates/auth/`
  (`panelator-auth`), a library holding the login flows (AC-5 to AC-10), the
  session cookie and the check that a request is signed in (AC-11), the
  mailers (AC-5, AC-6) and the axum routes under `/api/v0/auth/`. Like the
  relay, it depends on no sqlx and reaches the store through a trait the
  server crate implements (`AccountStore`, section 4). Every SQL statement
  and migration stays in `backend/crates/screens/` (spec 217 AC-1), in a
  module of its own for accounts, through sqlx's checked macros, with
  `backend/.sqlx/` refreshed. The server crate builds the auth crate's
  routes into its router and puts the rest of the API behind the session
  check (AC-12). The auth crate inherits the workspace's package fields,
  lints and dependency versions.

- AC-2. **The tables.** Given the store's migrations have run, then a new
  migration file (the earlier one unedited) has added:
  - `accounts`: an id (UUID), `email` (unique, the form of AC-3),
    `created_at`, `last_login_at`.
  - `login_identities`: `account_id` (deleting the account deletes its
    rows), `provider` (`google` or `github`, a `CHECK`), `subject` (the
    provider's id for the person, 1 to 255 characters), `created_at`;
    unique on (`provider`, `subject`).
  - `sessions`: an id (UUID), `account_id` (cascading), `token_hash`
    (unique, 32 bytes), `created_at`, `last_seen_at`, `expires_at`.
  - `login_links`: an id (UUID), `email`, `token_hash` (unique),
    `created_at`, `expires_at`, `used_at` (null until used).
  - `oauth_attempts`: an id (UUID), `provider`, `state_hash` (unique),
    `pkce_verifier`, `created_at`, `expires_at`.

  No table holds a provider's access or refresh token, a password, or a
  token in clear.

- AC-3. **An address.** An address is accepted when, after trimming
  surrounding white space and lower-casing it in full, it is at most 254
  bytes, holds exactly one `@` with at least one character on each side and
  a `.` in the part after it, and has no white space or control character.
  That lower-cased form is the one stored, compared and mailed to. Anything
  else is `invalid` with a problem at `/email`.

**The process**

- AC-4. **The options of `serve`.** `panelator-backend serve` gains these
  options, each also read from its variable, the command line winning, an
  empty variable counting as unset (as Compose passes it):

  | Option | Variable | Meaning, range and default |
  |---|---|---|
  | `--public-url <url>` | `PANELATOR_PUBLIC_URL` | the backend's origin as browsers reach it, `http` or `https`, no path; default `http://localhost:<port of --listen>` |
  | `--web-url <url>` | `PANELATOR_WEB_URL` | the web app's base URL, where links and redirects land; default the public URL |
  | `--smtp-url <url>` | `PANELATOR_SMTP_URL` | `smtps://user:pass@host:port` (TLS from the start) or `smtp://user:pass@host:port` (STARTTLS required); unset: local mail mode (AC-6); never printed or logged |
  | `--mail-from <address>` | `PANELATOR_MAIL_FROM` | the sender of the login mail; required with `--smtp-url` |
  | `--google-client-id <id>`, `--google-client-secret <s>` | `PANELATOR_GOOGLE_CLIENT_ID`, `PANELATOR_GOOGLE_CLIENT_SECRET` | both or neither; Google login is on when both are set |
  | `--github-client-id <id>`, `--github-client-secret <s>` | `PANELATOR_GITHUB_CLIENT_ID`, `PANELATOR_GITHUB_CLIENT_SECRET` | both or neither; GitHub login is on when both are set |

  Given one of a pair without the other, `--mail-from` missing or not an
  address of AC-3 while `--smtp-url` is set, an SMTP URL of another scheme
  or without a host, or a public or web URL that does not parse, has another
  scheme, or (public URL) carries a path, query or fragment, then `serve`
  names the cause on stderr and exits with status 2 without listening, as
  spec 217 AC-5 does for its options. No secret (the SMTP URL's password,
  either client secret) is printed or logged, in a failure message
  included. At start the backend logs at info which login methods are on,
  and, in local mail mode, one warning that login links are written to the
  log (AC-6). The provider endpoints (AC-8 to AC-10) are fixed in the
  binary; the library takes them as a value so the tests can point them at a
  stand-in provider, and no option changes them.

**Email**

- AC-5. **Asking for a link.** Given `POST /api/v0/auth/email` with
  `{ "email" }` (`EmailLoginRequest`), when the address passes AC-3, then
  the backend stores a login link for it (a secret token, expiring 15
  minutes after it was made) and sends one mail to the address, from
  `--mail-from`, subject `Sign in to panelator`, whose plain-text body holds
  the link `<web URL>/login/email#token=<token>` and says it works once
  within 15 minutes and can be ignored if the reader did not ask for it. The
  answer is 202 with an empty JSON object, the same whether or not an
  account has the address, and is sent once the mail was handed to the
  mail server (or written, AC-6). Given the mail server refuses or cannot be
  reached within 10 seconds, then `unavailable` 503 and the link is
  deleted. Given 5 links were made for the address in the last hour, or 500
  by the backend in the last hour, then `too_many_requests` 429 and nothing
  is stored or sent. The token travels in the fragment so it reaches no
  server's log and no `Referer`.

- AC-6. **Local mail mode.** Given no `--smtp-url`, when a link is asked for
  as in AC-5, then instead of a mail the backend writes one line to stderr
  through `tracing` at warn level: `login link for <address>: <link>`, and
  answers as AC-5 does. This is the only log line that holds an address or
  a token. `GET /api/v0/auth/methods` says `email: true` in this mode too: a
  self-hoster's first sign-in reads the link from the backend's log
  (`docker compose logs backend`).

- AC-7. **Using a link.** Given `POST /api/v0/auth/email/verify` with
  `{ "token" }` (`EmailVerifyRequest`), when the token's digest names a link
  that is unused and unexpired, then in one transaction the link is marked
  used, the account with the link's address is found or created (sign-up is
  signing in for the first time), its `last_login_at` is set and a session
  is created (AC-11); the answer is 200 with the `Account` (AC-13) and the
  session cookie. Given a token that names no link, a used link or an
  expired one, then `invalid_token` 401 and nothing changes; the answer does
  not say which. Of two requests with the same token, exactly one signs in.

**Google and GitHub**

- AC-8. **Starting.** Given `GET /api/v0/auth/{provider}/start`, where
  `{provider}` is `google` or `github`, when that provider is on, then the
  backend stores an attempt (a secret token as its `state`, a PKCE verifier,
  expiring 10 minutes after it was made), sets the cookie
  `panelator_oauth=<state>` (`HttpOnly`, `SameSite=Lax`,
  `Path=/api/v0/auth/`, `Max-Age=600`, `Secure` when the public URL is
  `https`) and answers 302 to the provider's authorization URL with
  `response_type=code`, the client id, `redirect_uri=<public URL>/api/v0/auth/{provider}/callback`,
  the `state`, the PKCE `S256` challenge and the scopes: `openid email` for
  Google, `read:user user:email` for GitHub. Given a provider that is off or
  another name, then `not_found` 404.

- AC-9. **The callback.** Given `GET /api/v0/auth/{provider}/callback`, then
  the backend signs the person in only when the query's `state` equals the
  `panelator_oauth` cookie, names an unexpired attempt for the same
  provider, and that attempt is deleted by this request (it is used once
  whatever follows); then it exchanges the `code` at the provider's token
  endpoint with the client secret, the redirect URI and the PKCE verifier,
  and reads the person (AC-10). On success it sets the session cookie,
  clears `panelator_oauth` and answers 302 to `<web URL>/`. Every failure
  clears `panelator_oauth`, creates no account and no session, and answers
  302 to `<web URL>/login?error=<code>` with one of: `state` (no cookie, a
  mismatch, an unknown or expired attempt), `denied` (the provider returned
  `error`, the person declined), `provider` (the exchange or the read failed
  or took over 10 seconds), `no_verified_email` (AC-10). A failure is logged
  at info with its code and the provider, never with the code, the state or
  a token.

- AC-10. **Which account.** From Google the backend reads the userinfo
  endpoint with the access token: `sub` is the subject, and `email` counts
  only when `email_verified` is true. From GitHub it reads `GET /user`
  (`id`, as a decimal string, is the subject) and `GET /user/emails`, where
  the address counted is the one marked `primary` and `verified`. Then:
  given a `login_identities` row for (provider, subject), its account is the
  one signed in; otherwise, given a verified address that passes AC-3, the
  account with that address is signed in, or created, and the identity is
  added to it; otherwise the callback fails with `no_verified_email`. The
  access token is used for these reads only and is neither stored nor
  logged. An identity already on an account never moves to another one.

**Sessions and the API**

- AC-11. **The session.** A session is a secret token in the cookie
  `panelator_session` (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when
  the public URL is `https`, `Max-Age` of 30 days). A request's session is
  accepted when the token's digest names a session whose `expires_at` has
  not passed. A session expires 30 days after it was last used: a request
  that uses it more than one hour after its `last_seen_at` moves
  `last_seen_at` and `expires_at` on and sends the cookie again. Responses
  to an allowed origin (spec 217 AC-7) also carry
  `Access-Control-Allow-Credentials: true`, so a web app served from
  another origin of `--allowed-origin` on the same site as the public URL
  (the same scheme and registrable domain, as the Vite dev server on
  `http://localhost:5173` is to the API on `http://localhost:8080`) can
  send the cookie. A browser withholds a `SameSite=Lax` cookie from a
  cross-site `fetch` whatever these headers say, so the web app and the
  API are served from one site (section 5);
  `backend/crates/server/README.md` says so beside `--allowed-origin` and
  the session cookie.

- AC-12. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-8: on the upload route the session and the board's owner are checked after the origin rule and before the body is read, so a request without a session is answered 401, not 413. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-9: a signed-in account reads and changes only the boards it owns, and the warning says anyone who reaches the address can create an account and claim a board whose code they can see. **The API behind a session.** Given a request to any path under
  `/api/v0/` other than those under `/api/v0/auth/`, when it is not a
  signed-in request, then it is answered `unauthenticated` 401 and nothing
  is read or changed; the origin rule, 415 and 413 of spec 217 AC-7 come
  first, as now. A signed-in request is answered as spec 217 says: every
  signed-in account reads and changes every board and screen, the one local
  user of spec 217 AC-4 now being every account, until
  `board-identity-and-claiming`. `/healthz` and the relay endpoint need no
  session. Spec 217 AC-6's start warning for a listen address that is not
  loopback now says that every account can read and change every screen and
  anyone who can reach the address can create an account and connect as any
  board; `backend/crates/server/README.md` says the same.

- AC-13. **The account's routes.**
  - `GET /api/v0/auth/methods` (no session needed) returns `LoginMethods`:
    `{ "email": true, "google": <on>, "github": <on> }`.
  - `GET /api/v0/account` returns the signed-in `Account`: `id`, `email`,
    `created_at`, and `logins`, the list of `email` and the providers it has
    an identity for, in that order.
  - `POST /api/v0/auth/logout` (no body) deletes the request's session,
    clears the cookie and answers 204; without a session it answers 204 too.
  - Every route under `/api/v0/auth/` and `/api/v0/account` is subject to
    spec 217 AC-7 like the rest of the API; `start` and `callback` are
    reached by top-level `GET` navigations, which carry no `Origin` header.

- AC-14. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-12: the same transaction also releases every board of the account. **Delete-account.** Given a signed-in `DELETE /api/v0/account`,
  then in one transaction the backend deletes the account, and with it its
  sessions and identities (by the cascade of AC-2) and every login link for
  its address, and answers 204 clearing the session cookie. The address can
  sign up again as a new account. Every other session of the account is
  `unauthenticated` from then on. A store test reads the database's catalogue
  and fails when any column named `account_id`, or ending in
  `_account_id`, in any table, lacks a foreign key to `accounts` with
  `ON DELETE CASCADE`: a later child that gives an account something to own
  is held to delete-account by it, or adds its own deletion to the same
  transaction and a test of it.

- AC-15. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-7: the sweep also deletes the stored files due for deletion. **Minimal retention.** Every hour, and once at start, the backend
  deletes sessions past `expires_at`, login links made over one hour ago and
  attempts past `expires_at`. Nothing else about a sign-in is kept: no log
  line holds an address (except AC-6's), a token, a state, a code or a
  secret, and no table holds a provider's token.

**Types, shipping and checks**

- AC-16. **The shared types.** `panelator_wire::api` gains
  `EmailLoginRequest`, `EmailVerifyRequest`, `LoginMethods` and `Account`,
  by the rules of spec 210 AC-1, emitted as
  `api-email-login-request.schema.json`,
  `api-email-verify-request.schema.json`, `api-login-methods.schema.json`
  and `api-account.schema.json` with at least one accepted fixture each,
  listed in the index; `web/src/shared/api/wire.gen.ts` is regenerated and
  `web/src/shared/api/index.ts` re-exports the four as type exports, as spec
  217 AC-13 asks for every API type. The error codes of spec 217 AC-13 gain
  `unauthenticated` 401, `invalid_token` 401 and `too_many_requests` 429.
  `POST /api/v0/auth/email` answers 202 with `{}`, which needs no type of
  its own.

- AC-17. **Compose.** `backend/compose.yaml` passes the variables of AC-4
  through from the environment, each defaulting to empty, so the file starts
  in local mail mode with no login provider; its header comment lists them.
  `backend/compose-smoke.sh` checks, beside `/healthz`, that
  `GET /api/v0/boards` answers 401 `unauthenticated` and
  `GET /api/v0/auth/methods` answers
  `{"email":true,"google":false,"github":false}`, in place of spec 217
  AC-22's empty board list.

- AC-18. **Tested where it is built.** Run by `cargo nextest run` in
  `backend/check.sh`, with no credential and no network beyond loopback:
  - the store, against a database: AC-2's constraints, the cascade and the
    catalogue test of AC-14, the single use of a link and of an attempt
    under two concurrent requests, AC-15's deletions;
  - the auth crate, with a store of the test's own behind the trait and a
    mailer of the test's own: AC-3's accepted and refused addresses, AC-5's
    limits and its mail's link, AC-6's line, AC-7's three refused tokens,
    and AC-8 to AC-10 against a stand-in provider (an axum server on
    loopback playing Google's and GitHub's authorization, token, userinfo,
    user and emails endpoints): the redirect's parameters and the PKCE
    check, each failure code of AC-9, a person found by identity, linked by
    a verified address, created, and refused for an unverified one;
  - the server, against a database: every route of spec 217 AC-14 to AC-18
    answering 401 without a session and as before with one; AC-11's cookie
    attributes, sliding expiry (on a clock the test controls) and
    `Allow-Credentials`; AC-13; AC-14 ending another session of the account;
    and the path of the milestone: a link asked for, used, the account
    listing boards, signing out, and the cookie refused after;
  - the binary: each start failure of AC-4 exits 2 without the secret in its
    output, and with no login option it starts and logs AC-6's warning;
  - an SMTP mailer test against a stand-in SMTP server on loopback that
    offers STARTTLS with a certificate of the relay crate's `gen-cert` code,
    the mailer built to trust that certificate in the test (the binary
    trusts the system's roots only), which receives the mail of AC-5; and
    a server that offers no STARTTLS on `smtp://` makes the mailer fail
    without sending.

- AC-19. **Documents.** `backend/crates/auth/README.md` describes the flows,
  the cookies, the tokens' lifetimes, local mail mode and how to register a
  Google and a GitHub OAuth client for an instance (the callback URLs of
  AC-8, the scopes). `backend/crates/server/README.md` gains the options of
  AC-4, the routes of AC-5 to AC-14 with their bodies and error codes, and
  AC-12's warning. `backend/crates/screens/README.md` describes the new
  tables and AC-14's rule for later tables. `backend/README.md` lists the
  new crate, and the wire crate's README and `schemas/README.md` name the
  new types.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add
(`agents/sensitive-paths.txt`):

- `backend/crates/auth/` — the whole new crate: `Cargo.toml`, `README.md`,
  `src/` (the flows, the session check, the mailers, the routes), `tests/`
  with the stand-in provider and SMTP server (AC-1, AC-3 to AC-11, AC-18).
  The module layout is the plan's.

New, not sensitive:

- `backend/crates/screens/migrations/<timestamp>_accounts.sql` (AC-2) and
  the store's accounts module under `backend/crates/screens/src/`.
- `schemas/product/api-email-login-request.schema.json`,
  `api-email-verify-request.schema.json`, `api-login-methods.schema.json`,
  `api-account.schema.json` and their fixtures under
  `schemas/product/fixtures/` — generated (AC-16).

Changed, not sensitive:

- `backend/crates/screens/` — `src/`, `tests/`, `README.md` (AC-2, AC-14,
  AC-15, AC-18).
- `backend/crates/server/` — `Cargo.toml`, `src/` (the options, the store
  behind `AccountStore`, the session check over the API, the sweep),
  `tests/`, `README.md` (AC-4, AC-11 to AC-15, AC-18).
- `backend/.sqlx/` — refreshed (AC-1).
- `backend/crates/wire/` — `src/api.rs`, `src/emit.rs`, `src/fixtures.rs`,
  `README.md`, tests (AC-16).
- `schemas/product/fixtures/index.json`, `schemas/README.md`,
  `tools/schema-types/src/generate.ts` and its test where they name the API
  schemas, `web/src/shared/api/wire.gen.ts`, `web/src/shared/api/index.ts`
  (AC-16).
- `backend/compose.yaml`, `backend/compose-smoke.sh` (AC-17),
  `backend/README.md` (AC-19).
- `backend/Cargo.toml`, `backend/Cargo.lock` — an SMTP client with rustls
  and tokio (no OpenSSL), an HTTP client with rustls for the token and
  userinfo calls (hyper's client, already a dependency, or another), a
  SHA-256 and a base64 crate, a cookie crate if one is used; each the newest
  release that passes `cargo deny check`. `deny.toml` changes only by spec
  111 AC-4's rule.

The auth crate's interface (names fixed, signatures as the implementation
needs):

- `panelator_auth::AccountStore`, the trait the server implements: create
  and consume a login link, create and take an attempt, find or create an
  account by identity or address, create, touch, find and delete a
  session, read an account and delete one, each in the transactions AC-7,
  AC-9 and AC-14 ask.
- `panelator_auth::Mailer`: `send_login_link(address, link)`;
  `SmtpMailer` and `LogMailer` implement it.
- `panelator_auth::Providers`: the endpoints of Google and GitHub, with
  `Providers::real()` the only value the binary uses.
- `panelator_auth::Auth`: `router()` gives the routes under `/api/v0/auth/`
  and `/api/v0/account`; `require_session` is the layer AC-12 puts over the
  rest of the API and yields the signed-in account id to a handler.

The routes, beside spec 217's:

```
GET    /api/v0/auth/methods                      -> 200 LoginMethods
POST   /api/v0/auth/email          EmailLoginRequest  -> 202 {} | 422 | 429 | 503
POST   /api/v0/auth/email/verify   EmailVerifyRequest -> 200 Account + cookie | 401 invalid_token
GET    /api/v0/auth/{google|github}/start        -> 302 provider | 404
GET    /api/v0/auth/{google|github}/callback     -> 302 <web URL>/ | <web URL>/login?error=<code>
POST   /api/v0/auth/logout                       -> 204
GET    /api/v0/account                           -> 200 Account | 401
DELETE /api/v0/account                           -> 204 | 401
```

## 5. Design notes *(agent's calls)*

- **The credentials are asked for by the instance that uses them.** The
  issue's brief asks this child to request the mail and OAuth credentials as
  capability questions. Section 4 of the design gives the rule behind it:
  a credential is asked for by the child that first needs it. This child
  needs none: its tests use local mail mode and a stand-in provider, the
  milestone's rig test (`hil-provision-claim-push`) signs a test account in
  through local mail mode on the laptop, an agent cannot complete a Google
  or GitHub sign-in as a person, and an OAuth client is registered for
  callback URLs on the instance's domain, which `hosted-instance-deploy`
  creates. Clients registered now for `localhost` would be replaced then,
  and the pipeline would hold secrets it never uses. So this spec PR adds
  the two OAuth clients and the mail sender's SMTP credentials to the
  capability questions that `hosted-instance-deploy`'s brief already lists
  (beside the SES sending identity), and this spec makes the backend take
  each as configuration with a mode that needs none.
- **SMTP, not an SES API.** Product spec 5.4 puts SES behind the hosted
  instance's mail and wants nothing else AWS-specific; SES accepts SMTP, and
  so does any provider a self-hoster has. One SMTP client serves both.
- **The link lands on the web app, and the token in the fragment.** A link
  the backend consumed on `GET` would be spent by mail scanners that open
  links before the person does. Landing on a page of the web app that posts
  the token keeps the use an explicit `POST`, and the fragment keeps the
  token out of server logs and `Referer` headers. The page is
  `web-login-and-boards`'s; until it exists a tester posts the token
  directly.
- **One account per address.** A person who signs in with a link and later
  with Google expects the same boards. Both providers say whether they have
  verified an address, and only a verified one links an identity to an
  account, so a provider account cannot take over an address its holder has
  not proved. An identity found by its subject wins over the address, so a
  changed address at the provider keeps the account.
- **Cookies, not bearer tokens.** The web app is the only client of the
  API. An `HttpOnly` cookie keeps the session out of the page's script;
  `SameSite=Lax`, spec 217's origin rule and its JSON-only bodies together
  refuse the cross-site requests a cookie would otherwise allow, with no
  CSRF token to carry. The same rule binds the web app: it reaches the API
  from an origin on the API's site, never from another registrable domain,
  and every later deployment (`web-login-and-boards`'s set-up,
  `hosted-instance-deploy`) serves the two on one site.
- **The userinfo endpoint, not the ID token.** Reading Google's userinfo
  with the access token, over TLS from the token exchange, gives the same
  `sub` and verified address without verifying a signed token against
  rotating keys.
- **Accounts in the store crate, login in a sensitive crate.** Spec 217
  AC-1 gives every SQL statement and migration to one crate, which also
  keeps one migration sequence for the one database. The login code is the
  part an attacker aims at, so it lives in `backend/crates/auth/`, which the
  sensitive-path list covers and the security review reads, and reaches the
  store through a trait as the relay does.
- **Every account sees every board, for now.** Boards have no owner until
  `board-identity-and-claiming`, which the design orders after this child
  and whose brief ends the one-local-user rule. Hiding every board until
  then would break the layout editor of milestone 2; showing all of them to
  every signed-in account keeps it working and is what AC-12's warning
  says. Nothing is exposed before the hosted instance of milestone 5.
- **A test holds later children to delete-account.** Product spec 5.6 asks
  delete-account to wipe everything, and the things an account will own are
  added by later children. A check over the database's catalogue makes
  "references an account and does not cascade" a failing test rather than
  a reviewer's catch.

## 6. Verification

- `backend/check.sh` passes on a machine with Docker and no credential:
  build, lints, the prepare check over the refreshed `backend/.sqlx/` and
  the tests of AC-18.
- `backend/compose-smoke.sh` passes (AC-17) and leaves nothing behind.
- With the Compose file up and no login option, asking for a link for an
  address writes AC-6's line to `docker compose logs backend`; posting its
  token to `/api/v0/auth/email/verify` returns the account and a cookie
  with which `GET /api/v0/boards` answers 200.
- `pnpm test` passes, including the schema and type checks with the four
  new schemas; regenerating leaves `git status` clean.
- CI's `test` job is green on the implementation PR.
- The implementation PR's description gives the routes, the cookies and
  the error codes as built, for `web-login-and-boards` and
  `board-identity-and-claiming` to read.

## 7. Open decisions

None.
