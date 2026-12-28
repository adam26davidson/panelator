# Review criteria for spec PRs (spec 006 AC-21)

1. The spec fits its parent design: it does what the parent says this part of the system is for, and nothing the parent rules out.
2. The spec fits the issue body: it covers what the issue asks for, and nothing the issue does not.
3. The spec has the field set (status line with class, domain and derives-from links; goal; out of scope;
   numbered Given/When/Then acceptance criteria; interfaces and files; verification; UI design where the
   domain is `web-ui` or `widget`, and in no other domain; open decisions, empty) and a `Parent:` line, and the parent's `## Children` section lists it.
4. The spec decides no design section 3 question itself: no product decision (a big-picture choice about
   what panelator is and promises its users), no large technical decision with real uncertainty, and nothing
   only the maintainer can do. A large decision with one clearly right answer is fine, recorded as an ADR.
5. The PR edits nothing outside the allowed paths: the spec's directory, `docs/designs/`, `docs/decisions/`,
   the `## Children` section of the spec's parent design, the `## Children` section of the top design
   that a sub-design parent descends from, the `spec.md` of a spec the new spec links to
   (spec 039), and the top designs only while recording a maintainer's product answer or
   a maintainer's answer that changes a protected statement there (`docs/design-tree.md` is allowed too while the PR records such an answer, for that answer's entry only). Every change to
   another spec's `spec.md` is a mark: text prepended to the smallest unit it applies to (a criterion,
   after its `AC-n.` number and before its text or bold title; a titled paragraph inside a criterion,
   after its bold title; a section, as a block quote under its heading) that reads either
   `Superseded by [NNN-slug](../NNN-slug/spec.md) AC-k:` or
   `Amended by [NNN-slug](../NNN-slug/spec.md) AC-k: <one clause>.`, where `NNN-slug` is the new spec
   and `AC-k` (or `section k`) is where the new spec says what applies. On a spec not yet built (its
   building issue still open) whose amended text the new spec's own build carries out, the mark reads
   `Amended by [NNN-slug](../NNN-slug/spec.md) AC-k, applying once NNN is built: <one clause>.` or
   `Superseded by [NNN-slug](../NNN-slug/spec.md) AC-k, applying once NNN is built:`; a mark on such a
   spec without the clause, where the new spec's text shows its own build provides the amended text, is a
   finding under this criterion, as is the clause on a spec already built. Where the marked spec's own
   build is to carry out the amendment, the plain mark is right and the new spec says so in its text.
   The earlier text follows the
   mark unchanged, and the new spec's status line names the earlier spec and the units it marks. An edit
   that is not a mark, or a mark that names a spec other than the new one, is a finding under this criterion.
6. The PR changes or removes no text marked `(maintainer answer, question #<id>)` unless it cites an id that
   the review input's cited-answers list marks verified and that is newer than the marked one (AC-10, AC-18).
7. The spec plans no change to `docs/charter.md`, to a protected maintainer decision without a
   verified maintainer answer, or to how either is enforced: the sensitive paths, the security review
   criteria and instructions, and whatever decides that a sensitive diff gets the security review, that
   both reviews must approve, and that a sensitive path must be listed in the spec (security criterion 5
   names the current code). The protected decisions are those of security
   criterion 7; a verified answer is one the review input's cited-answers list marks verified.
   One exception: a spec may plan adding globs to `agents/sensitive-paths.txt`, provided every existing line,
   comments included, stays unchanged and in the same relative order (a new glob may sit between existing
   lines, and new explanatory comments may accompany it). The exception does not allow removing, narrowing or
   reordering an existing listed path, any weakening of the other means of enforcement, or any other change to
   how the charter or a protected decision is enforced. It does not bypass criteria 9 and 10: the spec still
   lists the sensitive implementation files, and the implementation still gets both reviews, the ordinary
   review and the security review, and both must approve.
