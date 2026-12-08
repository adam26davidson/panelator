# 179. The root README names the private predecessor `char-matrix-dashboard` without linking to it

Status: written 2026-12-07 by the spec stage for issue #724 (a possible
design flaw, settled by this stage's own investigation and recorded in
[ADR 0024](../../docs/decisions/0024-readme-names-private-predecessor-without-link.md)).
A spec derived from its parent design needs no maintainer approval of its
own (delivery-system design section 11). It amends two units of
[142-predecessor-freeze](../142-predecessor-freeze/spec.md): AC-1 (the link
to the predecessor stays where it is) and AC-2 (the test requires the link).
Both carry a mark (section 3, AC-1 and AC-2). Spec 142 is built (issue #560
closed), so the marks are the plain ones.
Class: bug. Domain: backend *(agent's call: as in specs 119 and 142, the
work is the root README and one vitest test under `tools/`; no profile is
nearer)*.
Parent: docs/product-spec.md
Derives from: [ADR 0024](../../docs/decisions/0024-readme-names-private-predecessor-without-link.md);
[product spec](../../docs/product-spec.md) section 14 ("The predecessor
repo `char-matrix-dashboard` is frozen with a pointer here");
[119-hardware-carrier-pcb](../119-hardware-carrier-pcb/spec.md) section 1
(the predecessor is private);
[142-predecessor-freeze](../142-predecessor-freeze/spec.md) AC-1 and AC-2
(the README's freeze paragraph and the test that holds it).

## 1. Goal

The root README's "Predecessor" section links to
`https://github.com/adam26davidson/char-matrix-dashboard`, and that
repository is private. Spec 119 section 1 records it as private. On
2026-12-07 this spec stage sent unauthenticated requests to the repository's
page and API URL, and both answered `404`. The same request to panelator's
own page answered `200`. So every public reader of panelator's README who
follows the link gets a 404, and the paragraph saying the predecessor is
"archived and read-only" points them to a page they cannot open.

After this spec the README names the predecessor and its repository path as
plain text and says the repository is private. The freeze paragraph of spec
142 stays word for word. The test of `tools/hardware-check/` fails if a URL
to the predecessor comes back into the README. ADR 0024 records why this
was chosen over asking the maintainer to make the predecessor public or
leaving the link.

## 2. Out of scope

- **The predecessor's visibility.** Whether `char-matrix-dashboard` is
  public is the maintainer's choice, and it is not asked here (ADR 0024,
  decision 3). No agent reads, writes, clones or opens an issue on it, and
  no credential is requested for it. The visibility check that informs this
  spec was made once, by its spec stage. No stage of the implementing chain
  repeats it, and no test or CI job makes a network request to the
  predecessor.
- **`hardware/README.md`.** It names the predecessor without a link already
  and does not change.
- **The rest of the root README.** Every section other than "Predecessor"
  keeps its text. Inside "Predecessor", only the first paragraph changes.
  The sentence about `hardware/` and the freeze paragraph keep their words.
- **Specs, designs and research documents** that name the predecessor or
  quote the maintainer's commit URL in their records (for example spec 142
  section 1). They are records, not reader-facing links, and do not change.

## 3. Acceptance criteria

- AC-1. **The README names the predecessor without a link.** Given the root
  `README.md` on `main`, when the implementing PR merges, then the first
  paragraph of its "Predecessor" section, which today reads

  ```
  Panelator grows out of
  [char-matrix-dashboard](https://github.com/adam26davidson/char-matrix-dashboard),
  a desktop dashboard that streamed 1-bit frames to the same panel over UDP.
  ```

  reads instead (wrapped at about 76 columns):

  ```
  Panelator grows out of char-matrix-dashboard, a desktop dashboard that
  streamed 1-bit frames to the same panel over UDP. Its repository,
  `adam26davidson/char-matrix-dashboard`, is private.
  ```

  The paragraph "The carrier design that began there now lives in
  `hardware/`." and the freeze paragraph of spec 142 AC-1 follow it
  unchanged, each separated by one blank line. No other part of the file
  changes, and the file contains no URL to the predecessor anywhere.
- AC-2. **The test holds the README without the link.** Given the
  `root README (spec 142)` block in
  `tools/hardware-check/test/hardware.test.ts`, when the implementing PR
  changes it, then the block keeps its name and its test of the freeze
  paragraph, and changes only this:
  - the assertion that the "Predecessor" section contains
    `https://github.com/adam26davidson/char-matrix-dashboard` is replaced
    by an assertion that the whole of `README.md` does not contain
    `github.com/adam26davidson/char-matrix-dashboard`;
  - the same test asserts that the "Predecessor" section contains the
    paragraph of AC-1, compared with the block's existing `flat` helper as
    the freeze paragraph is.

  A comment on the negative assertion cites spec 179 and ADR 0024. With
  these changes, the test fails when the README links to the predecessor
  again, by any URL form containing that path, and when the paragraph of
  AC-1 is removed or reworded. The test's title may change to say both
  facts. The `hardware/ (spec 119)` and `root README (spec 119)` blocks
  keep every assertion they have.
- AC-3. **Nothing else changes.** Given the implementing PR, when its diff
  is listed with `git diff --stat origin/main...HEAD`, then it touches
  `README.md` and `tools/hardware-check/test/hardware.test.ts` only. It
  changes no file under `hardware/`, `firmware/`, `docs/` or `specs/`, no
  `package.json`, no vitest configuration and no `pnpm-lock.yaml`.
- AC-4. **No agent acts on the predecessor.** Given any stage of this
  issue's implementing chain, when it runs, then it makes no request to
  `adam26davidson/char-matrix-dashboard`. That means no `gh`, `git`, `curl`
  or other network command naming it. The stage asks no question about the
  predecessor's visibility and requests no credential. Section 1 and
  ADR 0024 are the evidence the repository is private.

## 4. Interfaces and files

- `README.md`: the first paragraph of the "Predecessor" section (AC-1).
- `tools/hardware-check/test/hardware.test.ts`: the `root README (spec
  142)` block (AC-2).

No sensitive path is touched. `agents/sensitive-paths.txt` lists neither
`README.md` nor anything under `tools/hardware-check/`, and the root test
configuration already runs the package's test.

The marks this spec's PR writes on spec 142:

- AC-1: `Amended by [179-readme-names-private-predecessor](../179-readme-names-private-predecessor/spec.md) AC-1: the predecessor is named without a link, as a private repository.`
- AC-2: `Amended by [179-readme-names-private-predecessor](../179-readme-names-private-predecessor/spec.md) AC-2: the test asserts the README holds no URL to the predecessor instead of the link.`

## 5. Verification

- `pnpm test` from the repository root passes with the changed test.
- The implement stage checks that the test fails when it should, with each
  change made locally and not committed:
  - With the old linked paragraph restored in `README.md`, `pnpm vitest run
    tools/hardware-check` fails on the `root README (spec 142)` test.
  - With the paragraph of AC-1 removed, the same test fails.
  - With the file as AC-1 gives it, the test passes.
- `grep -n "github.com/adam26davidson/char-matrix-dashboard" README.md`
  prints nothing.
- `git diff --stat origin/main...HEAD` lists only the paths of AC-3.

## 6. Open decisions

None.
