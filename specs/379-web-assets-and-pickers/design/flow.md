# The asset library and the image, font and colour pickers: flow and interaction notes (spec 379)

The six screens of spec 379 section 7 as Storybook stories, each state rendered at mobile
(390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. `kit.tsx`
holds the shared pieces, `design.css` the stylesheet, `tokens.html` the four tokens added.

## What this design revises

- **`boards-images-link`** revises the `boards` screen of
  `specs/241-web-login-and-boards/design/`, state `list`. *Replaced:* the end of each entry,
  which held the one link `Settings`, now holds `Images` then `Settings`; the desktop header
  row's hidden last cell reads `Images and settings`; and the last column of the desktop grid,
  `auto` in the landed design, is `--size-entry-links` (208px) wide in the header row and in
  every entry, so that the two grids share their columns and each header stands over its
  values. *Added:* nothing else. The other states
  of `boards` (`claimed`, `loading`, `empty`, `failed`, `menu-open`) stay as that design draws
  them; in each, an entry that is drawn has both links.
- **`image-picker`, `font-picker`, `color-picker`, `editor-image-preview`** add states to the
  `editor` screen of `specs/230-layout-editor/design/` as
  `specs/249-editor-preview-in-board-timezone/design/` and
  `specs/378-simulator-fonts-animations-storage-and-logs/design/` amended it. *Replaced:*
  nothing; a widget with no picker and no image is as those designs draw it. *Added:* the three
  fields in the config form, the chooser dialog, the note on a placement's outline, and the
  image failure in the place of the preview's failure.
- **`asset-library`** is new. Its `not-found` state is the board settings page's
  (`specs/241-web-login-and-boards/design/`, `board-settings`), its `failed` state uses the
  app's `FailedState`, and its delete uses the app's confirm dialog (below).

No landed design file is edited. The app's components come from `web/src/shared/ui`; the
editor's regions are restated in `kit.tsx` because the landed story files export only stories.
The tokens are the app's (`web/src/app/styles.css`) plus four sizes: `--size-meter` 12px (the
budget meter's and the progress bar's track), `--size-thumb` 96px (a thumbnail's box in a
list), `--size-chooser` 640px (the chooser from 720px), `--size-entry-links` 208px (the links' column
of the boards list from 1200px). No colour is added: a track is
`--color-raised` edged `--color-border-strong`, its fill `--color-accent` (`--color-ok` while
an upload is checked), and a swatch's border is `--color-border-strong`, 5.3:1 on the page.

## Screens, states and stories

Renders are `<screen>.png` for the default and `<screen>--<state>.png` for the others, each
with `.mobile` and `.tablet` beside it.

| Screen | State (section 7) | Story export |
|---|---|---|
| `asset-library` | `list` | `Default` |
| | `loading`, `empty`, `uploading`, `checking`, `upload-failed`, `delete-confirm`, `in-use`, `failed`, `not-found` | `Loading`, `Empty`, `Uploading`, `Checking`, `UploadFailed`, `DeleteConfirm`, `InUse`, `Failed`, `NotFound` |
| | (added) `uploaded`: the list after a 201, with the status line | `Uploaded` |
| `image-picker` | `chosen` | `Default` |
| | `none`, `chooser`, `chooser-empty`, `deleted`, `over-cap`, `over-budget`, `refused`, `list-failed` | `None`, `Chooser`, `ChooserEmpty`, `Deleted`, `OverCap`, `OverBudget`, `Refused`, `ListFailed` |
| `font-picker` | `default` | `Default` |
| | `chosen`, `limited`, `not-available` | `Chosen`, `Limited`, `NotAvailable` |
| `color-picker` | `default` | `Default` |
| | `chosen`, `typed`, `invalid` | `Chosen`, `Typed`, `Invalid` |
| `editor-image-preview` | the ready state (the image drawn) | `Default` |
| | `loading`, `failed` | `Loading`, `Failed` |
| `boards-images-link` | `list` | `Default` |

The engine does not run in a story. An image is a still of fixed pixels, the text widget's
glyphs are 5 × 8 stand-ins drawn at the font's cell height, and the clock is its golden frame.

## Flow

