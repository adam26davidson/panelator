# 2026-12-19: `provision-claim-push` on the rig (spec 309, issue #1222)

## The first full run: not yet recorded

**No `hil` run of this pull request had happened when this was written**, so AC-12's record is missing: the passing run's id
and head, the time of each step, the board's lines of each step, and the frame compared (size, `unix_ms`, `offset_s`,
`sha256`). The implement stage pushes the branch and does not wait for its own push's checks. A later stage run on the pull
request that finds a passing run of its starting head, or of an earlier head, writes it up here. The run's message holds
each of those values for a pass.

The rig has no panel: the frame compared will be the frame the firmware composed, read over USB by the frame dump. Nothing
is checked by eye.

## Checked on the runner's host without the board

- `rig-ca`: the key in `~/.config/panelator-hil/rig-ca/` is the committed certificate's.
- The backend runner with the real `panelator-backend` and Postgres in Docker, on `127.0.0.1`: `serve` listened with the
  checkout's `widgets/`, the email login signed in, a claim of an unknown code was refused as `not_found`, the account had
  no board, and nothing was left behind.
- `panelator-test-host run` drew a 128x64 frame of `tools/hil/screens/clock.json` with the `clock.wasm` of the firmware build.

The board's side (the form, the join, the claim, the push and the frame) is checked by the `hil` run only.

## Defects found

No run of this pull request has happened, so none is recorded.
