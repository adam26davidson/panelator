# 232. Backend: boards authenticate with their own key and are claimed into an account by a short code

Status: written 2026-12-12 for issue #443, the planned child
`board-identity-and-claiming` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 210](../210-screen-config-and-type-sharing/spec.md) AC-6 (the message
enums gain variants; AC-1 here);
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-2 (the boards
table; AC-3 here), AC-6 (boards are authenticated; AC-5 here), AC-8 (the
endpoint has no name; AC-4 here), AC-9 (a challenge follows the hello; AC-5
here), AC-10 (a `claimed` message comes before the push; AC-6 here), AC-11
(a board is its key; AC-5 here), AC-13 (two more API types; AC-14 here) and
AC-14 (only the caller's boards; AC-9 here), and as superseded its AC-4 (the
one local user; AC-9 here);
[spec 231](../231-backend-accounts-and-login/spec.md) AC-12 (every account
sees only its boards, and the warning; AC-9 here) and AC-14 (delete-account
releases the account's boards; AC-12 here), and
[spec 230](../230-layout-editor/spec.md) AC-5 (the `empty` state; AC-9 here)
and section 6 (the manual run; AC-4 here). Specs 210, 217 and 231 are
built; spec 230 is not yet built (#441 open), and its marks are plain
because spec 232 is built.
Class: product. Domain: backend (sensitive paths: everything under
`backend/crates/relay/`, matched by `backend/**/relay/**`, and
`backend/crates/auth/`, matched by `backend/**/auth/**`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Rust types are the source of the wire format";
"Geometry is configuration"; "Checks arrive with the layer") and its planned
child `board-identity-and-claiming`;
[ADR 0031](../../docs/decisions/0031-board-key-proved-by-signed-challenge.md)
(the key, the challenge and the claim code);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md) (the
CBOR form, an unknown type skipped);
[product spec](../../docs/product-spec.md) sections 4 (identity: a keypair
made on first boot, no secrets in firmware, claiming by a short code shown on
the panel, re-claiming only after a factory reset from the web or a physical
hold), 4.1 (the claim code shown until claimed, then the board's name and a
tick), 5.1 (an account owns several boards; screens belong to a board), 5.6
(minimal retention; delete-account wipes everything including board claims),
6 (type sharing) and 12 (milestone 3); [design-tree](../../docs/design-tree.md)
R4.Q10 (WebSocket over TLS, CBOR, hello) and R5.Q3 (Rust is the source of
truth, schemas checked by CI);
[spec 210](../210-screen-config-and-type-sharing/spec.md) (the wire crate's
rules), [spec 217](../217-backend-screen-store-and-relay/spec.md) (the
store, the relay, the API), [spec 231](../231-backend-accounts-and-login/spec.md)
(accounts, sessions, delete-account and its catalogue test),
[spec 224](../224-firmware-screen-config/spec.md) (the board's hello and the
stub's use of it, which this spec keeps working).

## 1. Goal

Today a board is whatever name it dials, any account sees every board, and
anyone who reaches the backend can connect as any board. After this spec:

- **A board is its key.** The relay sends a board a fresh challenge after
  its hello, and the board answers with its public key and a signature over
  the challenge. The key is a P-256 key the board made itself (product spec
  4); nothing secret is in the firmware or on the backend.
- **Claiming.** A board whose key no account holds is sent a short claim
  code, which it shows on its panel. An account that enters the code and a
  name owns the board, and the board is told its name.
- **Ownership.** An account sees and changes only its own boards and their
  screens; an account can own several boards.
- **Release.** A factory reset started from the web releases the board: its
  screens and applied screen are deleted, the account no longer has it, and
  the board is told to wipe itself, at once or when it next connects.
  Delete-account releases every board of the account the same way.

The milestone-2 hello stays as it is, so the board of spec 224 and the relay
stub keep working until `firmware-provisioning` answers the challenge.

## 2. Out of scope

- **The board's side**: making and keeping the key in NVS, signing,
  showing the code, the name and the tick, wiping itself on `factory_reset`,
  the physical-hold reset, the captive portal and the relay URL it derives
  from the backend URL: `firmware-provisioning`. Nothing under `firmware/`,
  `tools/hil/` or `.github/` changes.
- **The relay stub.** `panelator-relay-stub` sends no challenge and stays as
  specs 111 and 224 make it: test equipment that reads the hello only.
- **The screens** (claiming by the code, the account's boards, the
  factory-reset action, delete-account's confirmation): `web-login-and-boards`.
  Nothing under `web/` changes except the generated
  `web/src/shared/api/wire.gen.ts` and the type re-exports of
  `web/src/shared/api/index.ts` (AC-14).
- **Renaming a board after its claim, and moving a board between accounts**
  other than by release and a new claim. No child of the design asks for
  either; a later spec may add renaming by the rules here.
- **The other relay families** (time, command with reboot and update,
  telemetry, assets, feeds): their children in the design. `factory_reset`
  is a message of its own here; the command family of
  `backend-ota-distribution` does not change it.
- **The end-to-end test on the rig**: `hil-provision-claim-push`.
- Any change to `AGENTS.md`, the root `package.json`,
  `pnpm-workspace.yaml`, a Vitest config, the sensitive-path list or the
  security review.

## 3. Acceptance criteria

Terms. *The backend*, *the store*, *a problem*, the error body and its codes
are spec 217's, with spec 231's additions. *The relay* is the relay service
of spec 217 in `backend/crates/relay/`. *base64url* is RFC 4648 section 5
without padding, and a text is *canonical base64url of n bytes* when it
decodes to exactly n bytes and encoding those bytes gives the same text
back. *A board's key* is its P-256 public key, as the 65 bytes of its SEC1
uncompressed point. *The Crockford alphabet* is
`0123456789ABCDEFGHJKMNPQRSTVWXYZ`. *A connected board* is one whose
connection has passed AC-5 and is open. *A signed-in request* is spec 231's.

**The wire types**

- AC-1. **New relay messages.** Given the wire crate, then by the rules of
  spec 210 AC-1 and the CBOR form of spec 210 AC-6 (text keys, `type`
  first, then the fields in declared order; no byte strings, tags or
  floating-point values), `BoardMessage` gains one variant and
  `BackendMessage` four:

  | Variant | Direction | Fields |
  |---|---|---|
  | `auth` | board to backend | `public_key`: canonical base64url of 65 bytes whose first byte is `0x04` (87 characters); `signature`: canonical base64url of 64 bytes (86 characters) |
  | `challenge` | backend to board | `nonce`: canonical base64url of 32 bytes (43 characters) |
  | `claim_code` | backend to board | `code`: text matching `^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$` |
  | `claimed` | backend to board | `name`: a board name (AC-2) |
  | `factory_reset` | backend to board | none: the map holds only `type` |

  `hello` and `config_push` are unchanged. `decode_board_message` and
  `decode_backend_message` read the new variants with members in any order,
  and a value of the right CBOR type that breaks one of these rules is
  `limit`. The `validate` of each new type checks every rule here,
  canonical base64url included, so a value that passes it also validates
  against the schema. `board-message.schema.json` and
  `backend-message.schema.json` are emitted again with the variants, and
  `schemas/product/fixtures/` gains, listed in the index, an accepted `.cbor`
  and `.json` pair for each new variant (the `auth` fixture's signature is a
  real signature, by a key whose private half is a test constant in the
  crate's tests, over the `challenge` fixture's nonce by AC-5) and a
  rejected `.cbor` for each of: an `auth` whose `public_key` is 86
  characters, an `auth` whose `signature` is not canonical, and a
  `claim_code` with a lower-case letter. Spec 210's `committed` and
  `round_trip` tests cover them as they cover the rest.

- AC-2. **A board name.** A board name is 1 to 32 bytes, each 0x20 to 0x7e,
  whose first and last bytes are not a space. Anything else is `invalid`
  with a problem at the field's pointer.

**The store**

- AC-3. **The tables.** Given the store's migrations have run, then a new
  migration file (the earlier ones unedited) has:
  - deleted every row of `boards` (and by the cascade of spec 217 AC-2 their
    screens): no board of milestone 2 has a key or an owner, so none could
    connect or be claimed again;
  - given `boards` the columns `public_key` (`BYTEA`, 65 bytes, unique, not
    null), `account_id` (null while unclaimed, referencing `accounts` with
    `ON DELETE CASCADE`, so spec 231 AC-14's catalogue test passes) and
    `claimed_at`; made `name` null exactly when `account_id` is null and a
    board name of AC-2 otherwise (a `CHECK` on its length and bytes); and
    replaced `name`'s uniqueness with uniqueness of (`account_id`, `name`);
  - added `released_keys`: `public_key` (`BYTEA`, 65 bytes, primary key),
    `released_at`, `reset_sent_at` (null until the board was sent
    `factory_reset`). It holds no account id and nothing else.

**The relay**

- AC-4. **The endpoint.** Given an HTTP/1.1 WebSocket upgrade for
  `GET /relay`, then the backend accepts it by spec 217 AC-8's rules (no
  subprotocol or extension, `--max-boards`, 503 when full; a request
  without an upgrade a 4xx). Every path under `/relay/` answers 404:
  a board no longer names itself.

- AC-5. **The challenge and the board's key.** Given an accepted
  connection, then the hello is read exactly as spec 217 AC-9 says (the 10
  seconds, the close statuses 1007, 1003 and 1009, the frame limits), but
  the store is not touched yet. Given the hello decodes, then the backend
  sends one binary frame, `challenge` with a nonce of 32 bytes from the
  operating system's random source, new for every connection. The board's
  next binary frame must arrive within 10 seconds of the challenge and
  decode to an `auth`, and its signature must verify: ECDSA over P-256 with
  SHA-256, the signature being `r` then `s`, 32 bytes each, big-endian, a
  value of `s` in either half of the group order accepted, over the bytes
  of the ASCII text `panelator-relay-auth-v1`, one byte `0x00`, and the 32
  bytes of the nonce. Then:
  - a frame that fails to decode is closed with 1007; any other message
    (`unknown-type` included) or the 10 seconds passing, with 1008; a key
    that is not a point on the curve or a signature that does not verify,
    with 4003; in each case the store is not touched;
  - given the key is in `released_keys`, then the backend sends
    `factory_reset`, sets the row's `reset_sent_at` to now, and closes the
    connection with 1000; no board row is made;
  - otherwise the store records the hello under the key, making an
    unclaimed board (no account, no name) when the key is new, and the
    board is connected from then until the connection ends; a store failure
    closes with 1011.

  The rules of spec 217 AC-11 hold after `auth` as they held after the
  hello: a second `hello` or `auth` closes with 1007; (d) applies to a key:
  given a key already connected, when a second connection with it passes
  this criterion, then the earlier connection is closed with 4001.

- AC-6. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-16: the assets the board lacks come before the config push. Amended by [233-backend-board-time](../233-backend-board-time/spec.md) AC-9: after these frames the board is also sent `time`. **What a board is sent after its key.** Given a board passes AC-5,
  then, as its first frames after the challenge:
  - unclaimed: one `claim_code` with a code of AC-7;
  - claimed: one `claimed` with the board's name, then the config push of
    spec 217 AC-10 when it has an applied screen for its panel.

- AC-7. **The claim code.** A code is 8 symbols of the Crockford alphabet,
  each drawn uniformly from the operating system's random source, sent as
  two groups of four joined by `-`. A code is made for each connection of an
  unclaimed board when it passes AC-5, differs from every other code then
  valid, and is valid only while that connection is open and the board is
  unclaimed; a new connection gets a new code and the earlier one stops
  being valid. Codes are kept in the relay's memory only, never in the
  store, and no log line holds a code, a nonce or a signature; a log line
  names a board by its id.

**The API**

- AC-8. **Claiming.** Given a signed-in `POST /api/v0/boards/claim` with a
  `ClaimRequest` `{ "code", "name" }`, then:
  - the code is read by taking out spaces and `-`, upper-casing, and reading
    `O` as `0` and `I` and `L` as `1`; what is left must be 8 symbols of
    the Crockford alphabet (else `invalid` at `/code`), and the name must
    be a board name (else `invalid` at `/name`), every problem returned;
  - given the account has had 10 claims answered `not_found` in the last
    hour, then `too_many_requests` 429 and nothing is looked up; these
    answers are counted in the backend's memory, on the clock the tests
    control;
  - given no connected board holds that code, then `not_found`;
  - given another board of the account has the name, then `name_taken`
    and the code stays valid;
  - otherwise, in one transaction, the board gets the account, the name
    and `claimed_at`, only while it has no account (of two claims of one
    code, exactly one succeeds and the other is `not_found`); the code
    stops being valid; the board is sent `claimed` with its name; and the
    answer is 201 with the `Board` of spec 217 AC-14.

- AC-9. **An account sees only its boards.** Given a signed-in request,
  then `GET /api/v0/boards` lists only the account's boards, and every route
  under `/api/v0/boards/{board}` (spec 217 AC-14 and AC-16 to AC-18, and
  AC-10 here) answers `not_found`, reading and changing nothing, for a
  board the account does not own, whether it is unclaimed, another
  account's or unknown. A `Board`'s `name` is the name given at its claim.
  Spec 231 AC-12's start warning for a listen address that is not loopback
  now says that anyone who can reach the address can create an account and
  claim any board whose code they can see; `backend/crates/server/README.md`
  says the same.

- AC-10. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-19: the board's uploads and transcoded frames are removed too. **Factory reset from the web.** Given a signed-in
  `POST /api/v0/boards/{board}/factory-reset` (no body) for a board the
  account owns, then in one transaction the board's key is put in
  `released_keys` (`released_at` now) and the board's row is deleted, with
  its screens and applied screen. After the commit, given the board is
  connected, it is sent `factory_reset`, `reset_sent_at` is set, and the
  connection is closed with 1000. The answer is 200 with a
  `FactoryResetResult` `{ "sent" }`, true when the reset was handed to an
  open connection and false when the board will get it on its next
  connection (AC-5). Afterwards the board is `not_found` to the account and
  to every other one.

- AC-11. **A board that comes back after a reset.** Given a board was
  released and has wiped itself, when it connects with its new key, then it
  is a new unclaimed board and gets a code by AC-6; given it connects with
  the released key, then AC-5 sends it `factory_reset` again. A board's
  key is never claimed twice without a release in between: a claimed
  board is sent no code.

- AC-12. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-19: the boards' uploads and transcoded frames are removed too. **Delete-account releases the account's boards.** Given a
  signed-in `DELETE /api/v0/account` (spec 231 AC-14), then in the same
  transaction every board of the account is released as in AC-10 (keys into
  `released_keys`, rows deleted with their screens and applied screens),
  and after the commit each connected one is sent `factory_reset` and
  closed. Afterwards no row of the store refers to the account or to one of
  its boards; only the released keys stay, with no link to the account.

- AC-13. **Minimal retention.** In the hourly sweep of spec 231 AC-15, the
  backend also deletes unclaimed boards that are not connected and whose
  last hello is over 30 days ago, and `released_keys` rows whose
  `reset_sent_at` is over 30 days ago. A released key that was never sent
  its reset stays, so a board that was offline at its release still wipes
  itself when it returns.

**Types, documents and checks**

- AC-14. **The shared types.** `panelator_wire::api` gains `ClaimRequest`
  and `FactoryResetResult` by the rules of spec 210 AC-1, emitted as
  `api-claim-request.schema.json` and `api-factory-reset-result.schema.json`
  with at least one accepted fixture each, listed in the index;
  `web/src/shared/api/wire.gen.ts` is regenerated and
  `web/src/shared/api/index.ts` re-exports both as type exports, as spec 217
  AC-13 asks for every API type. No error code is added.

- AC-15. **Documents.** `backend/crates/relay/README.md` describes the
  challenge, what is signed, the close statuses of AC-5 and the claim code;
  `backend/crates/server/README.md` gains the routes of AC-8 and AC-10 with
  their bodies and error codes, the relay endpoint of AC-4 and AC-9's
  warning; `backend/crates/screens/README.md` describes the new columns,
  `released_keys` and the retention of AC-13; the wire crate's README and
  `schemas/README.md` name the new messages and types.

- AC-16. **Tested where it is built.** Run by `cargo nextest run` in
  `backend/check.sh`, with no network beyond loopback:
  - the wire crate: each new variant's round trip and its rejected
    fixtures; `validate` refusing a non-canonical base64url, a key whose
    first byte is not `0x04`, and each break of AC-2's name rule;
  - the relay, with a store of the test's own and a test client that holds
    a P-256 key: AC-4's 404 for `/relay/kitchen`; AC-5's close statuses (a
    bad signature, a signature over another nonce, a key off the curve,
    `config_push` in place of `auth`, the 10 seconds on a shortened
    interval), each leaving the store untouched; a signature with `s` in
    the upper half accepted; a released key sent `factory_reset` and closed
    with 1000; a second connection of a key closing the first with 4001;
    two connections getting different nonces; AC-6's frames in order for an
    unclaimed and a claimed board; and AC-7's codes (a new one per
    connection, the earlier one invalid, none after the claim);
  - the store, against a database: AC-3's constraints, the claim's
    transaction under two concurrent claims, AC-10's and AC-12's deletions,
    AC-13's sweep, and spec 231 AC-14's catalogue test still passing;
  - the server, against a database and a test client playing the board:
    the path of the milestone (a board connects, is sent a code, an account
    claims it by the code typed in lower case with a space, the board
    receives `claimed`, a screen is created and applied and pushed, the
    board reconnects and receives `claimed` then the push); AC-8's every
    answer, the limit included; AC-9 for a second account and for an
    unclaimed board on every route; AC-10 with the board connected and not;
    AC-11; and AC-12 with one board connected and one not, followed by the
    second board's connection being sent `factory_reset`.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add
(`agents/sensitive-paths.txt`):

- `backend/crates/relay/` — the relay service (the endpoint, the challenge
  and its check, the codes, the messages of AC-6, the release of a
  connected board) and its tests under `backend/crates/relay/tests/`,
  `Cargo.toml` (the signature check and the random source),
  `README.md` (AC-4 to AC-7, AC-15, AC-16). The module layout is the
  plan's. The stub's modules are not changed.
- `backend/crates/auth/` — only where delete-account's route or its tests
  need the release of AC-12 (`src/`, `tests/`); its flows are not changed.

New, not sensitive:

- `backend/crates/screens/migrations/<timestamp>_board_identity.sql` (AC-3).
- `schemas/product/api-claim-request.schema.json`,
  `schemas/product/api-factory-reset-result.schema.json` and the new
  fixtures under `schemas/product/fixtures/` — generated (AC-1, AC-14).

Changed, not sensitive:

- `backend/crates/screens/` — `src/`, `tests/`, `README.md` (AC-3, AC-8,
  AC-10, AC-12, AC-13, AC-16).
- `backend/crates/server/` — `src/` (the claim and reset routes, the board
  scoping, the store behind the relay's trait, delete-account's release,
  the sweep), `tests/`, `README.md` (AC-8 to AC-13, AC-16).
- `backend/.sqlx/` — refreshed.
- `backend/crates/wire/` — `src/message.rs`, `src/api.rs`, `src/emit.rs`,
  `src/fixtures.rs`, `README.md`, tests (AC-1, AC-2, AC-14).
- `schemas/product/board-message.schema.json`,
  `schemas/product/backend-message.schema.json`,
  `schemas/product/fixtures/index.json`, `schemas/README.md`,
  `tools/schema-types/src/generate.ts` and its test where they name the API
  schemas, `web/src/shared/api/wire.gen.ts`, `web/src/shared/api/index.ts`
  (AC-1, AC-14).
- `backend/Cargo.toml`, `backend/Cargo.lock` — a P-256 ECDSA verifier
  (`ring`, already in the lock file through rustls, or another) and a
  base64 crate if the workspace has none; each the newest release that
  passes `cargo deny check`. The wire crate gains no dependency: it checks
  base64url itself. `deny.toml` changes only by spec 111 AC-4's rule.

The relay's interface to the rest (names fixed, signatures as the
implementation needs):

- `panelator_relay::service::BoardStore` (spec 217) is keyed by the board's
  key: `hello(key, &Hello)` returns whether the key is released, or the
  board's id, its name when claimed, and its applied config;
  `reset_sent(key)`; `applied(key)`.
- `panelator_relay::service::Relay`: `board_with_code(code) -> Option<key>`;
  `claimed(key, name) -> bool` spends the code and sends `claimed`;
  `release(key) -> bool` sends `factory_reset` and closes, saying whether a
  connection took it; `is_connected(key)` and `notify_applied(key)` as
  before, by key.

The routes, beside spec 217's and spec 231's:

```
POST /api/v0/boards/claim                 ClaimRequest -> 201 Board | 404 | 409 name_taken | 422 | 429
POST /api/v0/boards/{board}/factory-reset              -> 200 FactoryResetResult | 404
GET  /relay                               WebSocket: hello, challenge, auth, then claim_code or claimed
```

The relay's new close statuses: 1000 after `factory_reset`; 1008 for no
`auth` in time or another message in its place; 4003 for a key or
signature that fails.

## 5. Design notes *(agent's calls)*

- **The decisions of ADR 0031.** The key is P-256, because the board's
  mbedTLS, already linked for TLS, signs it and has no Ed25519, and the
  backend verifies it with `ring`, already in its tree. The proof is a
  signature over a fresh nonce in the relay protocol rather than a TLS
  client certificate, because a TLS-terminating proxy (a self-hoster's, or
  CloudFront on the hosted instance) would drop the certificate. The ADR
  weighs the options.
- **The challenge follows the hello.** The stub and the milestone-2 board
  of spec 224 speak hello first, and spec 224's decoder skips a type it does
  not know. Sending the challenge after the hello keeps both working with no
  change, at the cost of one round trip per connection. A board of spec 224
  connected to this backend skips the challenge and is closed after 10
  seconds, which is right: it has no key.
- **The signed bytes name their purpose.** The text
  `panelator-relay-auth-v1` keeps a signature by the board's key from being
  usable for anything but this check, and the version leaves room for a
  later form. The signature does not cover the backend's address: a
  backend that a board's owner points it at could pass its challenges on to
  another backend, but that backend already holds the board and is shown
  its codes.
- **Text, not CBOR byte strings.** The wire has carried only maps, arrays,
  text and integers, and spec 224's decoder reads only those; base64url
  text keeps it so and keeps the JSON twin and its schema plain.
- **Eight Crockford symbols.** 40 bits make a guess at any open code
  unlikely even with many boards waiting and many accounts guessing at the
  limit of AC-8; the alphabet has no `I`, `L`, `O` or `U`, so a code read
  off a panel is typed without confusion, and reading `O`, `I` and `L` as
  digits forgives the slip that is left. A code lives no longer than its
  connection and is never stored.
- **The board is told its name on every connection.** Product spec 4.1 has
  the board show its name and a tick once claimed. Sending `claimed` on
  every connection of a claimed board, not only at the claim, means a board
  whose connection dropped during its claim still learns it, and the
  message is idempotent.
- **Release is one act.** Product spec 4 has re-claiming require a factory
  reset that wipes the key. The web's factory reset and delete-account both
  delete the board's data at once and keep only its key, so that the board
  wipes itself whenever it next connects; a board that comes back with its
  key is never given a code. Keeping the key, with no link to an account,
  is what lets the board be wiped; it is deleted 30 days after the reset was
  sent.
- **A physical-hold reset** makes a new key on the board, so it comes back
  as a new unclaimed board; the old board stays in the account, never
  connected, until its owner releases it from the web.
- **The milestone-2 boards are deleted.** Their rows carry a URL name and no
  key or owner; nothing is deployed (the hosted instance is milestone 5),
  so the migration removes them rather than keep rows no board can reach.
- **Names are printable ASCII.** The board shows its name on the panel in
  the host fonts it has; Unifont arrives in milestone 4, and a later spec
  can widen the rule then.

## 6. Verification

- `backend/check.sh` passes on a machine with Docker: build, lints, the
  prepare check over the refreshed `backend/.sqlx/` and the tests of AC-16.
- `backend/compose-smoke.sh` passes unchanged.
- `pnpm test` passes, including the schema and type checks with the new
  schemas and fixtures; regenerating leaves `git status` clean.
- CI's `test` job is green on the implementation PR.
- The implementation PR's description gives the relay's sequence, the
  signed bytes, the close statuses and the routes as built, for
  `firmware-provisioning` and `web-login-and-boards` to read.

## 7. Open decisions

None.
