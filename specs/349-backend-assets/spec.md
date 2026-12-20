# 349. Backend: uploaded images and gifs transcoded to raw frames, stored, and pushed to the board

Status: written 2026-12-20 for issue #912, the planned child `backend-assets`
of the v0 build design; a spec derived from its parent design needs no
maintainer approval (delivery-system design section 11). It marks as amended
[spec 210](../210-screen-config-and-type-sharing/spec.md) AC-6 (the message
enums and the hello gain assets; AC-3 here);
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-1 (two more
crates; AC-5 here), AC-2 (more is stored; AC-7 here), AC-5 (the storage options; AC-6 here), AC-7 (an upload's
type and size; AC-8 here), AC-10 (assets and the resolved config; AC-16
here), AC-11 (a board's result, and a push that waits for its assets; AC-17
and AC-18 here), AC-13 (more codes and types; AC-20 here), AC-16 (an image
reference is checked; AC-14 here), AC-17 (apply resolves the images; AC-15
here), AC-18 (the config read back is not the one pushed; AC-15 here) and AC-21 (a volume for assets; AC-21 here);
[spec 224](../224-firmware-screen-config/spec.md) AC-4 (the host tests leave
the new fixtures out; AC-4 here);
[spec 231](../231-backend-accounts-and-login/spec.md) AC-12 (an upload's session
check comes before its body; AC-8 here) and AC-15 (the sweep also deletes
stored files; AC-7 here);
[spec 232](../232-board-identity-and-claiming/spec.md) AC-6 (assets before
the push; AC-16 here), AC-10 and AC-12 (a released board's assets go; AC-19
here); and [spec 233](../233-backend-board-time/spec.md) AC-9 (`time` comes
before assets; AC-16 here). All six specs are built (issues #437, #439, #440,
#442, #443 and #994 closed). Its wire choices are recorded in
[ADR 0036](../../docs/decisions/0036-image-assets-on-the-wire.md).
Class: product. Domain: backend (sensitive path: everything under
`backend/crates/relay/`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 4 ("Rust types are the source of the wire format") and 6 ("A relay
family's types come with its backend child") and its planned child
`backend-assets`; [product spec](../../docs/product-spec.md) sections 4
(asset push, the offline rule), 5 (the workers crate, the `image` crate), 5.3
(assets), 5.4 (S3 for assets), 5.6 (delete-account, minimal retention) and 6;
[design-tree](../../docs/design-tree.md) R3.Q10 (the backend transcodes, 3 MB
per asset, a per-board budget) and R5.Q2 (crates by domain).

## 1. Goal

A signed-in owner uploads an image or a gif to one of their boards. A
placement's config names it. When the screen is applied, the backend turns
the upload into raw RGB frames at that placement's size, checks them against
the 3 MB cap and the board's budget, and sends the board the frames it lacks
before the config that draws them. After a reconnect the board is sent only
what it does not hold. What no applied screen uses is dropped, and a released
board's or a deleted account's uploads are erased.

## 2. Out of scope

- **The board's side**: decoding these messages, flash, `draw_image`
  (`firmware-assets`). Until it is built, boards get the config and no asset
  message (AC-18).
- **The web app**: the library, the picker, and resolving a draft for the
  simulator (`web-assets-and-pickers`). This spec gives it the routes.
- **The image widget** (`builtin-image-widget`) and any change to the ABI.
- **The stop of transcoding when money runs low** (`backend-shared-budget`).
  AC-13's one entry to the work is where it will act.
- **The S3 bucket, its credentials and its lifecycle rules**
  (`hosted-instance-deploy`). This spec tests the S3 store against a server
  of the test's own.
- **Overrides with a gif, several screens per board, copying a screen's
  assets to another board, widget modules**: milestones 7 and 8.
- **Renaming or replacing an upload, and WebP or animated PNG.** An upload is
  deleted and made again. An animated PNG gives its default image.
- **Showing a board's refusal of an asset in the web app.** It is logged
  (AC-18); the limits are chosen so that it does not happen for lack of room.

## 3. Acceptance criteria

*An asset* is an upload. *Frames*, as a thing that is stored and sent, are an
asset transcoded for one width, height and fit; their *name* is AC-2's.
*The applied frames* of a board are those its applied screen names, each once.

**The wire**

- AC-1. **The limits, stated once.** The wire crate has these constants, and
  the schemas, the API and the relay use them:

  | Constant | Value | Bounds |
  |---|---|---|
  | `MAX_ASSET_BYTES` | 3000000 | one asset's frames: `width * height * 3 * frames` |
  | `BOARD_ASSET_BYTES` | 3500000 | a board's budget: its applied frames together |
  | `MAX_ASSET_FRAMES` | 512 | frames of one asset |
  | `MAX_SCREEN_ASSETS` | 32 | distinct frames a screen names |
  | `MAX_HELD_ASSETS` | 64 | entries in a hello, names in a drop |
  | `ASSET_CHUNK_BYTES` | 16384 | bytes of one chunk |

  A test of `backend/crates/wire/tests/board_limits.rs` reads the size of the
  `storage` partition from the firmware's partition table and fails unless
  `BOARD_ASSET_BYTES` plus 524288 fits in it.

- AC-2. **The reference and what a widget reads.** The wire crate has two
  types with schemas, by the rules of spec 210 AC-1:
  - `ImageAsset`, the value a stored config holds: `asset` (a UUID in its
    hyphenated lower-case form) and `fit`, one of `contain`, `cover` and
    `stretch`, absent meaning `contain`.
  - `ImageFrames`, the value the board's config holds in its place: `name`,
    `width`, `height`, `frames` (1 to 512) and `delays_ms`. `delays_ms` is
    empty for one frame. Otherwise it is the shortest list such that frame
    `i` shows for `delays_ms[i mod length]` milliseconds, each 20 to 60000.

  The name is `<asset>-<width>x<height>-<fit>`, for example
  `6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11-64x32-cover`. On the wire an asset
  name is 1 to 64 bytes matching `^[a-z0-9][a-z0-9-]{0,63}$`.

- AC-3. **The asset messages.** By the rules of spec 210 AC-6:
  - `BoardMessage::hello` gains the optional last field `assets`: at most 64
    entries `{ "name", "bytes" }` with distinct names, `bytes` from 1 to
    3000000. A hello without it encodes to the bytes it has today.
  - `BoardMessage` gains `asset_result`: `name` and `result`, one of
    `stored`, `no_space`, `corrupt` (the size or hash is wrong) and `failed`.
  - `BackendMessage` gains `asset_begin` (`name`, `width`, `height`,
    `frames`, `bytes`, `sha256`), `asset_chunk` (`offset`, `data`) and
    `asset_drop` (`names`, 1 to 64, distinct).

  `width` and `height` are 1 to 4096. `bytes` equals
  `width * height * 3 * frames` and is at most 3000000; another value is a
  `limit` problem at `/bytes`. `sha256` is the digest of all the frames'
  bytes, as canonical base64url (43 characters). `data` is 1 to 16384 bytes:
  a CBOR byte string in a message, canonical base64url in the JSON form and
  in the schema. Text in its place in CBOR is a `shape` error.

  The contract `firmware-assets` builds to, stated in the types'
  documentation: the chunks after a begin are that asset's, in order from
  offset 0 with no gap, and the asset is complete when `bytes` have arrived.
  A new begin, a drop that names it, or the end of the connection discards an
  incomplete asset. The board sends one result for each asset completed or
  refused. It removes what a drop names. A name it already holds is replaced.

- AC-4. **Fixtures.** The emitter writes accepted `.cbor` and `.json` pairs
  for the four new messages and for a hello with `assets` (one with entries,
  one with an empty list), and rejected `.cbor` fixtures for a begin whose
  `bytes` is not the product, a chunk whose `data` is text, an empty drop and
  a hello that lists a name twice. Each is in the index. Their file names
  start with `asset-` or `hello-assets`. The firmware has no decoder for them
  yet, so `firmware/scripts/gen_fixture_tables.py` leaves out the entries
  with those two prefixes, a case of
  `firmware/scripts/test_gen_fixture_tables.py` shows that it does and that a
  plain hello and a config push are still rows, and no other firmware file
  changes. `firmware-assets` removes the rule.

**Storing and decoding**

- AC-5. **Two crates.** `backend/crates/workers/` (`panelator-workers`)
  decodes and transcodes with the `image` crate, built with only its PNG,
  JPEG and GIF formats, and limits that work (AC-13). It knows no database,
  HTTP or relay. `backend/crates/assets/` (`panelator-assets`) holds the
  storage interface and its two stores (AC-6). Every SQL statement and
  migration stays in the screens crate, and the server joins them.

- AC-6. **Storage.** One trait stores a file under a key, reads a byte range
  of it, and deletes it; deleting a missing file succeeds. A file is there
  whole or not at all. A key is `boards/<board id>/<random UUID>` and holds
  nothing a user typed. `serve` takes:

  | Option | Environment | Meaning |
  |---|---|---|
  | `--asset-dir <dir>` | `PANELATOR_ASSET_DIR` | files under this directory |
  | `--asset-s3-bucket <name>` | `PANELATOR_ASSET_S3_BUCKET` | an S3 bucket |
  | `--asset-s3-region <region>` | `PANELATOR_ASSET_S3_REGION` | required with the bucket |
  | `--asset-s3-endpoint <url>` | `PANELATOR_ASSET_S3_ENDPOINT` | another S3 server; optional |

  An empty value counts as absent. The S3 credentials come from AWS's
  standard environment variables or the instance's role, and are never
  logged or printed. `serve` exits 2, naming the option, when both a
  directory and a bucket are given, when a bucket has no region, when a
  region or endpoint has no bucket, and when the directory cannot be created
  or written. Given neither, `serve` starts and logs one warning; then an
  upload, a frames request, and the apply of a screen that names an asset
  answer `unavailable`, and everything else works as today.

- AC-7. **Records, and no file left behind.** A new migration adds the
  uploads, the applied frames (by board and name, with size, frame count,
  hash and key), the board's resolved applied config, and a list of keys to
  delete with the time each may be deleted. Uploads and applied frames go
  when their board's row goes. Then:
  - a key is put on the list, one hour ahead, before its file is written, and
    taken off in the transaction that records the upload or the frames;
  - whatever deletes an upload's or frames' row, a cascade included, puts its
    key on the list in the same transaction, to be deleted at once;
  - after each such transaction commits, the server deletes the files due and
    their entries. One that fails stays and is tried again by the hourly
    sweep of spec 231 AC-15.

  So a crash at any point leaves no file that is neither recorded nor listed.

- AC-8. **Upload.** Given a signed-in
  `POST /api/v0/boards/{board}/assets?name=<name>` for a board the account
  owns, whose body is the file itself with the `Content-Type` `image/png`,
  `image/jpeg` or `image/gif`, then the file is checked (AC-9) and stored as
  sent, and the answer is 201 with its `Asset` (AC-20). The format is read
  from the file, not from the header. The name is 1 to 64 characters with no
  control character (`invalid` at `/name`), and two assets may share it. On
  this route another content type is 415 and a body over 10485760 bytes is
  413. The origin rule comes first, then the session and the board's owner,
  and only then is the body read: a request refused for any of them has had
  none of its body buffered. A board holds at most 32 assets, whose files
  together are at most 67108864 bytes; past either the answer is
  `library_full` 409. Of two uploads at once, both cannot pass the limit.
  Every other route keeps spec 217 AC-7's type and 1 MiB.

- AC-9. **What an upload must be.** The whole file is decoded once. It is
  `invalid`, with a message that says which rule and its number, when:
  - it is not a PNG, JPEG or GIF, or does not decode to its end;
  - a side is over 8192 pixels or the picture over 25000000 pixels;
  - a gif has over 512 frames, or its picture times its frames is over
    500000000 pixels.

  Sizes are read from the header before any pixel is decoded, and a gif is
  decoded one frame at a time. A JPEG's EXIF orientation is applied, and the
  width and height recorded are those after it. A gif's frames are whole
  pictures, its disposal rules applied. A delay of 10 ms or less is kept as
  100 ms, as browsers show it, and one over 60000 ms as 60000. A gif's loop
  count is ignored. A gif of one frame is a still image.

- AC-10. **List and delete.** `GET /api/v0/boards/{board}/assets` returns an
  `AssetList`: the assets by name, then by creation, and the board's budget
  (`asset_bytes`, the cap; `board_bytes`, the budget; `used_bytes`, its
  applied frames together). `DELETE /api/v0/boards/{board}/assets/{asset}`
  returns 204 and removes the asset. Given the applied screen names it, then
  the answer is `in_use` 409 and nothing changes, so a board never loses an
  image it shows. A draft may still name a deleted asset (AC-14). An asset of
  another board, or a board of another account, is `not_found` on every
  route.

- AC-11. **Transcoding.** Given an asset, a width `W`, a height `H` and a
  fit, then every frame becomes `W * H * 3` bytes of RGB, rows top to bottom,
  frames one after another, as `docs/widget-abi.md` "Assets" lays them out:
  - transparency is drawn over black before scaling; stored values are used
    as they are, with no gamma step;
  - `stretch` scales the picture to `W` by `H`;
  - `contain` scales by `s = min(W/w, H/h)` to `round(w*s)` by `round(h*s)`,
    each at least 1 and at most `W` or `H`, at `floor` of half the space left
    on each axis, the rest black;
  - `cover` takes the centred part of the picture, `round(W/s)` by
    `round(H/s)` with `s = max(W/w, H/h)`, each at least 1 and at most the
    picture's side, and scales it to `W` by `H`;
  - a picture that grows or stays on both axes is scaled with the nearest
    pixel, any other with the triangle filter.

  The same input gives the same bytes every time.

- AC-12. **The frames a board would get.**
  `GET /api/v0/boards/{board}/assets/{asset}/frames?width=<W>&height=<H>&fit=<fit>`
  returns AC-11's bytes as `application/octet-stream` with
  `Cache-Control: private, max-age=31536000, immutable`. `fit` is optional
  and `still=true` gives only the first frame. `W` and `H` are 1 to 4096. A
  size outside that, or a result over `MAX_ASSET_BYTES`, is `invalid`, the
  second before anything is decoded. Applied frames are read from storage;
  others are made for the request and not stored. The bytes equal those an
  apply at that size sends the board.

- AC-13. **The work is bounded.** Every decode and transcode goes through one
  entry of the workers crate, off the threads that serve requests. At most
  two run at once, and at most one for an account. Others wait their turn; a
  request that has waited 30 seconds is answered `busy` 503 and changes
  nothing. Health, the other routes and the relay go on meanwhile.

**Screens**

- AC-14. **An image in a config.** A property at the top level of a
  manifest's `config_schema` whose schema has `"x-picker": "image-asset"` is
  an image property. A picker named anywhere deeper is not one. Given a
  screen write, then for each placement whose config has a value other than
  `null` for an image property, the value is an `ImageAsset`, or the write is
  `invalid` at `/config/placements/<i>/config/<property>`. This is beside
  the manifest's own schema. A write does not check that the asset exists,
  nor any size: it is a draft, and a deleted asset must not block other
  edits.

- AC-15. **Apply.** Given an apply, then beside spec 217 AC-17's checks, and
  before anything is transcoded:
  - each asset named exists on this board, or there is a problem at its
    property;
  - its frames at the placement's size are within `MAX_ASSET_BYTES`, or there
    is a problem at its property that gives the size and the most frames that
    fit;
  - the screen names at most 32 distinct frames, together within
    `BOARD_ASSET_BYTES`, or there is a problem at `/config/placements` that
    gives both totals;
  - the config with each reference replaced by its `ImageFrames` passes
    `ScreenConfig::validate` (a config and a push within their limits), its
    problems under `/config`.

  Every problem found is returned. Then frames that are already the board's
  applied frames are kept, the missing ones are made and stored, and one
  transaction records the applied config as written, the resolved config and
  exactly the frames it names. A placement resized since the last apply has
  another name, so its frames are made again. Given the screen changed or an
  asset was deleted meanwhile, then the answer is `stale` or `invalid`; given
  storage fails, `unavailable`; in each the applied screen and its frames are
  as before. `GET .../applied` returns the config as written. A screen with
  no image applies as today, with storage off too.

**The relay**

- AC-16. **What a board is sent for an applied screen.** This holds for a
  claimed board whose hello had `assets`, both on connecting and after an
  apply, when spec 217 AC-10 has a push to send. *Held* is what the hello
  listed, with what this connection sent and without what it dropped.
  (a) Given every applied frames' name is held, then the config push is sent
  as today. (b) Given some are not, then each missing one is sent in full, a
  begin and its chunks, in the order the screen names them, and then the
  config push. On connecting, `time` is sent before them, right after
  `claimed`, so that the clock does not wait for images. (c) Held names the
  screen does not use are sent in one `asset_drop`: after the config push
  when held and missing bytes together are within `BOARD_ASSET_BYTES`, and
  before the first begin otherwise. So the old screen keeps its images while
  there is room, and the board never needs more than its budget. (d) The
  config pushed is the resolved one. Given no push is sent (no applied
  screen, or another panel), then no asset message is either.

- AC-17. **While assets are being sent.** Between two chunks the connection's
  waiting pings, `time`, `factory_reset` and close are written. The relay
  holds at most 262144 bytes of an asset for a connection and reads the rest
  from storage as it goes, so a slow board costs bounded memory. Given a
  newer apply, then before the next chunk the relay reads the applied screen
  again: an asset it still names is finished, one it does not is abandoned,
  and AC-16 is worked out anew, so spec 217 AC-11 (e) still holds. Given a
  read from storage fails, then the applied screen is read again: if it no
  longer names the asset the relay goes on as for a newer apply, and
  otherwise it closes the connection with 1011 and the board reconnects.

- AC-18. **Results, and boards that know no assets.** Given an
  `asset_result` after the handshake, then the connection stays open. Given
  its result is not `stored`, then the name is no longer held, a warning
  names the board, the asset name and the result, and the config push is sent
  all the same; the asset is sent again with the next push that needs it, on
  a later apply or connection. A result for a name this connection was not
  sent is ignored. Given a hello without `assets`, then no asset message is
  ever sent on that connection, the frames on it are in today's order, and
  the config push still carries the resolved config. No log line holds an
  asset's bytes or the name its owner gave it.

**Removal, types and shipping**

- AC-19. **A released board's assets go.** Given a factory reset from the web
  (spec 232 AC-10) or a delete-account (spec 232 AC-12), then the same
  transaction removes the board's uploads and applied frames, and after the
  commit their files are deleted (AC-7). With storage working, none of them
  is in storage when the request is answered. With storage failing, the
  release still succeeds and the sweep deletes them.

- AC-20. **The API's types and codes.** `panelator_wire::api` gains `Asset`
  (`id`, `name`, `width`, `height`, `frames`, `delays_ms` as in AC-2,
  `created_at`, and `applied`, whether the applied screen names it),
  `AssetList` (`assets`, `budget`) and `AssetBudget`. The emitter writes
  schemas for `Asset`, `AssetList`, `ImageAsset` and `ImageFrames`, each with
  an accepted JSON fixture in the index. `web/src/shared/api/wire.gen.ts` is
  regenerated and `web/src/shared/api/index.ts` re-exports the new types. The
  error codes gain `library_full` 409, `in_use` 409 and `busy` 503.

- AC-21. **Compose and documents.** `backend/compose.yaml` keeps assets in a
  named volume, with `PANELATOR_ASSET_DIR` defaulting to its mount point and
  the three S3 variables passed through; the image has that directory, owned
  by its user. An empty `PANELATOR_ASSET_DIR` turns the directory off, so a
  bucket can be used. `backend/compose-smoke.sh` then also shows that the
  directory is writable, since `serve` does not start otherwise (AC-6).
  `backend/README.md` describes the storage options, and that a backup needs
  the volume beside the database. The server's README gives the routes, the
  image property and the limits; the relay's gives AC-16 to AC-18; each new
  crate has a README.

- AC-22. **Tested where it is built.** By `cargo nextest run`, with no
  network beyond loopback and images made by the tests:
  - wire: AC-1 to AC-4, the exact bytes of a chunk among them;
  - workers: AC-9 with one file per rule, a header that claims a huge picture
    and a gif cut short included; each fit of AC-11 with expected pixels, for
    a picture that grows, one that shrinks and one 8192 by 1; each delay rule;
    AC-13's two limits, with jobs the test holds open;
  - assets: one set of tests over both stores, S3 being a loopback server of
    the test's that keeps objects in memory and checks that each request is
    signed;
  - screens: AC-7's lists after an asset, a board and an account are deleted,
    and after a write that never finished; the library limits with two
    uploads at once;
  - relay, with a store of the test's: each case of AC-16 with the frames in
    order, a drop before and after; AC-17's interleaving, a newer apply that
    keeps and one that abandons the asset, a failed read; AC-18, with a hello
    that has no `assets` giving exactly today's frames;
  - server: each route and code of AC-8, AC-10, AC-12, AC-14 and AC-15; an
    upload refused before its body is read; and the whole path: upload a gif,
    apply, the board receives frames whose SHA-256 matches and equal AC-12's
    bytes, then the config; it reconnects holding them and gets only the
    config; the placement is resized and applied, the new frames come and the
    old are dropped; the account is deleted and the storage directory is
    empty of files;
  - binary: AC-6's refusals with exit 2.

## 4. Interfaces and files

`backend/crates/relay/` is sensitive (backend/**/relay/** in the list), so
the implementation PR gets the security review. No other path here is.

- `backend/crates/relay/`: `backend/crates/relay/src/service.rs` (AC-16 to
  AC-18), `backend/crates/relay/README.md`, and the tests that build a hello
  or a store of their own:
  `backend/crates/relay/tests/relay_service.rs`,
  `backend/crates/relay/tests/time.rs`,
  `backend/crates/relay/tests/challenge.rs`. The `BoardStore` trait gives,
  in place of the bare applied config, the resolved config with its frames
  (name, size, frame count, bytes, hash), and gains a read of a byte range of
  a board's applied frames by name. The stub keeps its behaviour.
- `backend/crates/wire/`: `backend/crates/wire/src/message.rs` (AC-3),
  `backend/crates/wire/src/api.rs` (AC-20),
  `backend/crates/wire/src/fixtures.rs`, `backend/crates/wire/src/emit.rs`,
  `backend/crates/wire/src/lib.rs`, a new module for AC-1 and AC-2, and the
  tests `backend/crates/wire/tests/board_limits.rs` (AC-1),
  `backend/crates/wire/tests/messages.rs` (the hello's new field) and
  `backend/crates/wire/tests/round_trip.rs` (the new schemas).
- `backend/crates/workers/` and `backend/crates/assets/`: new (AC-5).
- `backend/crates/screens/`: a new migration, the queries of AC-7 to AC-10
  and AC-15, and the tests `backend/crates/screens/tests/store.rs`,
  `backend/crates/screens/tests/identity.rs` and
  `backend/crates/screens/tests/accounts.rs`, whose hello, apply, release and
  sweep results change shape. `backend/.sqlx/`: the query data.
- `backend/crates/server/`: `backend/crates/server/src/api.rs` (the routes
  and the guard's exception for an upload), `backend/crates/server/src/lib.rs`
  (options), `backend/crates/server/src/catalogue.rs` (AC-14),
  `backend/crates/server/src/board_store.rs`,
  `backend/crates/server/src/accounts.rs` (deleting files after a
  delete-account and in the sweep), a new module for assets,
  `backend/crates/server/README.md`, and the tests
  `backend/crates/server/tests/common/mod.rs`,
  `backend/crates/server/tests/api.rs`,
  `backend/crates/server/tests/boards.rs`,
  `backend/crates/server/tests/accounts.rs`,
  `backend/crates/server/tests/binary.rs` and a new one for assets.
- `backend/Cargo.toml`, `backend/Cargo.lock`, `backend/Dockerfile`,
  `backend/compose.yaml`, `backend/compose-smoke.sh`, `backend/README.md`;
  `deny.toml` only if a new dependency's licence needs an entry.
- `schemas/product/`: regenerated (AC-4, AC-20).
- `tools/schema-types/src/generate.ts`: the four schemas.
  `tools/schema-types/test/schema-types.test.ts`: its count of `api-` schema
  files rises by those of the four that have that prefix.
- `web/src/shared/api/wire.gen.ts` and `web/src/shared/api/index.ts` (AC-20).
  Nothing a person sees in the web app changes.
- `firmware/scripts/gen_fixture_tables.py` and
  `firmware/scripts/test_gen_fixture_tables.py` (AC-4).

The tests that assert 415 and 413 on the JSON routes stay true and stay.

## 5. Design notes *(agent's calls)*

- **The budget is what the board's flash holds.** The partition is 4 MiB.
  3.5 million bytes leave over 512 KiB for the screens and the file system's
  own blocks, and any one asset at its cap fits. It counts the applied
  screen's frames, since they are all a board keeps. Uploads are held on the
  backend and have their own limits (AC-8).
- **3 MB is 3000000 bytes**, the product spec's figure as written. A full
  128 by 64 panel gets 122 frames.
- **An oversized gif is refused, not cut.** The owner picks a smaller
  placement or a shorter gif. Dropping frames silently would change what they
  uploaded.
- **Apply waits for the transcoding.** An error is then the answer to the
  click that caused it, and there is no job to poll. The size is known from
  the upload's frame count, so every limit is checked before any work.
- **Frames for previews are not stored.** A drag in the editor asks for many
  sizes. The browser caches each; storage holds only what a board needs.
- **The original is kept**, because a resize needs it. It may hold a photo's
  metadata, so no route returns it and it goes with the asset.
- **`object_store` is the suggested client.** It has a file and an S3 store,
  ranges, endpoint and instance-role support, under an allowed licence. The
  build must still pass `cargo deny` and link no OpenSSL (spec 217 AC-21);
  another client behind the same trait is fine if it cannot.
- **`x-picker` is an annotation.** JSON Schema ignores a keyword it does not
  know, so a manifest stays a valid schema. `web-assets-and-pickers` can use
  the same keyword for `font` and `color`.

## 6. Verification

- `backend/check.sh` in CI's required `test` check runs AC-22's tests, the
  lints, the licence check and the committed query data.
- `backend/compose-smoke.sh` in the same check starts the stack with the
  asset volume (AC-21).
- `pnpm test` checks the schemas, the fixtures and the generated TypeScript
  (AC-20) and runs the firmware's generator test and host tests with the new
  fixtures in the index (AC-4).
- The review reads the types' documentation against AC-3's contract, the
  READMEs against AC-21, and the log calls of the new code against AC-6 and
  AC-18.
- Nothing is checked on the rig: no firmware reads these messages yet.

## 7. Open decisions

None.