```mermaid
flowchart TD
  boards["boards-images-link"] -- "Images (Images for kitchen)" --> lib["asset-library: loading, then list or empty"]
  lib -- "‹ All boards" --> boards
  lib -- "another account's board" --> nf["asset-library: not-found"] -- "All boards" --> boards
  lib -- "the list's read fails" --> failed["asset-library: failed"] -- "Load again" --> lib
  lib -- "Upload images, files chosen" --> up["uploading"] -- "all bytes sent" --> chk["checking"]
  chk -- "201" --> lib
  up -- "Cancel" --> lib
  chk -- "a failure" --> uf["upload-failed"] -- "Dismiss" --> lib
  lib -- "Delete" --> dc["delete-confirm"]
  dc -- "Cancel, Escape" --> lib
  dc -- "Delete image: 204 or not_found" --> lib
  dc -- "Delete image: in_use" --> iu["in-use"]
  boards -- "a board's name" --> ed["editor: image-picker none or chosen"]
  ed -- "Choose image" --> ch["image-picker: chooser or chooser-empty"]
  ch -- "Choose: value written, focus to Choose image" --> ed
  ch -- "Close, Escape: config as it was" --> ed
  ed -- "frames not held" --> ld["editor-image-preview: loading"] -- "frames arrive" --> rd["editor-image-preview (ready)"]
  ld -- "the request fails" --> pf["editor-image-preview: failed"] -- "Run again" --> ld
  ed -- "Apply, refused for the cap" --> rf["image-picker: refused"]
  rf -- "smaller widget or another image" --> ed
```

The editor has no link to the library (spec 379 section 5): the chooser has the upload, and
deleting is the library's.

## The library (`asset-library`)

A reading column, like the board's settings page. From the top: `‹ All boards`; the heading
(eyebrow `Images`, the board's name as the `h1`, as the settings page has `Board settings`
over the name) and its lead; `Upload images` with the rule beside it (under it on mobile); the
upload's queue; the status line and the messages; `Board budget`; the list.

- **The budget.** A `role="meter"` track 12px tall, then its three values as text on one
  line (`1.4 MB used`, `2.1 MB free`, `of 3.5 MB`), then what `used` counts. The same text is
  the meter's `aria-valuetext`. The fill never tells anything the text does not.
