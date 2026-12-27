# 247. Firmware: the board's clock set from the relay, its timezone rule kept in NVS, and certificate dates checked once set

Status: written 2026-12-13 for issue #995, revised 2026-12-14 after
failed builds (AC-2's generator target, AC-14's memory rule, section 6),
the planned child
`firmware-board-time` of the v0 build design; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks as amended
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-9 (the live scene's
clock becomes the board's; AC-6 here);
[spec 182](../182-firmware-relay-client/spec.md) AC-19 (the README gives the rule of AC-9 here, AC-13 here) and section 5, the note "No
validity dates without a clock" (dates are checked once the clock is set;
AC-9 here);
[spec 224](../224-firmware-screen-config/spec.md) AC-4 (the host tests read
the `time` fixtures; AC-2 here);
[spec 233](../233-backend-board-time/spec.md) AC-2 (the firmware's fixture
generator no longer leaves out the `time` fixtures; AC-2 here); and
[spec 235](../235-firmware-provisioning/spec.md) AC-12 (the wipe also erases
the NVS namespace `time`; AC-8 here). Specs 128, 182, 224, 233 and 235 are
built; this spec's build carries out every amendment.
Class: product. Domain: firmware (sensitive paths: the relay client, the
decoder, the widget platform, the wipe, the relay stub and `tools/hil/`;
section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 7 (the board's time) and section 4 (the rig's relay peer in
milestone 2 is the stub; checks arrive with the layer), and its planned
child `firmware-board-time`;
[ADR 0028](../../docs/decisions/0028-board-time-from-its-relay.md) decisions 1
to 4 (the time comes from the relay; the timezone travels as a POSIX TZ rule
the board stores and evaluates; before the board knows the time
`time_unix_ms` counts from 0 at boot; certificate dates are checked once the
clock is set); [product spec](../../docs/product-spec.md) sections 3 (the
board), 4 (the relay) and 11 (the clock); [design-tree](../../docs/design-tree.md)
R3.Q8 (the timezone is a board setting);
[spec 233](../233-backend-board-time/spec.md) (the `time` message, its
fixtures, the backend's tz database);
[spec 224](../224-firmware-screen-config/spec.md) (the hand-written decoder,
the fixture tables, the stub's push, the screen tests on the rig);
[spec 182](../182-firmware-relay-client/spec.md) (the relay client, its
certificate checks, the rig); [spec 235](../235-firmware-provisioning/spec.md)
(the one decoder of backend messages, the wipe); [spec 128](../128-firmware-wasm-runtime/spec.md)
(the widget platform and the live scene's clock); [spec 213](../213-plan-waits-for-predecessor-issues/spec.md)
(the plan stage's wait for an open issue).

## 1. Goal

The clock of milestone 2 must show the time of day in its owner's timezone.
Spec 233 has the backend send the board a `time` message (its UTC time in
milliseconds, the board's IANA zone name and that zone's POSIX TZ rule) after
the board connects, every hour and whenever the timezone changes. On the
board, `time_unix_ms` is still the live scene's start time plus the time
since the content loop started, and `time_utc_offset_s` the live scene's
constant. After this spec:

- **The board reads `time`.** The one hand-written decoder of backend
  messages reads it, tested on the host against spec 233's fixtures.
- **The board has a clock.** It counts from 0 at boot until a `time`
  arrives, then from the time received, on the monotonic timer. Every scene
  the board shows, a stored or pushed screen or the live scene, reads it;
  only the conformance run keeps its scenes' fixed `start_unix_ms` and
  `utc_offset_s`.
- **The board evaluates the rule.** A portable evaluator gives the offset in
  effect of a POSIX TZ rule at any UTC time, tested against offsets of the
  tz database. The rule received is kept in NVS and read at boot, so
  daylight-saving changes happen on time without the backend and across
  reboots; `time_utc_offset_s` is the stored rule's offset at the current
  time.
- **Certificate dates are checked once the clock is set.** After the first
  `time` of a boot, every later relay connection refuses a certificate
  outside its validity dates as the `cert` error.
- **The rig proves it.** The relay stub can send `time`, as test equipment,
  and three HIL tests show the board taking the time, the clock screen
  reading it, the offset following a rule across a transition, the rule
  surviving a reset, and an expired certificate refused on reconnection.

## 2. Out of scope

- **The backend's side** (the message, the setting, the sending, the tz
  database): spec 233, built. The backend changes here only by the one test
  of AC-5 that checks this spec's offset vectors against its tz database.
- **The web app's timezone setting**: `web-board-timezone`.
- **Any other time source**: SNTP, a time server, a battery-backed clock,
  ESP-IDF's system time (`settimeofday`) as a second clock. ADR 0028
  decision 1; the board's clock of AC-3 is its only wall clock.
- **What the clock widget draws before the time is known.** The widget is
  unchanged: it shows the time it is given, which before the first `time`
  counts from midnight 1970 (ADR 0028 decision 3).
- **The conformance profile**: unchanged. Its scenes still fix
  `start_unix_ms` and `utc_offset_s`; the golden frames do not change.
- **The stub sending `time` every hour**, and any part of the backend's
  sending schedule: the stub sends one `time` per connection (AC-11).
- **Revocation, certificate pinning, or any certificate check other than
  the dates** added to the chain and name checks of spec 182 AC-5 and spec
  235 AC-15. `MBEDTLS_HAVE_TIME_DATE` stays off (AC-9).
- **Running the rig against the backend**: in milestone 2 the rig's peer is
  the stub (design section 4).
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  a Vitest config, `.github/`, the sensitive-path list or the security
  review.

## 3. Acceptance criteria

Terms. *A `time` message* is spec 233 AC-1's `BackendMessage::time`
(`unix_ms`, `timezone`, `rule`). *The decoder* is spec 235 AC-3's one
decoder of backend messages, `pc_msg_decode_backend`. *The monotonic timer*
is `esp_timer_get_time()` on the device and the test's own clock on the
host. *A rule* is a POSIX TZ string as RFC 9636 section 3.3 gives it for the
footer of TZif data, extensions included (AC-4). *The stored rule* is the
rule the board holds in RAM, read from NVS at boot or taken from a `time`
message (AC-7, AC-8); a board with none has no stored rule. *The conformance
run* is spec 128 AC-10's, with spec 224 AC-13's scenes. *Portable* means
spec 128 AC-3's sense: in `components/panelator_core/`, built for the host
tests and for the device, calling no ESP-IDF function.

**The message**

- AC-1. **The decoder reads `time`.** Given the bytes of a `time` message,
  then `pc_msg_decode_backend` returns `PC_MSG_OK` with a new variant
  `PC_BACKEND_TIME` and fills `unix_ms` (a 64-bit integer), `timezone` and
  `rule` (each copied into a terminated buffer of 65 bytes in the message
  value), with the members in any order. It
  checks spec 233 AC-1's table as the wire crate does: a member missing,
  unknown, repeated or of the wrong CBOR type is `shape`; an integer
  `unix_ms` above 9007199254740991, a `timezone` that is not 1 to 64 bytes
  matching `^[A-Za-z0-9/_+-]+$`, or a `rule` that is not 1 to 64 bytes each
  0x21 to 0x7e is `limit`; a negative `unix_ms` is the kind the decoder
  already gives a negative integer where `config_push` wants an unsigned
  one. `pc_backend_type_name` spells the variant `time`. The decoder still
  allocates nothing, never recurses and reads nothing outside its buffer,
  and every other variant decodes as before.

- AC-2. Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-2: time fixtures reach their table by schema and explicit message type rather than filename prefix. **Tested against the fixtures.** `firmware/scripts/gen_fixture_tables.py`
  no longer leaves out the index entries whose file name starts with
  `time-` (spec 233 AC-2): it turns each into a row of a table of `time`
  cases (the file, its bytes, accepted or not, the index's error, and for an
  accepted one the `unix_ms`, `timezone` and `rule` of its `.json` twin), and
  `firmware/scripts/test_gen_fixture_tables.py` shows that an index holding
  an accepted and a rejected `time-` entry gives one row for each with those
  values, and that the real index still generates. Given the host tests
  (spec 224 AC-4 and spec 235 AC-4, run by `check-host.sh` under the address and
  undefined-behaviour sanitizers), then every accepted `time` fixture
  decodes to exactly its twin's three values and every rejected one returns
  the kind the index names (spec 233 AC-2's three); the test fails, rather
  than pass on nothing, when the tables hold no accepted or no rejected
  `time` case; every truncation of every accepted `time` fixture returns
  `malformed`; and every single-byte change of each returns a value or a
  kind without reading outside its buffer. The host build
  (`firmware/test/host/CMakeLists.txt`) makes each generated table file, the
  fixture tables and `gen_tables.py`'s output, through one custom target that
  every test executable using it depends on, so a parallel build runs each
  generator once *(agent's call; section 5)*.

**The clock**

- AC-3. **The board's clock.** A portable clock gives the current UTC time
  in milliseconds from the monotonic timer and what it was last set to:
  - given no `time` has been taken in this boot, then it is the monotonic
    timer's microseconds since boot divided by 1000 (0 at boot,
    1970-01-01T00:00:00Z), and the clock is *unset*;
  - given a `time` message is decoded (AC-7), then the clock becomes `unix_ms`
    at the monotonic instant the message was decoded and runs on from there,
    and it is *set* for the rest of the boot. Each later `time` sets it again
    the same way, whether it moves the clock forward or back;
  - the clock reads the monotonic timer at each call, never a counter of
    frames, so its value does not depend on the frame rate, a late frame or
    the content loop's start, and it runs on through a lost connection.
  Host tests cover: 0 at boot and counting before any `time`; the value
  after a set and its rise with the monotonic timer; a second set moving it
  back; `unix_ms` 0 and 9007199254740991. On the device the clock is written
  by the relay task and read by the render task under a critical section
  that holds no call, so no reader sees half of a set; nothing writes it
  from an interrupt.

**The rule**

- AC-4. **The evaluator.** A portable parser takes a rule of 1 to 64 bytes
  and either refuses it or gives a parsed form, and a portable function
  gives the offset east of UTC in seconds that a parsed form puts in effect
  at a UTC time in whole seconds from 0 to 10^13. The parser accepts exactly
  this grammar, all of the text and nothing after it:
  - `std offset [dst [offset] ,start[/time],end[/time]]`;
  - a name is 3 or more ASCII letters, or `<` then 3 or more of
    `[A-Za-z0-9+-]` then `>`; names are not interpreted;
  - an offset is `[+-]hh[:mm[:ss]]` with `hh` 0 to 24 and `mm`, `ss` 0 to
    59, positive west of UTC (`CET-1` is 3600 east); a `dst` with no offset
    is one hour east of `std`;
  - a date is `Jn` (`n` 1 to 365, February 29 never counted), `n` (0 to
    365, counted from January 1 with February 29 counted) or `Mm.w.d` (`m`
    1 to 12, `w` 1 to 5 where 5 is the last such weekday of the month, `d` 0
    to 6 with 0 Sunday);
  - a time is `[+-]hh[:mm[:ss]]` with `hh` 0 to 167 (RFC 9636's extension of
    POSIX), default `02:00:00`; the start's time is in local standard time,
    the end's in local daylight time;
  - a rule that names `dst` without `,start,end` is refused *(agent's
    call; section 5)*.
  The offset at time `t`: with no `dst`, the `std` offset. Otherwise, of the
  start and end instants of every calendar year (the instants in UTC of the
  local dates and times above), the latest at or before `t` decides:
  daylight time after a start, standard time after an end, and daylight time
  when a start and an end fall at the same instant (so
  `EST5EDT,0/0,J365/25` is daylight time all year, as RFC 9636 section
  3.3.1 says). Rules whose start falls after their end in the year
  (the southern hemisphere's) and transitions that move to another day or
  year by their time are covered by this rule as written. The parser and the
  evaluator allocate nothing and read nothing outside their input.

- AC-5. **Tested against the tz database.** A committed vector file,
  `firmware/test/host/fixtures/tz-offsets.json`, holds:
  - `zones`: for each of `Europe/Berlin`, `America/Sao_Paulo`,
    `Asia/Kolkata` and `UTC` (spec 233 AC-2's fixture zones), and of
    `America/New_York` (`M` rules), `Australia/Sydney` (daylight time across
    the new year), `Asia/Jerusalem` (a transition time over 24 hours),
    `America/Nuuk` (a negative transition time), `Australia/Lord_Howe` (a
    half-hour daylight shift) and `Pacific/Chatham` (offsets and transition
    times with minutes): the zone's rule in the tz database, and its offset
    from the tz database at 00:00:00Z on January 1 and July 1 of 2026, 2027
    and 2028 and, for each of its transitions in those years, at the
    transition's second and the second before. The file names the tz
    release it was written from, the one `jiff-tzdb` in `backend/Cargo.lock`
    carries; should a zone's rule in that release no longer use the form it
    is listed for, the implementation lists another zone that does and its
    PR says so;
  - `rules`: rules written for the test, each with offsets computed by hand
    from AC-4: a `J` rule and an `n` rule, each across February 29 of a leap
    year and of a common year; all-year daylight time
    (`EST5EDT,0/0,J365/25`); a `dst` with no offset; a start with no time;
    quoted names; offsets with seconds; and `t` = 0 and `t` = 10^13;
  - `refused`: rules the parser refuses, at least: a `dst` with no
    `,start,end`; a name of 2 letters; an unclosed `<`; an offset hour of 25;
    a minute of 60; `J0`, `J366`, `366`, `M0.1.0`, `M13.1.0`, `M3.0.0`,
    `M3.6.0`, `M3.1.7`; a time hour of 168; text after the end rule; an empty
    rule and one of 65 bytes.
  Given the host tests, then every `zones` and `rules` entry's rule parses
  and gives exactly each listed offset, every `refused` entry is refused,
  and every accepted `time` fixture's rule (AC-2) parses and gives, at the
  fixture's `unix_ms`, the offset the `zones` entry of its zone gives on
  2027-01-01. Given the backend's tests (`backend/check.sh`), then a test of
  the server crate reads the same file and checks that, for every `zones`
  entry, the backend's tz module (spec 233) gives the zone the listed rule
  and, at each listed time, the listed offset, so the vectors are the tz
  database's and a tz release that changes one fails a test.

**What widgets read**

- AC-6. **Every scene reads the board's clock.** Given any scene the board
  shows outside the conformance run (a stored or pushed screen, or the live
  scene), then `time_unix_ms` returns the
  clock of AC-3 at the call, and `time_utc_offset_s` returns the stored
  rule's offset (AC-4) at that clock's time in whole seconds (0 when there is
  no stored rule). The live scene's `start_unix_ms` and `utc_offset_s` are
  no longer read outside the conformance run, and the time since the
  content loop started no longer enters `time_unix_ms`. The conformance run
  is unchanged: its scenes' fixed values, its frames and the `golden-frames`
  test. When a widget is called stays on the monotonic timer and the tick
  (`widget-abi.md`, "Stepping and composition"), so setting the clock never
  makes a call due or skips one. The value of `time_utc_offset_s` may be
  cached, provided every call returns the offset in effect at the second
  `time_unix_ms` gives at that call and a new stored rule applies from the
  next call. `docs/widget-abi.md`, "Time, timezone and random", gains what a
  device gives before it knows the time: `time_unix_ms` counts from 0 at
  boot until the device first learns the time, and `time_utc_offset_s` is
  the offset of the board's stored timezone at that time (0 with none); the
  simulator and the test host always know the time.

**Taking a message, keeping the rule**

- AC-7. **A `time` message, in order.** Given the relay task decodes a
  `time` message, then, before it reads the next frame:
  1. the clock is set (AC-3) and the board prints
     `panelator time unix_ms=<n> zone=<timezone> first=<1|0>`, `first=1`
     when this set the clock for the first time in this boot;
  2. the rule is parsed (AC-4). If it is refused, the stored rule is left as
     it is, in RAM and in NVS, and the board prints
     `panelator tz source=relay state=refused zone=<timezone>
     utc_offset_s=<n>`. If it parses and equals the stored rule byte for
     byte with the same zone name, nothing is written and the state is
     `unchanged`. Otherwise the rule and the zone name are written to NVS
     (AC-8) and become the stored rule: the state is `stored`, or
     `store-failed` when the NVS write failed, in which case the new rule is
     still the stored rule in RAM for the rest of the boot. In each case
     `utc_offset_s` is the stored rule's offset at the clock's time after
     this step.
  A `time` message that does not decode is refused as spec 235 AC-5 refuses
  every backend message other than a config push: `msg_refused` rises by
  one, the board prints `panelator message type=time state=refused
  reason=<kind>`, and neither the clock nor the stored rule changes. A
  refusal never closes the connection. A `time` message is taken whenever it
  arrives on the connection, before or after a config push or a challenge.

- AC-8. **The rule in NVS.** The stored rule and its zone name are kept in
  NVS namespace `time` of the default `nvs` partition, keys `rule` and
  `zone` (strings), written together and committed once. Given a boot,
  before the content loop draws its first frame, then the board reads them
  and prints `panelator tz source=boot state=<loaded|none|refused|failed>
  zone=<name|-> utc_offset_s=<n>`: `loaded` when both read and the rule
  parses (it becomes the stored rule); `none` when the namespace or a key is
  absent; `refused` when the rule read does not parse (there is then no
  stored rule; NVS is left as it is); `failed` when NVS cannot be read. With
  no stored rule, `zone=-` and `utc_offset_s=0`. The hourly `time` of an
  unchanged zone writes nothing (AC-7). Amending spec 235 AC-12: the wipe
  also erases namespace `time` and commits it, its failure counting in
  `nvs=<ok|failed>` as the other two namespaces' do, so a board after a
  factory reset has no stored rule until its backend sends one.

**The certificate's dates**

- AC-9. **Dates checked once the clock is set.** Given a relay connection
  attempt while the clock is unset, then the certificate chain is verified
  as spec 182 AC-5 and spec 235 AC-15 verify it, without dates. Given an
  attempt while the clock is set (AC-3), whether the chain is checked
  against `ca` or against the bundle, then also every certificate of the
  chain that the verification callback is given, the server's and the
  anchor's included, must have the clock's time in whole seconds within its
  validity, `notBefore` and `notAfter` both included (RFC 5280); one outside
  it fails the handshake, and the attempt is reported as the `cert` error:
  `panelator relay state=retry attempt=<n> error=cert in_ms=<n>`, the
  backoff of spec 182 AC-6 applying. A portable function decides, from a
  certificate's two dates (year, month, day, hour, minute, second, UTC) and
  the time, whether the time is within them; host tests cover the second
  before `notBefore`, `notBefore`, `notAfter`, the second after, and a date
  past 2049 (`GeneralizedTime`). `MBEDTLS_HAVE_TIME_DATE` stays at
  ESP-IDF's default, off: the check is the board's own, in the verification
  callbacks `main/relay.c` already installs. The connection on which the
  clock is first set was verified without dates, and stays up.

**Lines, the stub, the rig, the documents**

- AC-10. **Lines are portable texts.** The lines of AC-7 and AC-8 are
  written by portable formatters with host tests, like spec 224 AC-14's.
  The status line gains, at its end and in this order,
  `clock=<unset|set> unix_s=<n> utc_offset_s=<n>`: the clock's state, its
  time in whole seconds and `time_utc_offset_s`'s value at that time, read
  when the line is written. No earlier field moves or changes meaning. A
  zone name and a rule may appear in a line; nothing else of a message
  does.

- AC-11. **The stub can send `time`** (test equipment, design section 4).
  `panelator-relay-stub serve` gains `--time` (`PANELATOR_STUB_TIME`), and
  with it `--time-start-ms <n>` (`PANELATOR_STUB_TIME_START_MS`, 0 to
  9007199254740991; absent: the host's system clock), `--time-zone <name>`
  (`PANELATOR_STUB_TIME_ZONE`, default `UTC`) and `--time-rule <rule>`
  (`PANELATOR_STUB_TIME_RULE`, default `UTC0`). The zone and rule are
  checked by the wire crate's `validate` of a `time` message; a value it
  refuses, or one of the three without `--time`, names the problem on stderr
  and exits with status 2 without listening. The stub keeps no tz database
  and sends the zone and rule it was given. Given `--time`, then on each
  connection, once the stub has sent the frames it sends after the hello
  (the push of `--push-screen`, or with `--challenge` the frames after a
  valid auth; `--factory-reset` sends no `time`), and before any filler,
  it sends one `time` encoded with `panelator_wire::encode`, whose `unix_ms`
  is the start time plus the stub's monotonic time since it started (or the
  host's clock), read when the frame is written, and prints the event
  `time` with `conn`, `unix_ms`, `timezone`, `rule` and `bytes`. Without
  `--time` nothing the stub does changes. The stub's tests cover the frame
  and its order after the hello and after a push, the event, each refused
  option, and no `time` without the option. The stub stays test equipment;
  it stores nothing.

- AC-12. Amended by [500-hil-time-set-reads-boot-before-stub](../500-hil-time-set-reads-boot-before-stub/spec.md) AC-1: `time-set` reads the boot after its write, whose `tz source=boot` and `screen source=boot` lines say `state=none`, before it starts its stub. **Three HIL tests,** after `reset-button`, in this order, each
  skipped with a message when the one it starts from did not succeed, and
  failing with the lines seen and the stub's events otherwise. Their stubs
  run with `--down-rate 0`. `tools/hil/src/relay-stub.ts` gains the options
  of AC-11, and `tools/hil/board.json` gains `expected.time` (the zone and
  rule of `time-set`, a `tolerance_s` for comparing the board's clock with
  the host's, default 2) and a `time` timeout if a test needs one.
  - `time-set`: the boot after `reset-button`'s wipe printed
    `tz source=boot state=none`. The harness writes the network
    configuration as `claim-claimed` does and starts the stub with
    `--push-screen` the clock screen of `tools/hil/screens/clock.json` and
    `--time` with the zone `Asia/Kolkata` and rule `IST-5:30` (from
    `board.json`). Within the reconnect and `screen_apply` timeouts the
    board prints `screen source=push state=applied` and the clock's
    placement line `state=running`; within the `time` timeout of the stub's
    `time` event it prints `time unix_ms=<the event's unix_ms>
    zone=Asia/Kolkata first=1` and `tz source=relay state=stored
    zone=Asia/Kolkata utc_offset_s=19800`. Two status windows that begin
    after that line say `clock=set`, `utc_offset_s=19800`, `screen=config`,
    and a `unix_s` within `tolerance_s` of the host's clock when the line
    was read; the clock's calls line rises by its 1 Hz within tolerance. So
    the clock placement runs on the time the board took and the offset of
    its rule; that the clock draws a given time as the golden frames say is
    `golden-frames`'s.
  - `time-rule`: the harness builds a rule whose daylight time starts at
    `T`, the host's time plus 60 s rounded up to a second:
    `<+00>0<+01>-1,<d>/<hh>:<mm>:<ss>,<e>/0`, with `d` `T`'s day of the year
    counted from 0 (the `n` form), `hh:mm:ss` its UTC time and `e` = (`d` +
    182) mod 365, and restarts the stub with `--time` and that rule, zone
    `Etc/Panelator-Test`. Within the reconnect timeout the board prints
    `time ... first=0` and `tz source=relay state=stored
    zone=Etc/Panelator-Test utc_offset_s=0`; a status line read before `T`
    says `utc_offset_s=0`, and one read 3 s or more after `T` says
    `utc_offset_s=3600`. The harness then ends the stub and resets the
    board: the boot prints `tz source=boot state=loaded
    zone=Etc/Panelator-Test` and its status lines say `clock=unset`. A unit
    test checks the harness's rule for a `T` on January 1, on December 31 of
    a common and of a leap year, and a second before midnight.
  - `time-cert-dates`: the harness reads `notAfter` of the stub's
    `server.pem` and starts the stub with `--time`, zone `UTC`, rule `UTC0`
    and `--time-start-ms` one day past that `notAfter`. The board, just
    reset and retrying, connects (the first connection of the boot is not
    checked) and prints `time ... first=1`. The harness restarts the stub
    with the same certificate and `--time` from the host's clock: within the
    reconnect timeout the board prints at least two `relay state=retry ...
    error=cert` lines and no `relay state=connected`, and the stub reports
    no `hello`. The harness then resets the board: it prints `relay
    state=connected` (the first connection of a boot) and `time ... first=1`
    with the host's time; the harness restarts the stub once more and the
    board connects again within the reconnect timeout, the dates of the
    certificate now holding the clock's time. The board is left with the
    rule `UTC0` stored.
  Unit tests with the harness's fakes cover each test's pass, each failure
  message and each skip.

- AC-13. Amended by [416-tools-readme-hil-time-tests](../416-tools-readme-hil-time-tests/spec.md) AC-1: `tools/README.md` also gains a section on the three tests of AC-12, `expected.time`, the `time` timeout and the stub options the harness passes. **Documents.** `firmware/README.md`: the paragraph on the live
  scene says the live scene reads the board's clock like every scene; the
  note "Validity dates are not checked ..." is replaced by AC-9's rule and
  why the first connection of a boot cannot check them; and it gains the
  clock (AC-3), the stored rule and its namespace (AC-7, AC-8), the lines
  and status fields of AC-7, AC-8 and AC-10 (with `time` among the types of
  `message type=`), that the wipe erases `time`, and the three tests of
  AC-12. `backend/crates/relay/README.md` gives the stub's options and
  event of AC-11. `docs/widget-abi.md` as AC-6 says.

- AC-14. **What does not change.** No file this spec adds or changes holds
  128, 64, a chain length or a driver as a literal for the panel (spec 224
  AC-15). The tasks of core 1 stay those of spec 182 AC-8's lists, and the
  render task does no NVS access, no parse of a rule and no network call:
  the relay task parses and stores the rule and hands the render task the
  parsed form. The decoder, the clock, the parser and evaluator, the date
  check and the formatters are portable; `main/` gains only glue. The
  conformance run's frames, the rendering rule of spec 182 AC-14 and every
  existing HIL test's expectations hold.

  **Memory** *(agent's call; section 5)*. The build raises no task's stack
  size and adds no static buffer of `PC_LINE_MAX` bytes. `PC_LINE_MAX`
  rises only as far as the longest status line with AC-10's fields needs.
  The relay task formats the lines of AC-7 on its own stack or in a line
  buffer it already has, and the boot read formats its line on the stack of
  the task that runs it. So `reset-relay`, `claim-claimed` and
  `reset-button`, which boot the board after a wipe and start the portal,
  pass as they do on `main`.

## 4. Interfaces and files

Sensitive paths this spec has the implementation change or add
(`agents/sensitive-paths.txt`):

- `firmware/components/panelator_core/pc_cbor_msg.c` and
  `firmware/components/panelator_core/include/pc_cbor_msg.h` — the `time`
  variant of the decoder (AC-1).
- `firmware/components/panelator_core/pc_net.c` and
  `firmware/components/panelator_core/include/pc_net.h` — the portable date
  check of AC-9.
- `firmware/components/panelator_core/pc_net_lines.c` and
  `firmware/components/panelator_core/include/pc_net_lines.h` — only if the
  refused-message line needs a change to name `time` (AC-7).
- `firmware/main/relay.c` and `firmware/main/relay.h` — taking a `time`
  message (AC-7) and the date check in the verification callbacks (AC-9).
- `firmware/main/wasm/` — `pn_platform.c` and `pn_platform.h` (the platform's
  wall clock and offset become the board's, AC-6) and `pn_runtime.c`,
  `pn_runtime.h` (the live scene's start time no longer passed). The widget
  host `firmware/components/wasm/` is not changed: outside the conformance
  profile it already reads the platform's clock.
- `firmware/main/provisioning/wipe.c` — the wipe erases namespace `time`
  (AC-8).
- `backend/crates/relay/` — the stub's options, sending and event (AC-11):
  `src/cli.rs`, the modules that send after the hello, the stub's tests
  under `backend/crates/relay/tests/`, and `README.md`. The relay service
  (`src/service.rs` and its tests) is not changed.
- `tools/hil/` — `src/relay-stub.ts` (the options), a new
  `src/suite/time.ts` and its entry in `src/suite/index.ts`, line parsers in
  `src/lines.ts` or beside it, `board.json`, and tests under
  `tools/hil/test/` (AC-12).

New, not sensitive:

- `firmware/components/panelator_core/pc_clock.c`, `include/pc_clock.h` —
  the clock's arithmetic (AC-3).
- `firmware/components/panelator_core/pc_tz.c`, `include/pc_tz.h` — the
  parser and evaluator (AC-4), and the civil-date arithmetic the date check
  of AC-9 also uses.
- `firmware/components/panelator_core/pc_time_lines.c`,
  `include/pc_time_lines.h` — the formatters of AC-7 and AC-8 (or beside
  the other formatters of `pc_lines.c`; the plan's).
- `firmware/main/board_time.c`, `firmware/main/board_time.h` — the device's
  clock and stored rule: the critical section, NVS namespace `time`, the
  boot read (AC-3, AC-7, AC-8).
- `firmware/test/host/test_time.c` and
  `firmware/test/host/fixtures/tz-offsets.json` (AC-2 to AC-5, AC-9, AC-10).

Changed, not sensitive:

- `firmware/components/panelator_core/CMakeLists.txt`,
  `firmware/components/panelator_core/panelator_core.c` and its header (the
  status fields of AC-10), `firmware/main/CMakeLists.txt`,
  `firmware/main/main.c` (the boot read before the runtime starts).
- `firmware/scripts/gen_fixture_tables.py`,
  `firmware/scripts/test_gen_fixture_tables.py`,
  `firmware/test/host/CMakeLists.txt`, `firmware/test/host/fixture_tables.h`,
  `firmware/test/host/test_messages.c` (AC-2).
- `backend/crates/server/tests/` — the test of AC-5 against the tz module.
- `firmware/README.md`, `docs/widget-abi.md` (AC-6, AC-13).

The portable interface (names fixed, signatures as the implementation
needs):

- `pc_backend_type_t` gains `PC_BACKEND_TIME`; `pc_backend_msg_t` gains
  `unix_ms`, `timezone[65]` and `rule[65]` (terminated).
- `pc_clock_t`, `pc_clock_now_ms(clock, monotonic_us)`,
  `pc_clock_set(clock, unix_ms, monotonic_us)`, `pc_clock_is_set(clock)`.
- `pc_tz_t` (the parsed rule, no pointers into the input),
  `pc_tz_parse(text, length, out) -> bool`,
  `pc_tz_offset_s(tz, unix_s) -> int32_t`.
- `pc_cert_dates_hold(not_before, not_after, unix_s) -> bool`, the dates as
  six integers each.

The lines:

```
panelator time unix_ms=<n> zone=<timezone> first=<1|0>
panelator tz source=relay state=<stored|unchanged|store-failed|refused> zone=<timezone> utc_offset_s=<n>
panelator tz source=boot state=<loaded|none|refused|failed> zone=<name|-> utc_offset_s=<n>
panelator message type=time state=refused reason=<kind>
```

and at the status line's end `clock=<unset|set> unix_s=<n> utc_offset_s=<n>`.

The stub's options:

```
panelator-relay-stub serve ... [--time [--time-start-ms <n>] [--time-zone <name>] [--time-rule <rule>]]
event: time conn=<n> unix_ms=<n> timezone=<name> rule=<rule> bytes=<n>
```

## 5. Design notes *(agent's calls)*

- **No new ADR.** ADR 0028 decided the source of the time, the rule, the
  behaviour before the time is known and the certificate dates; what is left
  is detail recorded here.
- **One wall clock, the board's own.** The platform's `unix_ms` and the
  certificate check read the same portable clock. ESP-IDF's system time is
  not set: nothing else on the board reads it, and two clocks could
  disagree. Setting the clock at decode rather than correcting for the
  link's delay follows ADR 0028 (tens of milliseconds, far below what a
  clock shows).
- **The time is taken even when the rule is refused.** The two values are
  independent: a rule this firmware cannot parse (from a tz release newer
  than its parser) should not cost the board its time. Keeping the stored
  rule rather than falling back to UTC keeps the last offset the owner saw.
- **A `dst` without transition rules is refused.** POSIX leaves its
  transitions to the implementation; `zic` always writes them in a TZif
  footer, so such a rule cannot come from the backend's tz database, and
  guessing a rule would show a wrong time.
- **Writing only on change.** The backend sends `time` every hour; writing
  NVS each time would wear the flash for nothing, so a rule and zone equal
  to the stored ones are not written (AC-7).
- **The wipe erases the rule.** A factory reset returns the board to a state
  with no owner (spec 235 AC-12); the old owner's timezone is part of what
  it forgets. The next owner's backend sends a rule when the board
  connects.
- **Every certificate of the chain, both ends inclusive.** That is what
  mbed TLS itself checks with a clock, and RFC 5280 makes both dates part of
  the validity. Doing it in the callbacks the relay already installs, rather
  than turning on `MBEDTLS_HAVE_TIME_DATE`, keeps the first connection of a
  boot (whose clock is 1970) working and keeps one clock.
- **Vectors checked on both sides.** The firmware's offsets are compared
  with values written into a file, and the backend's test compares the same
  file with the tz database it ships, so the vectors cannot drift from the
  database the board's rules come from. The extra zones exercise the forms
  the fixture zones do not; `J` and `n` rules appear in no zone today, so
  they are tested with rules written for the test.
- **The transition test uses a rule built for the run.** A real zone's next
  transition is months away; a rule whose daylight time starts a minute
  after the host's time shows the offset changing on the rig without
  setting the board's clock to another date, which would make the stub's
  certificate fail the date check on the next connection.
- **The certificate test moves the board's clock, not the certificate.** The
  rig's CA is written at flash and its key thrown away (spec 182), so an
  expired certificate under the same CA cannot be made; a clock set past the
  certificate's `notAfter` makes the same certificate expired for the board.
  The reset afterwards shows the first connection of a boot accepted, and
  the stub's last restart shows a valid certificate accepted with the clock
  set.
- **The tests come last.** `reset-button` leaves the board wiped, so the
  first time test starts from a board with no stored rule, and the time
  tests disturb no earlier test's state.
- **No stack grows and no line buffer is added (AC-14).** Internal RAM on
  the board is tight. An earlier build of this spec raised the button
  task's stack to 6144 bytes, and that starved the portal's boot after a
  wipe. Its next build moved line buffers of `PC_LINE_MAX` bytes into static
  memory and still failed `reset-relay`: the board kept restarting after the
  relay's reset and printed no identity line. A later build changed no task's
  stack, added no static line buffer and formatted its lines on the tasks'
  existing stacks. It passed the whole suite on the rig, the three tests of
  AC-12 included. The longer status line of AC-10 makes `PC_LINE_MAX` grow,
  and every line buffer grows with it. So the rule keeps that growth to what
  the line needs and adds no new buffer.
- **One target per generator (AC-2).** `test_time` is a third executable
  built from the fixture tables. When several executables list one
  generated file as a source, a parallel build can run its generator twice
  into that file at the same time. That race failed the `test` check of an
  earlier build. A custom target that the executables depend on makes the
  generator run once.

## 6. Verification

- `firmware/scripts/check-host.sh` passes: the firmware host build and
  tests with the `time` fixtures in the tables, `test_time.c` and the
  generator's tests. CI runs it in the `firmware-host` job, part of the
  required `test` check; `pnpm test` runs none of these.
- `pnpm test` passes, including the `tools/hil` unit tests.
- `backend/check.sh` passes, with the stub's tests of AC-11 and the server
  test of AC-5.
- `firmware/scripts/build.sh` builds both modes.
- The HIL workflow on the implementation PR runs the suite on the rig, the
  three tests of AC-12 included, and passes; the PR's description gives
  their lines and the stub's events.
- No generated file is committed: no `__pycache__` directory, no build
  output. The generator's tests run under `python3 -B`, as `check-host.sh`
  already runs them.
- A HIL test that comes before `time-set` and that fails on a run when the
  same firmware source passed it on another run is rig variance, not a
  failure of this spec's criteria. An example is `spike-load`'s traffic
  counts, which depend on the rig's Wi-Fi. The PR's description says so, and
  the check is run again. The firmware is not changed for it.

## 7. Open decisions

None.
