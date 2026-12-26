# Recovery and eight destinations · spec 476

This replaces **only the navigation** of [spec 446](../../446-hardware-delivery-console/design/flow.md)
(`console-nav` → `console-nav-eight`) and adds **Recovery** at `/recovery`. The other seven bodies do not
change. In the navigation studies the blocks stand in for the body, as in 446. The two stories without a
state suffix in their PNG names are `HomeCurrent` and `NoSummary` respectively. The latter is what the
current scheduler shows; the evidence in all the other studies is invented.

`console-kit.tsx` copies the navigation portion of 446's shell, importing `Shell7` for its two style elements,
[051's kit](../../051-console/design/console-kit.tsx) for the controls, icons, alerts and question fixture,
and [221's waiting state](../../221-console-running-stage-and-first-snapshot/design/flow.md) in the Recovery
stories. No token is added or changed, so there is no `tokens.html`. Use [051's tokens](../../051-console/design/tokens.html)
with the base set, including the console's 720px and 1200px inclusive lower bounds and 1199px inclusive
upper bound for narrow tables. System type only; body 16px, secondary labels and counts at least 14px.

## Flow

```
any screen ─┬─ rail: Recovery ─────┬─ /recovery ── Data protection and recovery design ↗
            └─ More → Recovery ───┘
```

- From 720px, one press in the rail: Home, Questions, History, Actions, Agents, Parameters, Hardware,
  Recovery, in that order. The current link has `aria-current="page"`. Only Questions has a count.
- Below 720px, Home, Questions, History and Actions stay in the bar. **More** opens a nonmodal sheet
  above the right end, in order Agents, Parameters, Hardware, Recovery. Its four 48px rows fit without
  scrolling in `MoreOpen`. Recovery's icon is a clock with a counterclockwise arrow. On Recovery the
  tab carries the blue line, weight and accessible name “More: Recovery, current screen”; Recovery has
  the current mark inside the sheet. From 720px `MoreOpen` is the same rail as `RecoveryCurrent`.
- More remains a native button with `aria-expanded` and `aria-controls`. Opening keeps focus on it.
  Press again, press outside, choose an entry or press Escape to dismiss; Escape returns focus to More.
  Choosing an entry goes to that route. No backdrop or focus trap.
- A signed-out visit goes through GitHub sign-in and returns to Recovery. The shared shell owns account,
  sign-out, loading, first-snapshot waiting, stale and unreachable banners, retry and polling (`GET /state`).
  `NoSnapshot` is 221's waiting message, not `NoSummary`. When the first snapshot arrives it replaces the
  message. `Unreachable` keeps the last snapshot with the API banner. `Offline` models a reachable API
  serving a stale snapshot. A new snapshot replaces the evidence in place without moving focus. The page
  is not a live region.
- **Data protection and recovery design** opens [the design on GitHub](https://github.com/adam26davidson/panelator/blob/main/docs/designs/data-protection-and-recovery.md)
  in a new tab (`rel="noreferrer"`). This is the only link in the body. No section collapses. There is no
  input, operational control or other request; action sentences are plain text.

## Reading order and evidence

1. **Activation and age.** The header chip dates the console snapshot, not protection. On Recovery only,
   a recent snapshot uses the accent dot instead of success green. The first card dates the summary
   separately. `NoSummary` puts the one required-actions sentence in that card; only the limits follow.
   `Refused` shows the refusal and the limits. `Disabled` has a summary, disabled areas, no conditions and
   the separate activation decision. `TestData` always has the violet flask notice. `NotKnown` illustrates
   unavailable health with expired input, valid independent sections and no policy summary.
   `Expired`, `Offline` and `Unreachable` keep the `MixedCoverage` figures, with all area states unknown,
   no checks and repeated **As of** timestamps. Expiry takes precedence, including a summary over five
   minutes ahead of its snapshot: in that case say “The summary is dated after the snapshot. Its age is
   unknown. Silence is not health.” Show its timestamp rather than a negative age. Retain the test-data
   warning on expired test evidence. UTC throughout. Summary and health ages are distinct from the
   evidence ages recorded at summary time; neither a poll nor a new snapshot resets those ages.
2. **Required actions.** The thirteen fixed sentences in `evidence.ts` follow health order. Each has
   count, total, age and reason counts. A zero total for missing heartbeats is a reported total, not a
   denominator. Then show defer and its next check, an estimate that does not fit and its reasons, policy
   issues, and positive unknown, denied or local-only counts. For future policy evidence use “Review the
   plan. Its evidence is dated in the future.” An empty enabled list has no check. `HostWasOff` shows
   missed intervals and overdue backups after reporting resumes, not an alert from a sleeping laptop.
3. **Backups and restores.** Compare last successful checkpoint and heartbeat with last verified sample
   and full restores before the detailed counts. Two bordered groups from 1200px; stacked, backup first,
   below. The restore heading's state is the combined drill state, not the sample's. When a real attempt
   failed or fell back, label its date “Latest real attempt”, never present it as a verified date. Say when
   no restore verified the current backups. Follow with the priority matrix, then sample and full drill
   groups in the same layout. Show evidence, outcome and fallback separately. Elapsed and loss rows end
   in target and “met” or “missed”; absent targets and verdicts are “Not recorded”. Null instants for
   things that have not happened read “Never”. Empty drill slots have no evidence label.
4. **Coverage.** A list with the three gaps first, then local-only and the remaining states. One column,
   two from 1200px, in reading order. Keep zero counts visible. Explain the local and remote limits even
   at zero. Inventory gaps precede the plan, policy reasons follow it. Policy evidence reads fresh, stale
   or dated in the future; “Plan complete” describes the plan alone. Never infer coverage from a target.
   Both matrices are tables with scoped headers. Through 1199px a row becomes a labelled block with the
   class or priority on top and each count under its label. For long counts (more than nine digits in a
   matrix), use a list of labelled groups instead at all widths, one field per line on a phone, up to three
   across on desktop. `Largest` stress-tests all conditions, eight entries per counted list, all classes,
   priorities, both drills and maximum-width figures, not a plausible operational report. No ellipses.
5. **Capacity and cost.** Keep the health state and next check distinct from the disk decision. Disk space
   and monthly cost sit side by side from 1200px; assumptions span the width below them. Each run of figures
   begins with a word, icon and evidence date: ruler **Measured**, approximation sign **Estimated**. Drill
   measurements use the drill date. `ShrinkingSource` keeps the minus sign and says shrinkage. Price age
   in `FuturePrices` says how many days ahead, not zero. `OverCap` shows stale prices and deferred capture.
   The planning figure is the last month's high case, not the middle column. Protection labels: Versioned,
   Governance lock, Compliance lock; extra copy: None, Same region, Other region. Missing lock days read
   “Not recorded”. Show the cap and already committed amount as inputs, not available funds. The spending,
   provisioning and location disclaimer stays even without figures.
6. **What the console cannot tell.** Always end the summary cases with all four limits and the design link.

## Marks and implementation mapping

Use the text even without icons. Only in the enabled case: green checks for current heartbeat, backups or
capacity, verified restores, verified real drill outcomes, and nonzero restore-verified coverage. No overall
verdict. Other outcomes retain their words without success styling. Stale: amber clock; partial: amber ring;
unhealthy or failed: red cross; fallback: amber return arrow; never run: outlined ring; test or synthetic:
flask; disabled: muted struck ring; unknown, unavailable and not recognised: muted dash. Unavailable sections
use a dashed edge, no shadow and only the heading, label and reason (`SectionsUnavailable`). No input:
“No evidence was supplied.” Invalid input: “The evidence could not be read.” Expired input: “The health
evidence has expired.” Never echo unrecognised values. Only listed reason and gap codes appear verbatim,
with counts and `other` last. Zero is a number; null is not zero.

`Shell8` maps to `widgets/nav` and the existing shell, the clock and glyphs to `shared/ui/Icon`, the
sections in `recovery-kit.tsx` and their closed labels to `pages/recovery` with one label module. The stories
use preformatted fictional values; the app formats dates, durations, bytes and dollars in `shared/lib/format`.
The existing card, badge, notice, matrix, link and section classes and the `rc-` rules belong in `app/styles.css`.
