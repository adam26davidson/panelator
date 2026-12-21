# panelator-relay: the relay service and the relay stub

This crate holds two different things:

- **The relay service** (`panelator_relay::service`, spec 217) is the relay proper: the endpoint a
  board dials to be configured. The backend (`backend/crates/server/`, binary `panelator-backend`)
  serves it; this crate has no binary for it. It is described in the next section.
- **The relay stub** (`panelator-relay-stub`, spec 111) is test equipment: the HIL rig's traffic
  generator (specs 182 and 191). It is not the relay protocol and configures nothing. It is
  described after.

## The relay service

`GET /relay`, an HTTP/1.1 WebSocket upgrade with no subprotocol and no extension. A board names
nothing: it is its key (spec 232, ADR 0031), a P-256 key it made itself, with no secret in its
firmware. Every path under `/relay/` is 404, a request without an upgrade a 4xx, and an upgrade
while the most board connections (the backend's `--max-boards`) are open 503. Accepting a
connection creates no board.

**The sequence.** `hello` (first binary frame, within 10 seconds, else close 1008; undecodable,
close 1007), then the store is *not* touched. The backend sends one binary frame `challenge` with a
nonce of 32 bytes from the operating system's random source, new for every connection. The board's
next binary frame must arrive within 10 seconds and decode as `auth` `{ public_key, signature }`:
the key is the 65 bytes of the SEC1 uncompressed point, the signature is ECDSA over P-256 with
SHA-256, `r` then `s`, 32 bytes each big-endian (an `s` in either half of the group order is
accepted), both as canonical base64url text. **What is signed:** the ASCII text
`panelator-relay-auth-v1`, one byte `0x00`, and the 32 bytes of the nonce.

| Failure | Close |
|---|---|
| `auth` fails to decode | 1007 |
| another message (`unknown-type` too) in its place, or 10 seconds | 1008 |
| a key not on the curve, or a signature that does not verify | 4003 |
| the store fails | 1011 |
| the key is released: `factory_reset` is sent, the reset recorded, no board made | 1000 |

In each failure the store is not touched but the last two. Otherwise the hello is recorded under
the key, making an unclaimed board when the key is new, and the board is connected until the
connection ends. A second connection of a key that passes `auth` closes the earlier with 4001; a
second `hello` or `auth` closes with 1007. A report (below) in the place of the hello or the
`auth` closes with 1008.

**What the board is sent next**, as its first frames: an unclaimed board one `claim_code`; a claimed
one `claimed` with its name, then its applied screen's `config_push` when it has one. A claim code
is 8 symbols drawn uniformly from the operating system's random source out of
`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, sent as `XXXX-XXXX`. It is made for each connection of an
unclaimed board, differs from every other valid code, and is valid only while that connection is
open and the board unclaimed. Codes live in the relay's memory only. `Relay::board_with_code`
finds the board, `Relay::claimed` spends the code and sends `claimed`, `Relay::release` sends
`factory_reset` and closes with 1000; a release that commits during a board's handshake, after the
store's hello and before the connection is registered, is caught, and the board is sent
`factory_reset` and closed with 1000 instead of `claimed` or a code. No log line holds a code, a nonce or a signature; a log line
names a board by its id.

- After `auth`, when the board has an applied screen laid out for the hello's panel, it is sent
  one config push (`BackendMessage::config_push` of `BoardScreen::from_screen_config`). A screen for
  another panel is not sent and is logged as a warning naming both geometries.
- `Relay::notify_applied(key)` asks for a push after an apply. Pushes to a board go one at a time;
  at most one waits, a newer request replacing it, and each reads the applied screen from the store
  when it is sent, so the last push carries what the store holds.
- `time` (spec 233): a connected board is sent one `time` (the backend's UTC milliseconds, the
  board's timezone and that zone's POSIX TZ rule) at three moments: right after the frames it is
  sent on connecting (its zone is the one `BoardStore::hello` returned in `Welcome::Board`); every
  `RelayConfig::time_interval` (3600 s) counted from that first one, with the zone the connection
  last carried; and at once after `Relay::notify_timezone(key)`, which reads the zone again through
  `BoardStore::zone` when the frame is sent, so the last `time` carries what the store holds even
  after a race with a reconnection. At most one `time` waits, a newer request replacing it; the
  clock (`Relay::with_clock`, the system clock otherwise) is read as the frame is written, after
  the frames queued before it. A timezone sent at once does not move the hourly schedule. The relay
  holds no tz database: the zone and rule come from the server's store. A failed read of the zone
  closes the connection with 1011. No log line holds a `unix_ms`.
- Frames: no frame or message over 65536 bytes is accepted, from the upgrade on (close 1009); a text
  frame closes with 1003; after `auth` a second hello or `auth`, or an undecodable frame, closes with 1007,
  and a frame of an unknown type is counted, logged at debug and ignored.
- Liveness: a ping every 10 seconds; a connection with no frame for 30 seconds is closed. A newer
  connection under the same key closes the earlier one with 4001 once its `auth` verifies.
  `Relay::shutdown()` closes every connection with 1001.
- No log line holds a config's content.

### The board's reports (spec 348)

A connected board may send `widget_logs` (1 to 16 log lines of placements) and `widget_error` (a
widget disabled after overruns, a trap, a failed load or a widget the firmware lacks). Each names
its screen by the SHA-256 of the config push frame. A report names no board: it is filed under the
key its connection proved.

**What is dropped** (logged at debug with the board's id and the reason, the connection left open):
a report on a connection that is no longer the key's; of a board that is unclaimed or released; while
the board has no current screen (before the connection's first push, and from an apply's announcement
until its push is sent); naming another screen than the one last sent; and a line or error of a
placement that screen lacks. A report that does not decode closes with 1007.

**What is kept**, in memory only (a restart begins with none; no file or database row):

- the newest 200 lines of a board, each for one hour after its arrival. A line past its hour is in no
  answer, and `Relay::sweep_reports`, which the server calls each minute, takes it out of memory. An
  apply or a disconnection removes no line;
- at most one error for each placement. The same error and detail again keeps the earlier time and
  announces nothing. All are removed when an apply is announced (`Relay::notify_applied`, connected or
  not), and any of another screen when a push is sent. Nothing else removes one.

`Relay::release` removes a board's lines and errors and ends its followers, connected or not.
`Relay::reports(key)` gives the errors (by placement id) and the lines (oldest first), times in
milliseconds since the Unix epoch. `Relay::follow(key)` gives a `Follower`, or refuses when 16 are
open on the board: `next()` yields the whole state first and then each change, `Next::Idle` after
`RelayConfig::stream_keep_alive` (15 s) without one, and `None` once `stream_lifetime` (5 minutes)
has passed, the board is released or the relay shuts down. At most 64 changes wait for a follower;
one more drops them and it is given the whole state again. No log line holds a line's text or an
error's detail.

Tests: `tests/relay_service.rs`, on loopback with a real WebSocket client and a store of the test's
own.

## The relay stub

`panelator-relay-stub` is **test equipment for milestone 1** (spec 111). It is a WebSocket endpoint over
TLS that sends CBOR messages to a board at a configured rate and size, and counts what the board sends,
so the runtime spike can run relay traffic while rendering.

> **No authentication.** The stub checks no identity. It is for a development machine and the HIL rig,
> is never exposed to the internet and is in no deployment. When `--listen` is not a loopback address it
> logs a warning at start that it is reachable from the network and authenticates nobody.

The frames are **not a protocol**. Each one the stub sends is one CBOR byte string of filler: its content
means nothing and may change in any release. A receiver may check only that a frame is well-formed CBOR
and how long it is. The real relay is the relay service above.

### Run it

```
panelator-relay-stub gen-cert --out "$dir" --san <the laptop's address or name on the rig's network>
panelator-relay-stub serve --listen <that address>:8443 \
    --tls-cert "$dir/server.pem" --tls-key "$dir/server.key" \
    --down-rate 20 --down-size 1024
```

The board is given `wss://<that address>:8443/relay-stub` and `ca.pem`. Build with
`backend/build-relay-stub.sh`, or download the `relay-stub` artifact of a CI run (an artifact does not
keep the executable bit: `chmod +x panelator-relay-stub`). The binary needs no file beside it.

### `serve`

Every option can also be given as the environment variable `PANELATOR_STUB_<OPTION>` (upper case, `-` as
`_`); the command line wins. A value outside its range, an unknown option or a missing required one
prints the option on stderr and exits with status 2 without listening.

| Option | Range | Default | Variable |
|---|---|---|---|
| `--tls-cert <file>` | PEM: certificate, then its chain | required | `PANELATOR_STUB_TLS_CERT` |
| `--tls-key <file>` | PEM: private key | required | `PANELATOR_STUB_TLS_KEY` |
| `--listen <addr:port>` | port 0 takes a free port | `127.0.0.1:8443` | `PANELATOR_STUB_LISTEN` |
| `--down-rate <n>` | messages per second, 0 to 1000 | 10 | `PANELATOR_STUB_DOWN_RATE` |
| `--down-size <n>` | content bytes, 0 to 1048576 | 256 | `PANELATOR_STUB_DOWN_SIZE` |
| `--max-up-size <n>` | bytes, 1 to 1048576 | 65536 | `PANELATOR_STUB_MAX_UP_SIZE` |
| `--max-connections <n>` | 1 to 64 | 4 | `PANELATOR_STUB_MAX_CONNECTIONS` |
| `--stats-interval <s>` | seconds, 1 to 3600 | 1 | `PANELATOR_STUB_STATS_INTERVAL` |
| `--push-screen <file>` | a screen config as JSON, pushed to each board that greets the stub | none | `PANELATOR_STUB_PUSH_SCREEN` |
| `--challenge` | flag: challenge each board after its hello (below) | off | `PANELATOR_STUB_CHALLENGE` |
| `--claim-code <code>` | with `--challenge`: send this claim code (`XXXX-XXXX`, Crockford alphabet) after a valid `auth` | none | `PANELATOR_STUB_CLAIM_CODE` |
| `--claimed-name <name>` | with `--challenge`: send `claimed` with this name (1 to 32 printable ASCII bytes) after a valid `auth` | none | `PANELATOR_STUB_CLAIMED_NAME` |
| `--factory-reset` | with `--challenge`: send `factory_reset` after a valid `auth` and close the connection | off | `PANELATOR_STUB_FACTORY_RESET` |
| `--time` | send each board one `time` message after the frames that follow its hello (spec 247 AC-11) | off | `PANELATOR_STUB_TIME` |
| `--time-start-ms <n>` | with `--time`: the `unix_ms` at the stub's start, 0 to 9007199254740991; it runs on with the stub's monotonic time | the host's clock | `PANELATOR_STUB_TIME_START_MS` |
| `--time-zone <name>` | with `--time`: the zone name sent (1 to 64 bytes of `A-Za-z0-9/_+-`) | `UTC` | `PANELATOR_STUB_TIME_ZONE` |
| `--time-rule <rule>` | with `--time`: the POSIX TZ rule sent (1 to 64 bytes, each 0x21 to 0x7e) | `UTC0` | `PANELATOR_STUB_TIME_RULE` |
| `--log-level <l>` | trace, debug, info, warn, error | info | `PANELATOR_STUB_LOG_LEVEL` |

`--push-screen` is read once at start, validated, converted with `BoardScreen::from_screen_config` and encoded by
`panelator_wire::encode` as a config push; an unreadable or invalid file names its problems on stderr and exits 2
without listening. With it the downlink filler of a connection starts only after the connection's first binary
frame, so that the push is the first frame the board gets after its hello. The stub stores nothing.

With `--challenge` the stub sends a `challenge` (32 random bytes) after each board's hello and checks the board's `auth` with the relay's own `verify_auth`; the board has 10 seconds to answer. After a valid `auth` it sends the one message that `--claim-code`, `--claimed-name` or `--factory-reset` asks for (at most one of the three; each needs `--challenge`, else the stub exits 2 without listening). A board whose `auth` is invalid or late is closed. The stub stores no key and claims nothing.

With `--time` the stub, once it has sent the frames it sends after a hello (the `--push-screen` push, or with `--challenge` the frames after a valid `auth`; `--factory-reset` sends no `time`) and before any filler, sends one `time` encoded by `panelator_wire::encode`. Its `unix_ms` is the start time plus the stub's monotonic time since it started (or the host's clock), read when the frame is written. The zone and rule are checked by the wire crate's `validate`; a value it refuses, or one of the three options without `--time`, names the problem on stderr and exits 2 without listening. The stub keeps no tz database and sends the zone and rule it was given; it is test equipment for the rig and stores nothing.

