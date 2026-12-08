# 142. The root README records that `char-matrix-dashboard` is frozen, and `pnpm test` holds the sentence in place

Status: written 2026-12-06 by the spec stage for issue #560, after the
maintainer confirmed the freeze of the predecessor (question #7448048811).
A spec derived from its parent design needs no maintainer approval of its
own (delivery-system design section 11). It builds on
[119-hardware-carrier-pcb](../119-hardware-carrier-pcb/spec.md) (AC-6 and
AC-7 there leave the freeze and its record to this spec), and marks one unit
of it, AC-6, whose sentence that the "Predecessor" section does not say the
predecessor is frozen AC-1 here amends. Spec 119 is built (issue #427 closed
2026-12-04), so the mark is the plain one.
Class: product. Domain: backend *(agent's call: the work is one sentence in
the root README and one vitest test under `tools/`, as in spec 119; no
profile is nearer)*.
Parent: docs/product-spec.md
Derives from: [product spec](../../docs/product-spec.md) section 14 ("The
predecessor repo `char-matrix-dashboard` is frozen with a pointer here");
[design tree](../../docs/design-tree.md) R4.Q12 (hardware moves here,
predecessor repo frozen); spec 119 AC-7 and section 4 (the pointer block,
and the maintainer's answer to question #7076041741 that they freeze the
predecessor by hand after the hardware merge and want to be asked then).

## 1. Goal

Product spec section 14 ends: "The predecessor repo `char-matrix-dashboard`
is frozen with a pointer here." The carrier design reached `main` with PR
#563 (spec 119), so the freeze became due. No agent can act on the
predecessor (the App's token reaches `adam26davidson/panelator` only), and
the maintainer had said they would do it themselves; this issue asked them
to, and they did:

> Done. Both steps are complete:
> 1. The repository had no README.md, so I created one containing only the
> spec 119 section 4 block, word for word:
> https://github.com/adam26davidson/char-matrix-dashboard/commit/961665db4e0c45ffebd399266e801a30c88996eb
> (on main).
> 2. adam26davidson/char-matrix-dashboard is archived (isArchived: true).
>
> (maintainer answer, question #7448048811)

What is left is panelator's own record of it. Today the root README's
"Predecessor" section says where panelator came from and that the carrier
design now lives in `hardware/`, and, as spec 119 AC-6 required, says
nothing about a freeze. After this spec it also says the predecessor is
frozen (archived, read-only, its README pointing here), and the test of
`tools/hardware-check/` fails if that sentence is removed or changed.

## 2. Out of scope

- **The predecessor itself.** No agent reads, writes, clones or opens an
  issue on `adam26davidson/char-matrix-dashboard`, and no credential is
  requested for it. The README commit and the archive are the maintainer's,
  done (section 1). Nothing in `pnpm test` or CI checks the predecessor's
  state over the network; the record rests on the maintainer's confirmation.
- **`hardware/` and `firmware/`.** No file under either changes. The files,
  the licences and the pin mapping are spec 119's, and its test assertions
  stay as they are.
- **The rest of the root README.** The layout, the "Licence" section and the
  two sentences already in "Predecessor" keep their text.
- **Product spec section 14 and design tree R4.Q12.** They already say the
  predecessor is frozen; this spec makes that true of the README and changes
  neither.

## 3. Acceptance criteria

- AC-1. Amended by [179-readme-names-private-predecessor](../179-readme-names-private-predecessor/spec.md) AC-1: the predecessor is named without a link, as a private repository. **The README says the predecessor is frozen.** Given the root
  `README.md` on `main`, when the implementing PR merges, then its
  "Predecessor" section ends with this paragraph, after the existing
  sentence "The carrier design that began there now lives in `hardware/`.",
  separated from it by one blank line:

  ```
  char-matrix-dashboard is frozen: the repository is archived and read-only,
  and its README points here. Issues and pull requests belong in panelator.
  ```

  The section's two earlier paragraphs keep their text, the link to the
  predecessor stays where it is, and no other section of the file changes.
- AC-2. Amended by [179-readme-names-private-predecessor](../179-readme-names-private-predecessor/spec.md) AC-2: the test asserts the README holds no URL to the predecessor instead of the link. **The test holds the sentence in place.** Given the vitest test
  `tools/hardware-check/test/hardware.test.ts`, when `pnpm test` runs, then
  a test in a `describe` block named `root README (spec 142)` reads
  `README.md`, takes its "Predecessor" section with the file's existing
  `section` helper, and asserts that it contains the paragraph of AC-1
  (both sides compared with every run of whitespace, line breaks included,
  replaced by one space, so that re-wrapping
  the paragraph does not fail the test but a changed word does) and the link
  `https://github.com/adam26davidson/char-matrix-dashboard`. The test fails
  when the "Predecessor" section is missing, when the paragraph is removed
  or reworded, or when the link is removed.
- AC-3. **Spec 119's test is unchanged.** Given the same file, when the
  implementing PR adds the test of AC-2, then the existing `describe` blocks
  `hardware/ (spec 119)` and `root README (spec 119)` keep every assertion
  they have; the PR only adds the new block, and, in
  `tools/hardware-check/package.json`, adds "and the root README's
  predecessor record (spec 142)" to the end of the `description` text
  before its closing full stop. No dependency is added.
- AC-4. **Nothing else changes.** Given the implementing PR, when its diff
  is listed with `git diff --stat origin/main...HEAD`, then it touches
  `README.md`, `tools/hardware-check/test/hardware.test.ts` and
  `tools/hardware-check/package.json` only: no file under `hardware/`,
  `firmware/`, `docs/` or `specs/`, no vitest configuration and no
  `pnpm-lock.yaml` change (the package's dependencies do not change).
- AC-5. **No agent acts on the predecessor.** Given any stage of this
  issue's implementing chain, when it runs, then it makes no request to
  `adam26davidson/char-matrix-dashboard` (no `gh` or `git` command naming
  it), asks no further question about the freeze, and requests no
  credential. The confirmation recorded in section 1 is the evidence the
  freeze happened (spec 119 AC-7: "completion still requires confirmation
  of the later freeze").

## 4. Interfaces and files

- `README.md`: the paragraph of AC-1 appended to the "Predecessor" section.
- `tools/hardware-check/test/hardware.test.ts`: the `describe` block of
  AC-2, after the existing `root README (spec 119)` block.
- `tools/hardware-check/package.json`: the `description` of AC-3.

No sensitive path is touched (`agents/sensitive-paths.txt` lists neither
`README.md` nor anything under `tools/hardware-check/`), and the root test
configuration already runs the package's test, so none of the test wiring
changes.

## 5. Verification

- `pnpm test` from the repository root passes, with the test of AC-2 in it.
- The test fails when it should, by the implement stage: with the paragraph
  of AC-1 removed from `README.md` (locally, not committed), `pnpm vitest run
  tools/hardware-check` fails on the `root README (spec 142)` test, and
  passes again with the paragraph restored.
- `git diff --stat origin/main...HEAD` lists only the paths of AC-4.
- No comment of the implementing chain on issue #560 asks about the freeze,
  and no command in its runs names the predecessor (AC-5).

## 6. Open decisions

None.
