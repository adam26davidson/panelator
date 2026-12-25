# 2026-12-25: the internal RAM margin with WiFi up (spec 444, issue #1249)

**Not yet written up.** The implementation pull request's `hil` run had not reported when this stage ended, so no passing run
of its final head is named here. A later stage run that finds a passing `hil` run of the pull request replaces this note
with: the id and head of that run; `internal-ram`'s message from it; the bytes each of the two moves (the `status` and
`dns` stacks to PSRAM) freed, where two runs show it; and the margin left above each floor (8192 bytes, station and
portal).

For comparison, the figures of 2026-12-18 (`dev-logs/2026-12-18-hil-portal-screen.md`) are 9203 to 9459 bytes free
(`internal` of the portal's diagnostic window) with the access point up, and `free_heap` less `free_psram` of 24367 to
24715 bytes as a station. They are sampled values of other quantities (`internal` of the diagnostic window; `free_heap`
less `free_psram`, which includes RTC memory), so they are compared with `min_internal` only roughly.
