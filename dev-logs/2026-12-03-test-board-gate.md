# 2026-12-03: the test board gate and stable promotion (spec 070, issue #132)

The scheduler side of spec 070 is built. The HIL workflow and its harness are the firmware's (ADR 0013, spec 106).

## A tick with firmware on, nothing to list, the board unknown

From one tick of the loop under test (mocked GitHub with no releases and no HIL check runs), not from the
deployed service:

```json
{"at":"2026-12-03T20:00:32.203Z","kind":"tick","eligible":0,"claimed":[],"released":[],"held":0,"standing":[],"errors":[],"restartPending":false,"firmware":{"stable":null,"next":null},"board":{"status":"unknown","since":null},"active":[]}
```

## Choices made within the spec

- A HIL check run already read is not applied again. After `board back`, verify treats the old `bricked` or
  `absent` result as pending until the re-run posts a new check run; otherwise it would block again on it.
- Verify's reads of a PR head go into `firmware/hil-read.json` too, so one id list keeps a result from being
  applied or recorded twice.
- The HIL run to re-run is found from the head's latest check run at the resume; the claim stores no run id.
- What was alerted and reminded is in `firmware/alert.json`, and the last release listing in
  `firmware/listed.json`; `board.json` keeps the spec's fields only. A failed Telegram send is tried again at
  the next tick, and writes `board-alert` to the service log again.
- The missing-workflow block keeps spec 060's notification and block count; only its finding and its issue
  comment are its own.
- The older test harnesses run without the `firmware` block, which keeps the earlier recorded chains as they
  were.
