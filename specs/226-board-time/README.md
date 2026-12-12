# 226. The board's time of day and its timezone (split)

Issue #985 found that no child of
[docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md)
gives the board the time of day or its timezone: on the board
`time_unix_ms` is the live scene's start time plus the time since the
content loop started, and `time_utc_offset_s` the scene's constant, while the
clock of milestone 2, the OTA window of milestone 5 and the schedule by time
of day of milestone 7 assume both. The work lies in three domains (the wire
crate and the backend, the firmware, the web app), and each child of the
design lies in one, so this directory holds no `spec.md`; its number is not
reused.

- Decisions: [ADR 0028](../../docs/decisions/0028-board-time-from-its-relay.md)
  (the time comes from the relay; the timezone is a board setting carried as
  a POSIX TZ rule that the board evaluates; before the board knows the time
  `time_unix_ms` counts from 0 at boot; the relay certificate's dates are
  checked once the clock is set), summarised in section 7 of the design.
- Design: [docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md).
  Its `## Children` section holds three new planned children as siblings, not
  as a nested design ([ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md),
  design section 4): `backend-board-time` and `firmware-board-time`
  (milestone 2) and `web-board-timezone` (milestone 3).

The scheduler files one `class:product` issue per planned child when this
change merges (spec 031) and closes issue #985; the work continues in those
issues.
