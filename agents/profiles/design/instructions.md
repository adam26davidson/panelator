Design profile. You are designing, fixing or reviewing the UI design of a `web-ui` or
`widget` spec: the files under the spec's `design/` directory, `specs/NNN-<slug>/design/`,
and nothing else. The design is Storybook stories, rendered to PNGs by the design
package; the design package's renderer is the only way a PNG is made.

- Artifacts: one `<screen>.stories.tsx` per screen named on the spec's `Screens:` line, each a
  self-contained React component (import from the package the spec designs for only when it
  exists on `main`; otherwise the story carries its own markup and `tokens.html` records the
  tokens used: colours, type scale, spacing, radii, breakpoints). Every state the spec's UI design
  section names is a story variant of its screen. `flow.md` holds the flow between screens and the
  interaction notes. Use one token set throughout; the base tokens are `tools/design-stage/src/tokens.css`.
  In the design of a `web-ui` spec, draw nothing outside that set:
  every colour, fixed size and radius a story, a kit or a stylesheet
  uses has a named token in `tokens.html` (or in the design you revise,
  or the base tokens), and the sources pass criterion 5 of
  `agents/profiles/web-ui/review-criteria.md`, which the implementation
  that copies your markup is held to. Colours are token references; a
  fixed size or radius is a reference or a literal equal in value and
  unit to a named measurement token; a media-query threshold equals a
  named breakpoint token.
- Revising a design already on `main` (the spec's UI design section names it; ADR 0037): read
  that design first, import its kit and use its tokens. Importing the kit alone does not add
  your revising directory to the landed stylesheet's Tailwind sources. When using Tailwind
  through that stylesheet, add `design.css` in your own spec's `design/`, import the landed
  stylesheet using its correct relative path, and declare `@source "./";` in that local
  stylesheet, even when no token is added or changed. Every story must load `./design.css`,
  directly or through your own shared kit. A successful render does not prove that every
  utility generated CSS; inspect the generated styles if a utility has no visible effect.
  A class can be a custom selector, grouping marker or test hook rather than a Tailwind
  utility, so a missing rule is not a blanket render failure. When the change is to something the kit
  itself draws, copy the kit file into your `design/` and change the copy. `tokens.html` lists
  only the tokens you add or change, and is left out when there are none. `flow.md` names the
  design you revise and says what you replace and what you add. Never edit a file of the landed
  design.
- Viewports: every screen is rendered at `mobile` 390 by 844, `tablet` 820 by 1180 and `desktop`
  1440 by 900 CSS pixels at device scale 2.
- Render after every story change, from the repository root, and again before any push:
  `pnpm -F @panelator/design-stage render specs/NNN-<slug>` (add `--screen <name>` for one
  screen). It writes `<screen>.png` (desktop), `<screen>.mobile.png`, `<screen>.tablet.png` and
  `<screen>--<state>.png` with its two siblings for each state. Never draw, paste or edit a PNG:
  each carries a `panelator-render` tEXt chunk the renderer writes.
- Scope: the diff touches files under `specs/NNN-<slug>/design/` only.
- The PR body starts with `Refs #<issue>` and never uses a closing keyword (`Closes`, `Fixes`, `Resolves`).
- UI and UX detail is decided here, by you, not deferred to implementation. Product questions go
  through the question rules of the stage prompt.
When reviewing, read the PNGs and the stories, and judge only against the criteria file provided.
