# 379. Web app: the asset library with its budget, and the image, font and colour pickers

Status: written 2026-12-23 for issue #914, the planned child
`web-assets-and-pickers` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 230](../230-layout-editor/spec.md) AC-11 (a picker property gets its
picker; AC-8 here), AC-12 (the raw editor checks a picker's value; AC-13
here) and AC-13 (the preview is given the frames of the draft's images; AC-14
here) and its section 7 (the `editor` screen gains the picker fields and the
image notes, drawn here; section 7 here); and
[spec 241](../241-web-login-and-boards/spec.md) AC-9 (a board's entry links
to its images; AC-1 here) and its section 7 (the `boards` screen is drawn
again as `boards-images-link`; section 7 here). Both specs are built
(issues #441 and #445 closed), so the marks are plain.
Class: product. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 6 (milestone 4) and its planned child `web-assets-and-pickers`;
[product spec](../../docs/product-spec.md) sections 5.3 (assets, the cap, the
budget shown in the web app), 7.1 (the simulator), 7.4 (the named pickers,
the raw JSON editor as the fallback) and 3.3 (the host fonts);
[spec 349](../349-backend-assets/spec.md) (the routes, the types and the
limits this spec uses); [ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a landed screen is drawn again in the new spec's design).

## 1. Goal

A board's owner opens the board's images: uploads a picture or a gif and sees
it go up, sees what the board holds and how much of its budget the screen now
on it takes, and deletes what they no longer want. In the editor, a widget
whose config asks for an image, a font or a colour gets a field made for it
instead of raw JSON. The preview draws an image from the same frames the
backend would send the board.

## 2. Out of scope

- **The backend.** Every route, type, limit and error code used here is spec
  349's and is on `main`. This spec changes nothing under `backend/`.
- **The widgets that use the pickers** (`builtin-text-widget`,
  `builtin-image-widget`). Until one lands, no widget of the catalogue names
  a picker, and the pickers are reached in tests and stories only.
- **The `transit-stop` and `calendar-source` pickers**
  (`web-feed-pickers-and-integrations`). They stay edited as JSON (AC-8).
- **Fonts 3 and 4 in the browser engine** (spec 378). The font picker needs
  no glyph (AC-10), so it does not wait for that spec.
- **Renaming or replacing an image, and reading the file that was uploaded.**
  The backend has no route for either.
- **An override with a gif, and copying a screen's images to another board**:
  milestone 7.
- **A picker below the top level of a config.** The backend reads an image
  property at the top level only (spec 349 AC-14), and the form covers the
  root's properties only.

## 3. Acceptance criteria

*The board* is the board of the page's route. *An image* is an `Asset` of
spec 349 AC-20. *The list* is the answer of
`GET /api/v0/boards/{board}/assets`, an `AssetList`. A size in bytes is shown
in MB with one decimal, 1 MB being 1000000 bytes, a trailing `.0` left out
(`3 MB`, `3.5 MB`), and below 0.1 MB in whole kB of 1000 bytes. The copy of
every message is the design's (section 7); a criterion says what a message
must tell.

**The library**

- AC-1. **The page and the way to it.** The route `/boards/$board/assets` is
  a page under the session guard of the other board pages, headed `Images`
  with the board's name, and with the link back to the boards page. Given the
  boards page, then each board's entry has a link whose accessible name is
  `Images for <board name>` and that leads to this route. Given a board the
  account does not own, then the page shows the not-found state the board
  settings page shows, and no upload control.

- AC-2. **The list.** The page shows each image of the list, in the list's
  order: its thumbnail (AC-4), its name, its width and height in pixels,
  `Still` or its frame count and its length in seconds to one decimal (the
  sum over its frames of `delays_ms[i mod length]`), the day it was uploaded,
  and a mark when `applied` is true that tells the image is on the board's
  screen now. States: `loading`; `empty`, which says what an image is for and
  offers the upload; `list`; `failed`, with the backend's message and a
  control that loads again. The list is read again after an upload and a
  delete answer, and when an apply in the editor succeeds (the editor
  invalidates the query).

- AC-3. **The budget.** Above the list the page shows the board's budget from
  the list's `budget`: `used_bytes` as used, `board_bytes - used_bytes`
  (never below 0) as free, and `board_bytes` as the whole, as a meter whose
  values are also written as text, so that it is not read by colour alone.
  It says that used counts the images of the screen now on the board at the
  sizes that screen shows them, and that one image may take at most
  `asset_bytes` there. Given the list shows 1400000 used of 3500000, then the
  page reads 1.4 MB used and 2.1 MB free.

- AC-4. **Thumbnails.** A thumbnail is the image's first frame, fetched as
  `GET /api/v0/boards/{board}/assets/{asset}/frames?width=<w>&height=<h>&fit=stretch&still=true`,
  where `w` by `h` is the image's own size scaled by
  `min(96 / width, 96 / height, 1)` and rounded, each at least 1. The
  `w * h * 3` bytes are drawn on a canvas without smoothing. The page and the
  chooser of AC-9 together have at most two such requests in flight. Given a
  request fails or its body is not `w * h * 3` bytes, then that image shows a
  placeholder in the thumbnail's place and the rest of its entry works. The
  thumbnail is decorative: the name beside it is what a screen reader reads.

- AC-5. **Upload, with progress.** A control `Upload images` opens the
  browser's file chooser for `image/png`, `image/jpeg` and `image/gif`,
  several files allowed. The files are uploaded one at a time in the order
  chosen, each as
  `POST /api/v0/boards/{board}/assets?name=<name>` with the file as the body
  and the file's type as `Content-Type`. The name is the file's name without
  its last extension, control characters removed, cut to 64 characters, and
  `image` when nothing is left. Before a file is sent, one whose type is none
  of the three or that is over 10485760 bytes is refused with a message
  naming the file and the rule, and nothing is sent for it. While a file is
  sent, a progress bar (`role="progressbar"` with its value) shows the bytes
  sent of the file's size, from the request's upload progress events; when
  all are sent and the answer has not come, it reads that the image is being
  checked. A control cancels the upload in progress and the files waiting.
  Given 201, then the image is in the list without a reload of the page, and
  a status region says so.

- AC-6. **What an upload's failure tells.** Each failed file keeps a message
  with the file's name until it is dismissed:

  | Answer | The message tells |
  |---|---|
  | 413 | the file is over 10 MB |
  | 415 | the file is not a PNG, JPEG or GIF |
  | `invalid` | the backend's own message, which names the rule broken |
  | `library_full` | the board's library is full, and to delete an image first |
  | `busy` | the server is busy, and to try again |
  | `unavailable` | this server stores no images |
  | `not_found` | the board is no longer in this account |
  | no answer (`unreachable`) | the upload did not reach the server |

  After `library_full`, `unavailable`, `not_found` and the end of the session
  the files still waiting are not sent, and the message says how many were
  left. After any other failure the next file is sent. The end of the session
  is handled as on the other pages.

- AC-7. **Delete.** Each image has a control whose accessible name is
  `Delete <image name>`. It opens the confirm dialog of the app, which says
  that a saved screen that names the image will show nothing in its place.
  On confirm the page sends
  `DELETE /api/v0/boards/{board}/assets/{asset}`. Given 204 or `not_found`,
  then the image leaves the list and focus moves to the list's heading. Given
  `in_use`, then nothing is removed, the list is read again, and a message
  says that the image is on the board's screen now and that applying a screen
  without it comes first. Any other failure shows the backend's message, and
  the image stays.

**The pickers**

- AC-8. **Which property gets a picker.** In the generated form of spec 230
  AC-11, a property of the root whose schema has `x-picker` and the type of
  this table gets the picker's field, with the label, the help text, the
  default mark and the control that removes the key that every field has:

  | `x-picker` | The property's `type` | The value the field writes |
  |---|---|---|
  | `image-asset` | `object` | an `ImageAsset`: `{ "asset": "<id>", "fit": "<fit>" }`, both always written |
  | `font` | `integer` | a host font's id of `docs/widget-abi.md` "Fonts and text" |
  | `color` | `string` | `#rrggbb`: `#` and six lower-case hexadecimal digits |

  Given any other `x-picker` (`transit-stop` and `calendar-source` among
  them), a picker with another type, or a schema with one of the keywords
  spec 230 AC-11's form cannot honour, then the property is listed as edited
  as JSON, as today. A property without `x-picker` is as today. The web app's
  rule for an image property is the backend's (spec 349 AC-14): a test has
  the two cases of that criterion, `x-picker` at the top level and below it.

- AC-9. **The image field.** With no value it offers `Choose image`. With a
  value whose `asset` is in the list it shows the image's thumbnail and name,
  a select of the fit (`contain`, `cover`, `stretch`, each with a few words
  saying what it does; a value without `fit` shows `contain`), and
  `Choose image` again to change it. The chooser is a dialog that lists the
  board's images as AC-2 does, without the delete control, and has the upload
  of AC-5 and AC-6; an image uploaded there appears in its list. Choosing one
  writes the value with the fit the field had, `contain` at first, closes the
  dialog and returns focus to the field. Escape and the dialog's close
  control leave the config as it was.
  - Given the value's `asset` is not in the list, then the field says that
    the image was deleted and offers to choose another; the value stays until
    the owner changes or removes it.
  - Given the list is loading or failed, then the field says so, with a
    control that loads again when it failed, and the value stays.
  - Below a chosen image the field gives what it takes on the board at the
    placement's size, `width * height * 3 * frames` bytes with the
    placement's width and height, beside `asset_bytes`. Given it is over,
    then the field warns, with the most frames that fit at this size
    (`floor(asset_bytes / (width * height * 3))`), and that the screen cannot
    be applied so.
  - Given the draft's distinct frames (by spec 349 AC-2's name, over every
    image property of every placement whose image is in the list) are
    together over `board_bytes`, or are more than 32, then every image field
    warns with both totals.

  A warning does not stop a save: a draft is not checked for size (spec 349
  AC-14). A schema's `default` for an image property is not shown or written.

- AC-10. **The font field.** It offers the host fonts as one choice among
  named options, each with its name and its cell height in pixels:

  | Id | Name | Cell height | Since ABI |
  |---|---|---|---|
  | 1 | Spleen 5×8 | 8 | 0.1 |
  | 2 | Spleen 8×16 | 16 | 0.1 |
  | 3 | Unifont | 16 | 0.2 |
  | 4 | Unscii-8 | 8 | 0.2 |

  It offers the fonts that the widget's manifest's `abi` has, and of those
  only the ids of the property's `enum` when it has one. Given a value that
  is not offered, then the field shows it as `Font <id>`, marked as not
  available to this widget, until another is chosen. The field draws no
  glyph: the preview shows the font. The table is one module of the web app,
  and a test reads the ids and cell heights against `docs/widget-abi.md`.

- AC-11. **The colour field.** It shows the value as a swatch with its
  `#rrggbb` beside it, and gives three ways to set it, all writing lower-case
  `#rrggbb`: eight presets (`#ffffff`, `#ff0000`, `#ff8000`, `#ffff00`,
  `#00ff00`, `#00ffff`, `#0000ff`, `#ff00ff`), each a control named by its
  colour's name; a text field that takes six hexadecimal digits in either
  case, with or without `#`; and the browser's colour input. Given text that
  is not six hexadecimal digits, then the field shows its message and the
  config stays as it was. A swatch has a border, so that black shows on the
  page's background.

- AC-12. **The backend's problems at a picker.** Given a save or an apply
  answers with a problem at
  `/config/placements/<i>/config/<property>` for a picker property, then the
  message is shown at that field, as spec 230 shows a problem at any field.
  So the cap's problem of spec 349 AC-15 is at the image field. The budget's
  problem, at `/config/placements`, is in the status's list as any problem
  outside a placement is today.

- AC-13. **The raw editor.** Spec 230 AC-12's check of the text also covers a
  picker property's value: an `image-asset` value is an object whose `asset`
  is a UUID in hyphenated lower-case form and whose `fit`, when there, is one
  of the three; a `font` value is an integer; a `color` value matches
  `^#[0-9a-f]{6}$`. A value that fails is shown as a failed property and the
  config is unchanged. The form and the raw editor show the same config.

**The preview**

- AC-14. **The scene is given the frames the board would get.** Before
  `screenScene`, every preview of the editor (the draft and the applied
  screen) resolves the config as the backend's apply does: for each image
  property (AC-8's rule, by the catalogue's manifest) whose value is an
  `ImageAsset` naming an image of the list, the value becomes the
  `ImageFrames` of spec 349 AC-2, with the name
  `<asset>-<width>x<height>-<fit>`, the placement's width and height, and the
  image's `frames` and `delays_ms`; and the scene is created with an asset of
  that name whose bytes are the body of
  `GET /api/v0/boards/{board}/assets/{asset}/frames?width=<width>&height=<height>&fit=<fit>`.
  A body whose length is not `width * height * 3 * frames` is a failure
  (AC-15). The resolving is a pure function of the config, the catalogue and
  the list, with unit tests: two placements that name the same image at the
  same size and fit give one asset; another size gives another name; an
  absent `fit` is `contain`. Given an image property with no value, a value
  that is not an `ImageAsset`, an image not in the list, or frames over
  `asset_bytes`, then the placement runs with that key left out of its
  config, and nothing is fetched for it.

- AC-15. **While frames are fetched, and when they fail.** Frames are kept in
  memory by name while the screen shown names them, so a change that needs no
  new frames rebuilds the preview as fast as today. Frames of a name not yet
  held are asked for once the draft has stood unchanged for 500 ms, so a
  resize in progress costs the backend no transcode per step; a request whose
  name the draft no longer needs is aborted. Until they arrive the placement
  runs with the key left out and its outline carries the note
  `loading image`; when they arrive the preview is rebuilt. Given the request
  fails, then the note is `image failed`, the backend's message is shown
  where the preview's failure is shown, the rest of the screen runs, and
  `Run again` asks again. Notes are read by a screen reader once each, not on
  every rebuild.

**Everywhere**

- AC-16. **Three viewports, keyboard and screen reader.** Each screen of
  section 7 works at the mobile, tablet and desktop viewports of the web-ui
  profile, with the tap sizes, text sizes and contrast of the landed designs.
  Every control is reached and used by keyboard; the chooser is a modal
  dialog that holds focus and returns it; an upload's progress, its result
  and a delete's result are announced by a status region.

- AC-17. **Stories, tests and the README.** Each screen and state of section
  7 has a story in the app's catalogue, which the stories test renders. Unit
  and component tests cover AC-1 to AC-15 with `fetch` and the upload request
  stubbed; a browser test against the built app, with the API mocked as
  `web/e2e/editor.spec.ts` mocks it, uploads a file and sees its progress and
  its entry, deletes it, and chooses an image, a font and a colour in the
  form of a widget whose mocked manifest names the three pickers.
  `web/README.md` gains a section on the three pickers: AC-8's table, the
  fonts of AC-10, and that a widget reads an `ImageFrames` where its config
  names an image.

## 4. Interfaces and files

No sensitive path is changed or added. The backend, the wire types in
web/src/shared/api/, the simulator package and the vitest configuration stay
as they are.

New, under the layers of the app (the plan draws the slices so that steiger
passes; a feature does not import a feature, so what the page and the chooser
share lies below them):

- `web/src/entities/asset/`: the list's query, the upload request with
  progress and abort, the delete, the frames request with its limit of two
  for thumbnails; the pure functions (the upload's name, the thumbnail's
  size, the frames' name, the bytes of AC-9, the resolving of AC-14, the
  sizes as text); the thumbnail and the image's entry.
- `web/src/features/asset-upload/`: the upload control, its queue and its
  messages (AC-5, AC-6).
- `web/src/widgets/asset-library/`: the list with the budget, used by the
  page and, without delete, by the chooser.
- `web/src/pages/board-assets/`: the page and its stories (AC-1 to AC-7).
- `web/e2e/assets.spec.ts` (AC-17).

Changed:

- `web/src/app/router.tsx`: the route (AC-1).
- `web/src/pages/boards/ui/BoardsView.tsx` and
  `web/src/pages/boards/ui/Boards.stories.tsx`: the link (AC-1); a shared
  link component under `web/src/shared/ui/` if the design has one.
- `web/src/features/config-form/`: `web/src/features/config-form/model/checks.ts`
  (the picker kinds and their checks, AC-8 and AC-13),
  `web/src/features/config-form/ui/ConfigForm.tsx` and
  `web/src/features/config-form/ui/ConfigEditor.tsx` (the fields; the editor
  is told the board, the placement's size and the manifest's `abi`), and new
  files there for the three fields.
- `web/src/entities/widget/`: the font table (AC-10) and the image-property
  rule (AC-8).
- `web/src/widgets/screen-editor/`:
  `web/src/widgets/screen-editor/ui/Inspector.tsx` (what the config editor is
  told), `web/src/widgets/screen-editor/model/usePreview.ts` (AC-14, AC-15),
  `web/src/widgets/screen-editor/ui/PanelEditor.tsx` (the notes), and
  `web/src/widgets/screen-editor/ui/ScreenEditor.tsx`.
- `web/src/features/save-apply/`: the list's query is invalidated after an
  apply (AC-2).
- `web/src/pages/editor/ui/`: stories of the picker states.
- `web/src/shared/lib/`: a request that reports upload progress, beside
  `web/src/shared/lib/http.ts`, failing with the same `ApiFailure`.
- `web/src/shared/ui/confirm-dialog/`:
  `web/src/shared/ui/confirm-dialog/ConfirmDialog.tsx` (the type-to-confirm
  field made optional for the delete of AC-7: without `label`, `expected`
  and `matches` the dialog has no field, its confirm button is ready at once
  and focus on opening goes to `Cancel`; a dialog given the three is as
  before) and `web/src/shared/ui/confirm-dialog/ConfirmDialog.stories.tsx`
  (the story `Plain`, the dialog without a field).
- `web/README.md` (AC-17).

Tests that change, found by searching the test files for spec 230, spec 241,
their criteria and the changed files' names:

- `web/src/features/config-form/ui/ConfigEditor.test.tsx` and
  `web/src/features/config-form/model/checks.test.ts` gain the picker cases
  (AC-8 to AC-13). No assertion there becomes false: none has a property with
  `x-picker`.
- `web/src/app/app.test.tsx` gains the boards entry's link and the page
  (AC-1 to AC-7). Its assertions on the entry's `Settings for <name>` link
  stay true.
- `web/src/shared/ui/confirm-dialog/ConfirmDialog.test.tsx` gains the case of
  the dialog without a field (AC-7). No assertion there becomes false: its
  other cases give the three props, and a dialog given them is as before.
- `web/src/app/stories.test.tsx` gains the new story files in its list
  (AC-17).
- `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx` gains the
  preview's cases (AC-14, AC-15), and
  `web/src/entities/screen/model/scene.test.ts` stays as it is, since
  `screenScene` does not change.

Spec 378, not yet built, also changes
`web/src/widgets/screen-editor/model/usePreview.ts` (which fonts are loaded,
and the placements' stores). The two changes do not depend on each other: the
one that lands second keeps the first's.

The design's own files are `specs/379-web-assets-and-pickers/design/`, which
the design stage writes. The landed designs of specs 230 and 241 are not
edited.

## 5. Design notes *(agent's calls)*

- **The cap and the budget are met at apply, not at upload.** Spec 349 checks
  an upload for what a file must be and for the library's room, and checks
  the 3 MB cap and the board's budget when a screen is applied, because both
  depend on the placement's size. So the upload shows the upload's errors
  (AC-6), the apply's problems are shown where the editor shows problems
  (AC-12), and the image field says ahead of the apply what the choice takes
  (AC-9). The library shows the budget of the screen now on the board (AC-3),
  which is what the backend reports.
- **A thumbnail is a frames request.** The backend serves no file as
  uploaded, so the first frame at a small size is the preview. It is cached
  by the browser (spec 349 AC-12's header), and two at a time keeps the list
  inside the backend's bound of one transcode an account.
- **The colour is `#rrggbb`.** It reads plainly in the raw editor, it is what
  the browser's colour input gives, and a widget turns it into the ABI's
  `0xRRGGBBAA` with alpha 255. A layer's opacity belongs to the placement, so
  the picker has no alpha. One spelling, lower case, keeps a widget's parser
  small.
- **The font is the ABI's id.** A widget passes it to `draw_text` unchanged.
  The picker draws no sample, since the app serves the glyphs of fonts 3 and
  4 only once spec 378 is built, and the preview beside the form shows the
  text in the font.
- **No link from the editor to the library.** Leaving the editor would drop
  an unsaved draft; the chooser has the upload, and deleting is the library's.
- **An image not ready is a key left out.** A widget must draw something
  when no image is chosen, so the same state serves an image that is loading,
  deleted or too large, and no value reaches a widget that a board could not
  be sent.
- **The boards entry gets the link.** The library is a board's, and until an
  image widget is in the catalogue no editor leads to a picker, so the page
  needs a way in of its own.

## 6. Verification

- By `pnpm test`, which CI's required `test` check runs: the unit and
  component tests of AC-17; the stories test, which renders every new story;
  and the web package's checks, which that suite runs through
  `web/checks.test.ts` (the type check, Biome, steiger, knip, and the `e2e`
  script, which runs `web/e2e/assets.spec.ts` with the other browser tests
  against the built app at the three viewports).
- By the review, reading: the pull request's changed files are under `web/`
  only, and none is under `backend/`, a `design/` directory or a sensitive
  path; AC-8's table, AC-10's table and AC-11's presets appear in the code as
  written here; the frames' name in the resolving is spec 349 AC-2's.
- By the design stage and its visual review: each screen and state of section
  7 at the three viewports.

## 7. UI design

> Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) section 7: the editor also has a placement's log panel, the summary and marks of a widget the board stopped, and `Apply` enabled at the status `Applied` while the board reports one, and each entry of the boards list says when the board has stopped a widget, drawn in that spec's own design (`editor-widget-log`, `editor-widget-errors`, `boards-widget-errors`); this design is not edited.

Screens: asset-library, image-picker, font-picker, color-picker, editor-image-preview, boards-images-link

The design uses the frame and tokens of spec 112 with the additions of specs
230 and 241, and adds tokens only where these screens need them (the meter,
the progress bar, a swatch's border). `boards-images-link` revises the
`boards` screen of spec 241's landed design
(`specs/241-web-login-and-boards/design/`); that directory is not edited, and
this design governs the entry's links. The three picker screens and
`editor-image-preview` add states to the `editor` screen of spec 230's landed
design (`specs/230-layout-editor/design/`), which spec 249's design amended;
neither directory is edited, and what they draw, a widget with no picker and
no image, stays as drawn.

- `asset-library`: the page of AC-1 with the budget and the list. States:
  `loading`; `empty`; `list` (three images, one a gif, one marked as on the
  board); `uploading` (one file in progress with its bar, one waiting);
  `checking`; `upload-failed` (two messages, one of them `library_full`);
  `delete-confirm`; `in-use`; `failed`; `not-found`.
- `image-picker`: the inspector with an image field. States: `none`;
  `chosen` (thumbnail, name, fit, what it takes); `chooser` (the dialog over
  the editor, with its list and upload); `chooser-empty`; `deleted`;
  `over-cap`; `over-budget`; `refused` (the backend's problem at the field);
  `list-failed`.
- `font-picker`: states `default` (the schema's default, four fonts),
  `chosen`, `limited` (an `enum` of two), `not-available`.
- `color-picker`: states `default`, `chosen` (a preset), `typed` (a custom
  colour), `invalid` (text that is no colour).
- `editor-image-preview`: the editor's panel with an image placement. States
  `loading` and `failed` (the notes of AC-15); the ready state is the image
  drawn, shown with a still of fixed pixels since the engine does not run in
  a story.
- `boards-images-link`: the boards list with the new link in each entry.
  States: `list` (two boards).

Flow: `boards-images-link` leads to `asset-library` and back; the editor's
form leads into `image-picker`'s chooser and back to the field; an apply
refused for the cap leads to `refused`. `flow.md` records these as a diagram,
the focus order and where focus goes when the chooser closes and when an
image is deleted, what the status region announces, the copy of every state
and message (AC-6's table among them), the names of the presets, and the
component mapping onto the slices of section 4. Each screen and state is a
story under `specs/379-web-assets-and-pickers/design/`, rendered at the three
viewports.

Interaction notes: the fit and the font are single choices that work with
arrow keys; a preset is one tap; the chooser is a full-height sheet on mobile
if the design finds a dialog too small there; a thumbnail is never the only
thing that tells two images apart; progress is not shown by colour alone.

## 8. Open decisions

None.
