# panelator-auth

Accounts and login for the backend (spec 231): the email link, Google and GitHub sign-in, the
session cookie, the mailers and the routes under `/api/v0/auth/` and `/api/v0/account`. The crate
depends on no sqlx: it reaches the store through the trait `AccountStore`, which the server crate
implements over `panelator-screens` (the one crate that holds SQL). Everything under this crate is
on the sensitive-path list.

## Flows

**Email link.** `POST /api/v0/auth/email` with `{ "email" }`: the address is trimmed and lower-cased
and must be at most 254 bytes with one `@`, text on each side and a `.` after it. The backend stores
a login link (a secret token, valid 15 minutes) and mails
`<web URL>/login/email#token=<token>` from `--mail-from`; the answer is 202 `{}` whether or not an
account has the address. At most 5 links an hour per address and 500 an hour in all (`429
too_many_requests`). The token travels in the fragment, so it reaches no server log and no
`Referer`, and a mail scanner opening the link spends nothing. The page it opens posts the token to
`POST /api/v0/auth/email/verify` with `{ "token" }`; that signs in once (`200` with the `Account`
and the session cookie) or answers `401 invalid_token`, without saying whether the link was unknown,
used or expired. Signing in for the first time creates the account.

**Google and GitHub.** `GET /api/v0/auth/{google|github}/start` stores an attempt (a secret `state`,
a PKCE verifier; valid 10 minutes), sets `panelator_oauth=<state>` and redirects to the provider with
`response_type=code`, the client id, `redirect_uri=<public URL>/api/v0/auth/{provider}/callback`, the
`state`, the PKCE `S256` challenge and the scopes (`openid email` for Google, `read:user user:email`
for GitHub). `GET .../callback` signs in only when the query's `state` equals the cookie and names an
unexpired attempt of that provider; the attempt is deleted by the request whatever follows. It
exchanges the code (with the client secret and the verifier), reads the person with the access token
(Google's userinfo: `sub`, and `email` when `email_verified`; GitHub's `GET /user` `id` and the
`primary` and `verified` address of `GET /user/emails`) and keeps no token. The person's account is
the one with their identity, else the one with their verified address (created when none), to which
the identity is added; an identity never moves. Success is `302 <web URL>/` with the session cookie;
a failure is `302 <web URL>/login?error=<code>` with `state`, `denied`, `provider` (the exchange or
the read failed or took over 10 seconds) or `no_verified_email`, and clears `panelator_oauth`.

**Sessions.** `panelator_session` holds a secret token (`HttpOnly`, `SameSite=Lax`, `Path=/`,
`Secure` when the public URL is `https`, `Max-Age` 30 days). A session expires 30 days after it was
last used: a request more than an hour after `last_seen_at` moves it on and sends the cookie again.
`Auth::protect` answers `401 unauthenticated` to any request to a path under `/api/v0/` other than
`/api/v0/auth/` that has no accepted session. `POST /api/v0/auth/logout` ends the session (204,
also without one). `GET /api/v0/account` reads the account; `DELETE /api/v0/account` deletes it and
everything it owns in one transaction (204).

## Tokens and logging

A secret token is 32 random bytes from the operating system, base64url without padding; the store
keeps its SHA-256 digest only. No log line holds an address (except local mail mode's), a token, a
state, a code or a secret, and no provider token is kept after the callback.

## Local mail mode

With no `--smtp-url` the backend uses `LogMailer`: instead of a mail it logs one warn line,
`login link for <address>: <link>`. A self-hoster reads their first link with
`docker compose logs backend`. Tests use it too, with no credential.

## Registering OAuth clients

For an instance whose backend is at `<public URL>` (`--public-url`):

- **Google** (Google Cloud console, APIs and services, Credentials): create an OAuth client ID of
  type "Web application"; add the authorized redirect URI
  `<public URL>/api/v0/auth/google/callback`; configure the consent screen with the scopes `openid`
  and `email`. Pass the client id and secret as `PANELATOR_GOOGLE_CLIENT_ID` and
  `PANELATOR_GOOGLE_CLIENT_SECRET`.
- **GitHub** (Settings, Developer settings, OAuth Apps): register an application with the
  authorization callback URL `<public URL>/api/v0/auth/github/callback`; the scopes `read:user` and
  `user:email` are asked for at sign-in. Pass the client id and a generated client secret as
  `PANELATOR_GITHUB_CLIENT_ID` and `PANELATOR_GITHUB_CLIENT_SECRET`.

## Tests

`tests/` holds a store, a mailer and a clock of the tests' own, a stand-in for both providers'
endpoints on loopback, and a stand-in SMTP server on loopback offering STARTTLS with a certificate
from the relay crate's `certs::generate`. The binary trusts the system's roots only.
