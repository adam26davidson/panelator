# 0028. The board's time comes from its relay, and its timezone travels as a POSIX rule the board evaluates

Status: accepted
Date: 2026-12-11
Decided by: the spec stage of issue #985 (delivery-system design section 3:
the choice is not costly to reverse, since a later firmware build can take
the time from elsewhere, and it is decided by agents with its reasoning
recorded here). Carried by the v0 build design
([docs/designs/product-v0-build.md](../designs/product-v0-build.md),
section 7) and its children `backend-board-time`, `firmware-board-time` and
`web-board-timezone`.

## Context

The widget ABI gives a widget `time_unix_ms`, the current UTC time, and
`time_utc_offset_s`, the offset of the board's timezone in effect at that
time (`docs/widget-abi.md`, "Time, timezone and random"). On the board both
come from the live scene today: `time_unix_ms` is the scene's
`start_unix_ms` plus the time since the content loop started and
`time_utc_offset_s` is the scene's constant (`firmware/main/wasm/pn_platform.c`,
`pn_runtime.c`). No child of the v0 build design gave the board the time or
its timezone, while the built-in clock (milestone 2), the OTA window "in the
board's timezone" (milestone 5) and the schedule by time of day (milestone 7)
all assume both. Design-tree R3.Q8 makes the timezone a board setting.
`firmware/README.md` left the check of the relay certificate's validity dates
to "the child that brings a clock". The ESP32-S3 on the test board has no
battery-backed clock: after a power cut it does not know the time.

Four questions were open: where the time comes from, how the timezone and its
daylight-saving changes reach the board, what a widget reads before the board
knows the time, and whether the certificate's dates are checked.

## Options for the time source

- **SNTP to a public server.** ESP-IDF has a client. The board would depend
  on a party other than its backend: the NTP Pool asks makers of devices
  to request a vendor zone, which is a first contact (delivery-system design
  section 8), and any other public server is a third-party service every
  board reaches. SNTP is unauthenticated, so the time it gives cannot be the
  basis of a certificate check, and networks that block outgoing UDP (some
  of the LANs self-hosters run) give no time at all. Its one advantage: a
  board powered on while its backend is down still learns the time if the
  internet is reachable.
- **SNTP to the backend's host.** Every hosted and self-hosted instance
  would also have to serve NTP on UDP 123: one more service to run, open and
  document for a value the relay can carry.
- **A message on the relay.** The board already holds one authenticated
  connection, to its backend (product spec 4), whose host keeps its own
  clock by NTP as any server does. A message over it is protected by the
  TLS session pinned to the configured CA, needs no new port, party or
  service, and works the same for the hosted instance and a self-hoster. Its
  one-way delay (tens of milliseconds) is far below what a clock shows.

## Decision

1. **The time comes from the relay.** The backend sends the board its UTC
   time in milliseconds right after the board's hello, every hour while the
   connection lasts (an ESP32-S3 crystal drifts by well under a second an
   hour), and with every timezone change. The board takes it as the time at
   receipt. Its clock then runs on the monotonic timer, so it keeps the time
   across a lost connection; a power cut loses it until the next connection.
   The board contacts no time server.
2. **The timezone is a board setting held by the backend**, an IANA zone
   name, `UTC` until the owner sets another (R3.Q8). It travels with the
   time as the name and the zone's POSIX TZ rule (the footer of the zone's
   TZif data in the tz database the backend ships, such as
   `CET-1CEST,M3.5.0,M10.5.0/3`). The board stores the rule in NVS and
   computes the offset in effect at any time itself, so daylight-saving
   changes happen on time with no backend and across reboots. A change of
   the tz database (a country moving its rules) reaches a board when its
   backend is updated and the board next connects. The ABI's
   `time_utc_offset_s` stays "the offset in effect", unchanged.
3. **Before the board knows the time**, `time_unix_ms` counts from 0 at boot
   (1970-01-01T00:00:00Z), the time ESP-IDF itself gives before it is set,
   and `time_utc_offset_s` is the offset of the stored rule at that time (0
   with none). A clock then shows plainly that it has not been set, rather
   than a plausible wrong time such as a scene's fixed start. The widget ABI
   document says so for the device in the firmware child's PR; the
   simulator and the test host always know the time, and the conformance
   profile still fixes both values per scene.
4. **Certificate dates are checked once the clock is set.** The first
   connection of a boot cannot check the relay certificate's validity dates,
   because the time arrives through it. After the board has taken a time from
   the relay in this boot, every later connection also refuses a
   certificate outside its validity dates, reported as the `cert` error. The
   chain and name checks stay as spec 182 built them.

## Consequences

- Three children of the v0 build design: `backend-board-time` (the message
  in the wire crate, the setting stored per board and its API, the sending),
  `firmware-board-time` (the decoder, the platform clock, the rule's
  evaluation, the certificate dates, the stub's part on the rig) and
  `web-board-timezone` (the setting in the web app).
- A board powered on while its backend is unreachable shows a clock counting
  from midnight 1970 until the backend answers. A later child may add a
  second source (SNTP, with the first contact it needs) if that case proves
  to matter; the platform clock takes a time from any source the same way.
- An expired relay certificate is refused on reconnection but accepted on
  the first connection after a boot: the date check guards the connections
  that can be checked and makes an expired certificate visible to whoever
  runs the backend.
