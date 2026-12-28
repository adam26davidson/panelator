# specs/

One directory per feature: `specs/NNN-<slug>/spec.md`, numbered
sequentially (the scheduler reserves the number when the spec stage runs, spec 065), with design artifacts beside it in `design/` when the domain
is `web-ui` or `widget` and the spec names screens. The required sections are defined in
[001-scheduler-core/spec.md](001-scheduler-core/spec.md) section 10:
status line with class, domain, `Parent:` and derives-from links; goal; out of scope;
numbered Given/When/Then acceptance criteria; interfaces and files;
verification; UI design where the domain is `web-ui` or `widget`, and in no other domain; open decisions, which
must be empty before the spec is eligible for the pipeline. A spec must
reference the design-tree or ADR entries it derives from.

The scheduler's gates enforce a few conventions on top of these sections.
The Open decisions section body must be empty or `None.` for the spec to be
eligible. A changed file that matches `agents/sensitive-paths.txt` is admitted only when
the interfaces and files section of the spec names it, or a directory above it ending in `/`,
as a backticked repo-relative path; a bare file name does not count. Every backticked path in that section counts as listed, whatever its sentence says, and is read from the repository root, so a sensitive path the spec does not change is written there without backticks, every path is written in full from the repository root, and a glob lists nothing. A `web-ui` or `widget` spec's UI design section must carry a line
`Screens: <name>, <name>` naming each screen, and `design/` beside the spec
must hold a story (`*.stories.tsx`, `*.stories.jsx` or `*.stories.mdx`) or a
token prototype (`tokens*.html` or `*-prototype.html`) plus, for each named
screen, `<screen>.png` (desktop), `<screen>.mobile.png` and `<screen>.tablet.png`,
produced by the design stage's renderer (`pnpm -F @panelator/design-stage render <spec dir>`).
A missing design starts the design stage rather than parking the issue.
A `web-ui` or `widget` spec that needs no design decision (everything a person
sees once it is built is as it was, or as a `design/` already on `main` shows
it) writes `Screens: none` on that line and the reason below it, naming that
`design/` where one applies; such a spec needs no `design/` and gets no design
stage. The `Domain:` line says where the work lies, never another domain because
the spec has no screen to name. A design already on `main` is not edited to
change what it draws: that change is a new spec, which names the changed
screens on its own `Screens:` line, gets its own `design/` from the design
stage, and marks the landed spec's UI design section (ADR 0037). An
implementation may edit a landed design's sources only when no render changes
and the spec names each file; a type-only fix that the design type check needs
(spec 298) may instead be listed by the plan alone. The issue that carries a
spec links it
with a body line `Spec: specs/NNN-slug/spec.md`. A spec split into several
keeps its directory with a `README.md` pointer and no `spec.md`, so its number
is not reused; the split is a sub-design or, where the parent design rules a
nested sub-design out for its children, sibling planned bullets in that parent
(spec 388).

A spec derived from its parent design needs no maintainer approval of its
own (delivery-system design section 11, spec 006). Every spec carries a
`Parent:` line naming its parent design or top design, and that parent lists
the spec under its `## Children` heading; the spec-present gate and the
design-tree check in `pnpm test` enforce both.

Design hierarchy (delivery-system design section 10): every artifact has
exactly one parent, tracing up to `docs/charter.md`. A design is one document
type at any depth, lives in `docs/designs/<slug>.md` (the two top designs stay
where they are), and states its parent and lists its children. A design needs
at least two children; one child makes it a spec. Small work (bug, debt,
dependency and tooling specs) may name a top design as its parent directly.
A spec that would contradict its parent is a change to the parent first.

A design's `## Children` section holds two kinds of bullet (spec 031). A file
child is `` - `specs/NNN-<slug>/spec.md` `` or `` - `docs/designs/<slug>.md` ``,
optionally followed by free text such as `(issue #<n>)`. A planned child, whose
spec does not exist yet, is `- planned: <slug>` (the slug matches
`[a-z0-9][a-z0-9-]*`) followed by indented key lines: `title:` and `brief:`
(required; the brief is a paragraph), and optionally `after:` (sibling slugs or
file children's paths), `class:` (a class label) and `issue:` (`#<n>`, an issue
that already carries the child). Planned children count toward the two-children
rule and the design-tree check validates them. When the design merges, the
scheduler files one App-authored `validated` issue per planned child with no
issue; the spec PR written for that issue replaces the planned bullet with the
file bullet, keeping `(issue #<n>)`. The same PR rewrites the siblings' `after:`
references from the slug to the spec's path, and the design-tree check (spec
212) requires `issue #<n>` on a spec bullet named by an `after:`, since that
number is how the scheduler judges the waited-on child done.

A spec that supersedes or amends a criterion, paragraph or section of a landed
spec marks that text in its own spec PR (spec 039, ADR 0009):
`Superseded by [NNN-slug](../NNN-slug/spec.md) AC-k:` when the text no longer
applies, or `Amended by [NNN-slug](../NNN-slug/spec.md) AC-k: <one clause>.`
when it applies as changed, prepended to the earlier text, which stays as the
record. When the marked spec is not yet built (its issue is still open) and the
amendment is something the new spec's own build provides, the mark adds
`, applying once NNN is built` after `AC-k`, where `NNN` is the new spec's
number: the marked spec's build builds the text after such a mark as written and
leaves the mark's clause to spec NNN. A plain mark on a spec not yet built means
its own build carries out the amendment. The spec-scope gate allows another spec's `spec.md` only when the new
spec links to it, and the spec review checks that every change there is such a
mark.

A correction-track implementation PR edits the text of the landed spec it
corrects in place, without a mark: a correction supersedes nothing, and the PR
and git history keep the earlier text. Every other change to what a landed spec
asks is a new spec that marks the earlier text as above (ADR 0009, ADR 0025).
