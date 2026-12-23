# 241. Web app: login, claiming a board by its code, and the account's boards

Status: written 2026-12-13 for issue #445, the planned child
`web-login-and-boards` of the v0 build design; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks as amended [spec 230](../230-layout-editor/spec.md) AC-5 (the boards
page gains the firmware version, the claim action and each board's settings;
AC-9 here). Spec 230 is built (issue #441 closed), so the mark is plain.
Class: product. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Geometry is configuration"; "Rust types are the source of
the wire format"; "Checks arrive with the layer") and its planned child
`web-login-and-boards`; [product spec](../../docs/product-spec.md) sections 4
(claiming binds the key to an account by a short code shown on the panel;
re-claiming requires a factory reset from the web or a physical hold), 4.1
(the claim code shown until claimed, then the name and a tick), 5.1 (login
by email magic link, Google and GitHub; an account owns several boards), 5.6
(delete-account wipes everything, board claims included), 7 (the web app's
stack) and 12 (milestone 3: "board appears in the account");
[design-tree](../../docs/design-tree.md) R4.Q10 (the relay over which the
board is told its name and its reset);
[spec 231](../231-backend-accounts-and-login/spec.md) (the login routes, the
session cookie, the mailed link landing on `/login/email#token=…`, the
callback's redirects and error codes, delete-account);
[spec 232](../232-board-identity-and-claiming/spec.md) (the claim code and
its reading, a board name, claiming, an account's boards, factory reset);
[spec 230](../230-layout-editor/spec.md) (the boards page, the editor, the
`/api/` proxy and `apiRequest`); [spec 112](../112-web-app-skeleton/spec.md)
(the frame, whose band takes the account control, the routes, tests and
stories); [spec 235](../235-firmware-provisioning/spec.md) (what the panel
shows while it waits for its claim, and the reset by the button).

## 1. Goal

Milestone 3 ends with a person who has set up a board signing in, claiming
it by the code on its panel, and seeing it in their account. The backend
(specs 231 and 232) already signs people in, claims boards and releases
them; the board (spec 235) shows its code and then its name and a tick. This
spec adds the web app's part:

- **Signing in** with a mailed link, Google or GitHub, as the backend offers
  them; the page a mailed link opens; signing out.
- **The account's boards**: the boards page lists only the account's boards
  with name, firmware version and connection state, and each leads to its
  editor (spec 230's, unchanged) and to its settings.
- **Claiming**: a form that takes the code shown on the panel and a name for
  the board.
- **Factory reset** of a board from its settings, and **delete-account**
  from the account page, each confirmed by typing.
- **Pages behind the session**: every page that reads the account's data
  asks for a signed-in session and sends a signed-out person to sign in.

## 2. Out of scope

- **Any backend change.** Nothing under `backend/` or `schemas/` changes;
  the app uses the routes and generated types of specs 217, 231 and 232 as
  they are. In particular the backend decides where the provider callback
  lands (`<web URL>/` on success, spec 231 AC-9) and what a link's mail says.
- **A board's timezone**: `web-board-timezone`, which adds its setting to
  the board settings page of AC-10. **Firmware updates** and the channel:
  `web-firmware-updates`. **Live control** (reboot included):
  `web-live-control`.
- **Renaming a board** and moving it between accounts: spec 232 has no route
  for either (its section 2).
- **Connected integrations** (Google Calendar): `web-feed-pickers-and-integrations`.
- **Passkeys**, changing an account's address, merging accounts.
- **The public pages** (budget, privacy) and links to them from the login
  page: `web-budget-and-privacy-pages`. Home stays as spec 230 AC-20 left it.
- **The editor itself**: spec 230's editor is reached as it is; this spec
  adds a link from it to the board's settings (AC-11) and the handling of an
  ended session (AC-6), and changes nothing else in it.
- **Driving the portal or the board** in a test: `hil-provision-claim-push`.
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  a Vitest config, `.github/`, the sensitive-path list or the security
  review. No dependency is added.

## 3. Acceptance criteria

Terms. *The API*, *a problem*, `apiRequest` and `ApiFailure` are spec 230's
(AC-1, AC-2). *The account* is `GET /api/v0/account` (spec 231 AC-13); *a
session* exists when that read answers 200. *Signed out* is that read
answering `unauthenticated` 401. *A guarded page* is one of `/boards`,
`/boards/claim`, `/boards/<id>`, `/boards/<id>/settings` and `/account`;
every other route (`/`, `/simulator`, `/login`, `/login/email`, not-found)
is public. *A board name* is spec 232 AC-2's: 1 to 32 bytes, each 0x20 to
0x7e, the first and last not a space. *The Crockford alphabet* is spec
232's, `0123456789ABCDEFGHJKMNPQRSTVWXYZ`.

**The session**

- AC-1. **The account read.** One query, keyed `account`, reads
  `GET /api/v0/account` through `apiRequest` and is the only source of
  whether a session exists. Calls keep `fetch`'s default
  `credentials: "same-origin"`, so the session cookie (spec 231 AC-11)
  travels with every call through the `/api/` proxy of spec 230 AC-1, and no
  page reads or stores the cookie or a token itself.

- AC-2. **Guarded pages.** Given a guarded page is opened, then the app reads
  the account before the page's own reads: signed out, it navigates to
  `/login` (replacing the history entry) and the page sends no other call;
  any other failure shows the page's `failed` state with `Load again`, which
  reads the account again; with a session, the page loads as its criteria
  say. Given `/login` is opened with a session, then the app navigates to
  `/boards`.

- AC-3. **The band.** The frame's band (spec 112 section 7) gains, at its
  end, the account control: with a session, a link `Boards` to `/boards` and
  a link to `/account` named by the account's address (shortened with an
  ellipsis when it does not fit, its full text the link's accessible name);
  signed out, a link `Sign in` to `/login`; while the account read is
  pending or has failed otherwise, nothing. On mobile the two links of a
  session may fold into one menu control; the design decides (section 7).

- AC-4. **Signing out.** On `/account`, `Sign out` sends
  `POST /api/v0/auth/logout`; on 204 the app clears every cached query, so no
  data of the account stays in memory, and navigates to
  `/login?notice=signed-out`, which says `You are signed out.` A failure
  shows its message and keeps the page.

**Signing in**

- AC-5. **The login page.** `/login` reads `GET /api/v0/auth/methods`
  (`LoginMethods`) and shows:
  - the email form: an address field (`type=email`,
    `autocomplete=email`) and `Email me a sign-in link`. The address is
    trimmed and must hold one `@` with a character on each side, else the
    field says so and no call is sent; otherwise it sends
    `POST /api/v0/auth/email` with `EmailLoginRequest`. On 202 the page
    shows `sent`: the link went to that address, it works once within 15
    minutes, the mail may take a minute, `Use another address` returns to
    the form, `Send again` asks again; and a note that on a self-hosted
    backend without mail set up the link is in the backend's log. On
    `invalid`, the problem at `/email` is shown at the field; on
    `too_many_requests`, that too many links were asked for this address in
    the last hour; on `unavailable`, that the mail could not be sent and to
    try again later; on `unreachable`, the backend is unreachable; the
    address entered is kept in each case.
  - for each provider whose method is `true`, a link `Continue with Google`
    or `Continue with GitHub`, an ordinary navigation (not a `fetch`) to
    `/api/v0/auth/google/start` or `/api/v0/auth/github/start`; a provider
    that is `false` is not shown, and the page then shows no divider or
    heading for providers.
  - given the search parameter `error` (spec 231 AC-9), a message above the
    methods: `state`: the sign-in took too long or was started in another
    tab, try again; `denied`: the sign-in was cancelled at the provider;
    `provider`: the provider could not be reached, try again or use another
    way; `no_verified_email`: the provider gave no verified address, verify
    one there or sign in another way; any other value: the sign-in failed.
  - given the search parameter `notice`, its message: `signed-out` (AC-4),
    `deleted` (AC-13), `expired` (AC-6).
  Given the methods read fails, then the page shows the email form anyway
  with no provider links and the failure's message (the email route needs
  no method read to work).

- AC-6. **A session that ends.** Given a session existed in this page load
  and a later read of a guarded page answers `unauthenticated`, then the app
  navigates to `/login?notice=expired` (`Your session ended. Sign in
  again.`), through the router, so the editor's unsaved-changes blocker of
  spec 230 AC-16 asks first. Given a write (save, apply, claim, factory
  reset, delete) answers `unauthenticated`, then the page stays, keeps what
  was entered (the editor keeps its draft), and shows `You have been signed
  out. Sign in again in another tab, then try again.` with a link to
  `/login` that opens a new tab.

- AC-7. **The mailed link.** `/login/email` reads `token` from the URL's
  fragment (`#token=<token>`), then at once replaces the history entry with
  `/login/email` and no fragment, so the token stays in neither the address
  bar nor the history, and sends `POST /api/v0/auth/email/verify` with
  `EmailVerifyRequest`. Exactly one verify call is sent per page load, also
  when React mounts the page twice (`StrictMode`): the link works once (spec
  231 AC-7). States:
  - `verifying` while the call runs;
  - on 200, the account query is set from the returned `Account` and the app
    navigates to `/boards`, replacing the history entry;
  - on `invalid_token`, `expired`: the link has expired or was already used,
    with a link to `/login` to ask for a new one;
  - no token in the fragment: the same `expired` state, and no call;
  - on `unreachable` or any other failure, `failed` with the message and
    `Try again`, which sends the same token, held in memory only.

**The account's boards**

- AC-8. **Claiming.** `/boards/claim` shows how to get a code (the panel
  shows a WiFi name and a QR code until the board is set up; once online it
  shows an eight-character code) and a form of two fields:
  - `Code`: `autocomplete=off`, `autocapitalize=characters`,
    `spellcheck=false`. The code is read as the backend reads it (spec 232
    AC-8): spaces and `-` taken out, upper-cased, `O` as `0`, `I` and `L` as
    `1`; what is left must be 8 symbols of the Crockford alphabet, else the
    field says that the code is 8 letters and digits as the panel shows it.
  - `Name`: must be a board name, else the field says which rule failed
    (empty, longer than 32 characters, a character outside printable ASCII,
    a space at either end).
  Both fields are checked on submit and every failure is shown; with none,
  the app sends `POST /api/v0/boards/claim` with the `ClaimRequest`
  `{ code, name }`, `code` the 8 symbols as two groups of four joined by
  `-`, `name` as typed. Then:
  - 201 `Board`: the board list's cache is updated with it and the app
    navigates to `/boards?claimed=<id>` (AC-9);
  - `not_found`: no board is showing that code, with the hint that the code
    changes each time the board reconnects, so check the panel again; the
    fields are kept;
  - `name_taken`: at the name field, another of your boards has that name;
  - `invalid`: each problem at its field (`/code`, `/name`), the rest above
    the form;
  - `too_many_requests`: too many codes matched no board in the last hour,
    try again later;
  - `unreachable` and any other failure: the message, fields kept.
  Pressing claim twice while a call is in flight sends one call.

- AC-9. Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) AC-14: each board's entry also says how many widgets the board has stopped, read from the board's reports with each refresh. Amended by [379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) AC-1: each board's entry also has a link to the board's images. **The boards page.** Amends spec 230 AC-5 (as spec 232 AC-9 already
  amended its `empty` state). `/boards` lists `GET /api/v0/boards` in its
  order, as spec 230 AC-5 does (name, panel, connection, applied screen with
  its time, the name linking to the editor, the 15-second refresh), and
  each board also shows its firmware version (`firmware_version`) and, when
  offline, when it last connected (`last_hello_at`), and has a link
  `Settings` to `/boards/<id>/settings`. The page has the action `Claim a
  board` leading to `/boards/claim`. Its lead says these are the boards of
  this account. The `empty` state says the account has no board yet, that a
  board shows its code on the panel once it is set up and online, and
  offers `Claim a board`. Given the search parameter `claimed` names a
  listed board, then a notice above the list says that the board (by name)
  is now in this account and that its panel shows the name and a tick, with
  a link to open its editor; the notice can be dismissed, which removes the
  parameter. An id not in the list shows no notice.

- AC-10. **The board settings page.** `/boards/<id>/settings` reads the
  board (`GET /api/v0/boards/<id>`), again every 15 seconds, and shows its
  name, panel size, firmware version, connection (connected, or offline
  with when it last connected; unknown while a refresh fails, as spec 230
  AC-6 does in the editor), its applied screen's time or `nothing applied`,
  a link to its editor and a link back to `/boards`. An unknown id
  (`not_found`) shows `not-found` with a link to `/boards`. This page is
  where later children add a board's settings (`web-board-timezone` its
  timezone).

- AC-11. **The editor leads to the settings.** The editor of spec 230 gains,
  beside the board's name in its header, a link `Settings` to
  `/boards/<id>/settings`; it is subject to the unsaved-changes blocker as
  the editor's other links are. Nothing else in the editor changes but
  AC-6's handling.

- AC-12. Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) AC-15: what the app holds of the board's reports is dropped with them. Amended by [248-web-board-timezone](../248-web-board-timezone/spec.md) AC-8: the board's cached timezone is dropped with its board, screens and applied screen. **Factory reset.** On the settings page, a section `Factory reset`
  says what it does: the board's screens are deleted, it leaves this
  account, and the board wipes its key, its WiFi and its stored screen and
  starts again as new, at once when connected or when it next connects; to
  use it again it is set up and claimed again. `Factory reset…` opens a
  confirmation dialog that names the board and enables its confirming
  button only once the board's name is typed exactly. Confirming sends
  `POST /api/v0/boards/<id>/factory-reset`; one call per confirmation. On
  200 `FactoryResetResult`, the board is removed from the cached board list,
  its cached board, screens and applied screen are dropped, and the app
  navigates to `/boards` with a notice: with `sent` true, that the board
  was reset and is starting again as new; with `sent` false, that the board
  is offline and will wipe itself when it next connects. On `not_found`
  (already released elsewhere) the app navigates to `/boards` with a notice
  that the board is no longer in this account. Any other failure keeps the
  dialog open with its message. `Cancel`, Escape and a click outside close
  the dialog and send nothing.