TLS 1.2 and 1.3 only, ALPN `http/1.1`; there is no plaintext mode. The endpoint is `GET /relay-stub`;
another path is 404, a request without an upgrade is 4xx, and a connection beyond `--max-connections` is
answered 503. The stub pings every 10 seconds and closes a connection that has sent nothing for 30.
An uplink binary frame larger than `--max-up-size` closes the connection with 1009, a text frame with
1003. SIGTERM or SIGINT closes every connection with 1001 and exits 0 within 5 seconds.

### `gen-cert`

```
panelator-relay-stub gen-cert --out <dir> --san <name-or-ip>... [--days <1..825>] [--force]
```

Writes `ca.pem`, `server.pem` and `server.key` (mode 0600) into `<dir>`: ECDSA P-256, a new CA whose key
is never written, and a server certificate whose subject alternative names are exactly the `--san`
values. `--days` defaults to 30. If any of the three files exists nothing is written and the exit status
is 2, unless `--force`.

| Option | Range / accepted values | Default |
|---|---|---|
| `--out <dir>` | output directory, created if absent | required |
| `--san <name-or-ip>` | DNS name or IP address; repeat for multiple SANs | at least one required |
| `--days <n>` | 1 to 825 days | 30 |
| `--force` | flag: replace all three existing files | false |

