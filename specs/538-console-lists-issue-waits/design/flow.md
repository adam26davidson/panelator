# Home · Waiting for issues

```text
Home → Running now or idle → Up next → [Blocked PRs] → Waiting for issues → Stats
                                                       ├─ #issue → waiting issue on GitHub (new tab)
                                                       ├─ PR #pr → pull request on GitHub (new tab)
                                                       ├─ #n under the wait → that issue on GitHub (new tab)
                                                       └─ Show all n ⇄ Show fewer (in place)
```

This adds one full-width card to [spec 051's Home](../../051-console/design/flow.md).
It replaces nothing. [Blocked PRs](../../314-home-lists-blocked-prs/design/flow.md)
still describes waits on main or the board. The new card follows it, or follows
Up next directly when there are no blocked PRs. Neither card requires action.
Keep the questions banner first and the existing rail, tabs and tiles unchanged.
The story uses the [console kit](../../051-console/design/console-kit.tsx), its
[unmodified tokens](../../051-console/design/tokens.html) and the console's
`BlockedPRs` and time formatters. There are no new tokens.

## Reading the list

- **Default:** The neutral count beside the heading counts chains, not the
  issues they wait for. Keep snapshot order, oldest first. A thin rule
  separates chains. Start with the full semibold title, then the issue link,
  optional PR link and neutral track badge. No PR means no PR link or placeholder.
- **Waits for** introduces a nested list on the same quiet surface as paths
  in Blocked PRs. Each issue gets its own row in the supplied order. Align
  the number and external-link icon with the first line of the title; wrap
  subsequent lines under the title, not the number. Use the widest link in
  this list to size the number column. Keep a number with no title on its own
  row (see #89). Show every issue, even in the three-chain view. Both kinds
  of title wrap, including long unbroken words. Never clip or scroll the inset.
- **EndedWhileIdle:** Keep the original position, links and `since` time.
  Switch to **Waited for** and add a line directly below the inset:
  **Wait ended 6 min ago;** plans again when a slot is free. For abandonment,
  name the issues in the bold part: **Wait ended 3 min ago: #106, #89 closed
  as abandoned;** plans again when a slot is free. These numbers repeat the
  links above as plain text. No status colour or per-issue open/closed marker.
  The third chain has no title, so it starts with the links and still says
  **Waits for**. All dates use `when` and ages use `ago` with Home's clock.

## Layout

- **Below 720 px:** Stack the chain, its wait and the muted start time in that
  order. The track sits at the right of the wrapping link row. Give links and
  the full-width disclosure button at least 44 × 44 px. Use 20 px for the
  section heading, 16 px for the chain title and wait verb, 14 px for the
  nested list, links, badges, times, ended note and button at every width.
- **From 720 px:** Keep the stack beside the rail. The badge follows the links
  on the left. Center the button at its natural width.
- **From 1200 px:** Up next sits beside the claims. Both wait cards span the
  grid below. Match Blocked PRs' three top-aligned columns: chain, wait,
  start time. Reserve 224 px for the last column and divide the rest 3:5
  after two 24 px gaps. The ended note stays with the wait.

## Links, disclosure and refresh

- Only the numbers with external-link icons navigate. Use the snapshot's
  `repo` in `https://github.com/{repo}/issues/{n}` (including the waiting
  issue with the chain's comment) or `https://github.com/{repo}/pull/{pr}`.
  Each opens a new tab; Home keeps its place and list length. Underline links
  on hover and outline keyboard focus in the accent colour.
- **Many ⇄ ManyExpanded:** With five chains, start with three and **Show all 5**
  (`aria-expanded=false`). Click, tap, Enter or Space inserts the remaining
  rows above the same native button, now **Show fewer** (`aria-expanded=true`).
  Activate again to return to three. Keep focus on the button and the heading
  count at five. The four 120-character titles on #132 stay visible in both
  states. One to three chains need no button.
- A poll preserves the choice while the section remains mounted, independent
  of Blocked PRs. Wait changes are not live announcements. A stale snapshot
  or failed poll keeps the last list, links and disclosure usable under the
  existing freshness chip and banner. Nothing here posts a change.
- A missing or empty `waiting` removes the entire card and its gap. The next
  nonempty list starts short. Loading and [spec 221's first-snapshot state](../../221-console-running-stage-and-first-snapshot/design/flow.md)
  stay as they are.