- AC-13. **The account page and delete-account.** `/account` shows the
  account's address, when it was created, and the ways it signs in
  (`logins`: `Email link`, `Google`, `GitHub`), `Sign out` (AC-4) and a
  section `Delete account`, which says that the account and its sessions are
  deleted, every board of the account is factory reset as in AC-12 (with the
  number of the account's boards, from `GET /api/v0/boards`), and nothing can
  be recovered. `Delete account…` opens a confirmation dialog whose
  confirming button is enabled only once the account's address is typed
  exactly (compared after trimming and lower-casing). Confirming sends
  `DELETE /api/v0/account`; on 204 the app clears every cached query and
  navigates to `/login?notice=deleted`, which says the account was deleted.
  A failure keeps the dialog open with its message. The dialog behaves as
  AC-12's.

**Tests and checks**

- AC-14. **Unit and story tests.** Vitest with Testing Library (jsdom),
  `fetch` mocked, covers: the code reading of AC-8 (lower case, spaces, `-`,
  `O`, `I`, `L`, a `U`, 7 and 9 symbols) and the name rule (each break and
  the limits, 1 and 32 bytes); AC-2's guard for each guarded page signed
  out, failed and signed in, and `/login` with a session; AC-3's three
  states; AC-4; AC-5 for each answer and each `error` and `notice` value,
  and with Google off and GitHub on; AC-6 for a read and for a write (the
  editor's draft kept); AC-7 rendered inside `StrictMode`, asserting one
  verify call and the fragment gone from `window.location` before the call,
  and each state; AC-8 for each answer and the double press; AC-9's new
  fields, notice and empty state; AC-10; AC-11's link; AC-12 and AC-13 with
  the confirming button disabled until the exact text, for each answer, and
  no call on cancel. Each screen state of section 7 has a story, and spec
  112's story test renders them (`web/src/app/stories.test.tsx` lists the
  new story files).

- AC-15. **Browser tests.** Playwright, against the built app with the API
  mocked by `page.route` and in the three viewports of spec 112, in
  `web/e2e/login-and-boards.spec.ts`: signed out, `/boards` lands on
  `/login`; the email form sends the address and shows `sent`; opening
  `/login/email#token=t0k3n` sends one verify call with `{"token":"t0k3n"}`,
  leaves no `#` in the URL and lands on `/boards`; `Claim a board` with the
  code typed `7kq2 m9xd` sends `{"code":"7KQ2-M9XD","name":…}` and the list
  shows the board with its firmware version and the notice; its settings
  page, the factory-reset dialog with the name typed, one reset call and the
  list without the board; `/account`, delete-account with the address typed,
  one `DELETE` and `/login` with its notice. The recorded requests are
  asserted, so a step that sends nothing or sends twice fails. The existing
  `web/e2e/editor.spec.ts` and `web/e2e/app.spec.ts` mock `GET
  /api/v0/account` as signed in where they open a guarded page, and keep
  every assertion they have.

- AC-16. **The app's checks stay green.** Biome, `tsc` strict, steiger
  (Feature-Sliced Design), knip, Vitest, the story test and Playwright, as
  `web/checks.test.ts` runs them, pass; the new code respects the layer
  rules (section 4). `web/README.md` says how to sign in against a local
  backend (local mail mode: the link is in the backend's log, spec 231
  AC-6) and that trying Google or GitHub through the dev server sets the
  backend's `--public-url` and `--web-url` to the dev server's origin, so
  the provider's callback and the cookies reach the browser through the
  proxy on one origin (spec 231 AC-11 and section 5).

## 4. Interfaces and files

No path this spec changes or adds matches `agents/sensitive-paths.txt`: none
is under `backend/`, `firmware/`, `tools/`, `agents/` or `.github/`, and no
`vitest.config.*`, root `package.json`, `pnpm-workspace.yaml` or `AGENTS.md`
changes.

Changed:

- `web/src/app/router.tsx`: routes `/login` (search `error`, `notice`),
  `/login/email`, `/boards/claim`, `/boards/$board/settings`, `/account`;
  `/boards` gains the search parameter `claimed`; the guard of AC-2 on the
  guarded pages; the band's account control (AC-3).
- `web/src/shared/ui/frame/Frame.tsx` and its story: a slot at the band's
  end for the account control (the frame stays in `shared/` and imports no
  slice above it).
- `web/src/pages/boards/` (`BoardsPage.tsx`, `BoardsView.tsx`, stories):
  AC-9.
- `web/src/pages/editor/` and `web/src/widgets/screen-editor/` only for
  AC-11's link and AC-6's handling, with their tests.
- `web/src/features/save-apply/` only for AC-6's message.
- `web/src/entities/board/`: the claim, factory-reset and settings reads and
  their cache updates.
- `web/src/app/app.test.tsx`, `web/src/app/stories.test.tsx`: the routes and
  the new stories; neither loses an assertion.
- `web/e2e/editor.spec.ts`, `web/e2e/app.spec.ts`: the signed-in account
  mock (AC-15).
- `web/README.md`: AC-16.
- `web/knip.json`, `web/steiger.config.ts` only if the new slices need an
  entry.
- `specs/230-layout-editor/spec.md`: the mark on AC-5.

Added (Feature-Sliced Design; a slice's internal names may differ where the
implementation finds better ones, its layer may not):

- `web/src/entities/session/`: the account and login-methods queries, the
  session's state for the guard and the band (AC-1 to AC-3).
- `web/src/features/email-login/`: the email form and its `sent` state
  (AC-5).
- `web/src/features/sign-out/` (AC-4), `web/src/features/claim-board/`
  (AC-8, with the code reading and the name rule in its `model/`),
  `web/src/features/factory-reset/` (AC-12),
  `web/src/features/delete-account/` (AC-13), each with its dialog or form
  and its tests.
- `web/src/shared/ui/confirm-dialog/`: the type-to-confirm dialog of AC-12
  and AC-13 (a native `<dialog>`), with its story.
- `web/src/widgets/account-control/`: the band's control (AC-3).
- `web/src/pages/login/`, `web/src/pages/login-email/`,
  `web/src/pages/claim/`, `web/src/pages/board-settings/`,
  `web/src/pages/account/`: the pages, their states and stories.
- `web/e2e/login-and-boards.spec.ts` (AC-15).
- Unit tests beside the code they test (`*.test.ts`, `*.test.tsx`): AC-14.

Used as they are: the generated types of `web/src/shared/api/index.ts`
(`Account`, `LoginMethods`, `LoginKind`, `EmailLoginRequest`,
`EmailVerifyRequest`, `ClaimRequest`, `FactoryResetResult`, `Board`,
`BoardList`, `ApiError`, `Problem`); `apiRequest` and `ApiFailure` of
`web/src/shared/lib/http.ts`; spec 230's board queries and editor.

The routes the app calls, all existing:

```
GET    /api/v0/auth/methods                    -> LoginMethods
POST   /api/v0/auth/email        EmailLoginRequest  -> 202 {} | 422 | 429 | 503
POST   /api/v0/auth/email/verify EmailVerifyRequest -> 200 Account | 401 invalid_token
GET    /api/v0/auth/{google|github}/start      (navigation)
POST   /api/v0/auth/logout                     -> 204
GET    /api/v0/account                         -> 200 Account | 401
DELETE /api/v0/account                         -> 204
GET    /api/v0/boards                          -> BoardList
GET    /api/v0/boards/{board}                  -> Board | 404
POST   /api/v0/boards/claim      ClaimRequest  -> 201 Board | 404 | 409 name_taken | 422 | 429
POST   /api/v0/boards/{board}/factory-reset    -> 200 FactoryResetResult | 404
```

## 5. Design notes *(agent's calls)*

- **The account read is the session.** The cookie is `HttpOnly` (spec 231
  AC-11), so the page cannot see it and should not try; asking the backend
  who is signed in is the one answer that cannot disagree with it.
- **One origin.** Spec 230's proxy already serves the app and the API from
  one origin in development, which is also what spec 231 asks of every
  deployment (its section 5). The provider links are plain navigations to
  the backend's `start` routes, because those answer with a redirect and
  set a cookie on the way.
- **The mailed link spends its token on an explicit call, once.** Spec 231
  lands the link on the web app so a mail scanner's `GET` cannot spend it.
  The page takes the token out of the address at once and guards its one
  call against React's double mount, since a second call would turn a good
  sign-in into `expired`.
- **Where a person lands.** A mailed link goes to `/boards`, which is why
  most people sign in. The provider callback lands on `/` because the
  backend fixes it there (spec 231 AC-9); Home already leads to the boards
  and the band shows the session, so the app adds no redirect from `/`.
  No "return to where you were" is kept: the mailed link often opens in
  another tab, where the original page's state is not.
- **A session that ends mid-write keeps the work.** Sending the person to
  `/login` on a failed save would discard an unsaved draft; signing in again
  in another tab sets the cookie for this one too, so the write can simply
  be retried.
- **Client checks mirror the backend's rules, and the backend still
  decides.** The code reading and the name rule are spec 232's, so a typo
  is caught before a call that counts against the hourly limit of
  `not_found` answers; every answer of the backend is still shown.
- **Type to confirm** the two acts that cannot be undone. Both reach a
  physical board (it wipes itself), so a mis-tap must not do it.
- **A settings page per board.** The issue puts the factory reset beside
  the board list, and `web-board-timezone` needs a place for a board's
  timezone; one page per board for its facts and settings serves both and
  keeps the list a list.

## 6. Verification

- `pnpm test` passes at the repository root, with the web app's checks of
  `web/checks.test.ts` (Biome, `tsc`, steiger, knip, Vitest, the story test
  and the `e2e` run holding AC-15); its output is in the implementation's
  final message.
- Once, by hand: the implementing run starts the backend against a local
  Postgres with `--manifests widgets` in local mail mode, and the dev server
  with `PANELATOR_API` pointing at it. It opens `/boards` (lands on
  `/login`), asks for a link, takes it from the backend's log, opens it and
  lands on the empty board list. A throwaway client (not committed) plays a
  board as spec 230's amended manual run does (`GET /relay`, the hello, the
  challenge answered with a P-256 key) and receives a `claim_code`; the code
  is claimed through `/boards/claim`, and the client receives `claimed` with
  the name; the board's editor opens; the board is factory reset from its
  settings and the client receives `factory_reset`; the account is deleted
  and `/boards` lands on `/login`. The PR's description records each status
  code and message the client received.