`gen-cert` has no environment-variable options. The CA private key is discarded after signing.

### Exit status

0 after a signalled stop or a finished `gen-cert`; 2 for a configuration or file error before
listening; 1 for a failure while running.

### Events on stdout

stdout carries only events, one JSON object per line, flushed when written, each with `event` and `ts`
(milliseconds since the Unix epoch). The first line is `listening`. Logs go to stderr.

A harness must read the stub's stdout, or redirect it to a file, for the whole run: the stub writes and
flushes each event before it goes on, so a pipe nobody reads fills (about 150 bytes a second per open
connection at the default `--stats-interval 1`), after which every connection and the accept loop wait on the
write and SIGTERM no longer stops the stub within 5 seconds. The stub completes the closing handshake
whichever side closes: it answers a peer's close with a close frame, and after its own close frame it reads
until the peer's close, the end of the TCP connection or one second (`close_wait`) has passed.

- `listening`: `addr`, `path`, `down_rate`, `down_size`, `max_up_size`, `max_connections`.
- `connected`: `conn` (from 1, never reused), `peer`.
- `handshake_failed`: `peer`, `error`.
- `hello`: `conn`, `firmware_version`, `panel` (`width`, `height`), `bytes`: a connection's first binary frame
  decoded with `decode_board_message` as a hello (with or without `--push-screen`; any other first frame prints
  nothing).