- **An entry.** The thumbnail in a 96px box on the unlit colour (the frame scaled to fit the
  box, not smoothed; `aria-hidden`), then the name in mono, the size in pixels with `Still`
  or `100 frames, 10.0 s`, `Uploaded <day>` (the browser's `dateStyle: "medium"`), and
  `On the board now` after a green dot when `applied`. `Delete` (danger look, named
  `Delete <name>`) is at the row's end from 720px and under the text on mobile. Two images
  with one name differ in their facts and day, never in the thumbnail alone. A thumbnail
  whose request failed is a dashed box with a struck picture mark.
- **`loading`.** The budget and two entries as placeholders, the heading `Loading images…`,
  `Upload images` disabled until the list is read.
- **`empty`.** The budget with `0 kB used`, and a box with the upload in it; the page's own
  upload control is left out, as the boards page leaves out its second `Claim a board`.
- **Upload.** `Upload images` stays usable during an upload: files chosen then join the
  queue's end. A file refused before it is sent gets a message at once and the next goes on.
  The queue lists the file being sent (a `role="progressbar"` with `aria-valuenow` in bytes
  and the text `2.5 MB of 6.2 MB sent` with the percentage), then the files waiting
  (`Waiting · 1.8 MB`). When all bytes are sent the bar is full, turns to the ok colour and
  reads `All 6.2 MB sent. Checking the image…`. `Cancel upload` (`Cancel 2 uploads` with one
  waiting) aborts the request and drops the rest.
- **Delete.** The app's confirm dialog (`shared/ui/confirm-dialog`: the same box, backdrop,
  placement and focus handling) without its type-to-confirm field: `label`, `expected` and
  `matches` become optional there, and without them the dialog has no field, `Delete image`
  is ready at once and focus on opening goes to `Cancel`. Typing a name is kept for what
  cannot be made again (a board's reset, the account); an image can be uploaded again.
- **`failed`.** The heading and the app's `FailedState`; no budget, list or upload.

## The fields in the form (`image-picker`, `font-picker`, `color-picker`)

Each is a field of the app's form: the label and its mark on one 44px line, the control, the
help text, then the field's message in danger after a danger dot (a problem from the backend,
AC-12, or the field's own).

- **Image.** With no value the mark is the tag `none` (an image has no default); with one it
  is the link `Remove` (named `Remove Image`), which removes the key. The chosen image is its
  thumbnail in a 64px box, its name and facts; then `Choose image`; then `Fit`, a group of
  three radios, each a 44px row with its name and what it does; then the line
  `On the board at 64 × 32: 6 kB of the 3 MB one image may take.`; then a warning box (warn
  edge, warn dot, a bold first line) for the cap and one for the draft's total. `deleted` and
  `list-failed` show neither the fit nor the line, since there is nothing to size. While the
  list loads the field reads `Loading the board's images…` in the thumbnail row's place, with
  no button.
- **The chooser.** A modal dialog titled `Choose an image`, with `For image-1, from the
  images of kitchen.` under it and a 44px close control. Its body is the library's widget
  without delete: `Upload images` (secondary) with its queue and messages, the budget, and
  the list with `Choose` (named `Choose <name>`) on each entry. On mobile it is a sheet that
  fills the viewport; from 720px it is 640px wide, 48px from the top, at most the viewport's
  height less 96px, its body scrolling. An image uploaded there appears in its list and is
  not chosen by itself.
- **Font.** A radio group of the fonts offered, each row `Spleen 5×8` over `8 px tall`. A
  value not offered is a first row `Font 3` with the warn tag `not available`, checked, and
  the field's message; it goes when another is chosen.
- **Colour.** The value as a 44px bordered swatch with its `#rrggbb` in mono and the preset's
  name or `Custom colour` under it. `Presets`: eight buttons in four columns, each a bordered
  bar of the colour over its name, at least 44px tall; the one that is the value has a white
  2px edge, a check on its bar and `aria-pressed="true"`. Then `Hex`, a text field, and
  `Pick`, the browser's colour input at 44px. The text field writes on each change that is
  six hexadecimal digits and keeps what was typed (`3FA9F5`); the read-out above shows what
  was written (`#3fa9f5`).

## The preview (`editor-image-preview`)

A placement whose image is not ready draws what its widget draws without the key (in the
stories, nothing). Its outline carries a chip in the look of spec 230's `no preview` chip,
centred on the placement and allowed to overhang a small one: a hollow ring and
`loading image`, or a danger dot and `image failed`. On failure the box under the caption,
where the preview's failure is shown, reads `An image could not be loaded` with the
backend's message and `Run again`. A placement left out for the cap, a deleted image or no
value has no chip: its field says why.

## Focus

- **Library, tab order:** `All boards`, `Upload images`, `Cancel upload` while uploading, each
  message's `Dismiss`, then each entry's `Delete`. The heading `3 images` takes focus by
  script only.
- **After a delete** (204 or `not_found`) focus moves to the list's heading; after the last
  image, to the `empty` box's `Upload images`. After `Cancel`, Escape or `in_use`, focus
  returns to the `Delete` that opened the dialog.
- **The chooser** holds focus. On opening, focus goes to its title; Tab then reaches `Close`,
  `Upload images`, and each `Choose`. On `Choose`, `Close` or Escape it closes and focus
  returns to the field's `Choose image`.
- **Fit and font:** one tab stop each; arrow keys move the choice and write it. **Presets:**
  eight buttons in reading order, Enter or Space writes; one tap on touch.
- **Boards:** in each entry the name, then `Images`, then `Settings`.

## What the status region announces

One polite `role="status"` region on the page and one in the chooser; its last line is also
shown under the upload control until the next upload or delete starts.

| When | Text |
|---|---|
| an upload starts | `Uploading holiday-lights.gif, 1 of 2.` |
| progress | the progress bar's own value, not the region |
| all bytes sent | `Checking holiday-lights.gif.` |
| 201 | `holiday-lights was uploaded.` |
| cancel | `Upload cancelled. 2 files were not uploaded.` |
| delete, 204 or `not_found` | `family-photo was deleted.` |
| the chooser, an image chosen | `sunrise chosen for Image.` (the editor's region) |
| the preview's notes, once each per placement and note | `image-1: loading image.`, `image-1: image failed.` |

A failure is a `role="alert"` message, not a line of the region.

## Copy

**The page.** Lead: `The pictures and gifs this board's widgets can show. Upload one here,
then choose it in a widget's config in the editor.` Rule: `PNG, JPEG or GIF, up to 10 MB
each.` Budget: `Used counts the images of the screen now on the board, at the sizes that
screen shows them. One image may take at most 3 MB there.` Empty: `No images on this board
yet` / `An image is a picture or a gif that a widget shows on the panel. Upload one here,
then choose it in a widget's config in the editor.` Failed: `The images could not be loaded`.
Not found: the settings page's copy.

**An upload's failure.** Title `<file name> was not uploaded`, then:

| Answer | Body |
|---|---|
| refused before sending, type | `It is not a PNG, JPEG or GIF, so it was not sent.` |
| refused before sending, size | `It is 12.4 MB. An image can be at most 10 MB, so it was not sent.` |
| 413 | `It is over 10 MB. An image can be at most 10 MB.` |
| 415 | `It is not a PNG, JPEG or GIF.` |
| `invalid` | `The server refused it:` then the backend's message in mono |
| `library_full` | `The board's library is full. Delete an image first, then upload again.` |
| `busy` | `The server is busy. Try again in a moment.` |
| `unavailable` | `This server stores no images.` |
| `not_found` | `This board is no longer in your account.` |
| no answer | `The upload did not reach the server. Check your connection, then try again.` |

After `library_full`, `unavailable`, `not_found` and the end of the session a second line
reads `2 files after it were not sent: garden.png, lake.gif.` (`1 file after it was not
sent: …`). The end of the session shows the app's signed-out message, as on the other pages.

**Delete.** Title `Delete family-photo?`; `A saved screen that names this image will show
nothing in its place.`; `It cannot be brought back from here. To use it again, upload the
file again.`; buttons `Cancel`, `Delete image` (`Deleting…` while sent). `in_use`: title
`aurora was not deleted`, `It is on the board's screen now. Apply a screen without it first,
then delete it.` Another failure: title `aurora was not deleted`, the backend's message.

**The image field.** `No image chosen.`; `Choose image`; fits `contain`: `The whole image,
with unlit bars where it does not fill the widget.`, `cover`: `Fills the widget; the image's
edges are cut off.`, `stretch`: `Fills the widget; the image's shape is not kept.` Deleted:
`This image was deleted.` / `It is no longer among the board's images, so the widget shows
nothing in its place. Choose another, or remove it.` Over the cap: `Too large at this size` /
`At most 122 of its 150 frames fit at 128 × 64. The screen cannot be applied like this: make
the widget smaller or choose another image. The preview leaves the image out.` Over the
budget: `The draft's images are over the board's budget` / `Together they take 3.7 MB of the
board's 3.5 MB, as 2 of at most 32 different images and sizes. The screen cannot be applied
like this.` List failed: `The board's images could not be loaded` / `The image this widget
names is kept. It can be shown and changed here once the images load.` / the backend's
message / `Load again`. Refused: the backend's message at the field; the apply message is
`Not applied: 1 problem`, as spec 230's `Not saved` message.

**The font field.** Rows `Spleen 5×8`, `Spleen 8×16`, `Unifont`, `Unscii-8`, each over
`8 px tall` or `16 px tall`. Not offered: `Font 3`, tag `not available`, `Kept until you
choose another.`, message `Font 3 is not available to this widget. Choose another.`

**The colour field.** The presets' names, which are their controls' names: `#ffffff` White,
`#ff0000` Red, `#ff8000` Orange, `#ffff00` Yellow, `#00ff00` Green, `#00ffff` Cyan, `#0000ff`
Blue, `#ff00ff` Magenta. Hint: `Six hex digits, upper or lower case, with or without #.`
Message: `Type six hex digits, such as ff8000. The colour is still #ff8000.` The colour
input is named `Pick a colour`.

**The preview.** `loading image`; `image failed`; `An image could not be loaded` / `The rest
of the screen runs. image-1 is shown without its image, sunrise.` / `What the backend
reported` / `Run again`.

## Component mapping

| Piece (`kit.tsx` unless named) | Slice |
|---|---|
| `Thumb`, `AssetRow`, `facts`, `size` | `web/src/entities/asset/` |
| `UploadControl`, `UploadQueue`, `UploadFailure`, `StatusLine` | `web/src/features/asset-upload/` |
| `Budget`, `AssetList`, `EmptyBox` | `web/src/widgets/asset-library/` |
| the page of `asset-library.stories.tsx` | `web/src/pages/board-assets/` |
| `PlainConfirm` | `web/src/shared/ui/confirm-dialog/`, its field made optional |
| `ImagesLink` (`boards-images-link.stories.tsx`) | `web/src/shared/ui/images-link/`, used by `web/src/pages/boards/ui/BoardsView.tsx` |
| `ImageField`, `Chooser`, `FontField`, `ColorField`, `Choice`, `Warning` | `web/src/features/config-form/ui/` (the chooser's body is given by `widgets/screen-editor`, since a feature imports no widget) |
| `FONTS` | `web/src/entities/widget/` |
| the note chip of `LedPanel` | `web/src/widgets/screen-editor/ui/PanelEditor.tsx` |
| the image failure box | `web/src/widgets/screen-editor/ui/ScreenEditor.tsx` |
| `--size-meter`, `--size-thumb`, `--size-chooser`, `--size-entry-links` | `web/src/app/styles.css` |

## Viewports

- **Mobile (390).** Every control is at least 44px tall; text is 14px or more. The library's
  buttons span the column except an entry's `Delete`, which sits under its text. The chooser
  is a full-height sheet. The presets keep four columns (each about 83px wide).
- **Tablet (820).** The upload's rule sits beside its button; an entry's action is at the
  row's end; dialogs are centred boxes; the inspector stands beside the layers.
- **Desktop (1440).** The library keeps its reading column; the editor's inspector is the
  384px column beside the panel, and the fields are drawn for that width.
