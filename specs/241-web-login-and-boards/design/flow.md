# Login, claiming and the account's boards: flow and interaction notes (spec 241)

The six screens of spec 241 section 7, as Storybook stories in this directory, each rendered at
mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. The
token set is the app's (spec 112's with spec 115's and spec 230's additions) with three
additions; `tokens.html` lists every token used, its contrast and the breakpoints.

`@panelator/web` is on `main`, so the stories import the app's `PageHeading`, `Button`,
`ButtonLink`, `Message`, `Connection`, `Tag`, `ReadingColumn` and `WideColumn` from
`web/src/shared/ui` and style the new pieces with the app's Tailwind utilities (`design.css`
loads `web/src/app/styles.css`). The frame is drawn in `kit.tsx` rather than imported: it is the
app's `Frame` unchanged plus the slot at the band's end that this spec adds (section 4), holding
the account control. The other shared pieces are in `kit.tsx` too; "Component mapping" says where
each goes in the app.

## Screens and their stories

| Screen | State | Story | Renders (desktop; `.mobile`, `.tablet` beside each) | Address |
|---|---|---|---|---|
| login | `default` | `login--default` | `login.png` | `/login` |
| login | `email-only` | `login--email-only` | `login--email-only.png` | `/login` (no provider on) |
| login | `sent` | `login--sent` | `login--sent.png` | `/login` |
| login | `invalid` | `login--invalid` | `login--invalid.png` | `/login` |
| login | `limited` | `login--limited` | `login--limited.png` | `/login` |
| login | `callback-error` | `login--callback-error` | `login--callback-error.png` | `/login?error=no_verified_email` |
| login | `notice` | `login--notice` | `login--notice.png` | `/login?notice=signed-out` |
| login-email | `verifying` | `login-email--default` | `login-email.png` | `/login/email` (fragment already removed) |
| login-email | `expired` | `login-email--expired` | `login-email--expired.png` | `/login/email` |
| login-email | `failed` | `login-email--failed` | `login-email--failed.png` | `/login/email` |
| claim | `default` | `claim--default` | `claim.png` | `/boards/claim` |
| claim | `problems` | `claim--problems` | `claim--problems.png` | the same |
| claim | `not-found` | `claim--not-found` | `claim--not-found.png` | the same |
| claim | `name-taken` | `claim--name-taken` | `claim--name-taken.png` | the same |
| claim | `limited` | `claim--limited` | `claim--limited.png` | the same |
| claim | `failed` | `claim--failed` | `claim--failed.png` | the same |
| boards | `list` | `boards--default` | `boards.png` | `/boards` |
| boards | `claimed` | `boards--claimed` | `boards--claimed.png` | `/boards?claimed=<id>` |
| boards | `loading` | `boards--loading` | `boards--loading.png` | `/boards` |
| boards | `empty` | `boards--empty` | `boards--empty.png` | `/boards` |
| boards | `failed` | `boards--failed` | `boards--failed.png` | `/boards` |
| boards | (the band's menu, open) | `boards--menu-open` | `boards--menu-open.png` | `/boards` |
| board-settings | `default` | `board-settings--default` | `board-settings.png` | `/boards/<id>/settings` |
| board-settings | `offline` | `board-settings--offline` | `board-settings--offline.png` | the same |
| board-settings | `confirm` | `board-settings--confirm` | `board-settings--confirm.png` | the same |
| board-settings | `not-found` | `board-settings--not-found` | `board-settings--not-found.png` | an id not in the account |
| board-settings | `failed` | `board-settings--failed` | `board-settings--failed.png` | the same |
| account | `default` | `account--default` | `account.png` | `/account` |
| account | `confirm` | `account--confirm` | `account--confirm.png` | the same |
| account | `failed` | `account--failed` | `account--failed.png` | the same |

`boards--menu-open` is not a state of spec 241 section 7: it shows the decision section 7 leaves
to the design, how the band's control folds on mobile. At tablet and desktop it renders the same
as `list`, since the band shows both links there.

Document titles: `Sign in · panelator`, `Signing in · panelator`, `Claim a board · panelator`,
`Boards · panelator`, `<board name> settings · panelator` (`Not found · panelator` for an unknown
id, `Board settings · panelator` while loading and on failure), `Account · panelator`.

## Flow

```
Home ─"Edit a board's screen"─┐
band "Boards" ────────────────┼─▶ boards ─"Claim a board"─▶ claim ─201─▶ boards?claimed=<id> (notice)
                              │     │  ▲                       │
                              │     │  └──"Cancel", "‹ All boards"┘
                              │     ├─board name─▶ editor ─"Settings"─▶ board-settings
                              │     └─"Settings"────────────────────▶ board-settings
                              │                                          │ "Factory reset…" ▶ confirm
                              │                                          │   ▶ boards (reset notice)
guarded page, signed out ─▶ login ─"Email me a sign-in link"─▶ login sent
                              │                     mailed link ─▶ login-email verifying ─200─▶ boards
                              └─"Continue with Google/GitHub"─▶ provider ─▶ Home (/)
band address ─▶ account ─"Sign out"─▶ login?notice=signed-out
                        └─"Delete account…" ▶ confirm ─204─▶ login?notice=deleted
```

| From | Action | To |
|---|---|---|
| Home | `Edit a board's screen` | `boards` (signed out: `login`, by the guard) |
| any screen with a session | the band's `Boards` (mobile: `Menu`, then `Boards`) | `boards` |
| any screen with a session | the band's address (mobile: `Menu`, then the address) | `account` |
| any screen signed out | the band's `Sign in` | `login` |
| a guarded page (`/boards`, `/boards/claim`, `/boards/<id>`, `/boards/<id>/settings`, `/account`), signed out | (the account read answers `unauthenticated`) | `login`, replacing the history entry; no other call |
| a guarded page | the account read fails otherwise | that page's `failed`; `Load again` reads the account again |
| `login`, with a session | (the account read answers 200) | `boards` |
| `login` `default` | `Email me a sign-in link`, address passes the check, 202 | `login` `sent` |
| `login` `default` | the same, address fails the check (no call) or `invalid` | `login` `invalid` |
| `login` `default` | the same, `too_many_requests` | `login` `limited` |
| `login` `default` | the same, `unavailable` / `unreachable` | `login` with the message above the methods (copy below) |
| `login` `sent` | `Use another address` | `login` `default`, the address in the field, focus in it |
| `login` `sent` | `Send again` | `login` `sent` (sends again; its answers as above) |
| `login` (any but `sent`) | `Continue with Google` / `Continue with GitHub` | the provider (a navigation to `/api/v0/auth/<provider>/start`), then back to Home on success or to `login` `callback-error` |
| a mail client | the mailed link `/login/email#token=…` | `login-email` `verifying` (the fragment removed at once) |
| `login-email` `verifying` | 200 | `boards`, replacing the history entry |
| `login-email` `verifying` | `invalid_token`, `expired`, or no token | `login-email` `expired` |
| `login-email` `verifying` | `unreachable` or another failure | `login-email` `failed` |
| `login-email` `expired` | `Ask for a new link` | `login` |
| `login-email` `failed` | `Try again` | `login-email` `verifying` (the same token, held in memory) |
| `login-email` `failed` | `Back to sign in` | `login` |
| `boards` | `Claim a board` (beside the heading, or in `empty`) | `claim` |
| `boards` | a board's name | the editor of spec 230 (`/boards/<id>`) |
| `boards` | a board's `Settings` | `board-settings` |
| `boards` `failed` | `Load again` | `boards` `loading` |
| `boards` `claimed` | the notice's `Open its editor` | the editor |
| `boards` `claimed` | the notice's dismiss (×) | `boards` `list`; `claimed` removed from the URL (replace) |
| `claim` | `Cancel` or `‹ All boards` | `boards` |
| `claim` `default` | `Claim board`, a field fails its check | `claim` `problems` (no call) |
| `claim` `default` | `Claim board`, 201 | `boards` `claimed` (`/boards?claimed=<id>`) |
| `claim` `default` | `Claim board`, `not_found` / `name_taken` / `too_many_requests` | `claim` `not-found` / `name-taken` / `limited` |
| `claim` (any refused state) | an edit and `Claim board` | as from `default` |
| the editor (spec 230) | `Settings` beside the board's name (AC-11; asks first with unsaved changes) | `board-settings` |
| `board-settings` | `‹ All boards` | `boards` |
| `board-settings` | `Open editor` | the editor |
| `board-settings` | `Factory reset…` | `board-settings` `confirm` |
| `board-settings` `confirm` | `Cancel`, Escape, a click on the backdrop | `board-settings` (nothing sent) |
| `board-settings` `confirm` | `Factory reset` (enabled when the name is typed exactly), 200 | `boards` with the reset notice (`sent` true or false) |
| `board-settings` `confirm` | the same, `not_found` | `boards` with the notice that the board is no longer in this account |
| `board-settings` `confirm` | the same, another failure | `board-settings` `confirm` with the message in the dialog |
| `board-settings` `not-found` | `All boards` | `boards` |
| `board-settings` `failed` | `Load again` | `board-settings` loading, then `default` or `offline` |
| `account` | `Sign out`, 204 | `login` `notice` (`/login?notice=signed-out`), every cached query cleared |
| `account` | `Delete account…` | `account` `confirm` |
| `account` `confirm` | `Cancel`, Escape, a click on the backdrop | `account` (nothing sent) |
| `account` `confirm` | `Delete account` (enabled when the address is typed), 204 | `login` with `notice=deleted`, every cached query cleared |
| `account` `confirm` | the same, a failure | `account` `confirm` with the message in the dialog |
| a guarded page, after a session existed | a read answers `unauthenticated` (AC-6) | `login?notice=expired`, through the router (the editor's blocker asks first) |
| any write (save, apply, claim, reset, delete) | answers `unauthenticated` (AC-6) | the same page, input kept, with the signed-out message (copy below) |

Loading states not drawn as stories (login's methods read, claim's account read, board-settings'
and account's first read) show the page's heading at once and, in the place of the content, the
same `bg-raised` placeholder bars as `boards` `loading` (`aria-busy` on the region); no spinner
except on `login-email` `verifying`.

## The band's account control (AC-3)

- **Session, from 720px:** `Boards`, then the avatar (the address's first letter, 28px ring) and
  the address. The address link's accessible name is the full address; its visible text is cut
  with an ellipsis past 280px, and its `title` holds the full address. The current page's link
  (`aria-current="page"`) is underlined 2px in the accent colour, 8px below the text.
- **Session, below 720px:** one control `Menu` (avatar, word, chevron; 44px tall, the
  border-strong edge), accessible name `Menu, signed in as <address>`, `aria-expanded`,
  `aria-controls="account-menu"`. Opening it drops a panel from the band's bottom edge over the
  page (the surface colour, a shadow below): `Signed in as`, the address (a link to `/account`,
  44px row) and `Boards` (44px row). Focus moves to the first link; Escape, a click outside it,
  choosing a link or a route change closes it and returns focus to `Menu`. Arrow keys are not
  needed: it is two links in tab order.
- **Signed out:** `Sign in`, underlined as current on `/login`.
- **Pending, or failed other than `unauthenticated`:** nothing; the band keeps its height, so
  nothing moves when the control arrives.

## Screen notes and copy

Copy is as written in the stories; the strings not drawn are here.

### login

- Heading: eyebrow `Account`, `Sign in`, lead `Sign in to claim your boards and lay out their
  screens. The first sign-in with an address makes its account.`
- The form column is 440px, centred. Order: any message (callback error, notice, the email
  route's failure), the email form, then, when a provider is on, a rule with `or` and the
  provider links. With no provider on, neither the rule nor the group is drawn (`email-only`).
- Field `Email address` (`type=email`, `autocomplete=email`, `noValidate` on the form so the
  app's message, not the browser's, is shown), hint `We email you a link that signs you in. No
  password.` Button `Email me a sign-in link` fills the column at every width. While the call
  runs the button reads `Sending…` and is disabled; a second press sends nothing.
- Provider links: secondary look, full column width, the provider's mark in the text colour
  (no colours outside the token set), `Continue with Google`, `Continue with GitHub`. They are
  `<a href>` navigations, not buttons.
- `sent`: a surface box, role `status`, heading `Check your email`: `We sent a sign-in link to
  <address>. It works once, within 15 minutes. The mail may take a minute to arrive.` Buttons
  `Send again` and `Use another address`, then a rule and, in 14px muted: `Running your own
  backend without mail set up? The link is in the backend's log.` Focus moves to the heading.
- `invalid` at the field: the client check's `Enter an address with an @ and a part on each side,
  like name@example.com.`; the backend's `invalid` shows the problem's own message from `/email`
  in the same place.
- Messages above the methods (the app's `Message`, role `alert` for errors, `status` for notices):

| Cause | Tone | Title | Body |
|---|---|---|---|
| `too_many_requests` | danger | `Too many sign-in links for this address` | `Too many links were asked for this address in the last hour. Use the last link we sent, wait a while and ask again, or sign in another way.` |
| `unavailable` | danger | `The email could not be sent` | `The backend could not send mail just now. Try again later, or sign in another way.` |
| `unreachable` | danger | `Backend unreachable` | `The app could not reach the backend. Check that it is running, then try again.` |
| methods read failed | danger | `Only the email link is available` | `The app could not ask the backend which ways to sign in are on: <message>.` |
| `error=state` | danger | `The sign-in took too long` | `It took too long or was started in another tab. Try again.` |
| `error=denied` | danger | `The sign-in was cancelled` | `It was cancelled at the provider. Try again, or sign in another way.` |
| `error=provider` | danger | `The provider could not be reached` | `Try again, or sign in another way.` |
| `error=no_verified_email` | danger | `The provider gave no verified email address` | `Verify an email address with Google or GitHub, then try again, or sign in with an email link.` |
| `error=<other>` | danger | `The sign-in failed` | `Try again, or sign in another way.` |
| `notice=signed-out` | ok | `You are signed out.` | — |
| `notice=deleted` | ok | `Your account was deleted.` | `Its boards were factory reset. You can make a new account by signing in.` |
| `notice=expired` | warn | `Your session ended. Sign in again.` | — |

### login-email

- `verifying`: eyebrow `Sign-in link`, `Signing you in`, lead `Checking the link from your
  email.`, then a 24px ring spinner and `This takes a moment.` (role `status`). The band shows
  nothing. The page never shows the token.
- `expired`: `This link has expired or was already used`, lead `A sign-in link works once, within
  15 minutes of being sent. Ask for a new one and use the newest mail.`, `Ask for a new link`
  (primary) to `/login`. Also shown, with no call, when the fragment holds no token.
- `failed`: eyebrow in the danger tone, `The sign-in could not be finished`, lead `The app could
  not reach the backend, so your link has not been used yet. Try again in a moment.`, the
  message under `What the app was told`, `Try again` (primary) and `Back to sign in`. For a
  failure other than `unreachable` the lead's second clause is left out (the link may have been
  used).

### claim

- `‹ All boards` above the heading: eyebrow `Boards`, `Claim a board`, lead `Claiming puts a
  board in this account, so you can lay out its screen. You need the code its panel shows.`
- How-to box (surface), `Where the code comes from`, three numbered steps (copy in the story) and
  a drawing of a panel showing `7KQ2-M9XD` in white on black, captioned `A panel showing its
  code. Yours shows its own.` The drawing is decorative (`aria-hidden`); the steps carry the text.
  Below 1200px the box comes first and the form under it; from 1200px the box is the left column
  and the form a 440px column beside it.
- Form heading `The board's code and name`. `Code`: monospace, `autocomplete=off`,
  `autocapitalize=characters`, `spellcheck=false`, hint `The 8 letters and digits on the panel.
  Case, spaces and the dash do not matter.` The field shows what was typed; it is not reformatted
  while typing. `Name`: hint `Up to 32 characters, shown on the panel and in your list. Each of
  your boards has its own name.`
- `Claim board` (primary) and `Cancel` (secondary, a link to `/boards`). While the call runs the
  button reads `Claiming…` and is disabled, so a second press sends nothing.
- Field errors (both checked on submit, every failure shown):
  - code: `The code is 8 letters and digits, as the panel shows it. This one has <n>.` (with `n`
    the symbols left after the reading; when a symbol is outside the alphabet: `The code is 8
    letters and digits, as the panel shows it. <c> is not one of them.`);
  - name empty: `Give the board a name.`; longer: `The name is longer than 32 characters (<n>).`;
    a character outside printable ASCII: `The name can only hold letters, digits, spaces and
    common punctuation (not <c>).`; a space at an end: `The name cannot start or end with a
    space.`;
  - `name_taken`: `Another of your boards is called <name>. Choose another name.`;
  - `invalid`: the problem's own message at `/code` or `/name`, any other above the form.
- Messages above the form (role `alert`): `not_found`: `No board is showing that code` / `Check
  the panel again: the code changes each time the board reconnects, so an older code no longer
  works.`; `too_many_requests`: `Too many codes matched no board` / `Too many codes matched no
  board in the last hour, so claiming is paused for now. Try again later.`; `unreachable`:
  `Backend unreachable` / `The app could not reach the backend. Check that it is running, then
  try again.`; another failure: `The board could not be claimed` / its message.
- On a refused submit, focus moves to the first refused field, or to the message above the form
  when there is one. Every field and the message keep their values.
- `failed` (AC-2): the heading and the app's failed box, `This page could not be loaded`; the
  band shows nothing.

### boards

- Heading: eyebrow `Your panels`, `Boards`, lead `The boards in this account. Open one to lay out
  its screen, or its settings to see its details or reset it.` `Claim a board` (primary) under
  the lead below 1200px (full width on mobile, its own width on tablet) and at the heading's end
  from 1200px. In `empty` it is in the empty box instead.
- From 1200px each board is one row: `Board` (the name, the editor link), `Panel`, `Connection`
  (offline adds `Last connected <time>` in 14px muted under it), `Firmware` (monospace), `Last
  applied` (or `Nothing applied`), and `Settings` (gear mark and word, accessible name `Settings
  for <name>`) at the row's end. Below 1200px each board is a card: name and `Settings` on the
  first line, the four facts in a grid under them (two columns on mobile, four on tablet), each
  with its term above.
- A board that has never connected (`last_hello_at` null) reads `Offline` and `Never connected`.
- `claimed` notice (ok, role `status`), above the list in the reading width: `<name> is now in
  this account` / `Its panel shows the name and a tick.` and the link `Open its editor`; the ×
  (44 × 44, `Dismiss`) removes `claimed` from the URL. An id not in the list shows no notice.
- Notices after a factory reset, in the same place and look (state on the URL or the router's
  state, dismissed the same way): `sent` true, ok: `<name> was reset` / `It is wiping itself and
  starting again as new. Set it up and claim it to use it again.`; `sent` false, warn: `<name>
  was reset` / `It is offline, so it will wipe itself when it next connects.`; `not_found`, warn:
  `<name> is no longer in this account` / `It was already reset or released elsewhere.`
- `empty`: `No boards in this account yet` / `A board shows its code on its panel once it is set
  up and online. Claim it with that code and it appears here.` and `Claim a board`.
- `loading`, `failed` and the refresh line are spec 230's, with the failed box's text `The boards
  could not be loaded`.

### board-settings

- `‹ All boards`, eyebrow `Board settings`, the board's name as the `h1`, lead `This board's
  details, checked every 15 seconds, and what you can change about it.`, `Open editor` (primary).
- `Details`: `Panel`, `Firmware`, `Connection` (`Connected`; `Offline` with `last connected
  <time>`; `Connection unknown` while a refresh fails, as the editor does, with `Could not check
  for changes: <message>` in 14px danger under the list), `Applied screen` (`Applied <time>` or
  `Nothing applied`). Terms sit above their values on mobile and in a 176px column from 720px.
- Later children add their sections between `Details` and `Factory reset`, each an `h2` section
  in the same column.
- `Factory reset`: a box with a danger edge, the heading in the danger tone, the text of the
  story, and on an offline board `This board is offline now, so it will wipe itself when it next
  connects.` `Factory reset…` is the danger button.
- `confirm`: the dialog, title `Factory reset <name>?`, `<name> leaves this account and its
  screens are deleted. The board wipes itself and starts again as new. This cannot be undone.`,
  the field `Type <name> to confirm`, under it `Type <name> exactly to turn on the button.` (or
  `Matches. The button below is ready.`), then `Cancel` and `Factory reset`. The comparison is
  exact (case and spaces count). While the call runs the button reads `Resetting…` and is
  disabled; one call per confirmation.
- `not-found`: eyebrow `Not found` (danger), `This board is not in your account`, lead `It may
  have been factory reset, or the address is wrong. Your boards are listed on the boards page.`,
  `All boards`.
- `failed`: the app's failed box, `This board could not be loaded`.

### account

- Eyebrow `Account`, `Your account`, lead `How you sign in, signing out, and deleting the
  account.`
- `Details`: `Email address`, `Created` (`dateStyle: "medium"`), `Signs in with` as tags in the
  order `Email link`, `Google`, `GitHub`, only those in `logins`.
- `Sign out`: `Ends this session in this browser. Your boards keep running what they show.` and
  `Sign out` (secondary). While the call runs it reads `Signing out…` and is disabled; a failure
  shows the app's danger message under the button, role `alert`, and the page stays.
- `Delete account`: a box with a danger edge: `Deleting the account deletes it and every session
  it has.` / `Each of its <n> boards is factory reset: its screens are deleted, it leaves the
  account, and the board wipes itself and starts again as new.` (`1 board`, and with none:
  `It has no boards.`; while the board count loads, `Each of its boards …` without the number) /
  `Nothing can be recovered.` and `Delete account…`.
- `confirm`: title `Delete your account?`, `The account <address> and its sessions are deleted,
  and its <n> boards are factory reset. This cannot be undone.`, field `Type your email address
  to confirm`, compared after trimming and lower-casing; `Delete account` enabled once it matches.
  While the call runs it reads `Deleting…` and is disabled.
- `failed`: the app's failed box, `The account could not be loaded`.

### A session that ends (AC-6)

- A read: navigation to `/login?notice=expired` (the warn notice above).
- A write: the page stays, every field and the editor's draft are kept, and above the action that
  failed (in a dialog, inside the dialog) a warn message, role `alert`: title `You have been
  signed out.`, body `Sign in again in another tab, then try again.` with the link `Sign in in a
  new tab` (`target="_blank"`, `rel="noopener"`, to `/login`).

### The editor's link (AC-11)

In the editor's header, after the board's name `‹ <board>`, a link `Settings` in the same look as
the boards list's (gear mark and word, 44px tall, accessible name `Settings for <name>`), at the
header's end on mobile. It is not drawn here: spec 230's editor is not one of this spec's screens.

## The dialog (AC-12, AC-13)

- A native `<dialog>` opened with `showModal()`: the page behind is inert, `::backdrop` is
  `--color-backdrop`. Below 720px it fills the width at the top of the viewport (rounded bottom
  corners), so the on-screen keyboard does not cover its field; from 720px it is 520px wide and
  centred.
- `aria-labelledby` its title, `aria-describedby` its text. On opening, focus goes to the field;
  Tab cycles inside the dialog (field, `Cancel`, the confirming button when enabled); Escape,
  `Cancel` and a click on the backdrop close it and send nothing; on closing, focus returns to the
  button that opened it.
- The confirming button is `disabled` until the text matches; the line under the field (joined by
  `aria-describedby`, polite live region) says why and changes to `Matches. The button below is
  ready.` when it matches. On mobile the confirming button is above `Cancel` (the reach of a
  thumb is the bottom, and `Cancel` is last so a mis-tap at the edge cancels); from 720px
  `Cancel` is first and the confirming button at the end.
- A failure shows the danger message `It did not go through` with the answer's message inside the
  dialog, above the buttons, role `alert`; the typed text is kept.

## Focus and what a screen reader is told

- Each page's `h1` takes focus after a route change (the app's existing rule: `PageHeading`'s `h1` is
  focusable by script).
- Tab order follows the reading order drawn: band (brand, then the account control), back link,
  heading, page actions, content, then each section's controls in order.
- Field errors: the field gets `aria-invalid="true"` and `aria-describedby` naming its hint and
  its error, so the error is read with the field; on a refused submit focus moves to the first
  refused field (or the message above the form).
- `login` `sent`: the box is role `status` and takes focus at its heading.
- `login-email` `verifying` is role `status`; `expired` and `failed` move focus to the `h1`.
- Every notice (signed out, deleted, expired, claimed, reset) is role `status`, every error
  message role `alert`. The claimed and reset notices' dismiss button is named `Dismiss`; after
  dismissing, focus goes to the list's heading.
- The dialog's purpose is its title and text (`aria-labelledby`, `aria-describedby`).
- Marks (dots, avatar, gear, error ring, step numbers' rings, the code drawing) are
  `aria-hidden`; the words beside them carry the meaning. Connection is never shown by colour
  alone.

## Thresholds

Every control is at least 44 CSS pixels tall on mobile (buttons, fields, links standing alone,
the band's links and `Menu`, the dismiss ×, the menu rows); the smallest text is 14px (hints,
errors, terms, captions); every text pair is above 4.5:1 (`tokens.html` lists them; the lowest is
8.0:1).

## Component mapping

| Piece (in the stories) | Slice in the app (spec 241 section 4) |
|---|---|
| `Screen`'s band with the account slot | `shared/ui/frame/Frame.tsx` gains a slot at the band's end |
| `AccountControl`, `Avatar`, the mobile menu | `widgets/account-control/` (reads `entities/session`) |
| `Field`, the error mark | `shared/ui/field/` (a new shared piece used by the three forms and the dialog) |
| `FormColumn`, `SectionHeading`, `BackLink`, `TextLink`, `Fact` | `shared/ui/` beside `ReadingColumn` and `WideColumn` (`form-column`, `section-heading`, `back-link`, `fact-list`) |
| `Notice` (a `Message` with a dismiss) | `shared/ui/message/` gains an optional `onDismiss` |
| `Failed` box | the boards page's existing failed box, moved to `shared/ui/failed-state/` for the five pages |
| `ConfirmDialog` | `shared/ui/confirm-dialog/` |
| login's email form and `sent` | `features/email-login/` |
| login's provider links, messages and notices | `pages/login/` |
| login-email's three states | `pages/login-email/` |
| claim's how-to, form, code reading and name rule | `pages/claim/` (how-to) and `features/claim-board/` (form, `model/`) |
| boards list, rows, notices | `pages/boards/` (`BoardsView.tsx`) |
| board-settings details | `pages/board-settings/`; the reset section and dialog in `features/factory-reset/` |
| account details | `pages/account/`; `Sign out` in `features/sign-out/`; the delete section and dialog in `features/delete-account/` |
| the account and methods queries, the guard | `entities/session/` |
| claim, reset and settings reads and cache updates | `entities/board/` |