- `push`: `conn`, `bytes`, `sha256`: the screen of `--push-screen` was sent after a hello.
- `time` (only with `--time`): `conn`, `unix_ms`, `timezone`, `rule`, `bytes`: the `time` message was sent after a hello.
- `auth` (only with `--challenge`): `conn`, `key_sha256` (SHA-256 of the board's 65-byte public key, 64 hex digits), `valid` (whether the signature verified over the nonce).
- `sent` (only with `--challenge`): `conn`, `type` (`claim_code`, `claimed` or `factory_reset`), after the message was sent.
- `stats` (one per open connection every `--stats-interval`): `conn`, `sent`, `sent_bytes`, `skipped`,
  `received`, `received_bytes`, `malformed` (data frames only; `sent_bytes` counts filler content
  bytes, `received_bytes` counts complete binary payload bytes, including their CBOR heads).
- `disconnected`: `conn`, `reason`, and the same counters. `reason` is one of `peer_closed`, `peer_lost`,
  `timeout`, `too_big`, `text_frame`, `shutdown`, `factory_reset` (the stub sent one and closed), `auth_failed` (no valid `auth`), `error`.

No event or log line contains a frame's content or the private key.

## Assets (spec 349)

A board whose `hello` lists the `assets` it holds is sent the frames of its applied screen that it
lacks. *Held* is what the hello listed, with what the connection sent and without what it dropped.

- **What is sent (AC-16).** When every applied frames' name is held, the config push alone, as
  before. Otherwise each missing asset in the order the screen names them (`asset_begin`, then
  `asset_chunk`s of at most 16384 bytes), then the config push; on connecting, `time` goes right
  after `claimed`, before them. Held names the screen does not use go in one `asset_drop`: after the
  push when held and missing bytes together are within 3500000, before the first begin otherwise.
  Where no push is sent (no applied screen, another panel), no asset message is either.
- **While sending (AC-17).** Between chunks the waiting pings, `time`, `factory_reset` and close are
  written. At most 262144 bytes of an asset are held for a connection. A newer apply is read before
  the next chunk: an asset it still names is finished, one it does not is abandoned. A failed read
  reads the applied screen again, and closes with 1011 when it still names the asset. A pending
  storage read is polled alongside controls, so it cannot hold up a reset or clock update. If an
  abandoned partial transfer has no following begin, a drop discards its incomplete file.
- **Results (AC-18).** An `asset_result` keeps the connection open. One other than `stored` is
  logged, the name is no longer held and the asset goes again with the next push that needs it. A
  result for a name the connection was not sent is ignored. A board whose `hello` has no `assets` is
  sent no asset message.
