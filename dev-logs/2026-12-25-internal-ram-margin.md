# 2026-12-25: the internal RAM margin with WiFi up (spec 444, issue #1249)

**Passing `hil` run:** GitHub Actions run 51742844404 (workflow `hil`, check run 159962219580), head
`c64a6339858ecaed50d5ae7e2b2c3fcb7e947649`, result `hil: pass`. Its `internal-ram` message:

```
internal-ram: pass (station min_internal=20228 free_internal=20691 floor=8192 boots=10, portal min_internal=15872 free_internal=17463 floor=8192 boots=4)
```

**Margin above the floors** (both 8192 bytes, `tools/hil/board.json`, `expected.memory`):

- station: 20228 - 8192 = 12036 bytes;
- portal (the access point, the tighter mode): 15872 - 8192 = 7680 bytes.

So one more internal task stack of 6144 bytes would still leave the portal above its floor, and a second would not.

**Bytes the two moves freed.** Not shown: no run of an image without the `status` and `dns` stacks in PSRAM printed
`min_internal` (the field is new in this pull request), so the saving of the two moves (5120 and 4096 bytes of stack,
9216 in all in the portal, 5120 as a station) is the stacks' sizes, not a difference between two runs.

For comparison, the figures of 2026-12-18 (`dev-logs/2026-12-18-hil-portal-screen.md`) are 9203 to 9459 bytes free
(`internal` of the portal's diagnostic window) with the access point up, and `free_heap` less `free_psram` of 24367 to
24715 bytes as a station. They are sampled values of other quantities (`internal` of the diagnostic window; `free_heap`
less `free_psram`, which includes RTC memory), so they are compared with `min_internal` only roughly. The same run's
`portal-screen` line shows `lowest internal=17787`, a sample of the diagnostic window, which agrees with the portal's
`free_internal=17463` to within the sampling.