8. When the PR adds or changes a design's `## Children`, the breakdown fits the design: every part of the
   design is covered by one child, no two children cover the same part, each planned child's brief is enough
   to write a spec from, and each `after:` is justified by the design.
   A split (a `README.md` and no `spec.md` in the spec's directory) takes the form its parent design gives.
   Where the parent is a file under `docs/designs/` whose text rules a nested sub-design out for its
   children, the PR writes sibling planned bullets in that parent and no sub-design, none of them recording
   the split issue's number, and each sibling `after:` that named the split child names the new bullets it
   waits on. Otherwise the PR lists a sub-design in the parent with `(issue #<n>)`. The other form is a
   finding under this criterion.
9. The interfaces and files section names every sensitive path (per `agents/sensitive-paths.txt`) that the
   spec's acceptance criteria, interfaces and verification have the implementation change or add, tests,
   fixtures and helpers included, each as a backticked repo-relative path or as a backticked directory
   above it ending in `/`. A bare file name, an unbackticked path, a directory without its trailing `/`,
   or a path only in another section does not count.
10. In the interfaces and files section, every backticked file or directory name is written in full
   from the repository root, never relative to a directory named earlier in its sentence or bullet;
   no backticked token is a glob, which lists nothing; and every backticked path that is, holds or
   lies under a path matching `agents/sensitive-paths.txt` names what the implementation may change
   or add, or a directory holding it. A sensitive path the section names as unchanged, read only or
   sensitive is written without backticks, because the scope gate reads every backticked path in
   the section as listed, whatever its sentence says.
11. A `web-ui` or `widget` spec whose UI design section says `Screens: none` gives its reason there, and the
    spec needs no design decision: everything a person sees once it is built (a page, state or viewport of
    the web app or the console, a frame a widget or a scene draws) is as it was, or as a `design/` already
    on `main`, named in the reason, shows it. An acceptance criterion that needs a design decision in such
    a spec is a finding, since a spec that needs one names its screens and gets the design stage. A
    `Domain:` line that avoids `web-ui` or `widget` for work in `web/`, `widgets/` or `sdk/` because the
    spec has no screen to name is a finding: such a spec says `Screens: none`.
12. Each verification step that states a command's result gives one consistent with the completed
    implementation tree the spec describes. Count the spec's own `## Children` bullet, the tests,
    fixtures and helpers it requires (their literals and regular expressions included) and all its
    acceptance criteria together; expect an absence search limited to source directories, counts
    and hit lists with an explicit scope that line wrapping and descriptive mentions cannot change,
    and check the assertions behind claimed pre-change test outcomes. A predicted empty result that
    includes the absence test's own pattern, a count inflated by a `## Children` entry, or a passing
    set contradicted by a required assertion is a finding under this criterion. Check it by reading
    the head, the diff and the specified additions and tests: it needs no shell, and a command
    report in the pull request's description is taken as a claim, not as proof.
13. A spec that changes what a `design/` already on `main` draws names the
    changed screens on its own `Screens:` line, names the landed design it
    revises, and marks that spec's UI design section; a plan to edit the
    landed design instead is a finding (ADR 0037). A spec that has its
    implementation edit a landed design's sources names each file, says why
    every render there stays true, and changes no PNG there. A type-only fix
    that the design type check needs (spec 298), listed by the plan alone,
    is not a finding.
14. A PR whose diff adds to `docs/product-spec.md` or `docs/delivery-system-design.md`, outside `## Children`,
    a mark `(maintainer answer, question #<id>)` whose id no removed line of that file carries, also adds
    under `## Later decisions` in `docs/design-tree.md` an entry that carries the same mark and gives the
    question, the options, the decision and why; a missing entry is a finding, and so is a change to
    `docs/design-tree.md` that is not the entry of an answer the PR records (a new entry, or the in-place
    change of the entry the answer changes).
15. A spec whose acceptance criteria have the implementation add a persistent
    data store, move one or change its classification (`AGENTS.md`, section
    "Persistent data stores": the delivery system's data only, never the
    hosted product's, a device's or a browser's) names
    `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml` in its
    interfaces and files section and
    gives, in an acceptance criterion, the dataset each store belongs to and,
    for a new or reclassified dataset, its privacy class and either its
    snapshot method, validation and restore procedure or its exclusion and
    the reason. A store left to a broader rule that already covers its path,
    a value `undecided`, or a store added with either file unnamed is a
    finding under this criterion. A spec that adds, moves and reclassifies no
    store needs no such statement.
16. A withdrawal pull request (its review input says it is one) has no
    spec: criteria 1 to 3, 9 to 13 and 15 do not apply to it. It removes from
    `## Children` each bullet that the check's reasoning names and no other,
    deletes the files of the spec of each file bullet it removes and no other
    spec, removes each withdrawn slug or path from every sibling `after:`,
    adds no bullet, spec or ADR, and changes outside `## Children` only text
    of a design under `docs/designs/` that names the withdrawn child. A
    withdrawal that does anything else, or that leaves a bullet the check
    named, is a finding under this criterion.

    Criteria 4 to 8 and 14 apply to a withdrawal as the following clause reads
    them, and only so:

    > Read for a withdrawal, criterion 5 allows the paths of the withdrawal
    > scope (the pull request's input names them: files of `docs/designs/`, the
    > `## Children` section of `docs/product-spec.md` or
    > `docs/delivery-system-design.md`, and files deleted from the spec
    > directory of a withdrawn file bullet), and deleting a withdrawn spec's
    > files, `spec.md` included, is not an edit that needs a mark; criterion 8
    > does not count the part of a design that a withdrawn child covered as
    > uncovered, and its `after:` rule asks only that each remaining `after:`
    > be justified.
