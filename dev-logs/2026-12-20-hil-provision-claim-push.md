# 2026-12-20: `provision-claim-push` on the rig (spec 309, issue #1222)

## The first full run: not yet recorded (AC-12 unmet)

No `hil` run of this pull request existed when it was opened, so none is written up, and AC-12 is not met yet.
A later stage on this pull request writes up a passing run of its starting head or an earlier head, and names this
file and its heading by that run's date. That write-up gives the pull request, run id and tested head, confirms that
`provision-claim-push` says `pass` and not `skip`, and gives each step's time and board lines (the hold and reset lines
included, and which steps produce none) and the compared frame's size, `unix_ms`, `offset_s` and `sha256`. The rig has
no panel, so that frame is the one the firmware composed, read over USB by the frame dump.

## History: runs of the closed pull request #1390

The code here was ported from pull request #1390, which was closed unmerged. Its runs are history and are not proof
for this pull request. Two of them found defects outside this spec's code (AC-10); nothing was corrected, relaxed,
retried or skipped for them.

| Run | Head | What failed | Owner |
| --- | --- | --- | --- |
| 50564827325 | `a91b938e6c947fa66f84007ab1749ce8d5610927` | `submit`: no answer to the form. The board printed `portal state=done` and two `client=left` lines; the laptop followed the access point's channel switch and then lost its beacons. | spec 235 (AC-8) |
| 50560015675 | `fab0542c1fdb3e0b0c1d9e9dbb61272f4b611416` | `portal-screen`: no reset line after the button's wipe; the next boot said `reset=int_wdt`. `provision-claim-push` was skipped. | spec 235 (AC-12, AC-13) |

## Defects found by runs of this pull request

None recorded yet: it has had no run.
