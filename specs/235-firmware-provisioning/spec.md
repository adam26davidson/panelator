# 235. Firmware: first-boot identity, the SoftAP captive portal and the claim code on the panel

Status: written 2026-12-12 for issue #444, the planned child
`firmware-provisioning` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended four units of
[182-firmware-relay-client](../182-firmware-relay-client/spec.md): AC-1 and
AC-2 (by AC-15 here), AC-3 (by AC-6 and AC-15 here) and AC-5 (by AC-15 here); and two
units of [224-firmware-screen-config](../224-firmware-screen-config/spec.md):
AC-6 (by AC-5 here) and AC-10 (by AC-10 here). Both specs are built (issues
#433 and #440 closed), so the marks are plain and this spec's build carries
them out.
Class: product. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Geometry is configuration", "Rust types are the source of
the wire format", "Firmware is tested on the board", "Checks arrive with the
layer", "Credentials, the board and outside parties") and its planned child
`firmware-provisioning`;
[product spec](../../docs/product-spec.md) sections 2 (one board
definition), 3 (NVS for identity and WiFi, two cores), 4 (identity: a
keypair made on first boot, no secrets in firmware, claiming by a short code
shown on the panel, re-claiming after a factory reset from the web or a
physical hold that wipes key and WiFi), 4.1 (the SoftAP captive portal, the
AP name and a QR code that joins it, the claim code until claimed, then the
name and a tick, the hidden backend URL field defaulting to the hosted
instance) and 12 (milestone 3);
[design-tree](../../docs/design-tree.md) R1.Q4 (SoftAP captive portal, not
BLE), R3.Q13 (board identity) and R7.Q7 (provisioning UX);
[ADR 0031](../../docs/decisions/0031-board-key-proved-by-signed-challenge.md)
(the P-256 key, the signed challenge, the claim code, release);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md) (the CBOR
shape, an unknown type skipped);
[spec 232](../232-board-identity-and-claiming/spec.md) (the relay messages
`challenge`, `auth`, `claim_code`, `claimed`, `factory_reset`, the signed
bytes, the endpoint `/relay`, the board name rule);
[spec 182](../182-firmware-relay-client/spec.md) (the network configuration,
the connection, the rig's network file);
[spec 224](../224-firmware-screen-config/spec.md) (the hello, the decoder and
its fixture tests, the screen store, apply and boot, the stub's
`--push-screen`, the screen tests on the rig);
[spec 225](../225-rig-relay-peer-in-milestone-2/spec.md) (milestone 3
children choose their rig's peer).

## 1. Goal

A board out of the box becomes a board in an account with nothing but a
phone, and holds an identity no one else can take:

- on its first boot the board makes a P-256 key, keeps it in NVS, and
  answers the relay's challenge with a signature by it (ADR 0031);
- while it has no network configuration it runs a WiFi access point of its
  own with a captive portal, and its panel shows the access point's name,
  password and a QR code that joins it; the portal takes the WiFi network,
  its password and, under "Advanced", the backend's address, defaulting to
  the hosted instance;
- once WiFi works and the backend says the board is unclaimed, the panel
  shows the claim code until the board is claimed, then the board's name and
  a tick until a screen arrives;
- a factory reset, sent by the backend (the web's action) or made by holding
  the board's button for 10 seconds, wipes the key, the WiFi and the stored
  screen, and the board starts again as new;
- what the rig can do without a person is tested on it: the key made and
  kept, the challenge answered, the code and name received and drawn, the
  reset from the relay and from the button, the portal started.

## 2. Out of scope

- **Driving the portal over the air on the rig.** The runner's laptop would
  have to leave its own network to join the board's; the portal's logic is
  tested on the host here and its start on the rig, and
  `hil-provision-claim-push` adds what the harness needs to drive it.
- **The backend.** Spec 232 built the relay's side; nothing under
  `backend/` changes except the relay stub, which gains options as test
  equipment (AC-18). Running the rig against the backend is
  `hil-provision-claim-push`.
- **The web app** (claiming by the code, the factory-reset action):
  `web-login-and-boards`.
- **The time of day and certificate dates**: `firmware-board-time`. Dates
  stay unchecked as spec 182 left them.
- **Re-opening the portal when the stored network stops working.** The
  product spec has re-provisioning go through a factory reset; a later spec
  may add a way to change the network that keeps the key.
- **A CA certificate entered in the portal.** A board provisioned through
  the portal trusts ESP-IDF's common CA bundle (AC-15); a CA written at
  flash time, as the rig does, still works.
- **The hosted instance's address.** No hosted instance exists before
  milestone 5; `hosted-instance-deploy` sets the image's default (AC-9).
- **Flash encryption and NVS encryption**, OTA, and a release build's
  choice of live scene: later children (`firmware-ota`,
  `firmware-release-workflow-and-signing`).
- Any change to `AGENTS.md`, the root `package.json`,
  `pnpm-workspace.yaml`, `agents/`, the sensitive-path list or the review
  criteria.

## 3. Acceptance criteria

Terms. *Portable* code includes no ESP-IDF header and is built and tested by
`firmware/scripts/check-host.sh` (spec 224). *The board's panel* is the
panel configuration's total width and height (spec 123 AC-2). *base64url*
and *canonical base64url of n bytes* are spec 232's. *The Crockford
alphabet* is `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. *The signed bytes* of a
nonce are the ASCII text `panelator-relay-auth-v1`, one byte `0x00` and the
32 bytes of the nonce (spec 232 AC-5). *A key's fingerprint* is the first 16
hexadecimal characters, lower case, of the SHA-256 of the 65-byte SEC1
uncompressed public point. *The stub* is `panelator-relay-stub serve`. *A
setup screen* is one of `portal`, `code`, `claimed` and `reset` (AC-10,
AC-11). *Networking starts* at the moment of spec 182 AC-9.

**Identity**

- AC-1. **The key is made once and kept in NVS.** When networking starts,
  after the WiFi driver has started (so that the hardware random number
  generator draws on the radio's entropy, as ESP-IDF requires for true
  random numbers), the board reads the blob `p256` of NVS namespace
  `identity`: the private scalar of a P-256 key, 32 bytes big-endian.
  - Given none, then a key is made with mbedTLS on `secp256r1` from a
    generator seeded by `esp_fill_random`, written and committed, and the
    line is `panelator identity state=created key=<fingerprint>`.
  - Given 32 bytes that are a scalar from 1 to n − 1, then the public point
    is computed from it and the line is `state=loaded key=<fingerprint>`.
  - Given a blob of another length or scalar, then a new key replaces it as
    for none, and the line is `state=replaced key=<fingerprint>`.
  - Given NVS cannot be opened, read or written, then the line is
    `panelator identity state=failed`, the board answers no challenge this
    boot (AC-2) and renders as before.

  The private key appears in no line, no message and no file; nothing but
  this criterion and AC-12 reads or writes the namespace.

- AC-2. **The challenge is answered.** Given a connection's hello has been
  sent and a `challenge` decodes (AC-3), then the relay task signs the
  signed bytes of its nonce with ECDSA over P-256 and SHA-256, deterministic
  as RFC 6979 gives it (mbedTLS), and sends one binary frame `auth` with the
  65-byte public point and the 64-byte signature (`r` then `s`, 32 bytes
  each, big-endian), and prints `panelator auth key=<fingerprint>
  bytes=<n>`. A frame that cannot be sent closes the connection, which is
  retried as spec 182 AC-6 says. With `identity state=failed` the line is
  `panelator auth state=no-key` and nothing is sent. Each `challenge` is
  answered; the signing runs on the relay task, on core 0.

**Messages**

- AC-3. **The codec of the new messages.** Portable and hand-written, in
  the module of spec 224 AC-3 (allocating nothing, never recursing
  without a bound, reading no byte outside the buffer):
  - a base64url encoder and a decoder that accepts only canonical
    base64url of an expected length;
  - an encoder of `BoardMessage::auth` from the 65 and 64 bytes, writing the
    bytes spec 210 AC-6 fixes (a map of `type`, `public_key`, `signature`
    in that order, definite lengths, shortest heads), returning 0 and
    writing nothing for a point whose first byte is not `0x04` or a buffer
    too small;
  - one decoder of a backend message that reads `type` and then the variant
    it names: `config_push` (spec 224 AC-3, unchanged); `challenge` (the
    nonce's 32 bytes); `claim_code` (the code, matching
    `^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`); `claimed` (the name,
    by spec 232 AC-2's rule: 1 to 32 bytes, each 0x20 to 0x7e, first and
    last not a space); `factory_reset` (a map holding only `type`). Members
    may come in any order. A missing, unknown, repeated or mistyped member
    is `shape`; a text of the right type that breaks a length, pattern or
    canonical-encoding rule is `limit`; the other kinds are spec 224
    AC-3's.

  The board is never more lenient than `decode_backend_message` and the
  types' `validate`: a message the Rust side refuses is refused here.

- AC-4. Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-2: the universal backend-fixture comparison is bounded to firmware-supported schema/type pairs, with unsupported entries handled by its AC-3. **Tested against the fixtures of `schemas/`.** The generator and
  test of spec 224 AC-4 cover the new variants with no fixture copied by
  hand: every accepted `.cbor` fixture of `backend-message.schema.json`
  decodes to the values of its twin (the nonce's bytes being its text
  decoded), every rejected one returns the index's kind
  (`claim-code-lower-case.cbor` included), and for
  `board-message.schema.json` the auth encoder, given the bytes of the
  `auth.json` twin's texts decoded, writes the bytes of `auth.cbor`. Given
  the generated tables hold no accepted fixture of one of the five
  backend types, or no `auth`, then the test fails. Under the sanitizers,
  for each new accepted fixture: every truncation is `malformed`, every
  single-byte change returns a value or a kind; and the 100,000 random
  inputs of spec 224 AC-4 go through the one decoder. The base64url
  functions have host tests at every length class, with padding, `+`, `/`,
  a non-zero unused bit, and a wrong length, each refused.

- AC-5. **Frames from the backend** (amending spec 224 AC-6). The relay
  task decodes every binary frame with the decoder of AC-3 and acts by its
  type: `config_push` as spec 224 AC-6 to AC-11 say; `challenge` by AC-2;
  `claim_code` and `claimed` by AC-10; `factory_reset` by AC-12. A frame
  whose `type` is one of the four new ones but which fails to decode is
  counted (`msg_refused`), printed as `panelator message
  type=<challenge|claim_code|claimed|factory_reset> state=refused
  reason=<kind>`, and dropped; it never closes the connection. A config push
  that fails is counted in `push_refused` as before, and `unknown-type` and
  the stub's filler in `rx_unknown` as before. No line holds a nonce, a
  signature, a code or a name.

**The portal**

- AC-6. Amended by [499-portal-answer-survives-channel-move](../499-portal-answer-survives-channel-move/spec.md) AC-1: the access point starts on the channel of the strongest network its one scan heard on channels 1 to 11, and on channel 1 when there is none. Amended by [280-hil-portal-screen](../280-hil-portal-screen/spec.md) AC-2: an image built with `PANELATOR_FRAME_DUMP` prints, when asked, a frame that may show the portal's password. **The access point** (amending spec 182 AC-3). When networking
  starts and the net line is `config=missing` or `config=invalid
  key=<key>`, then, where spec 182 started no networking, the board starts
  the portal: WiFi in access point and station mode; an access point named
  `panelator-<4 hex>` (the last two bytes of its access point MAC, lower
  case), WPA2-Personal with a password of 8 symbols of the Crockford
  alphabet drawn from the hardware random number generator at each start,
  at most 4 stations, at `192.168.4.1/24` with ESP-IDF's DHCP server; one
  scan for networks, its results (at most 20 names) kept for the page; and
  the servers of AC-7. The line is `panelator portal state=up
  ssid=<name>`, or `panelator portal state=failed step=<wifi|ap|dns|http>`
  when a step fails, after which the board renders as before with no
  network. Its password appears on the panel (AC-11) and in no line.

- AC-7. Amended by [499-portal-answer-survives-channel-move](../499-portal-answer-survives-channel-move/spec.md) AC-2: once the configuration is committed, `GET /` is answered with the connected page and a form `POST /` joins and writes nothing, until the HTTP server stops. **DNS and HTTP.**
  - A DNS server on UDP port 53 of the access point answers each query
    with one question of class IN: an A record `192.168.4.1` with TTL 0 for
    type A, an empty NOERROR answer for any other type. A packet shorter
    than a header, not a standard query, with another question count, a
    name that runs past the packet or holds a compression pointer, or a
    reply that would exceed 512 bytes is dropped unanswered. The reply is
    built by a portable function.
  - An HTTP server (ESP-IDF's `esp_http_server`) on TCP port 80 of the
    access point only: `GET /` answers 200 with the page (`text/html;
    charset=utf-8`, `Cache-Control: no-store`); `POST /` with a body of
    `application/x-www-form-urlencoded` of at most 1024 bytes is the
    submission (AC-8), a larger one 413; every other path or method
    answers 302 to `http://192.168.4.1/`, which is what opens the page on
    a phone that checks for a captive portal.
  - The page is built by a portable function: a form with `ssid` (a text
    field, with the scan's names as a `datalist`), `pass` (a password
    field), and `backend` inside a `<details>` element headed `Advanced`,
    holding the image's default backend (AC-9). With no default in the
    image the `backend` field stands outside `<details>`, empty and
    required. The page has no script and loads nothing else; it is at
    most 8192 bytes; every text it repeats (a scanned name, an entered
    value, an error) is HTML-escaped (`&`, `<`, `>`, `"`, `'`), and the
    password is never repeated.

- AC-8. Amended by [499-portal-answer-survives-channel-move](../499-portal-answer-survives-channel-move/spec.md) AC-2: once the configuration is committed, every `GET /` and every form `POST /` is answered with the connected page until the HTTP server stops, and such a `POST /` joins and writes nothing. Amended by [499-portal-answer-survives-channel-move](../499-portal-answer-survives-channel-move/spec.md) AC-3: the servers and the access point stop 3 seconds after the connected page is sent when the access point kept its channel through the join, and 20 seconds after it otherwise. **The submission.** A portable function reads the form
  (percent-decoding, `+` as a space; each of the three fields at most once,
  any other field refused) and checks it: `ssid` 1 to 32 bytes, `pass`
  empty or 8 to 63 bytes (spec 182 AC-1's rules); `backend` empty, meaning
  the default when the image has one, or `https://<host>[:<port>][<path>]`
  or the same without `https://`, with `<host>` and `<port>` as spec 182
  AC-2 allows them, `<path>` empty or `/`-separated segments with no query,
  fragment or user information and no trailing `/`. The relay URL is
  `wss://<host>[:<port>]<path>/relay` (the endpoint of spec 232 AC-4) and
  must pass spec 182 AC-2's check, 256 bytes included. Then:
  - given a check fails, then the page is answered again with the entered
    `ssid` and `backend` and a message naming the field, and nothing else
    happens;
  - otherwise the station joins the network while the access point stays
    up, for at most 20 seconds. Given it gets an IPv4 address, then `ssid`,
    `pass` and `url` (the relay URL) are written to NVS namespace `net`,
    `ca` is erased from it, and the namespace is committed; the page says
    the board is connected and to look at the panel; 3 seconds later the
    HTTP and DNS servers and the access point stop, WiFi is a station
    only, the line `panelator portal state=done` is printed, and
    networking continues from spec 182 AC-3 with `config=ok` (the net line
    is printed then) without a restart;
  - given the join fails, then nothing is written, the station leaves the
    network, the line is `panelator portal state=join-failed
    reason=<wrong-password|not-found|timeout|other>` and the page says the
    same with the form again; given the NVS write fails, then
    `state=save-failed` and the page says the board could not save;
  - a submission while one is being joined answers 503.

  No line holds the entered network's name, its password or the backend's
  address.

- AC-9. **The default backend.** The Kconfig string
  `PANELATOR_DEFAULT_BACKEND_URL` holds the image's default backend,
  default empty: no hosted instance exists before milestone 5, and
  `hosted-instance-deploy` sets it. `build.sh` passes it from its
  environment as it passes `PANELATOR_LIVE_SCENE`, and refuses, before the
  build, a value AC-8's `backend` rule refuses.

**What the panel shows**

- AC-10. **Which picture is drawn** (amending spec 224 AC-10). A portable
  function chooses, before each frame, the first that applies:
  1. `reset` while the button is held (AC-13);
  2. `code` while a claim code received on the open connection is valid:
     from the `claim_code` until the connection ends or `claimed` arrives
     (a new connection brings a new code);
  3. the running screen, stored or pushed (spec 224);
  4. `portal` while the portal runs;
  5. `claimed` once `claimed` has arrived in this boot;
  6. the live scene, or the pattern, as spec 224 AC-10 has it.

  With `PANELATOR_CONTENT=pattern` the pattern is always drawn and the
  portal still runs. The relay task, the portal and the button hand their
  state to the render task through one small mailbox guarded by a critical
  section that holds no call; the render task never waits for them. A setup
  screen is drawn into the framebuffer when it or its text changes, not on
  every frame. While a setup screen is drawn the live scene's widgets are
  not stepped, and they go on when it ends; a running screen is never
  replaced by `claimed`. The line `panelator setup screen=<none|portal|code|claimed|reset>`
  is printed when the choice changes between a setup screen and anything
  else, and the status line gains at its end, in this order,
  `setup=<none|portal|code|claimed|reset>` and `msg_refused=<n>`. The
  board's name is kept in memory only, never in NVS.

- AC-11. **How each setup screen is drawn.** By portable functions into a
  framebuffer of the board's panel, on black, with the image's Spleen
  fonts: a text is drawn in 8x16 when it fits the width on one line, else
  in 5x8 broken at the width into lines; a line below the panel's bottom is
  not drawn. Text is white; nothing is lit but what is described here.
  - `portal`: a QR code of `WIFI:T:WPA;S:<name>;P:<password>;;`, made by
    the vendored qrcodegen library (Project Nayuki, MIT) at the smallest
    version that holds it, error correction raised to the highest level
    that keeps that version; drawn with a 4-module quiet zone at the
    largest whole scale `s` for which `(size + 8) × s` fits the panel's
    height and width, at the left, centred vertically, the quiet zone and
    the light modules lit white and the dark modules unlit; beside it,
    in the width left, the name and the password in 5x8. Given `s` would
    be 0, then no QR code is drawn, only the two texts.
  - `code`: the code as received (`XXXX-XXXX`), centred.
  - `claimed`: the name, and below it a tick: two green line segments
    filling a square of the text's line height, centred.
  - `reset`: `Reset in <n>` while the hold counts down (`n` the whole
    seconds left), then `Release`.

  No file this spec adds holds 128, 64, a chain length or a driver as a
  literal for the panel.

**Factory reset**

- AC-12. Amended by [438-button-wipe-stack](../438-button-wipe-stack/spec.md) AC-3: the reset line ends with one more field, `stack_min=<n>`, the least free stack of the wiping task in bytes. Amended by [247-firmware-board-time](../247-firmware-board-time/spec.md) AC-8: the wipe also erases and commits NVS namespace `time`, its failure counting in `nvs=`. **The wipe.** Given a `factory_reset` from the relay, or the
  button's hold (AC-13), then the board erases NVS namespaces `identity`
  and `net` and commits them, removes every file under `/storage` (the
  stored screen of spec 224 included; with `storage state=failed`
  nothing), prints `panelator reset source=<relay|button>
  nvs=<ok|failed> storage=<ok|failed|none>`, and restarts with
  `esp_restart`: from the relay at once, from the button once it is
  released. A wipe that fails in part still restarts (the backend sends
  `factory_reset` again to a key it has released, spec 232 AC-5). The
  namespace `diag` and the rest of NVS are kept. The next boot makes a new
  key (AC-1), has no stored screen, and starts the portal (AC-6).

- AC-13. **The button.** The board definition (spec 123) gains the reset
  button: `BOARD_RESET_BUTTON_GPIO` and its level when pressed; for
  `devkit_carrier_a1` GPIO 0, the devkit's BOOT button, pressed low, with
  the internal pull-up. From when the content loop has started (not at
  boot, where BOOT held enters the ROM's download mode) a timer on core 0
  reads it every 50 ms; a portable state machine on the reads, with a
  press counted after two equal reads, decides: held 2 seconds, the line
  `panelator button state=held` and the setup screen `reset`; released
  before 10 seconds, `panelator button state=released held_ms=<n>`, nothing
  wiped, and the screen goes back; held 10 seconds, the wipe of AC-12 at
  once, `Release` on the panel, and the restart when the button is
  released.

**Lines, trust and cores**

- AC-14. Amended by [438-button-wipe-stack](../438-button-wipe-stack/spec.md) AC-3: the reset line ends with one more field, stack_min=<n>. Amended by [280-hil-portal-screen](../280-hil-portal-screen/spec.md) AC-2: an image built with `PANELATOR_FRAME_DUMP` prints, when asked, the panel's frame, which may show the portal's password, the claim code and the board's name. **Lines are portable texts,** written by portable formatters with
  host tests, like spec 182 AC-11's:

  ```
  panelator identity state=<created|loaded|replaced> key=<16 hex>
  panelator identity state=failed
  panelator auth key=<16 hex> bytes=<n>
  panelator auth state=no-key
  panelator message type=<challenge|claim_code|claimed|factory_reset> state=refused reason=<kind>
  panelator claim state=<code|claimed>
  panelator portal state=up ssid=<name>
  panelator portal state=failed step=<wifi|ap|dns|http>
  panelator portal state=<done|save-failed>
  panelator portal state=join-failed reason=<wrong-password|not-found|timeout|other>
  panelator setup screen=<none|portal|code|claimed|reset>
  panelator button state=held
  panelator button state=released held_ms=<n>
  panelator reset source=<relay|button> nvs=<ok|failed> storage=<ok|failed|none>
  ```

  `claim state=code` is printed for each `claim_code` received and
  `claim state=claimed` for each `claimed`. No line holds a private key, a
  nonce, a signature, a claim code, a board name, the portal's password, or
  a network name, password or address entered in the portal.

- AC-15. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-1: an image built with `PANELATOR_EXTRA_CA_FILE` holds that one CA in its bundle beside the common list. **Trust, and the configuration's rules** (amending spec 182 AC-1,
  AC-2, AC-3 and AC-5). `ca` may be absent from NVS: spec 182 AC-2's check then
  returns the configuration with no CA, not `missing`, and the server's
  chain is verified against ESP-IDF's certificate bundle of common CAs
  (`esp_crt_bundle_attach`, the bundle's common list selected in
  `sdkconfig.defaults`), with the same host check against the subject
  alternative names; given `ca`, then against `ca` only, as before. The net
  line `config=ok` gains `trust=<ca|bundle>` at its end. The image holds
  no secret: the static test of spec 182 AC-1 allows exactly one Kconfig
  symbol of this firmware's whose name it would otherwise refuse,
  `PANELATOR_DEFAULT_BACKEND_URL` (AC-9), whose value is a public address.

- AC-16. **Cores and the picture.** The HTTP server's task and the DNS
  task are pinned to core 0 (the DNS task an entry of spec 123's task
  table), so the tasks line's lists and `board.json`'s `core1_tasks` and
  `unpinned_tasks` are unchanged. The render task opens no file and makes
  no network or crypto call. The content rate holds by spec 182 AC-14's
  rule in every status window that begins after a setup screen is drawn.

**Tests**

- AC-17. **Host tests,** run by `check-host.sh` under the address and
  undefined-behaviour sanitizers: the codec and base64url (AC-4); the DNS
  reply for each query type, each dropped case of AC-7 and 100,000 random
  packets of up to 600 bytes (a fixed seed) reading nothing outside their
  buffer; the form reader and checks for every rule of AC-8 at each limit,
  bad percent-encodings, a repeated and an unknown field, and 100,000
  random bodies; the relay URL made from each accepted form of `backend`;
  the page with and without a default, a scanned name holding each of the
  five escaped characters, its size; the choice of AC-10 for every
  combination of its inputs; the button's state machine on a fake clock
  (bounce, a release at 1.9 s, at 9.9 s, a hold to 10 s and its release);
  each setup screen at 128×64, 64×32 and 256×64, where for `portal` the
  modules read back from the frame at each module's centre equal the
  library's matrix, and the library's matrix for one fixed text equals a
  committed matrix made by another encoder (the test file names the
  encoder, its version and the command); and every formatter of AC-14.

- AC-18. Amended by [470-stub-passes-over-filler-before-auth](../470-stub-passes-over-filler-before-auth/spec.md) AC-1: while the answer to a challenge is awaited, the stub passes over a frame that is one definite-length CBOR byte string (the test image's filler) and judges the first frame that is not one. **The stub can challenge and answer** (test equipment).
  `panelator-relay-stub serve` gains:
  - `--challenge` (`PANELATOR_STUB_CHALLENGE`): after a connection's hello
    event, the stub sends `challenge` with 32 bytes from the operating
    system's random source; the next binary frame must arrive within 10
    seconds, decode with `decode_board_message` as an `auth` and pass
    `panelator_relay::service::verify_auth` for that nonce; it prints the
    event `auth` with `conn`, `key_sha256` (64 hex of the SHA-256 of the
    65-byte point) and `valid`, and closes a failure with 4003 (no `auth`
    in time or another message: 1008), sending nothing more;
  - after a valid `auth`, exactly one of `--claim-code <code>` (a code of
    spec 232 AC-1's pattern), `--claimed-name <name>` (a board name of spec
    232 AC-2) or `--factory-reset`, when given, sends that message and
    prints the event `sent` with `conn` and `type`; after `factory_reset`
    the stub closes the connection with 1000;
  - `--push-screen`'s push follows these messages, and is not sent after
    `factory_reset`.

  Each of the three needs `--challenge`, two of them together or an invalid
  value name the problem on stderr and exit with status 2 without
  listening. Without `--challenge` the stub is as specs 111 and 224 make
  it. Its tests cover each event, each close and each exit.

- AC-19. Amended by [484-hil-network-write-stops-stubs](../484-hil-network-write-stops-stubs/spec.md) AC-1: the write of (b) in the middle of a run ends every relay stub before it writes. **The harness.** (a) The serial reader can hold the BOOT button
  for a given time: DTR asserted and RTS released, which through the
  devkit's auto-program circuit holds GPIO 0 low with EN high (the state
  esptool's reset sequence uses to enter download mode, here kept after
  boot), then both released, without resetting the board; a unit test
  with the harness's fakes covers the sequence. (b) The harness can write
  the network configuration image of spec 182 AC-17 alone, with no app
  image, in the middle of a run, and does so at the end of the last test
  of AC-20 whatever its outcome, so that the board ends a run provisioned.
  (c) `tools/hil/board.json` gains the timeouts `auth` and `reset`, the
  button's hold times, and what AC-20's tests expect. (d) The relay stub
  wrapper passes AC-18's options and reads its two events.

- AC-20. Amended by [438-button-wipe-stack](../438-button-wipe-stack/spec.md) AC-4: the reset-button test also fails when the reset line's stack_min is absent or under 1024. **Six HIL tests,** after the screen tests of spec 224, in this
  order, each skipped with a message when the one it starts from did not
  succeed, and failing with the lines seen and the stub's events
  otherwise. The run's NVS image holds no `identity` (spec 182 AC-17), so
  a run's first boot makes a key.
  - `identity-created`: this run's first boot printed `identity
    state=created key=<k>`. The stub is restarted with `--challenge`;
    within `reconnect` the board prints `auth key=<k>` and the stub's
    `auth` event is `valid` with a `key_sha256` that begins with `<k>`.
  - `identity-kept`: the harness resets the board; it prints `identity
    state=loaded key=<k>`, and the next `auth` event is `valid` with the
    same `key_sha256`.
  - `claim-code`: the stub is restarted with `--challenge --claim-code`
    and a fixed code; the board prints `claim state=code` and `setup
    screen=code` (over the screen spec 224's tests left stored), and two
    status windows after it say `setup=code` and hold the content rate.
    The stub is ended; after the board's `relay state=closed` it prints
    `setup screen=none`.
  - `reset-relay`: the stub is restarted with `--challenge
    --factory-reset`; the board prints `reset source=relay nvs=ok
    storage=ok`, then a boot with `identity state=created key=<k2>`
    (`k2` ≠ `k`), `screen source=boot state=none`, `net config=missing`,
    `portal state=up ssid=panelator-<4 hex>` and a status line with
    `setup=portal`.
  - `claim-claimed`: the harness writes the network configuration (AC-19 b)
    and resets the board; the stub runs with `--challenge --claimed-name
    "HIL board"`; the board prints `claim state=claimed` and `setup
    screen=claimed`, and a status line says `setup=claimed`. The stub is
    restarted adding `--push-screen` with the clock screen; the board
    prints `claim state=claimed`, `screen source=push state=applied` and
    `setup screen=none`, and a status line says `setup=none` and
    `screen=config`.
  - `reset-button`: the harness holds BOOT for 3 seconds; the board prints
    `button state=held` then `button state=released held_ms=<n>` (`n` from
    2000 to 4000 within the tolerance in `board.json`), and no reset line.
    It holds BOOT for 11 seconds; the board prints `button state=held`,
    `reset source=button nvs=ok storage=ok`, and after the release a boot
    with a new key, `screen source=boot state=none` and `portal state=up`.

  Unit tests with the harness's fakes cover each test's pass, each failure
  message and each skip.

- AC-21. **Documents.** `firmware/README.md` gains: identity and its NVS
  namespace; the challenge's answer; the portal (the access point, its
  password, DNS, HTTP, the page, the submission, the default backend and
  how a build sets it); the setup screens and their order; the factory
  reset from the relay and the button; trust with and without `ca`; the
  lines and status fields of AC-14 and AC-10; the new tests; and it
  corrects "The network configuration" and "The certificate" to what this
  spec builds. The vendored qrcodegen keeps its licence text beside it.
  `backend/crates/relay/README.md` gains the stub's options and events;
  `tools/README.md` the button hold, the mid-run network write and the new
  tests.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add (each
matched by a glob of `agents/sensitive-paths.txt`):

- `firmware/main/provisioning/` (new): the identity (mbedTLS key, NVS,
  signing), the portal (access point, DNS task, HTTP handlers, the join
  and the NVS write), the wipe's NVS part; new firmware code that uses
  WiFi, sockets, HTTP or the crypto library sits here (firmware README,
  "Sensitive paths").
- `firmware/components/panelator_core/provisioning/` (new): the portable
  DNS reply, form reader and checks, relay URL, page builder, and their
  headers.
- `firmware/main/relay.c`, `firmware/main/relay.h`: the dispatch of AC-5,
  the `auth` frame, the state handed to the render task.
- `firmware/main/net.c`, `firmware/main/net.h`: the portal's start, access
  point and station mode, trust by the bundle.
- `firmware/components/panelator_core/pc_cbor_msg.c`,
  `firmware/components/panelator_core/include/pc_cbor_msg.h`,
  `firmware/components/panelator_core/pc_cbor.c`,
  `firmware/components/panelator_core/include/pc_cbor.h`: the decoder and
  encoder of AC-3, base64url where the plan puts it here.
- `firmware/components/panelator_core/pc_net.c`,
  `firmware/components/panelator_core/include/pc_net.h`,
  `firmware/components/panelator_core/pc_net_lines.c`,
  `firmware/components/panelator_core/include/pc_net_lines.h`: the
  configuration check with `ca` optional, the net line's `trust=`, the new
  lines where the plan puts them there.
- `firmware/main/wasm/`: the render glue only where not stepping the live
  scene under a setup screen needs it.
- `firmware/components/panelator_core/wasm/`, `firmware/components/wasm/`:
  only if drawing the setup screens' text needs an entry point of the text
  code there.
- `tools/hil/`: the button hold in the serial reader, the mid-run network
  write, the stub wrapper's options and events, the six tests in
  `tools/hil/src/suite/`, `board.json`, the static test of
  `tools/hil/test/firmware-net.test.ts` (AC-15), and every unit test.
- `backend/crates/relay/`: the stub's options and events of AC-18, their
  tests and `README.md`.
- `.github/workflows/hil.yml`: only if the build job must pass a new
  variable.

Other files:

- `firmware/components/panelator_core/`: the setup screens' drawing, the
  choice of AC-10, the button's state machine and the formatters, with
  headers under `include/`;
  `firmware/components/panelator_core/third_party/qrcodegen/` (new: the C
  library of Project Nayuki at a pinned release, its licence, unchanged).
- `firmware/components/board/` (`include/board.h`,
  `boards/devkit_carrier_a1.h`): the reset button.
- `firmware/main/main.c`, `firmware/main/render.c`, `firmware/main/tasks.c`,
  `firmware/main/tasks.h`, `firmware/main/CMakeLists.txt`,
  `firmware/main/Kconfig.projbuild` (`PANELATOR_DEFAULT_BACKEND_URL`), a
  button glue file under `firmware/main/`: glue only.
- `firmware/sdkconfig.defaults`, `firmware/sdkconfig.defaults.aot` (the
  bundle, the HTTP server, access point and station mode),
  `firmware/scripts/build.sh`, `firmware/CMakeLists.txt`,
  `firmware/README.md`.
- `firmware/test/host/`: `CMakeLists.txt` and the new tests.
- `backend/Cargo.lock`, only if the stub's options need a crate the relay
  crate does not already use.
- `specs/182-firmware-relay-client/spec.md`,
  `specs/224-firmware-screen-config/spec.md`: the marks only, in this
  spec's PR. `tools/README.md`.

Interfaces others build on: the decoder of AC-3 (each later family adds
its variant beside these); the choice of AC-10 (later children add their
pictures to it); the portal's servers and page (`hil-provision-claim-push`
drives them over the air); `PANELATOR_DEFAULT_BACKEND_URL`
(`hosted-instance-deploy`); the stub's `--challenge` and its siblings, and
the harness's button hold.

## 5. Design notes *(agent's calls)*

- **The stub is the rig's peer here.** Spec 225 left the choice to this
  spec. The backend of spec 232 needs a Postgres the workflow does not
  start, and `hil-provision-claim-push` is the child that runs it on the
  laptop. The stub checks the board's signature with the backend's own
  `verify_auth` and sends messages encoded by the wire crate, so the
  board's hand-written code is tested against the Rust source of the format
  on real hardware.
- **A WPA2 access point with the password on the panel.** An open access
  point would carry the home network's password in clear to anyone in
  range, and would let a neighbour submit their own backend during setup.
  With the password shown only on the panel, joining needs sight of the
  board, and the QR code makes it no harder for a phone.
- **The key is made after the radio starts.** ESP-IDF's random number
  generator gives true random numbers only with an entropy source on, and
  the radio is one; networking starts after the boot measurements, so the
  key is made before any connection needs it. Signatures are deterministic
  (RFC 6979), so no signature depends on the generator at all.
- **The code over a stored screen, the name below it.** A board with a key
  no account holds has one job, to be claimed, so its code comes first; in
  the product an unclaimed board has no stored screen anyway, since every
  reset wipes it. The name and tick mean "ready, waiting for a screen" and
  give way to any screen. Between connecting and the first message the
  board shows what it showed before (the live scene), so the tests of
  milestones 1 and 2, which run against the stub without `--challenge`,
  see the board as they did.
- **The name is not stored.** The backend sends `claimed` on every
  connection (spec 232 AC-6); NVS holds identity and WiFi only, as product
  spec 3 has it.
- **Trust by the common CA bundle.** The board's address may be the hosted
  instance or a self-hoster's, and no CA can be typed on a phone with
  ease. ESP-IDF's bundle of common CAs covers both a hosted certificate
  and a self-hoster's from a public CA. A CA written at flash time still
  pins the board to that CA, which the rig and developers use.
- **The relay URL is derived.** The person types the backend's address,
  the one they open in a browser; the board adds `/relay` (spec 232 AC-4),
  so a self-hoster behind a path prefix works too.
- **The default backend is empty until there is one.** The hosted
  instance's address is set when it is deployed (milestone 5); until then
  the portal asks for the address openly instead of hiding a field with
  nothing in it.
- **GPIO 0 is the button.** The devkit has BOOT on it, unused by the
  panel's pins, and the rig's bridge drives it, so the hold is tested with
  no person. The restart waits for the release, so a button still held
  cannot be read as a request for download mode.
- **qrcodegen is vendored.** It is small, portable C, widely used, and can
  be tested on the host with the rest; a light module is a lit LED, so the
  code has the usual polarity for a phone's scanner.
- **Not here, and why.** NVS encryption: whoever can read the flash holds
  the board already, and flash encryption belongs with the release and OTA
  children. Re-opening the portal on a lost network: the product spec's
  path is the factory reset; a later spec may add one.

## 6. Verification

- `firmware/scripts/check-host.sh` passes: formatting, clang-tidy, and the
  host tests of AC-4 and AC-17 under the sanitizers. Flipping one byte of
  `auth.cbor` in a scratch copy makes AC-4's test fail naming it.
- `backend/check.sh` passes with the stub's new tests (AC-18).
- `pnpm test` passes, including the harness's unit tests (AC-19, AC-20)
  and the static test of AC-15.
- `firmware/scripts/build.sh` builds both modes, each image fits the
  `factory` partition, and a build with `PANELATOR_DEFAULT_BACKEND_URL=ftp://x`
  is refused.
- The `hil` check passes on the implementation PR: the earlier tests as
  before and the six tests of AC-20. The PR's description quotes the
  identity, auth, claim, setup, portal, button and reset lines of that run.
- Scanning the QR code with a phone and submitting the page are not run
  here; `hil-provision-claim-push` drives the portal.

## 7. Open decisions

None.
