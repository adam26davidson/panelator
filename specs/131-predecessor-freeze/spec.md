# 131. The root README records that `char-matrix-dashboard` is frozen

Status: written 2026-12-06 by the spec stage for issue #560, after the
maintainer's answer to question #7448048811 (the freeze of the predecessor
is done). A spec derived from its parent design needs no maintainer approval
of its own (delivery-system design section 11). Marks
[119-hardware-carrier-pcb](../119-hardware-carrier-pcb/spec.md) AC-6
(amended: the root README's "Predecessor" section now also records the
freeze, as that spec's AC-7 foresaw).
Class: product. Domain: backend *(agent's call: the work is one sentence in
the root README and one vitest case under `tools/`, as for spec 119; no
profile is nearer)*.
Parent: docs/product-spec.md
Derives from: [product spec](../../docs/product-spec.md) section 14 ("The
predecessor repo `char-matrix-dashboard` is frozen with a pointer here");
[design tree](../../docs/design-tree.md) R4.Q12 (hardware moves here,
predecessor repo frozen); [spec 119](../119-hardware-carrier-pcb/spec.md)
AC-7 and section 4 (who freezes the predecessor, when, and with which
pointer text).

## 1. Goal

Product spec section 14 ends: the predecessor repository
`char-matrix-dashboard` is frozen with a pointer here. Spec 119 moved the
carrier design into `hardware/` and left the freeze to this child, because
the maintainer does it by hand once the hardware is on `main` and wanted to
be asked then (spec 119 AC-7, maintainer answer, question #7076041741).

The hardware is on `main` (PR #563; `hardware/LICENSE`, `hardware/README.md`
and `hardware/carrier/` are there), the spec stage asked, and the
maintainer has done both steps (AC-1). What is left is panelator's own
record: the root README's "Predecessor" section says the predecessor is
frozen, and `pnpm test` holds that sentence in place.

## 2. Out of scope

- **The predecessor repository itself.** No agent reads, writes or checks
  `adam26davidson/char-matrix-dashboard`, and no credential is requested
  for it; the maintainer's confirmation (AC-1) is the record that the freeze
  happened. Undoing or changing the freeze is the maintainer's.
- **`hardware/`, `firmware/` and the licences.** Everything about the moved
  files, the licences and the pin mapping is spec 119's; no file under
  `hardware/` or `firmware/` changes.
- **The product spec's text.** Section 14 already states the freeze as the
  intended state; it is not reworded.
- **Any other part of the root README.** Its status line, layout, documents
  and licence sections are not touched.

## 3. Acceptance criteria

- AC-1. **The freeze is done, by the maintainer** (maintainer answer,
  question #7448048811: "Done. Both steps are complete: 1. The repository
  had no README.md, so I created one containing only the spec 119 section 4
  block, word for word:
  https://github.com/adam26davidson/char-matrix-dashboard/commit/961665db4e0c45ffebd399266e801a30c88996eb
  (on main). 2. adam26davidson/char-matrix-dashboard is archived
  (isArchived: true)."). The predecessor's `README.md` is the pointer block
  of [spec 119](../119-hardware-carrier-pcb/spec.md) section 4 and nothing
  else, so the block is at its top; the repository is archived, so it is
  read-only. The question was asked with `hardware/` on `main` holding the
  carrier design (PR #563 merged), as the option the maintainer chose on
  question #7076041741 requires. Given any stage of this issue's chain, then
  it takes this answer as the confirmation of the freeze and does not ask
  for it again, read the predecessor to check it, or request a credential
  for it.
- AC-2. **The root README records the freeze.** Given the implementing PR
  is merged, when `README.md` is read, then its "Predecessor" section keeps
  its two paragraphs as they are and ends with this paragraph, on its own
  after a blank line:

  ```
  char-matrix-dashboard is frozen: it is archived and read-only, and its
  README points here.
  ```

  (Line breaks inside the paragraph are free; the words are these.)
  Nothing else in `README.md` changes.
- AC-3. **`pnpm test` holds the sentence in place.** Given the test of
  `tools/hardware-check/` (spec 119 AC-9), when `pnpm test` runs, then a new
  case in `tools/hardware-check/test/hardware.test.ts`, in its own
  `describe` block named for spec 131, reads `README.md`, takes its
  "Predecessor" section with the file's existing `section` helper, joins
  its lines with single spaces (so that the README's line breaks do not
  matter), and asserts that the result contains
  `char-matrix-dashboard is frozen: it is archived and read-only, and its README points here.`
  and still links
  `https://github.com/adam26davidson/char-matrix-dashboard`. The case fails
  when the section, the sentence or the link is gone. The existing cases
  are unchanged, and the test reads no network resource.
- AC-4. **Nothing else changes.** The implementing PR touches `README.md`
  and `tools/hardware-check/test/hardware.test.ts`, and nothing else; in
  particular no file under `hardware/` or `firmware/`, no vitest
  configuration and no `package.json`.

## 4. Interfaces and files

- `README.md`: the "Predecessor" section gains the paragraph of AC-2.
- `tools/hardware-check/test/hardware.test.ts`: one new `describe` block
  with the case of AC-3.

No sensitive path is touched by the implementing PR: the root vitest
configuration already picks up `tools/**/*.test.ts`, and neither file is on
`agents/sensitive-paths.txt`. This spec's own PR edits the `## Children`
section of `docs/product-spec.md` (replacing the planned bullet
`predecessor-freeze` with this spec's path) and adds the mark on spec 119
AC-6, and nothing else outside this directory.

## 5. Verification

- `pnpm test` from the repository root passes, with the case of AC-3 in it.
- The case fails when the sentence is removed: the implement stage deletes
  the paragraph of AC-2 locally, runs
  `pnpm vitest run tools/hardware-check`, sees the new case fail, and
  restores the paragraph.
- `git diff --stat origin/main...HEAD` lists only the two paths of AC-4.
- No comment of the implementing chain asks the maintainer about the freeze
  again (AC-1).

## 6. Open decisions

None.
