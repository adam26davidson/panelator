# 182. Firmware: an outbound WebSocket over TLS on the networking core, with reconnect and backoff

Status: written 2026-12-08 for issue #433, the planned child
`firmware-relay-client` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended [spec 106](../106-firmware-project-and-hil/spec.md)
AC-8, AC-12 and AC-16 (the stub built and handed to the board job, two more
trigger paths, the network configuration written with the image under test,
and the relay rig the suite's tests reach; AC-17 and AC-18 here). Spec 106
is built; its marks are plain, and this spec's build carries them out.
Revised 2026-12-08 in answer to the plan stage, after the first
implementation (PR #777, closed) met the board: the `ca` limit an NVS
string can hold (AC-1, AC-2, AC-17), what the close reason `protocol`
covers with ESP-IDF's WebSocket transport (AC-6, section 5), and a
relay-specific rendering margin measured on the board (AC-13, AC-14,
section 5, section 7).
Class: product. Domain: firmware (sensitive path: `.github/workflows/hil.yml`,
under `.github/`; process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Rust types are the source of the wire format": milestone
1's relay traffic is a stub and fixes no message shape; "Firmware is tested
on the board"; "Credentials, the board and outside parties") and its planned
child `firmware-relay-client`; [product spec](../../docs/product-spec.md)
sections 3 (two cores, networking on one; NVS for identity and WiFi), 4 (an
outbound WebSocket over TLS, CBOR messages, reconnect with backoff; no
secrets in firmware), 12 (milestone 1: relay traffic running concurrently
with rendering) and 13 (host-side unit tests for CBOR; the HIL rig);
[design-tree](../../docs/design-tree.md) R2.Q8 (runtime spike first), R4.Q8
(spike criteria: relay traffic concurrent) and R4.Q10 (WebSocket over TLS,
CBOR); [spec 111](../111-backend-workspace-and-relay-stub/spec.md) (the stub,
its command line, its events and its section 6, what this child starts);
[spec 123](../123-firmware-panel-driver/spec.md) AC-8 (the task table;
networking is core 0) and AC-11 (status fields);
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-11, AC-17 and AC-18 (the
render task, `frame-rate` while the widgets run, the frame numbers);
[spec 106](../106-firmware-project-and-hil/spec.md) (the HIL workflow and
harness);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md).

## 1. Goal

The firmware renders the spike widgets at its content rate on core 1 and has
no network. The stub of spec 111 exists and nothing connects to it. After
this spec:

- the board reads its network configuration (WiFi network, backend URL and
  the CA it trusts) from NVS, where it is written at flash time and never
  built into the image;
- on core 0 it joins the WiFi network, holds one WebSocket over TLS to the
  configured URL, checks the server's certificate against the configured
  CA, sends and receives CBOR frames continuously, and when the connection
  fails or is lost it reconnects with exponential backoff, for ever, without
  restarting;
- the render loop keeps its rate while traffic flows and while the
  connection is down, and nothing of networking runs on core 1;
- the board says what its network does on its console, and the HIL suite,
  with the stub running on the laptop, tests on the test board that the
  board joins WiFi, refuses a server it does not trust, connects, exchanges
  traffic, and reconnects after an announced close and after a silent loss.

The traffic is milestone 1's load, not a protocol: what the board sends is
filler, and what it receives it checks for well-formed CBOR and counts.
Message families, their decoders and the hello are `firmware-screen-config`.

## 2. Out of scope

- **Message types and shapes, decoders, the hello, config push**:
  `screen-config-and-type-sharing` and `firmware-screen-config`. Nothing
  later may depend on what this spec's frames contain (AC-7).
- **Provisioning**: the SoftAP portal, the keypair, authenticating the board
  to the relay, claiming, factory reset: `firmware-provisioning`. Here the
  network configuration is written by a command at flash time (AC-2). The
  later portal may write the same keys (section 5); nothing here binds it to.
- **A clock**: SNTP, time zones, and checking a certificate's validity
  dates (section 5, "No validity dates without a clock").
- **The measurement**: traffic levels for the spike, the numbers, and
  whether a mode holds 60 Hz with traffic: `runtime-spike-measurement`,
  which drives the board and the stub through what this spec adds.
- **OTA, the partition table of the product, LittleFS.** This spec adds no
  partition and no custom table (AC-1).
- **Changes to the stub** (`backend/`) and to `.github/workflows/ci.yml`.
  The stub is used as spec 111 delivers it.
- **The relay task's behaviour when the backend's real relay replaces the
  stub**: `backend-screen-store-and-relay` and `firmware-screen-config`,
  which change the path, the frames and these tests together (section 7).
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  `agents/`, the sensitive-path list, the security review criteria or how
  either is enforced; `required_checks` stays `[test]`.

## 3. Acceptance criteria

Terms. *Portable* code includes no ESP-IDF header and is compiled, linted and
tested by the host project of spec 106 AC-5 and AC-6. *The relay task* is the
task this spec adds. *A frame* is one WebSocket message. *Well-formed CBOR* is
as spec 111 defines it: exactly one data item that is well-formed by RFC 8949
section 3 and Appendix C, with no bytes after it. *The stub* is
`panelator-relay-stub` of spec 111. *The rig's network file* is the file of
AC-17 on the runner.

**Configuration**

- AC-1. Amended by [235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-15: `ca` may be absent, and the static test allows the one Kconfig symbol `PANELATOR_DEFAULT_BACKEND_URL`, a public address. **The network configuration lives in NVS, never in the image.**
  The firmware reads, from NVS namespace `net` of the default `nvs`
  partition, the keys `ssid` (string, 1 to 32 bytes), `pass` (string, empty
  for an open network or 8 to 63 bytes), `url` (string, at most 256 bytes)
  and `ca` (string, one or more PEM certificates, at most 3999 bytes, the
  most an NVS string holds beside its terminating NUL; section 5). All four
  are NVS strings, read with `nvs_get_str`. No
  source file, `sdkconfig.defaults`, Kconfig default or build script holds a
  WiFi name, a password, a backend URL or a certificate (a static test
  fails when a file under `firmware/` outside `firmware/test/host/` contains
  `BEGIN CERTIFICATE`, `CONFIG_ESP_WIFI_SSID`, `CONFIG_ESP_WIFI_PASSWORD`,
  or a Kconfig symbol of this firmware's whose name contains `WIFI`, `SSID`,
  `PASS`, `URL` or `CA_`). The partition table is unchanged: ESP-IDF's default table, or
  given the image no longer fits its 1 MB app partition, ESP-IDF's stock
  large single-app table selected in `sdkconfig.defaults` as spec 128 AC-11
  allows; no custom table is added.
- AC-2. Amended by [235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-15: an absent `ca` is not `missing`, and the configuration is then returned with no CA. **The URL and the check of the configuration.** `url` is
  `wss://<host>[:<port>]/<path>`, where `<host>` is an IPv4 literal or a DNS
  name (letters, digits, `-` and `.`, at most 253 bytes), `<port>` is 1 to
  65535 (default 443) and `<path>` is at least `/`; any other scheme
  (`ws://` included), user information, a query, a fragment or an IPv6
  literal is refused. A portable function takes the four values (each
  possibly absent) and returns either the parsed configuration or the name
  of the first key that is missing or invalid. Given the namespace or any
  key is absent, the result is `missing`; given a key is invalid, `invalid`
  with that key. Host tests cover every rule above, URLs at each length
  limit, and a CA of 3999 bytes (valid) and of 4000 bytes (`invalid` with
  key `ca`). *(agent's call)*
- AC-3. Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-14: `up_rate` is the rate in force, 0 given `trust=bundle`. Amended by [235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-6 and AC-15: with `missing` or `invalid` the board starts its captive portal instead of no networking, and prints the net line again once the portal has saved a configuration; `config=ok` gains `trust=<ca|bundle>` at its end. **The net line.** Once per boot, when networking is to start (AC-9),
  the firmware prints exactly one line, a portable text:
  - `panelator net config=ok host=<host> port=<n> path=<path> up_rate=<n> up_size=<n> max_down=<n>`,
    or
  - `panelator net config=missing`, or
  - `panelator net config=invalid key=<ssid|pass|url|ca>`.

  With `missing` or `invalid` networking does not start, nothing else of
  this spec runs, and rendering and the status line go on as before (with
  `net=off`, AC-12). No line the firmware prints and no log line at any
  level contains the WiFi name, the password, the CA's text or any frame's
  content.

**The connection** (product spec 4)

- AC-4. **WiFi on core 0, writing nothing to flash.** With `config=ok` the
  firmware starts ESP-IDF's WiFi station with the configured network
  (WPA2-Personal or stronger accepted when `pass` is set, open when it is
  empty), with the driver's storage set to RAM, so that joining, losing and
  rejoining the network write nothing to flash while the render loop runs.
  ESP-IDF's WiFi task, its network stack task (`tcpip`) and its default
  event loop task are pinned to core 0 by `sdkconfig.defaults`. Given the
  station is disconnected, then it tries to rejoin with the backoff of AC-6
  and prints `panelator wifi state=down reason=<n>` (ESP-IDF's disconnect
  reason code) once per loss; given it has an IPv4 address, then
  `panelator wifi state=up ip=<a.b.c.d> rssi=<dBm>`.
- AC-5. Amended by [235-firmware-provisioning](../235-firmware-provisioning/spec.md) AC-15: with `ca` absent the chain is verified against ESP-IDF's bundle of common CAs, with the same host check. **One WebSocket over TLS, from a task of the table.** The relay task
  is an entry of spec 123's task table, pinned to core 0 and created through
  its one function. It is the only code that opens the connection, which is
  built on ESP-IDF's `tcp_transport` (its WebSocket transport over its SSL
  transport), so that no library creates a task of its own (section 5).
  Given WiFi is up, the relay task resolves the host, opens TCP, completes a
  TLS 1.2 or 1.3 handshake in which the server's certificate chain is
  verified against `ca` only (no built-in CA bundle, no global CA store) and
  the URL's host must be among the certificate's subject alternative names
  (as a DNS name, or as an IP address for an IPv4 literal), then sends the
  HTTP/1.1 upgrade for `<path>` with no subprotocol and no extension. Given
  the upgrade is answered 101, then the connection is up and the firmware
  prints `panelator relay state=connected attempt=<n> ms=<n>`, `ms` the time
  from the start of the attempt to the 101. There is no plaintext mode and
  no option that skips verification.
- AC-6. **Reconnect with backoff, for ever.** A portable rule gives the wait
  before attempt `n` (counted from 1 since the last reset of the count) from
  `n` and a random 32-bit value: the ceiling `c = min(30,000, 1,000 × 2^(n-1))`
  milliseconds and a wait uniform in `[c/2, c]`. The first attempt after
  boot, and the first after WiFi comes up, wait nothing. The count is reset
  when a connection has stayed up for 10 seconds. Given an attempt fails,
  then the firmware prints
  `panelator relay state=retry attempt=<n> error=<token> in_ms=<n>`, the
  token being `dns`, `tcp`, `cert` (the server's certificate failed
  verification against `ca`, or its names do not include the host), `tls`
  (any other handshake failure), `upgrade` (anything but 101), `timeout` (no
  answer within 10 seconds at any step) or `wifi` (WiFi went down during the
  attempt). Given the connection ends, then the firmware prints
  `panelator relay state=closed reason=<token> code=<n> after_s=<n>`
  (`peer_closed` with the peer's close code, `peer_lost` for a TCP end
  without a close frame, `timeout`, `too_big`, `text_frame`, `protocol`,
  `wifi`; `code` 0 when no close code was received) and starts the next
  attempt by the same rule. `protocol` covers the violations of RFC 6455 by
  the peer that ESP-IDF's WebSocket transport reports or that its readers
  (opcode, payload length, FIN) let the relay task see: an unknown or
  reserved opcode, a control frame that is fragmented or whose payload is
  over 125 bytes, and an invalid close payload (1 byte long, or a close code
  RFC 6455 section 7.4 does not allow). A masked frame from the server is
  not among them: the transport unmasks it and gives no mask bit, so the
  board accepts it like an unmasked one. This is a known deviation from RFC
  6455 section 5.1 (section 5); no test sends a masked frame. *(agent's
  call)*
  Attempts never stop, never restart the board, and the WiFi loss of AC-4
  pauses them until WiFi is up again. The rule is tested on the host with a
  fake random source: the ceilings for attempts 1 to 8 (1, 2, 4, 8, 16, 30,
  30, 30 seconds), both ends of the range for each, no overflow at attempt
  2^31, and the reset.
- AC-7. Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-5 and AC-6: the first frame of every connection is the hello, the filler's default rate is 0, a received frame is decoded as a backend message, and the receive buffer is PSRAM's with `max_down` 65536 by default. **The traffic: filler up, well-formed CBOR down, never
  interpreted.** While the connection is up:
  - *Up.* Amended by [309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md) AC-14: given `trust=bundle` no filler is sent, whatever rate was built. The relay task sends one binary frame every `1/up_rate` seconds
    on the deadline grid of spec 123 AC-9's pacing rule (a frame whose
    deadline has passed while a send was blocked is skipped, never sent in
    a burst), each a CBOR definite-length byte string of `up_size` filler
    bytes in its shortest encoding. `up_rate` (Kconfig
    `PANELATOR_RELAY_UP_RATE`, 0 to 100, default 5) and `up_size`
    (`PANELATOR_RELAY_UP_SIZE`, 0 to 4096, default 64) are the build's.
    With rate 0 nothing is sent. The filler means nothing and may change.
  - *Down.* Given a binary frame of at most `max_down` bytes
    (`PANELATOR_RELAY_MAX_DOWN`, 256 to 65536, default 16384), then it is
    counted with its bytes, counted as malformed as well when it is not
    well-formed CBOR, and dropped; no value in it is read. The receive
    buffer is allocated once, from internal RAM, before the first attempt.
    Given a larger frame, then the board closes with status 1009 (reason
    `too_big`); given a text frame, 1003 (`text_frame`); in either case it
    reconnects by AC-6.
  - *Control.* A ping is answered with a pong. Given nothing (data, ping or
    pong) has arrived for 10 seconds, then the board sends a ping; given
    nothing for 30 seconds, then the connection is closed with reason
    `timeout`. Both are constants a host test can read.

  The well-formedness check and the byte-string head are portable, the check
  allocating nothing and recursing nowhere: nesting deeper than 64 levels
  counts as malformed. Host tests cover them as spec 111 AC-17 covers the
  stub's: frames at content sizes 0, 23, 24, 255, 256, 65535 and 65536
  have the right length and pass the check; items of every major type pass;
  truncated items, trailing bytes, reserved additional-information values,
  indefinite-length items with a wrong chunk type, and nesting past the
  limit fail; and under the sanitizers no input of up to 4096 random bytes
  (a fixed seed, 100,000 inputs) reads outside its buffer.

**Rendering is not touched** (product spec 3, 12.1)

- AC-8. **Nothing of networking on core 1.** Every task the firmware
  creates for networking is in the task table on core 0 (spec 123 AC-8's
  static test still holds), and ESP-IDF's networking tasks are pinned as
  AC-4 says. After WiFi first comes up, the firmware prints once
  `panelator tasks core1=<name>,<name>... any=<name>,...` (`any=` empty when
  none), naming every task pinned to core 1 and every task with no affinity,
  from FreeRTOS's task list. The render task shares no lock with the relay
  task; the counters the status task reads from the relay task are atomic or
  copied under a critical section no longer than the copy.
- AC-9. **Networking starts after the boot measurements.** The relay task is
  created when the render task signals that its content loop has started
  (after spec 128's conformance run and budget check, or at once with the
  pattern), so the frames and the budget line of spec 128 AC-10 are measured
  as before. The net line of AC-3 is printed then.
- AC-10. **A lost network never stops the picture.** Given WiFi down, the
  server refusing, the handshake failing or the connection lost, then the
  render loop runs on, the board does not reset, and the status line's
  `resets` does not change. Nothing on the render task waits for anything
  of networking.

**What the board says**

- AC-11. **Lines are portable texts.** The lines of AC-3 to AC-8 are
  portable functions tested on the host for fixed inputs, including the
  longest host, the largest counters, and a buffer one byte short (which
  writes nothing past it and returns -1, as spec 128's line functions do).
- AC-12. **The status line reports the network.** The status line keeps
  every field it has, in order, and gains at its end
  `net=<off|down|wifi|up> connects=<n> rx=<n> rx_bytes=<n> rx_malformed=<n> tx=<n> tx_bytes=<n> tx_skipped=<n>`:
  `net` is `off` without a valid configuration, `down` while WiFi is not
  up, `wifi` while WiFi is up and the connection is not, `up` while it is;
  `connects` the connections made since boot; `rx` and `rx_bytes` the data
  frames received and their payload bytes, `rx_malformed` those of them not
  well-formed, `tx` and `tx_bytes` those sent, and `tx_skipped` the up
  frames skipped by AC-7, all since boot. The harness's parser reads them
  when present; a line of an older image parses as before.

**On the board** (the design's "Firmware is tested on the board")

- AC-13. Amended by [183-flip-wait-outside-the-frame](../183-flip-wait-outside-the-frame/spec.md) AC-2, applying once 183 is built: `core1_tasks` also names `present`, the panel's flip task. **What the suite expects is configuration.** `tools/hil/board.json`
  gains `expected.relay`:
  `{ "path": "/relay-stub", "down_rate": 20, "down_size": 1024, "up_rate": 5, "up_size": 64, "rate_tolerance": 0.1, "fps_tolerance": 1.5, "down_s": 15, "core1_tasks": ["render", "IDLE1", "ipc1"], "unpinned_tasks": [] }`
  (`fps_tolerance` the relay margin of AC-14, in frames a second; section
  5 *(agent's call)*) and the timeouts `wifi` (45 s, from the conformance line, or from the
  runtime line when none), `relay_connect` (45 s), `reconnect` (45 s) and
  `liveness` (45 s). `core1_tasks` and `unpinned_tasks` list what may be on
  core 1 or unpinned: the implementation sets them to the tasks the board
  actually shows that ESP-IDF cannot pin otherwise, and `firmware/README.md`
  gives each one's reason. `lines.ts` gains parsers for the lines of AC-3 to
  AC-8.
- AC-14. **The rendering rule.** The relay tests judge rendering over a
  *window*, two consecutive status lines, against the *baseline*, the
  window `frame-rate` judged (spec 123 AC-14, spec 128 AC-17), taken while
  WiFi is up and no server is running. Given no placement line was seen (the
  pattern runs), the window passes by spec 123 AC-14's rule. Given the
  widgets run, the harness computes, with `panel` and `relay` the objects
  `expected.panel` and `expected.relay` of `board.json`:
  - `base_fps`, the lower `fps` of the baseline's two lines, and
    `base_late`, the baseline's second line's `late` less its first's;
  - for the window, `d_late` its second line's `late` less its first's, and
    `d_s` its second line's `uptime_s` less its first's;

  and the window passes when all of these hold:
  - its second line's `frames` is greater than its first's;
  - in each of its two lines, `fps <= panel.content_hz + panel.fps_tolerance`
    (the ceiling keeps the panel's tolerance: the loop never runs ahead of
    its rate);
  - in each of its two lines, `fps >= base_fps - relay.fps_tolerance`;
  - `d_late <= base_late + panel.max_late + relay.fps_tolerance × d_s` (a
    loop `relay.fps_tolerance` frames a second slower misses that many more
    deadlines of the content grid each second).

  `relay.fps_tolerance` is a regression allowance for this child's tests:
  it holds that traffic and reconnecting cost the render loop no more than
  the measured cost of the shared caches (section 5). It sets no frame
  rate the product holds; whether a mode holds a stable 60 Hz with traffic
  is `runtime-spike-measurement`'s judgment (section 2; v0 build design
  section 5), which may tighten or replace the margin. `frame-rate`, the
  pattern's rule and spec 128 AC-17 are unchanged. *(agent's call)* A
  failing window fails the test with the window's two lines
  and the baseline's. Given `frame-rate` had no window (it was skipped), the
  relay tests judge no rendering and say so in their message.
- AC-15. Amended by [356-relay-reads-only-what-has-arrived](../356-relay-reads-only-what-has-arrived/spec.md) AC-4: `relay-traffic` also fails when the board's longest read since its last status line reached one up slot. Amended by [276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md) AC-4 and AC-5: `relay-traffic` passes over a window whose only faults are rate faults while the link is degraded, and `relay-reconnect` sends its first SIGTERM on a settled link and a close that is missing on a degraded link fails with the cause `link`. Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-18: what the stub received includes each connection's hello, and the rig's image is built with the filler's rate 5. **Five HIL tests,** after `runtime-steady`, in this order. Each is
  skipped with a message when the line or test it starts from did not
  succeed, and fails with the lines seen and the stub's events otherwise.
  - `wifi-join`: within the `wifi` timeout the net line says `config=ok`
    with the URL the harness wrote, and a `wifi state=up` line follows.
  - `net-cores`: within 10 s of `wifi state=up` the tasks line arrives, and
    every task it names under `core1=` is in `core1_tasks` and every task
    under `any=` in `unpinned_tasks`.
  - `relay-connect`: the harness starts an *impostor* stub (a certificate
    from a second CA, with the same subject alternative names) and, within
    `relay_connect`, a `relay state=retry ... error=cert` line arrives and
    the impostor emits `handshake_failed`; then it stops the impostor
    (SIGTERM), starts the stub of the run, and within `relay_connect` a
    `relay state=connected` line arrives and the stub emits `connected`.
  - `relay-traffic`: with the stub at `down_rate` and `down_size`, the first
    window whose two status lines both say `net=up` with `connects`
    unchanged, after the first status line following `connected`: `rx` rose
    by at least `(1 - rate_tolerance) × down_rate × (Δuptime_s - 1)`,
    `rx_malformed` did not rise, `rx_bytes` rose by exactly the frames'
    payload (`down_size` plus its head, 3 bytes at 1024) times the rise of
    `rx`, `tx` rose by at least `(1 - rate_tolerance) × up_rate × (Δuptime_s - 1)`;
    the stub's latest `stats` shows `malformed` 0 and `received_bytes` equal
    to `received` times `up_size` plus its head; and the window passes the
    rendering rule.
  - `relay-reconnect`, in two parts. *Announced close*: the harness sends
    the stub SIGTERM; within 10 s a `relay state=closed reason=peer_closed code=1001`
    line arrives; it keeps the stub down for `down_s`, and every window
    whose two lines both say `net=wifi` passes the rendering rule (there is
    at least one); it starts the stub again, and within `reconnect` a
    `relay state=connected` line arrives and the next status line's
    `connects` is one higher. *Silent loss*: the harness sends the stub
    SIGSTOP (the TCP connection stays open and nothing arrives); within
    `liveness` a `relay state=closed reason=timeout` line arrives; it sends
    SIGKILL, starts the stub again, and within `reconnect` a
    `relay state=connected` line arrives. Across the whole test `resets` and
    the banner do not change (no banner line is seen).

  Whatever the outcome, the harness kills every stub it started before it
  writes its result. The harness tests cover every pass and fail of the five
  tests with the fake serial source and a fake relay rig (AC-16), including
  an older image's status line without the new fields (a failure saying the
  fields are missing, not a thrown error).
- AC-16. **The relay rig in the harness.** `tools/hil/src/relay-stub.ts`
  holds the one interface through which the harness and its tests reach the
  stub: generate a certificate pair (the stub's `gen-cert`) into a directory
  of the run, start the stub with given options on the rig's address and
  wait for its `listening` line, read its events, send it SIGTERM, SIGSTOP
  or SIGKILL, and stop every stub it started. Its real implementation spawns
  the binary given by `--relay-stub <path>`; the tests use a fake. The
  suite's tests reach it as `board.relay` (amending spec 106 AC-16). The
  harness's tests and the fake need no network and no binary.
- AC-17. Amended by [255-soak-reset-count-survives-reflash](../255-soak-reset-count-survives-reflash/spec.md) AC-3: the `net-config` command takes the board lock and, when a carried count exists, reads the board's status line before it writes. **The rig's network file and the network configuration at flash
  time.** The rig's network file is `$PANELATOR_HIL_NET`, default
  `~/.config/panelator-hil/rig-net.json`, the file the maintainer put on the
  runner (section 6): `{ "ssid": "...", "psk": "...", "host": "<IPv4>", "port": <n> }`.
  `ssid` is 1 to 32 bytes, `psk` empty (an open network) or 8 to 63 bytes,
  `host` an IPv4 literal (the laptop's reserved address on the rig's
  network), `port` an integer from 1 to 65535 (8443 on the rig); a key
  missing, of another type or out of range, or any other key, makes the file
  malformed. The harness refuses a file that others or the group may read,
  a directory holding it that others or the group may enter, and a
  malformed file, naming the path and the problem (the key, never its
  value). The harness writes no network file and keeps no copy of it. In a
  flashing run, before the flash (amending spec 106 AC-12 step 3), the
  harness: generates the run's certificates with `--san <host>` in a new
  directory of mode 0700; writes a CSV of namespace `net` in which every
  key is an NVS string (`ssid`, `pass` the file's `psk` and `url`
  `wss://<host>:<port><path>` as rows of type `data` and encoding
  `string`; `ca` as a row of type `file` and encoding `string` naming the
  run's `ca.pem`, which the generator reads into a string; given that
  `ca.pem` is over 3999 bytes, then nothing is written to NVS and
  `wifi-join` fails naming its size) *(agent's call)* and turns it into an image the size of the `nvs` partition with
  the NVS partition generator of the pinned image (spec 106 AC-17), in that
  directory; reads the `nvs` partition's offset and size from the build's
  `partition-table.bin` (a portable parser of ESP-IDF's binary table,
  tested against the stock tables' bytes); and flashes that image at that
  offset in the same `esptool` call as the image under test. The stub of the
  run listens on `<host>:<port>`. It deletes the CSV and the NVS image after
  the flash whatever the outcome. Given the network file is missing or
  refused, then nothing is written to NVS and `wifi-join` fails with that
  reason, so the run is `fail`. The restore of spec 106 AC-13, the
  flash-back of its AC-12 step 6 and the soak run write no NVS.
  **Redaction.** The file's `psk` appears in no result, no log and no
  argument of any command the harness runs other than inside the CSV file.
  Its `ssid` and `host` are redacted from everything the harness publishes
  or prints (`hil-result.json`, the check's summary, test messages, the
  lines and stub events it quotes, its own log): each occurrence is
  replaced by `<ssid>` or `<host>` before the text is written, and the
  tests compare lines (the net line's `host=`, AC-15's URL) before
  redaction. Harness tests with a fake file assert that none of the three
  values appears in any result, message, log or command argument, the CSV
  apart. `pnpm -F @panelator/hil run net-config -- --url <url> --ca <file>`
  writes the same image from the network file's `ssid` and `psk` onto a
  board found as spec 106 AC-14 finds it, for a developer.
- AC-18. **The workflow** (amending spec 106 AC-8). `hil.yml`'s `build` job
  gains, after the firmware build, a step restoring `backend/target` with
  the same pinned `actions/cache` keyed by the hash of `backend/Cargo.lock`
  and `rust-toolchain.toml`, a step running `backend/build-relay-stub.sh`,
  and the binary in a new artifact `relay-stub-<sha>`. The `board` job
  downloads it (only when the build succeeded), marks it executable and
  passes `--relay-stub`. The `pull_request` and `push` triggers' `paths`
  gain `backend/crates/relay/**` and `backend/Cargo.lock`, so a change to
  the stub is tested with the board that uses it. No permission, secret,
  trigger kind, runner label, the fork rule or concurrency changes; the
  network file is read on the runner and never passes through GitHub. The
  static workflow tests assert the new facts and keep the old ones.

**The record**

- AC-19. Amended by [247-firmware-board-time](../247-firmware-board-time/spec.md) AC-13: the README gives the rule of spec 247 AC-9, dates checked once the clock is set, in place of why they are not checked. **Documents.** `firmware/README.md` gains: the network
  configuration in NVS and how to write it (`net-config`), the URL rules,
  certificate checking and why validity dates are not checked, the backoff,
  the liveness rule, the traffic and its Kconfig values, the new lines and
  status fields, the task list and each entry of `core1_tasks` and
  `unpinned_tasks` with its reason. `tools/README.md` gains the network file,
  `--relay-stub`, `net-config` and the five tests, and says what the
  maintainer puts on the runner (section 6). The implementation's dev-log in
  `dev-logs/` records the `hil` check of the implementation PR's head with
  its `hil-result.json`, the lines of the five tests, the image size, and
  the status lines of the `frame-rate` window and the `relay-traffic` window
  beside the numbers of spec 128's dev-log, which had no network. Given the
  check did not report within 30 minutes of the push, the dev-log and the
  PR say so, as spec 106 AC-18 has it, and claim no board result.

## 4. Amendments to spec 106 *(agent's calls)*

Spec 106 AC-8 lists the workflow's triggers and jobs, AC-12 step 3 what a
flashing run writes, and AC-16 what a test's `board` gives. This spec adds a
stub built beside the firmware, two trigger paths, the network configuration
written with the image, and `board.relay`. Each is marked on spec 106 and
said in AC-16 to AC-18 here; spec 106's other criteria hold as written.

## 5. Design notes (agent's calls)

- **Flash time, not build time.** The issue allows either. The image is
  built on GitHub's machines and uploaded as an artifact of a public
  repository; a WiFi password built into it would be in every artifact and
  in every last-good image on the laptop. Written at flash time by the
  harness on the runner, the password never leaves the laptop and the board,
  the image is the same for every rig, and no secret is in the firmware
  (product spec 4). NVS is where product spec 3 keeps WiFi, so
  `firmware-provisioning` can have its portal write the same keys; it is
  free to choose others and change this child's reading of them.
- **`ca` is a string of at most 3999 bytes.** ESP-IDF's NVS holds a string
  of at most 4000 bytes with its terminating NUL, in `nvs_set_str`,
  `nvs_get_str` and the partition generator's `string` encoding. Storing
  `ca` as a blob would allow more, but the rig's per-run CA from the stub's
  `gen-cert` is well under 1 KB, one string per key keeps the key that
  `firmware-provisioning` may write simple, and the generator's CSV stays
  one string row per key. A provisioning flow that needs a longer chain
  may move `ca` to a blob then. *(agent's call)*
- **`tcp_transport`, not `esp_websocket_client`.** The registry's WebSocket
  client creates its own task with no core affinity, which could run on
  core 1 beside the render task, outside the task table, and owns its
  reconnect policy. ESP-IDF's own `tcp_transport` has the same WebSocket
  framing over the same `esp-tls`, adds no dependency, and runs in the
  relay task, so the core, the stack, the backoff and the liveness rule are
  this firmware's.
- **A masked server frame is accepted, a known deviation.** RFC 6455
  section 5.1 has a client close on a masked frame from the server. The
  transport unmasks such a frame and its readers give only the opcode, the
  payload length and FIN, so seeing the mask bit would mean parsing frame
  heads over the SSL transport in this firmware, undoing the note above.
  A masked frame does the board no harm (its payload is unmasked and, like
  every frame here, only counted and checked), the stub sends none, and
  `protocol` therefore covers what the transport reports and what its
  readers show (AC-6). `firmware-screen-config`, or the PR that puts the
  backend's real relay in the stub's place, may revisit this when the
  frames come to carry meaning. *(agent's call)*
- **No validity dates without a clock.** Amended by [247-firmware-board-time](../247-firmware-board-time/spec.md) AC-9: once the board has taken a time from the relay in this boot, every later connection also checks the certificates' validity dates in the board's own verification callbacks, `MBEDTLS_HAVE_TIME_DATE` staying off. The board has no time source until
  a later child adds one; checking dates against 1970 would refuse every
  certificate. The trust anchor is the one configured CA (on the rig, made
  per run with its key thrown away, spec 111), the chain and the host name
  are checked, and `MBEDTLS_HAVE_TIME_DATE` stays at ESP-IDF's default, off.
  The child that brings a clock decides whether to check dates.
- **The backoff.** Doubling from 1 s to a 30 s ceiling with jitter in the
  upper half keeps a board near its server's return (the rig's reconnect
  test sees it within one ceiling) without a fleet of boards reconnecting in
  step after a relay restart; resetting only after 10 s up keeps a server
  that accepts and drops at once from being hammered.
- **Liveness mirrors the stub.** The stub pings every 10 s and drops a
  silent peer after 30 s (spec 111 AC-8); the board does the same, so a
  silent loss (a frozen server, an access point that stops forwarding) ends
  within 30 s on both sides.
- **Networking after the boot measurements.** Spec 128's conformance run
  and budget check measure the render task alone, and the budget's alarm
  runs on core 0 where WiFi now runs. Starting networking when the loop
  starts keeps those tests' conditions as they were; whether live overruns
  are judged right under traffic is the spike's to measure.
- **The rendering rule is relative while the widgets run.** Spec 128 AC-17
  leaves the widgets' speed to `runtime-spike-measurement`, so the relay
  tests cannot require 60 Hz. What they can hold is that traffic and
  reconnecting cost the render loop no more than a bounded margin against
  the window `frame-rate` takes with WiFi joined and no server. WiFi's own
  cost is in every window; the dev-log of AC-19 sets the numbers beside
  spec 128's, measured without a network, for the spike to read.
- **The relay margin is 1.5 fps, measured.** Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-4: instructions still run from PSRAM but read-only data stays in flash, with the measurements below historical and the unchanged rendering rule and margin validated by new HIL runs. As first written, AC-14
  allowed a relay window `panel.fps_tolerance` (0.5 fps) below the
  baseline, expecting traffic to cost nothing measurable. It costs
  something: the ESP32-S3's two cores share one instruction cache, one
  data cache and the bus to flash and PSRAM, so what the network stack
  touches on core 0 is fetched again by the render loop on core 1. The
  first implementation's `hil` runs (PR #777) measured frames a second
  with no server and with the rig's traffic (20 frames of 1 KiB down, 5 of
  64 bytes up): 26.7 and 24.2 to 24.6 with PSRAM at 40 MHz and code in
  flash; 33.5 and 30.9 to 31.5 with PSRAM at 80 MHz; 46.3 and 42.7 to 42.9
  with code and constants in PSRAM as well; 48.7 and 47.6 to 48.3 with
  64-byte data cache lines as well (a passing run's windows: 48.70 without
  a server, 48.30 and 48.10 with traffic). A 32 KB instruction cache took
  the internal RAM WiFi needs to start; a larger data cache, or WiFi and
  lwIP code in internal RAM, needs memory the panel's DMA buffers and the
  render task's stack hold; lwIP core locking and modem sleep off made no
  difference that could be told from the noise. With the tuned
  configuration the cost is about 0.4 to 1.1 fps, so the margin is 1.5:
  above the measured cost with room for run-to-run noise, and well below
  what it is there to catch (3.5 fps with 32-byte data lines; more for a
  render loop that waits on networking or a networking task on core 1).
  The `late` allowance follows from the same margin: a loop that many
  frames a second slower misses that many more deadlines of the content
  grid each second. The margin is a key of `board.json`, so the spike or a
  later child can tighten it without a spec. It is a small, reversible
  test threshold settled by measurement, not a large technical decision,
  so it is recorded here and needs no ADR. *(agent's call)*
- **No flash writes while rendering.** Writing flash stalls both cores'
  caches; the WiFi driver by default stores its configuration in NVS on every
  change. RAM storage removes the only flash write networking would make.
- **Small, internal buffers.** Layers and WAMR's memory are in PSRAM (spec
  128); a network buffer there would compete with the compositor for the
  PSRAM bus. 16 KiB of internal RAM holds the stub's frames at the rig's
  size with room, and the limit is a Kconfig value the spike can raise.
- **Filler up, as down.** The design says milestone 1's traffic fixes no
  shape; the stub sends byte strings of filler (spec 111 section 5), and the
  board answers in kind, so nothing on either side can come to rely on a
  field.
- **The impostor test.** A client that skips verification passes every other
  test. Refusing a certificate from another CA on the board, every run, is
  the check that the trust anchor is used.
- **The address from the file, the certificate per run.** The laptop's
  address on the rig's network is reserved (section 6), so the harness takes
  it from the network file rather than from an interface, and the port with
  it, which is the one the laptop's firewall admits. Putting the address in
  each run's certificate names and in the URL keeps the board's check
  strict without a name service on the rig. The file's shape is the one the
  maintainer was asked to create; the harness reads it as it is, so the
  completed setup is not asked for again. *(agent's call)*
- **Redacting the rig's network.** The question that asked for the network
  said the harness keeps the network name, the passphrase and the laptop's
  address out of published output; the `hil` check's result and summary are
  public, so the harness redacts all three, and the firmware's own net line
  keeps the host, which a developer at the serial port needs. *(agent's
  call)*

## 6. What the runner needs (the maintainer's)

Asked for as a capability question with a credential request from this
spec's issue, as the design's brief says, and supplied. The maintainer's
answer, recorded: "Done — option 2 (existing network). rig-net.json is in
place at ~/.config/panelator-hil/ (700/600), the laptop has a DHCP
reservation for its address, and inbound TCP 8443 is allowed from the local
/24 only." (maintainer answer, question #7439584513)

So the runner (`adam-t480-hil`, user `adamd`) has:

- The rig's network file of AC-17, `~/.config/panelator-hil/rig-net.json`,
  mode 0600 in a directory of mode 0700, holding `ssid` and `psk` of an
  existing network the board can join, `host` the laptop's reserved IPv4
  address on it, and `port` 8443.
- The laptop reachable from that network's /24 on TCP 8443, and from
  nowhere else.

The implementation reads this file as it is and creates no other credential
file; it checks the file locally (AC-17's rules) without printing its values.
Only a check that fails on the board for a reason the file or the network
causes is a new request to the maintainer.

## 7. Interfaces and files

The implementation's file scope:

- `firmware/components/panelator_core/` (portable): the configuration check
  and URL parser (AC-2), the backoff rule (AC-6), the CBOR well-formedness
  check and byte-string head (AC-7), the line texts and status fields (AC-3
  to AC-8, AC-11, AC-12); new files beside the existing ones, and
  `include/`.
- `firmware/main/`: `net.c`, `net.h` (reading NVS, WiFi, the net and wifi
  lines), `relay.c`, `relay.h` (the relay task), `tasks.h` (the relay
  entry), `render.c` and `render.h` (the loop-started signal), `main.c`
  (starting networking, passing the counters to the status line),
  `Kconfig.projbuild` (the three relay values), `CMakeLists.txt`.
- `firmware/sdkconfig.defaults` (task affinities, what WiFi and
  `tcp_transport` need, FreeRTOS's task list for AC-8, the large table
  only if needed, and the PSRAM speed, code and constant placement and
  cache settings that keep the relay windows within AC-14's margin, each
  with its reason in `firmware/README.md` *(agent's call)*), `firmware/test/host/` (the new tests),
  `firmware/README.md`.
- `tools/hil/`: `board.json`, `package.json` (the `net-config` script),
  `src/config.ts`, `src/lines.ts`, `src/board.ts` (`relay`), `src/run.ts`
  and `src/flasher.ts` (the NVS image in the flash), `src/cli.ts`
  (`--relay-stub`, `net-config`), new `src/relay-stub.ts`, `src/net-config.ts`
  (the network file, the CSV, the generator) and `src/partition-table.ts`,
  `src/suite/` (the five tests and `index.ts`), and their tests under
  `test/`, with the static workflow tests.
- `.github/workflows/hil.yml` (sensitive path): AC-18. The security review
  checks that the board job's permissions, the fork rule and the triggers'
  kinds are unchanged and that no secret is added.
- `specs/106-firmware-project-and-hil/spec.md`: the marks only, in this
  spec's PR. `tools/README.md`; `dev-logs/` (the implementation's log).

Interfaces other work builds on: the NVS keys of AC-1 (`firmware-provisioning`
may write them); the relay task and its connection (`firmware-screen-config`
puts the hello and the decoders on it, in place of the filler; the stub's
path and filler change then with these tests, in the PR that replaces the
stub); the lines and status fields of AC-3 to AC-12 (later children may add
fields at the end, never reorder or remove); `relay-stub.ts` and
`board.relay` (`runtime-spike-measurement` runs the stub at its own rates
through them).

## 8. Verification

- `pnpm test` passes, including the harness tests of AC-13 to AC-18 (every
  outcome of the five tests with the fakes, the network file's rules and redaction, the
  passphrase never leaving the CSV, the partition table parser, the stubs
  stopped on every path) and the static tests of AC-1 and AC-18.
- CI's `test` job passes on the implementation PR: `check-host.sh` runs the
  host tests of AC-2, AC-6, AC-7 and AC-11 under the sanitizers with
  clang-format and clang-tidy clean, and `build.sh` builds both modes. The
  PR's description quotes the log lines showing both, and `pnpm test`'s
  output.
- On the board: the `hil` check on the implementation PR's head concludes
  `success` with the five new tests passed beside the existing seven, and
  the dev-log of AC-19 records it, or says why it did not report.
- The diff touches no file section 2 keeps out, and the security review
  covers `.github/workflows/hil.yml`.

## 9. Open decisions

None.
