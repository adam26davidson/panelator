# Home · Blocked PRs

```text
Home → running claims or idle → Up next → Blocked PRs → four stat tiles
                                            ├─ #issue → GitHub issue (new tab)
                                            ├─ PR #pr → GitHub pull request (new tab)
                                            └─ Show all n ⇄ Show fewer (in place)
```

This is one section of Home, not a destination in the rail or tabs. The questions
banner still comes first when there are questions. The card spans the full grid
below Up next, including at desktop where Up next sits beside the claims. It
uses [the console kit](../../051-console/design/console-kit.tsx) and its
[existing tokens](tokens.html). No alert colour: a block asks for no action.

## Reading a row

- **Default:** two claims are running. The three blocked PRs follow snapshot
  order, oldest first. The neutral badge beside the heading counts all entries.
  Thin rules divide the list, not separate cards.
- **Below 720 px:** title, then the two external links and a right-aligned track
  badge; then the wait; then start time and count. The metadata wraps between
  fields. Links and buttons have at least 44 × 44 px hit areas.
- **720–1199 px:** still stacked beside the rail. The badge follows the links
  on the left. **From 1200 px:** three top-aligned columns let the eye scan
  titles and links, waits, and times and counts independently. Reserve 224 px
  for the last column; divide the remaining space 3:5 after gaps.
- Check names are inline monospace. Paths sit on a neutral inset, one line
  start per comma-space separator, with a 16 px hanging indent for continuations.
  Keep the separators. Offer breaks after slashes, then break anywhere if needed.
  Never truncate, even in the three-row view. The second row includes a 120-character path.
- Use the console's `when` and `ago` with the same clock as the rest of Home.
  Omit a zero count, including for the board wait here. A positive count is
  always **on main**, even when a board wait follows earlier blocks.
- **EndedWhileIdle:** an ended row keeps its original start time and position.
  It says “Waited” and adds **Block ended 5 min ago;** resumes when a slot is free.
  Do not imply the paths changed: an age limit can end the wait too. The next
  row has no title, so it starts directly with the links. Neither state offers
  a retry or release action.

## Interaction and refresh

- Only the two links navigate. Use `https://github.com/{repo}/issues/{issue}`
  and `https://github.com/{repo}/pull/{pr}` from the snapshot, in new tabs.
  Returning to Home leaves the choice of list length intact.
- **Many → ManyExpanded:** start with three rows and **Show all 5**
  (`aria-expanded=false`). Click, tap, Enter or Space inserts the remaining
  rows above the same button. It becomes **Show fewer** (`aria-expanded=true`);
  activating it again restores three. Keep keyboard focus on the button,
  with a visible outline. It spans the card interior on mobile and is centered
  at its natural width from 720 px. The heading count stays at five.
- Keep that choice across polls while the section remains mounted. With one to
  three entries show all without a button. No live region. A stale snapshot or
  API failure leaves the list and both kinds of interaction available under the
  existing freshness chip and banner. No list, no entries or initial loading:
  omit the entire section without reserving space or adding a skeleton.
