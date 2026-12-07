# 129. Firmware: an outbound WebSocket over TLS on the networking core, with reconnect and backoff

Status: written 2026-12-05 for issue #433, the planned child
`firmware-relay-client` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). Section 6 says what the HIL rig needs from the maintainer (the rig's
WiFi credentials and the laptop's reachability), asked as a capability
question from this issue and provided by the maintainer on 2026-12-07 on an
existing shared network *(maintainer answer, question #7439584513)*.
Class: product. Domain: firmware (sensitive path:
`.github/workflows/hil.yml`, under `.github/`; process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Rust types are the source of the wire format": milestone
1's relay traffic is a stub and fixes no message shape; "Firmware is tested
on the board"; "Credentials, the board and outside parties") and its planned
child `firmware-relay-client`; [product spec](../../docs/product-spec.md)
sections 3 (two cores: rendering pinned to one, networking to the other; NVS
for identity and WiFi), 4 (an outbound WebSocket over TLS, CBOR messages,
reconnect with backoff; the offline rule; no secrets in firmware) and 12
(milestone 1: relay traffic running concurrently);
[design-tree](../../docs/design-tree.md) R2.Q8 (runtime spike first), R4.Q8
(relay traffic concurrent with rendering) and R4.Q10 (WebSocket over TLS,
CBOR); [spec 106](../106-firmware-project-and-hil/spec.md) (the project, the
console lines, the HIL workflow and harness);
[spec 123](../123-firmware-panel-driver/spec.md) (the task table, core 0 for
networking, the status fields the HIL tests read);
[spec 111](../111-backend-workspace-and-relay-stub/spec.md) (the stub, its
certificates and its events; its section 6 is what this spec starts from);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md).

## 1. Goal

The firmware of spec 123 drives the panel at 60 Hz from core 1 and has no
network. After this spec:

- the board reads a network configuration (WiFi name and passphrase, the
  backend's `wss://` URL, the CA it trusts) that was written to its NVS when
  it was flashed; no image and no build artifact contains any of it;
- on core 0 it joins the WiFi network, opens a WebSocket over TLS to that
  URL, verifies the server against that CA, and keeps the connection alive;
- it receives binary messages, checks each is well-formed CBOR, counts them,
  and sends CBOR messages of its own at a configured rate; nothing in either
  direction is a relay message yet;
- when WiFi or the connection is lost it tries again with exponential
  backoff, for as long as it runs, and rendering keeps its rate throughout;
- it reports the connection on its console, and three new HIL tests run on
  the test board against the stub of spec 111 on the laptop: connect,
  traffic in both directions with the frame rate held, and reconnect after
  the stub is killed, with the frame rate held while it is down.

`runtime-spike-measurement` measures the runtime with this traffic flowing;
`firmware-screen-config` puts real messages and their decoders on this
connection; `firmware-provisioning` replaces the flash-time configuration
with the captive portal and adds the board's identity.

## 2. Out of scope

- **Message families, their types and decoders** (hello, config push and the
  rest of product spec 4): `screen-config-and-type-sharing` and
  `firmware-screen-config`. This spec checks that a received message is
  well-formed CBOR and looks at no value in it (AC-9); what it sends is
  filler (AC-10). Nothing later may depend on either.
- **Provisioning, the SoftAP portal, the claim code, the board's keypair,
  authenticating to the backend, factory reset**: `firmware-provisioning`,
  `board-identity-and-claiming`. The firmware here never writes its network
  configuration and never starts an access point.
- **Trusting the hosted instance** (public CAs, a certificate bundle, a
  default URL): `firmware-provisioning`, which brings the default backend.
  Here the only trust anchor is the configured CA (AC-6).
- **A clock.** The board has no time source in this spec, so certificate
  validity dates are not checked (AC-6); the child that gives the board the
  time turns that check on.
- **OTA, LittleFS, the product's partition table.** AC-14 allows one change
  to the app partition's size and no other.
- **The measurement** (traffic levels, the numbers, the execution mode):
  `runtime-spike-measurement`. The traffic levels of the HIL tests here are
  only enough to show traffic flows.
- **The stub.** Nothing under `backend/` changes. The scheduler, `agents/`,
  `ci.yml`, the sensitive-path list and the security review criteria do not
  change either; `required_checks` stays `[test]`.
- **Telemetry, commands, feeds.** The `net` line of AC-11 is a console line
  for tests, not the telemetry family.

## 3. Acceptance criteria

Definitions. *Portable* code includes no ESP-IDF header and is compiled,
linted and tested by the host project of spec 106 AC-5 and AC-6. *The
network configuration* is the value of AC-1. *The stub* is
`panelator-relay-stub serve` of spec 111. A *message* is one WebSocket data
message after reassembly. *Well-formed CBOR* is as spec 111 section 3
defines it. *The rig file* is the file of AC-15. Static tests are vitest
tests under `tools/hil/test/` and run in `pnpm test`; harness criteria are
tested there with fakes (a fake flasher, serial source, clock and stub), as
in spec 106.

**Configuration** (product spec 3 and 4; the brief's "given at build or
flash time")

- AC-1. **The network configuration is read from NVS, written at flash
  time.** The firmware reads, once at boot, from the default NVS partition,
  namespace `net`:

  | Key | Type | Meaning |
  |---|---|---|
  | `ssid` | string, 1 to 32 bytes | the WiFi network to join |
  | `psk` | string, empty or 8 to 63 bytes | its passphrase (empty: an open network) |
  | `url` | string, at most 255 bytes | `wss://<host>[:<port>]<path>`; the port defaults to 443 |
  | `ca` | string, at most 4000 bytes | one or more PEM certificates: the only trust anchors |
  | `up_hz` | u16, 0 to 100, optional (0) | uplink messages a second (AC-10) |
  | `up_bytes` | u32, 0 to 16384, optional (64) | their content size (AC-10) |

  A portable function checks the values and parses the URL into host, port
  and path: it refuses a missing or out-of-range value, a scheme other than
  `wss` (there is no plaintext mode), an empty host, a port outside 1 to
  65535, a path not starting with `/`, and a `ca` holding no PEM certificate
  block. Given the namespace is missing or the check refuses, then the
  firmware starts no WiFi and no connection, the `net` line reports
  `state=unconfigured cause=config` (AC-11), and everything else runs as in
  spec 123. The firmware never writes, erases or prints any key of this
  namespace. There is no Kconfig option, compiled-in default or console
  command for `ssid`, `psk`, `url` or `ca`: a static test fails when
  `firmware/sdkconfig.defaults` or a `Kconfig` file under `firmware/` names
  an option for any of them.
- AC-2. **Tunables are the build's, read in one place.** The component of
  AC-3 has a Kconfig menu, "Panelator network":

  | Option | Default | Meaning |
  |---|---|---|
  | `PANELATOR_NET_BACKOFF_MIN_MS` | 1000 | first delay of AC-8 |
  | `PANELATOR_NET_BACKOFF_MAX_MS` | 60000 | its cap |
  | `PANELATOR_NET_STABLE_MS` | 10000 | how long a connection is up before it counts as good |
  | `PANELATOR_NET_CONNECT_TIMEOUT_MS` | 15000 | bound on resolve, TCP, TLS and upgrade together |
  | `PANELATOR_NET_PING_MS` | 10000 | interval of the board's own pings |
  | `PANELATOR_NET_IDLE_MS` | 30000 | no frame for this long ends the connection |
  | `PANELATOR_NET_MAX_MSG_BYTES` | 65536 | largest message accepted (1024 to 1048576) |

  One function in one file reads them into a struct; a static test fails
  when `CONFIG_PANELATOR_NET_` appears in any other source file.

**On the networking core** (product spec 3; spec 123 AC-8)

- AC-3. **Everything this spec runs is on core 0.** The ESP-IDF glue is the
  component `firmware/components/net/`. The firmware's own networking work
  runs in one task, `net`, added to the table of `firmware/main/tasks.h` on
  `NET_CORE` and created through `task_create`. `sdkconfig.defaults` pins
  ESP-IDF's WiFi task and its TCP/IP task to core 0 by the options the
  pinned ESP-IDF gives for that (in v5.5 `CONFIG_ESP_WIFI_TASK_PINNED_TO_CORE_0`
  and `CONFIG_LWIP_TCPIP_TASK_AFFINITY_CPU0`), and a static test asserts
  both lines. Given the implementation uses a library client that creates a
  task of its own, then that task is created pinned to core 0, and the
  implementation's dev-log says how; a client that cannot be pinned is not
  used (the WebSocket transport of ESP-IDF's own `tcp_transport`, driven
  from the `net` task, needs no second task). The `core` field of the `net`
  line is the core the code that handles a received frame finds itself on
  when it runs: measured, not copied from the table. Nothing in this spec
  takes a lock the render task takes, calls into the render task, or
  allocates from a pool the render task allocates from per frame.
- AC-4. **Rendering keeps its rate.** Given traffic at the levels of AC-17
  flows, or the connection is down and attempts are being made, or WiFi is
  down, then the content loop of spec 123 AC-9 holds its rate: the HIL
  tests of AC-17 and AC-18 assert it on the board with the tolerances of
  `tools/hil/board.json` `expected.panel`.

**The connection** (product spec 4)

- AC-5. **Joining WiFi.** Given a valid network configuration, then the
  firmware starts WiFi as a station only (no access point) and joins `ssid`
  with `psk`. Given the join fails or the station is disconnected, then it
  joins again after a delay of AC-8, with its own failure count, for as long
  as the firmware runs; `cause` is `wifi_auth` (the access point refused the
  passphrase), `wifi_no_ap` (no such network was found) or `wifi_lost` (any
  other disconnect). Given WiFi is lost while a connection is open, then the
  connection is ended with cause `wifi_lost` and no connection attempt is
  made until an address is held again.
- AC-6. **TLS, verified against the configured CA.** Given the station holds
  an address, then the `net` task resolves the URL's host (an IPv4 literal
  needs no resolving), opens TCP and completes a TLS handshake, version 1.2
  or 1.3, in which the server's certificate chain is verified against the
  certificates of `ca` and nothing else, and the certificate is checked to
  be for the URL's host: a DNS name against the DNS names of the subject
  alternative names, an IP literal against its IP addresses. A failure of
  either ends the attempt with cause `tls`, and no byte of WebSocket or
  application data is sent on a connection whose verification failed. There
  is no option, build flag or configuration value that skips either check: a
  static test fails when `skip_cert_common_name_check`,
  `CONFIG_ESP_TLS_INSECURE` or `CONFIG_ESP_TLS_SKIP_SERVER_CERT_VERIFY`
  appears in a source file under `firmware/main/` or `firmware/components/`
  or is set in `sdkconfig.defaults`. Validity dates are not checked, because
  the board has no clock (section 5): `CONFIG_MBEDTLS_HAVE_TIME_DATE` stays
  unset, and `firmware/README.md` says so. Given the pinned ESP-IDF's TLS
  cannot match an IP address against an IP subject alternative name, then
  the configuration gains an optional key `tls_name` (a DNS name the
  certificate is verified for in place of the URL's host, which is still
  what is dialled), the harness passes that name to `gen-cert --san` beside
  the address, and the dev-log says so; the check is never dropped.
- AC-7. **The WebSocket.** Given the handshake succeeded, then the firmware
  sends an HTTP/1.1 upgrade for the URL's path with no subprotocol and no
  extension, and on `101` the connection is open: `state=connected`, `conns`
  rises by one. Any other answer ends the attempt with cause `upgrade`. The
  whole of resolve, TCP, TLS and upgrade is bounded by the connect timeout
  (cause `timeout`, `resolve`, `tcp`, `tls` or `upgrade` by the step that
  failed). On an open connection the firmware masks what it sends, sends
  only binary data frames, answers a ping with a pong, sends a ping of its
  own every ping interval, and reassembles a fragmented message. Given no
  frame of any kind arrived for the idle time, then it ends the connection
  with cause `timeout`. Given a close frame arrives, then it answers with a
  close and ends the connection with cause `closed`; given the TCP
  connection ends or errors without one, cause `lost`. Given a message
  larger than the maximum message size, then it closes with status 1009 and
  cause `too_big` without ever holding more than that size; given a text
  frame, status 1003 and cause `text`. The receive buffer is allocated once,
  at start, in PSRAM; an open connection allocates nothing per message.
- AC-8. **Reconnect with backoff, for ever.** Every end of a connection and
  every failed attempt is followed by another attempt; the firmware never
  gives up and never resets itself to recover. The delay before it is a
  portable function of the count `n` of consecutive failures (1 for the
  first): `d = min(max, min × 2^(n−1))`, computed without overflow for any
  `n`, and the wait is chosen uniformly at random in `[d/2, d]` from a
  random number passed in. The first attempt after boot, and the first after
  WiFi comes back, is made at once. A connection that stays open for the
  stable time resets the count to 0; one that ends sooner counts as a
  failure, so a server that accepts and drops is not retried at full speed.
  While waiting, `state=backoff`, `attempt` is `n` and `wait_ms` the wait
  chosen. WiFi joins use the same function with a count of their own. Host
  tests cover: with the defaults `d` is 1, 2, 4, 8, 16, 32, 60, 60 seconds
  for `n` 1 to 8; the wait's bounds at the extreme random values; `n` of
  100,000; the reset after a stable connection and its absence after a short
  one.
- AC-9. **Downlink: checked, counted, dropped.** Given a binary message
  arrives, then `rx` rises by one and `rx_bytes` by its length, and a
  portable function checks that it is well-formed CBOR: exactly one data
  item, no bytes after it, nesting of at most 32 levels, with no allocation
  and no recursion deeper than that limit; given it is not, `bad` rises by
  one and the connection stays. The firmware decodes no value and keeps no
  message. The message is handed to one function, `relay_on_message(bytes,
  length)`, whose body here is that check and the counters: it is where
  `firmware-screen-config` puts its dispatch. Host tests cover well-formed
  items of each major type, indefinite-length items, a truncated item,
  trailing bytes, the reserved additional-information values 28 to 30,
  nesting at and past the limit, and an empty message.
- AC-10. **Uplink: filler at a configured rate.** Given `up_hz` is above 0
  and the connection is open, then the firmware sends one binary message
  every `1/up_hz` seconds: one definite-length CBOR byte string of
  `up_bytes` content bytes in its shortest encoding, the mirror of spec 111
  AC-9, whose content means nothing; `tx` and `tx_bytes` count messages and
  their bytes. Given the connection cannot take a message when its tick
  comes, then that tick is skipped and counted in `tx_skipped`: nothing is
  queued, and a slow or dead peer costs no memory. With `up_hz` 0 it sends
  no data message. All sending goes through one function,
  `relay_send(bytes, length)`, which returns false instead of blocking or
  queuing; it is the interface later children send through. A host test
  covers the byte string's head at sizes 0, 23, 24, 255, 256 and 16384.
- AC-11. **The `net` line.** The firmware prints, at every change of
  `state` and once after every status line of spec 106 AC-4, exactly one
  line
  `panelator net state=<s> wifi=<up|down> core=<n> conns=<n> attempt=<n> wait_ms=<n> cause=<token> rx=<n> rx_bytes=<n> bad=<n> tx=<n> tx_bytes=<n> tx_skipped=<n>`,
  where `state` is `unconfigured`, `joining` (WiFi is being joined or
  waited for), `connecting`, `connected` or `backoff`; `wifi` is `up` while
  the station holds an address; `core` is AC-3's (−1 until a frame was
  handled); `conns` counts connections opened since boot; `attempt` and
  `wait_ms` are AC-8's (0 outside `backoff`); `cause` is why the last
  attempt or connection ended (`none` until one did, then one of `config`,
  `wifi_auth`, `wifi_no_ap`, `wifi_lost`, `resolve`, `tcp`, `tls`,
  `upgrade`, `timeout`, `closed`, `lost`, `too_big`, `text`, `internal`);
  the six counters are cumulative since boot and count data messages only.
  The line's text is a portable function computed in integers. Later
  children may add fields at its end, never reorder or remove. The banner,
  the panel line and the status line of specs 106 and 123 are unchanged, so
  a harness of an older commit reads this image and the soak run is as
  before.
- AC-12. **Nothing secret or private is printed.** No line the firmware
  prints, at any log level it is built with, contains `psk`, `ssid`, `url`,
  its host, `ca`, an address the board or the gateway holds, or a message's
  content. ESP-IDF's own WiFi and TLS logging is set so that it prints none
  of them either (its WiFi component logs the network name at its default
  level); the harness's redaction of AC-16 stands behind this, not in place
  of it.
- AC-13. **The decisions are portable.** What the client does on each event
  (WiFi up, WiFi down with its reason, attempt succeeded or failed with its
  step, frame received, message complete, close received, connection lost,
  a tick of the clock) is a portable step function from a state and an
  event to a state and an action (start a join, start an attempt, wait this
  long, send a ping, send a pong, close with this status, drop the
  connection), holding AC-5's and AC-7's rules, AC-8's counts and AC-11's
  fields. The glue of the `net` component performs the actions and feeds the
  events and does nothing else. Host tests drive the function with a fake
  clock through: a clean connect; each failing step with its cause; the idle
  timeout; ping and pong; an announced and an unannounced loss followed by
  the delays of AC-8; WiFi lost while connected and while waiting; an
  oversized message and a text frame; and one simulated day of a server that
  is never there, in which the number of attempts is what the cap gives and
  no counter overflows.
- AC-14. **The image still fits.** Given the application no longer fits the
  app partition of ESP-IDF's default single-app table, then
  `sdkconfig.defaults` selects ESP-IDF's larger single-app table
  (`CONFIG_PARTITION_TABLE_SINGLE_APP_LARGE`) and nothing else about the
  table changes; the product's own table arrives with the children that need
  OTA and LittleFS. Any component fetched for this spec is pinned in its
  `idf_component.yml` by exact version, with `firmware/dependencies.lock`
  updated.

**On the board** (the design's "Firmware is tested on the board")

- AC-15. **The rig file.** The harness reads the rig's network from one
  file on the runner, `$PANELATOR_HIL_RIG_NET` or, unset,
  `~/.config/panelator-hil/rig-net.json`:
  `{ "ssid": "<name>", "psk": "<passphrase>", "host": "<IPv4 address>", "port": 8443 }`,
  `host` being the laptop's address on that network and `port` (optional,
  default 8443) where the stub listens. Given the file is missing, is not
  this shape, is readable by group or others, or names a `host` no interface
  of the machine holds, then the harness starts no stub, flashes the image
  with an empty network configuration, fails `relay-connect` with a message
  naming the path and which of the four it was (never a value from the
  file), and skips the two tests after it. The file is outside the
  repository and no workflow, artifact, log or result carries it; `hil.yml`
  references no secret (a static test fails when `secrets.` appears in it).
- AC-16. **A flashing run gives the board its network, and a stub.** Given a
  flashing run (spec 106 AC-12) with a valid rig file and the stub's binary
  (`run --stub <path>`), then before flashing the harness: runs `gen-cert
  --out <dir> --san <host>` in a new directory of mode 0700 under the
  runner's temporary directory; starts `serve --listen <host>:<port>` with
  that certificate and the traffic of `board.json` (AC-17), and waits for
  its `listening` event; and builds an image of the NVS partition holding
  the namespace `net` with `ssid`, `psk`, `url`
  (`wss://<host>:<port>/relay-stub`), `ca` (the new `ca.pem`), `up_hz` and
  `up_bytes`, using ESP-IDF's NVS partition generator from the image of the
  image file (spec 106 AC-17), sized and placed by the `nvs` entry of the
  build's own partition table (never by a constant). In step 3 of spec 106
  AC-12 it flashes that image with the application, before the reset that
  starts the suite. The NVS partition is written whole, so the board's
  `diag` namespace starts empty, which spec 106 AC-4 already treats as a
  newly flashed image. Whatever the outcome, at the end of the run the stub
  is stopped and the directory, the generator's input and the NVS image are
  deleted. The harness replaces every occurrence of `ssid`, `psk` and `host`
  with `<redacted>` in everything it publishes: the `log`, every test
  message, `reason`, the check run's output and its own stdout. A soak run,
  the `restore` command and the flash-back of spec 106 AC-12 step 6 start no
  stub and write no NVS: between runs the board keeps the last run's network
  configuration, stays on the rig's network and retries the stopped stub at
  the capped delay, so a soak run reads a board whose connection is down.
  `board.json` gains `expected.relay`
  `{ "down_rate": 20, "down_size": 1024, "up_hz": 10, "up_bytes": 256, "min_share": 0.9, "net_core": 0, "backoff_min_ms": 1000, "backoff_max_ms": 60000 }`
  and the timeouts `relay_connect` (60 s), `relay_window` (15 s),
  `relay_lost` (45 s), `relay_down` (20 s) and `relay_reconnect` (90 s).
  `lines.ts` gains a parser for the `net` line; the suite's `board` gains
  the stub: its events so far, `waitForEvent`, `kill()` and `start()`.
- AC-17. **HIL tests `relay-connect` and `relay-traffic`.** The suite's
  order is `boot-banner`, `panel-boot`, `frame-rate`, `relay-connect`,
  `relay-traffic`, `relay-reconnect`. `relay-connect` passes when, within
  the `relay_connect` timeout of the banner, a `net` line with
  `state=connected` was read and the stub emitted `connected`, with no
  `handshake_failed` event before it; otherwise it fails with the last `net`
  line and the stub's last event (redacted), or with AC-15's message. Given
  no banner was seen it is skipped. `relay-traffic`, skipped unless
  `relay-connect` passed, reads for the `relay_window` time and takes the
  first and the last `net` line and every status line in it (at least two of
  each, else it fails saying so). It passes when: both `net` lines have
  `state=connected`, `core` equal to `net_core` and the same `conns`; from
  the first to the last, `rx` rose by at least `min_share × down_rate ×` the
  seconds between them, `rx_bytes` rose by exactly the rise of `rx` times
  the length of one stub message (`down_size` and its CBOR head), `bad` did
  not rise, and `tx` rose by at least `min_share × up_hz ×` those seconds;
  the stub's `stats` over the window show `received` rising by at least
  `min_share × up_hz ×` the window and `malformed` 0; and every status line
  has `fps` within `expected.panel.fps_tolerance` of `content_hz` and
  `frame_us_max` below one content period, with `late` rising by at most
  `expected.panel.max_late` from the first to the last. Otherwise it fails
  with the lines compared.
- AC-18. **HIL test `relay-reconnect`.** Skipped unless `relay-connect`
  passed. The test kills the stub outright (SIGKILL, spec 111 AC-13: an
  unannounced loss) and passes when all of these hold, failing otherwise
  with the step and the lines read:
  1. within the `relay_lost` timeout a `net` line has a `state` other than
     `connected`, with cause `lost`, `closed` or `timeout`;
  2. during the `relay_down` time that follows, with the stub down, at
     least two `net` lines have `state=backoff` with `wifi=up`, their
     `attempt` values rise, and each `wait_ms` lies in `[d/2, d]` for its
     `attempt` by AC-8's rule with the two backoff values of
     `expected.relay`; and every status line read in that time (at least
     two) meets the frame-rate conditions of AC-17;
  3. after the test starts the stub again, on the same address and with the
     same certificate, a `net` line with `state=connected` and `conns` one
     higher arrives within the `relay_reconnect` timeout, the stub emits
     `connected`, and a later `net` line shows `rx` higher than at the
     reconnect.

  The harness tests cover each outcome of AC-15 to AC-18 with the fakes:
  the rig file's four refusals; the NVS image's inputs and where it is
  flashed; the stub started before the flash and stopped, and the files
  deleted, after a pass, a failure and a thrown error; redaction of all
  three values in the result and the check output; a soak run and a restore
  starting no stub and writing no NVS; each pass and fail condition of the
  three tests, including a `net` line of an older image that is absent (a
  failure that says so, not a thrown error).
- AC-19. **The workflow builds the stub it runs.** In
  `.github/workflows/hil.yml` the `build` job, after the firmware build,
  installs the Rust toolchain the repository pins (as `ci.yml` does), runs
  `backend/build-relay-stub.sh` at the commit under test and uploads the
  binary as the artifact `relay-stub-<sha>`, failing when it is missing; the
  `board` job downloads it when the build succeeded, makes it executable and
  passes `--stub`. The triggers and their paths, the two jobs' names,
  `runs-on`, the fork rule, the permissions, the concurrency group and the
  check run are unchanged; no secret, permission or trigger is added; an
  action it adds is pinned by commit SHA; `timeout-minutes` may rise to at
  most 30. The static tests of spec 106 AC-8 still pass, and a new one
  asserts the facts of this criterion. A failed stub build is a failed
  `build` job, which spec 106 AC-11 already reports.
- AC-20. **Documents.** `firmware/README.md` gains: the network
  configuration and its keys; that it is given at flash time and never
  built in, and why; what is verified in TLS and that dates are not, and
  why; the backoff rule; the `net` line with every state and cause; the
  tunables. `tools/README.md` names the three tests, the rig file with its
  shape and mode, and a command, `pnpm -F @panelator/hil run net-config`,
  that writes a network configuration to an attached board from a file of
  the rig file's shape plus `url` and a CA file, for a developer's own
  board. The implementation's dev-log in `dev-logs/` records, from the `hil`
  check on the implementation PR's head, the `net` and status lines the
  three tests read (redacted as published), and the application's size
  against its partition.

## 4. Interfaces and files

The implementation's file scope:

- `firmware/components/panelator_core/` (portable; or a sibling portable
  component, as the plan prefers): the configuration check and URL parser
  (AC-1), the backoff rule (AC-8), the CBOR well-formedness check and the
  byte-string head (AC-9, AC-10), the `net` line's text (AC-11), the step
  function (AC-13).
- `firmware/components/net/` (new): `CMakeLists.txt`, `Kconfig`,
  `idf_component.yml` only if a component is fetched, `include/net.h`
  (`net_start()`, `relay_send`, `relay_on_message`, a snapshot of the
  line's fields), and the glue: the tunables' one file (AC-2), the NVS read
  (AC-1), WiFi (AC-5), the client (AC-6, AC-7).
- `firmware/main/`: `tasks.h` (the `net` entry), `main.c` (start networking
  after the panel; print the `net` line with the status line),
  `CMakeLists.txt`.
- `firmware/sdkconfig.defaults` (AC-3, AC-12, AC-14),
  `firmware/dependencies.lock` if a component is fetched,
  `firmware/test/host/` (the new tests), `firmware/README.md`.
- `tools/hil/`: `board.json`, `src/lines.ts`, `src/config.ts`,
  `src/run.ts`, `src/cli.ts` (`--stub`, `net-config`), new modules for the
  rig file, the stub process, the NVS image and the redaction,
  `src/suite/relay-connect.ts`, `relay-traffic.ts`, `relay-reconnect.ts`,
  `src/suite/index.ts`, and their tests and the static tests of AC-1, AC-2,
  AC-3, AC-6, AC-15 and AC-19 under `test/`.
- `.github/workflows/hil.yml` (sensitive path): AC-19 and nothing else.
- `tools/README.md`; `dev-logs/` (the implementation's log).

Interfaces other work builds on: the namespace `net` and its keys
(`firmware-provisioning` writes the same keys from the portal);
`relay_on_message` and `relay_send` (`firmware-screen-config`); the step
function and the backoff rule; the `net` line (`runtime-spike-measurement`
reads `rx`, `tx` and `conns` beside `fps`); the rig file, `expected.relay`
and the suite's stub control (the measurement sets its own traffic levels
through them).

## 5. Design notes (agent's calls)

- **Flash time, not build time.** The brief allows either. The firmware is
  built on a GitHub-hosted machine and its image is a workflow artifact of a
  public repository; a passphrase compiled in would be published. Product
  spec 4 also says no secrets in firmware. So the image is the same for
  every board and the configuration is written beside it by whoever flashes.
- **The default NVS partition.** Product spec 3 puts WiFi in NVS, and
  milestone 3's portal will write it there. Reading the same keys now means
  provisioning changes who writes them, not how the firmware starts. A
  partition of its own would need a custom partition table two children
  early. Writing the partition whole costs the `diag` count, which a new
  image resets anyway.
- **No console input.** Spec 106 gave the firmware no command parser so
  there is none to secure. Sending credentials over the console would add
  one, on the port whose log is published.
- **A CA per run, in the configuration.** Spec 111 makes a fresh CA with
  `gen-cert` and throws its key away; giving the board `ca.pem` with the
  URL at each flashing run means no certificate is committed, none is long
  lived, and the board trusts exactly the stub of its own run.
- **No date check yet.** A board without a clock cannot tell an expired
  certificate from a valid one; ESP-IDF's default leaves the check off for
  that reason. What is kept is what matters against the wrong server: the
  chain to the configured CA and the host. The gap is stated in the README
  and closed by the child that brings the time.
- **The board's address is an IPv4 literal on the rig.** The board has no
  name service for the laptop on a home network, and the stub's certificate
  takes an IP address as a subject alternative name (spec 111 AC-15).
- **One task, portable decisions.** The connection's behaviour is where the
  bugs of a reconnecting client live (a retry storm, a count that never
  resets, a dead peer never noticed), and the board can show only a few of
  those paths in a 20-minute run. Putting every decision in a step function
  puts all of them under the host tests and the sanitizers; the glue is
  then calls into ESP-IDF, held by `-Werror` and the board, as spec 106
  section 5 has it.
- **Backoff numbers.** One second to a minute, doubling, with the wait drawn
  from the upper half of the delay: a single board recovers from a restart
  of the backend within seconds, a fleet does not arrive in step after an
  outage, and a backend that is gone costs a board one attempt a minute. A
  connection must last ten seconds to clear the count, so an accept-and-drop
  server is backed off from like a refusing one.
- **Skip, never queue.** The uplink mirrors spec 111 AC-11: memory use does
  not depend on the peer. The messages of later children that must not be
  lost are theirs to resend; `relay_send` tells them when it did not send.
- **A separate `net` line.** `firmware-wasm-runtime` also appends fields to
  the status line; two children appending to one line would have to agree
  on an order. A line of its own, printed with each status line, needs no
  agreement and leaves older harnesses reading older fields.
- **The board stays configured between runs.** Erasing the configuration
  after a run would mean a second write of the NVS partition, which would
  also erase the reset count the soak run reads. Left as it is, the board
  between runs is a continuous test of the offline rule's first half:
  rendering with a backend that is not there.
- **Redaction.** The check run's output is public. The firmware prints no
  network name or passphrase, but a library message or a future mistake
  could; the harness knows the three values and removes them from what it
  publishes.
- **The stub is built in the HIL workflow.** Fetching `ci.yml`'s
  `relay-stub` artifact from another workflow's run of the same commit would
  make the HIL run wait on, and find, a run it does not control. Building it
  beside the firmware costs a cached Rust build and keeps the pair at one
  commit.

## 6. What the rig needs (the maintainer's)

The three tests need what no agent can provide (delivery-system design
section 3 item 3; the design's "Credentials, the board and outside
parties"), asked as a capability question from this issue with a credential
request named `hil-rig-wifi`. The credential is the runner's: it lives in
the rig file on the laptop, outside the scheduler's credential store, no
agent or wrapper reads it, and what verifies it is `relay-connect` on the
board, so the implementation adds no entry to `agents/credentials.yaml` and
changes nothing under `agents/`. What is needed:

- the name and passphrase of a 2.4 GHz WiFi network the test board can join
  from where it sits, on which the board can reach the laptop (no client
  isolation between them);
- the laptop's IPv4 address on that network, stable across reboots (a DHCP
  reservation), and inbound TCP on port 8443 allowed from that network by
  the laptop's firewall;
- the rig file of AC-15 holding them, at
  `~/.config/panelator-hil/rig-net.json` with mode 0600, owned by the user
  the runner runs as.

On 2026-12-05 the runner did not have them: `~/.config/panelator-hil/` did
not exist on the laptop, and nothing in the repository, the workflow or the
harness names a WiFi network. The question was asked from this issue, and
the maintainer provided them on an existing shared network: "Done — option
2 (existing network). rig-net.json is in place at ~/.config/panelator-hil/
(700/600), the laptop has a DHCP reservation for its address, and inbound
TCP 8443 is allowed from the local /24 only." *(maintainer answer, question
#7439584513)* On 2026-12-07 the directory was present with mode 0700 and the
file with mode 0600, both owned by the runner's user (seen by listing only;
no agent read the file). What follows from the answer:

- The network is the maintainer's shared network, not one set aside for the
  rig, so its passphrase is worth more than a test network's: the redaction
  of AC-16 and the rule that no workflow, artifact, image or published log
  carries a value of the rig file are what keep it on the laptop and the
  board, and the security review of `hil.yml` checks them.
- The laptop's firewall admits TCP 8443 from the local /24 only, so the
  stub's port stays the rig file's `port` 8443 (AC-15's default); a harness
  that listened on another port would be refused by that rule. The stub
  binds the port on the laptop's address in the rig file, which the DHCP
  reservation keeps stable, so the stub's certificate is made for that
  address each run as AC-16 says.
- The implementation's `hil` check is expected to conclude `success`; a
  `relay-connect` failure by AC-15's refusals (missing file, bad shape) is
  now a fault in the harness or the rig, reported as spec 106 AC-18 has it,
  not the absence of a capability.

## 7. Verification

- `pnpm test` passes, including the harness tests of AC-15 to AC-18 and the
  static tests (no Kconfig option for a credential; the tunables read in one
  file; the two pinning lines; no option that skips verification; no secret
  in `hil.yml`; the workflow facts of AC-19 and of spec 106 AC-8).
- CI's `test` job passes on the implementation PR: `check-host.sh` builds
  and runs the host tests of AC-1, AC-8, AC-9, AC-10, AC-11 and AC-13 under
  the sanitizers with clang-format and clang-tidy clean, and `build.sh`
  builds the image. The PR's description quotes the log lines showing both,
  and the output of `pnpm test`.
- On the board: the `hil` check on the implementation PR's head concludes
  `success` with the six tests passed, and the dev-log of AC-20 records the
  lines read. Given the check did not report within 30 minutes of the push,
  the dev-log and the PR say so, as spec 106 AC-18 has it, and claim no
  board result.
- The security review covers `.github/workflows/hil.yml`; the PR's
  description states that no workflow, artifact or published log carries a
  value of the rig file, and points to the tests of AC-15 and AC-16 that
  hold it.
- **What no check here sees.** The rig has one network and one correct
  passphrase, so `wifi_auth`, `wifi_no_ap`, a certificate from another CA
  and a certificate for another host are exercised on the host through the
  step function (AC-13) and not on the board; spec 111 AC-17 shows the stub
  refusing a client that trusts another CA. The implementation checks the
  wrong-CA and wrong-host cases once by hand through a dispatched HIL run
  whose harness is given a second `gen-cert` output as `ca`, and a `--san`
  that is not the dialled host, records the `cause=tls` lines in the
  dev-log, and leaves no such switch in the workflow.

## 8. Open decisions

None.
