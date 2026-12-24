# Review criteria for design PRs (spec 029 AC-3)

1. Every named screen and every state the spec's UI design section names is present, as a story and as a
   render at all three viewports: `mobile` 390x844, `tablet` 820x1180, `desktop` 1440x900.
2. The layout holds at each viewport: no clipped or overlapping content, tap targets at least 44 CSS pixels
   on mobile, text at least 14 CSS pixels.
3. Text contrast meets WCAG AA.
4. The design follows the spec's UI design section and the parent design's decisions (for the console,
   design section 9's direction A), and nothing the spec rules out.
5. One set of tokens is used throughout. In the design of a `web-ui` spec, nothing is drawn outside it.
   The set is what `tokens.html` declares and names, with that of the design it revises when it
   revises one (or the base `tools/design-stage/src/tokens.css` when neither added any). Every
   colour, fixed size, radius and media-query condition in the stories, the kits and the
   stylesheets they load under `design/` passes the test the implementation is later held to,
   criterion 5 of `agents/profiles/web-ui/review-criteria.md`: read that criterion and apply its
   rules for colours, fixed sizes and radii, structural values, SVG geometry and media-query
   conditions to the design's sources. The declaration of a token under its recorded name and
   value is not a use, and `tokens.html`'s own page styling is not judged. A file of a landed
   design that the stories import is not judged here; a copy of one in this `design/` is. A value
   the implementation could not copy without failing that criterion is a defect: the finding
   names the file, the line and the value.
6. `flow.md` covers every transition between screens that the spec names.
7. The design decides UI and UX detail itself rather than deferring it to implementation.
8. Reject any PNG without the `panelator-render` tEXt chunk (the renderer writes it; check it with
   `readPngText` from `tools/design-stage/src/png-text.ts`, for example
   `node -e 'import("./tools/design-stage/src/png-text.ts").then(m=>console.log(m.readPngText(require("fs").readFileSync(process.argv[1]))))' <png>`).
9. The PR edits nothing outside `specs/NNN-<slug>/design/`.