- The review compares source and stories with the design's renders at the
  three viewports (spec 098).

## 7. UI design

> Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) section 7: each entry of the `boards` screen also says when the board has stopped a widget, drawn in that spec's own design (`boards-widget-errors`); this design is not edited.

> Amended by [379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) section 7: each entry of the `boards` screen also has a link to the board's images, drawn in that spec's own design (`boards-images-link`); this design is not edited.

Screens: login, login-email, claim, boards, board-settings, account

The design uses spec 112's frame and token set and spec 230's additions, and
adds tokens only where these screens need them (the dialog's backdrop, a
notice's colour). The account control (AC-3) is drawn in the band of every
screen that has a session.

- `login`: the email form above the provider links. States: `default` (all
  three methods), `email-only` (no provider on), `sent`, `invalid` (the
  address refused at its field), `limited` (`too_many_requests`),
  `callback-error` (`no_verified_email` shown), `notice` (`signed-out`).
- `login-email`: states `verifying`, `expired`, `failed`.
- `claim`: the how-to and the form. States: `default`, `problems` (both
  fields refused by the client checks), `not-found`, `name-taken`,
  `limited`, `failed` (the account read failed, AC-2).
- `boards`: as spec 230's, with the firmware version, last connected, the
  settings link and `Claim a board`. States: `list` (two boards, one
  offline), `claimed` (the notice), `loading`, `empty`, `failed`.
- `board-settings`: states `default` (connected), `offline`, `confirm`
  (the reset dialog, name partly typed, button disabled), `not-found`,
  `failed`.
- `account`: states `default` (two ways to sign in, two boards), `confirm`
  (the delete dialog, address typed, button enabled), `failed`.

On mobile the band's account control may fold into one menu control; the
dialogs fill the width on mobile and are centred on tablet and desktop.

Flow: Home's `Edit a board's screen` and the band's `Boards` lead to
`boards`; a guarded page while signed out leads to `login`; `login` `sent`,
then the mailed link, leads to `login-email` and on to `boards`; a provider
leads out and back to Home; `boards` leads to `claim`, to a board's editor
and to its `board-settings`; `claim` leads back to `boards` `claimed`;
`board-settings` `confirm` leads to `boards` with the reset notice; the
band's address leads to `account`, whose sign-out and delete lead to
`login` with their notices. `flow.md` records these, the focus order (the
dialog traps focus, focuses its text field on opening and returns focus to
the button that opened it), what a screen reader is told (a field's error,
the `sent` state, each notice, a dialog's purpose), the copy of every
state, and the component mapping onto the slices of section 4. The
thresholds are the design stage's own: tap targets at least 44 CSS pixels
on mobile, text at least 14 CSS pixels, WCAG AA contrast.

## 8. Open decisions

None.
