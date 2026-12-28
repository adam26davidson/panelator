# 489. The plan and review stages, which have no shell, send the read of another repository to the spec stage

Status: written 2026-12-26 from the delivery-system design for issue #1462;
specs derived from that design need no maintainer approval (design section 11).
It marks these units:
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-14;
[261-own-repository-read-is-not-first-contact](../261-own-repository-read-is-not-first-contact/spec.md)
AC-1 and AC-3;
[329-design-stage-is-told-the-app-token-reach](../329-design-stage-is-told-the-app-token-reach/spec.md)
AC-2; and
[353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md)
AC-1. All four are built (issues #257, #523, #721 and #848 closed), so the
marks are plain and this spec's build carries out the amended text.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 item 3 (credentials and access are what agents cannot do), section 4
(a blocker that is not the maintainer's is resolved by agents) and section 10
("Small work skips layers");
[300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md)
AC-1 (the plan, review and question-check runs have `Read`, `Glob`, `Grep`,
`Write` and `Edit` only) and section 2 (which leaves this instruction out by
name and records it as a finding);
[261-own-repository-read-is-not-first-contact](../261-own-repository-read-is-not-first-contact/spec.md)
AC-1 (the paragraph **Reach of the App's token.**);
[353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md)
AC-1 and AC-2 (a review's `spec_change` reaches the spec agent and keeps the
pull request);
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(the installation token reaches the configured repository only).

## 1. Goal

The six asking stages carry one paragraph, **Reach of the App's token.**
(spec 261 AC-1, spec 329 AC-1). It tells a stage that needs files from another
repository of the maintainer to ask for them with a capability question, and,
once the maintainer has pushed them to the branch `ref/<repository>` of
`adam26davidson/panelator`, to read them with `git fetch origin
ref/<repository>` and `git show FETCH_HEAD:<path>`, or with `gh api` or `git`
once the repository is public.

Two of the six cannot do that. The plan and review stages have no shell: the
Claude adapter gives them `Read,Glob,Grep,Write,Edit`
(`tools/scheduler/src/adapters/claude.ts`, `READ_ONLY_TOOL_SET`, spec 300 AC-1)
and the pi adapter `read`, `grep` and `find`
(`tools/scheduler/src/adapters/pi.ts`, `READ_ONLY_TOOLS`). If one of them asks,
the maintainer does the work, the run is resumed, and it still cannot open a
single one of the files. The question costs the maintainer an action and the
chain a pause, and gives the stage nothing.

After this spec the two prompts say so. Each tells its stage that it can read
no other repository and no other branch, that it raises no capability question
to read one, and how the need reaches a stage that has a shell:

- the plan returns `spec_gap` when the tasks cannot be planned without the
  files, and plans on when only the implementation needs them;
- the review names in `declined_to_judge` what it could not check against the
  files, and, when an acceptance criterion of an implementation pull request
  cannot be judged without them, escalates with `spec_change` (spec 353).

Both routes end at the spec stage, which has a shell, carries the unchanged
paragraph of spec 261, asks the maintainer where it has to, and writes into the
spec what the work needs. The four stages with a shell (spec, design, implement
and fix) keep their paragraph word for word.

*(agent's call)* **Why the two prompts change and the scheduler hands over no
copy.** The issue names two ways. The other is that the scheduler fetches the
branch `ref/<repository>` and gives the run a readable copy, as spec 300 does
with `pr.diff`. It is not taken, for these reasons:

- Nothing has needed it. On 2026-12-26 `origin` has no branch under `ref/`
  (`git ls-remote origin 'refs/heads/ref/*'` prints nothing, run by this
  spec's stage), so no run of any stage has yet been resumed with pushed
  files, and the issue records no case either.
- The copy costs more than its use. The scheduler would list and fetch
  `ref/*` before every plan and review run (a network call on each, with its
  own failure handling) and write a tree that may be a whole repository into
  the run's directory, which is a new kind of record there to classify
  (`AGENTS.md`, "Persistent data stores"). The two prompts would still differ
  from the other four, because they would name the copy instead of `git`, so
  the equality that `tools/scheduler/test/contacts.test.ts` asserts changes
  either way.
- A stage without a shell need not be the reader. The review judges a pull
  request against the spec by reading, and the plan plans from the spec. What
  either needs from another repository is therefore something the spec should
  state, and the stage that writes the spec has a shell. The routes exist:
  a plan's `spec_gap` goes to the spec stage in mode `answer`, and a review's
  `spec_change` goes to it in mode `revise` with the pull request kept
  (spec 353 AC-2).
- It is cheap to reverse. Should a recorded case show that a plan or a review
  must read such files itself, a later spec adds the copy and changes the two
  paragraphs again; nothing here stands in its way.

*(agent's call)* **What this leaves as it is.** A review cannot check against
its source what a spec or a pull request states from another repository. It
could not before this spec either; now it says so in `declined_to_judge`
instead of asking for files it cannot open. The files a shell stage read from
`ref/<repository>` are public there, so the maintainer can check them.

*(agent's call)* **A further case of `spec_change`.** Spec 353 AC-1 lists what
sets `spec_change`: a criterion that evidence disproves, that contradicts
another, or that cannot be met, or a section that leaves out a path the work
needs. A criterion that the pull request may well meet, and that the review
cannot judge because the spec points at another repository's files without
stating what it needs from them, is none of these, yet it fits the rule those
cases follow: no change to the pull request can settle it while the spec
stands as written. So the review prompt's paragraph of AC-1 adds it as a case,
spec 353 AC-1 carries a mark, and the paragraph on `spec_change` itself, its
schema and the route do not change. A plain finding would not end: the fix
stage could read the files, yet nothing it puts in the pull request lets the
next review read them.

## 2. Out of scope

- The scheduler's code: the tool sets of the adapters (spec 300), the stage
  input, the routes of `spec_gap` and `spec_change`, and `MAX_SPEC_REVISIONS`
  are unchanged. No copy of a `ref/<repository>` branch is made, and no
  persistent data store is added, moved or reclassified.
- The paragraph **Reach of the App's token.** in `agents/stages/spec.md`,
  `agents/stages/design.md`, `agents/stages/implement.md` and
  `agents/stages/fix.md`: unchanged, and still equal in the four.
- `agents/stages/question-check.md`: unchanged. Its sentences of spec 261 AC-2
  speak of the asking stages' paragraph, which the four stages with a shell
  still carry. It is not told to send back a read question that a plan or a
  review raises against its prompt.
- The paragraphs **A request for a credential, funds or a first contact.**
  (spec 067 AC-4) and **Mentions.** (spec 175), and the paragraph on
  `spec_change` in `agents/stages/review.md` (spec 353 AC-1): unchanged.
- `first_contact` requests for outside parties, `checkContact`,
  `contacts/parties.json`, `first_contact_needs_approval`,
  `checkInstallationScope`, the App's installation and the `gh` shim:
  unchanged. Nothing here changes how first contact is enforced, the
  sensitive-path list, the security review or what routes a diff to it.
- The sentence in `agents/stages/plan.md` that tells the plan to check that a
  capability answer still holds ("the branch exists, the access works"), which
  a stage without a shell cannot do either. It is not the paragraph this issue
  names, and this spec's run records it as a finding.
- Any real request for another repository's files.

## 3. Acceptance criteria

- AC-1. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: the shared opening describes each stage's lane-scoped token rather than a public-only App installation while the no-shell restrictions and read routing stay unchanged. **The plan and review prompts carry their own paragraph.** Given
  `agents/stages/plan.md` and `agents/stages/review.md`, when each is read
  after the change, then it holds exactly one paragraph opening
  `**Reach of the App's token.**`, where the earlier one stood, directly
  before `**Mentions.**` and separated from it by a blank line, with no blank
  line inside it. Nothing else in either file changes.

  In `agents/stages/plan.md` the paragraph reads, apart from line breaks:

  > **Reach of the App's token.** The App's installation token reaches
  > `adam26davidson/panelator` only, and you have no shell: you cannot run
  > `gh` or `git`, so you can read no other repository and no other branch of
  > this one. That stays so after the maintainer has pushed a repository's
  > files to the branch `ref/<repository>` of `adam26davidson/panelator` or
  > has made the repository public: that is how the stages with a shell (spec,
  > design, implement and fix) come to read a repository under the
  > maintainer's own account `adam26davidson`, and it gives you nothing you
  > can open. So raise no capability question to read another repository,
  > whoever owns it. When the tasks cannot be planned without files of another
  > repository, return `spec_gap` with a question that names the repository,
  > the files or directories and what the spec must state from them: the spec
  > stage has a shell, asks the maintainer where it cannot read them yet, and
  > writes into the spec what the work needs. When only the implementation
  > needs them, plan as usual and name the repository and the files in the
  > task that needs them: the implement stage reads them or asks for them
  > itself. For anything other than reading, what you ask depends on who owns
  > the repository. A repository under the maintainer's own account is not an
  > outside party: raise no `first_contact` request for it, and a write to it
  > needs a `credential` request. Any other repository belongs to an outside
  > party: raise a capability question with a `first_contact` request, and a
  > write there also needs a `credential` request.

  In `agents/stages/review.md` it reads, apart from line breaks:

  > **Reach of the App's token.** The App's installation token reaches
  > `adam26davidson/panelator` only, and you have no shell: you cannot run
  > `gh` or `git`, so you can read no other repository and no other branch of
  > this one. That stays so after the maintainer has pushed a repository's
  > files to the branch `ref/<repository>` of `adam26davidson/panelator` or
  > has made the repository public: that is how the stages with a shell (spec,
  > design, implement and fix) come to read a repository under the
  > maintainer's own account `adam26davidson`, and it gives you nothing you
  > can open. So raise no capability question to read another repository,
  > whoever owns it. Judge the pull request on the spec, the diff and the
  > worktree. What the spec or the pull request states from files of another
  > repository you cannot check against them: say so in a `declined_to_judge`
  > entry, which alone is no finding. When an acceptance criterion of an
  > implementation pull request cannot be judged without such files, because
  > the spec points at them and does not state what the criterion needs from
  > them, escalate with kind `other` and set `spec_change` to that criterion,
  > with a `question` that names the repository, the files or directories and
  > what the spec must state from them. No change to the pull request can
  > settle that, so it is a case for `spec_change` beside those its paragraph
  > lists: the spec agent has a shell, asks the maintainer where it cannot
  > read them yet, and writes into the spec what the criterion needs. For
  > anything other than reading, what you ask depends on who owns the
  > repository. A repository under the maintainer's own account is not an
  > outside party: raise no `first_contact` request for it, and a write to it
  > needs a `credential` request. Any other repository belongs to an outside
  > party: raise a capability question with a `first_contact` request, and a
  > write there also needs a `credential` request.

  The two paragraphs are equal from their heading through
  `whoever owns it.` and from `For anything other than reading` to their end.
  Neither holds `git fetch`, `git show`, `FETCH_HEAD`, `gh api` or
  `` `404` or `403` ``.
- AC-2. **The four stages with a shell, and the question check, are as they
  were.** Given `agents/stages/spec.md`, `agents/stages/design.md`,
  `agents/stages/implement.md`, `agents/stages/fix.md` and
  `agents/stages/question-check.md`, when the implementation's diff is read,
  then it changes none of them: the four still carry the paragraph of spec 261
  AC-1, equal in all four, with its `git fetch origin ref/<repository>` and
  `git show FETCH_HEAD:<path>`.
- AC-3. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: replace obsolete public-only installation assertions with lane-token and responsibility assertions while preserving the no-shell, routing, placement and equality pins. **The tests pin both paragraphs.** Given
  `tools/scheduler/test/contacts.test.ts`, when `pnpm test` runs, then in
  `stage prompts (spec 099 AC-14)`:
  - the first test still asserts, for each of the six files, the strings
    `` `adam26davidson/panelator` only `` and `` `first_contact` request ``;
    it asserts `` `404` or `403` `` for `implement`, `fix`, `spec` and
    `design` only. Its assertion on `agents/standing/credential-check.md`
    stays;
  - the second test loops over `implement`, `fix`, `spec` and `design`: its
    nine strings, the equality of the paragraphs (now of the four), the two
    assertions on `design` and the two on
    `agents/stages/question-check.md` stay as they are;
  - a third test, whose title names spec 489, reads `plan.md` and `review.md`
    under `agents/stages/` and, for each, cuts the paragraph from
    `**Reach of the App's token.**` to the next blank line and replaces every
    run of whitespace in it with one space. It asserts for each file that the
    heading occurs exactly once in the file; that the text after the paragraph,
    leading whitespace removed, starts with `**Mentions.**`; that the
    paragraph contains `` `adam26davidson/panelator` only ``,
    `you have no shell`,
    `you can read no other repository and no other branch of this one`,
    `` the branch `ref/<repository>` of `adam26davidson/panelator` ``,
    `` under the maintainer's own account `adam26davidson` ``,
    `raise no capability question to read another repository, whoever owns it`,
    `` raise no `first_contact` request for it `` and
    `Any other repository belongs to an outside party`; and that it contains
    none of `git fetch`, `git show`, `FETCH_HEAD`, `gh api` and
    `` `404` or `403` ``. It asserts that the plan's paragraph contains
    `` return `spec_gap` with a question that names the repository `` and
    `the implement stage reads them or asks for them itself`, and the
    review's `` say so in a `declined_to_judge` entry ``,
    `` set `spec_change` to that criterion `` and
    `No change to the pull request can settle that`. It asserts that the two
    paragraphs are equal up to and including `whoever owns it.` and equal from
    `For anything other than reading` to their end.

  The titles of the first two tests name spec 489 beside the specs they name
  today and no longer say that all six carry what only four do. With the two
  prompts as they are on `main`, the third test fails for `plan` and for
  `review` (each paragraph there holds `git fetch` and lacks
  `you have no shell`), and the first two pass.
- AC-4. **The earlier text is marked.** Given this spec's pull request, then
  spec 099 AC-14, spec 261 AC-1 and AC-3, spec 329 AC-2 and spec 353 AC-1 each
  carry the mark of section 4, after the criterion's `AC-n.` and before the
  marks and text already there, which follow unchanged.

## 4. Marks on earlier specs

Each mark is prepended after the criterion's number. All four specs are built,
so the marks are plain, and this spec's build changes the prompts and the test.

- [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
  AC-14:

  > Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-1: agents/stages/plan.md and agents/stages/review.md, whose stages have no shell, carry their own paragraph, which gives no rule for a `404` or `403` and sends the read of another repository to a stage that has a shell.

- [261-own-repository-read-is-not-first-contact](../261-own-repository-read-is-not-first-contact/spec.md)
  AC-1:

  > Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-1: agents/stages/plan.md and agents/stages/review.md carry the paragraphs given there instead of this one, which stays in the stages that have a shell.

- The same spec, AC-3:

  > Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-3: the assertions on this paragraph and its equality cover implement, fix, spec and design, and plan and review have a test of their own paragraphs.

- [329-design-stage-is-told-the-app-token-reach](../329-design-stage-is-told-the-app-token-reach/spec.md)
  AC-2:

  > Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-3: the second loop and its paragraph equality cover implement, fix, spec and design, the first loop asserts the `404` string for those four only, and plan and review have a test of their own paragraphs.

- [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md)
  AC-1:

  > Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-1: the review prompt's paragraph on the reach of the App's token adds a case that sets `spec_change`, an acceptance criterion that cannot be judged without files of another repository which the spec points at and does not state.

## 5. Interfaces and files

The implementation changes three files, all on the sensitive-path list (under
agents/ and tools/scheduler/), so its diff gets the security review:

- `agents/stages/plan.md`: the paragraph of AC-1.
- `agents/stages/review.md`: the paragraph of AC-1.
- `tools/scheduler/test/contacts.test.ts`: the tests of AC-3.

Tests. Searches of every test file in the repository for spec 099, spec 261,
spec 329 and spec 353, for the heading of the paragraph and for its literals
(`git fetch`, `FETCH_HEAD`, the `404` string, the strings of spec 261 AC-3)
find the assertions that this change makes false in that one test file only.
The test of spec 353 AC-1 and the tests of spec 017 in
tools/scheduler/test/stages.test.ts read the review and plan prompts and need
no change: the paragraph on `spec_change` keeps its words, and the new
paragraphs name no `pnpm test`. tools/scheduler/test/mentions.test.ts needs no
change: the **Mentions.** paragraph is untouched.

Unchanged: the other four asking stages' prompts and the question check's
prompt (AC-2), everything under tools/scheduler/src/ and tools/scheduler/bin/,
the schemas under schemas/scheduler/, tools/recovery/catalog.yaml and
tools/recovery/stores.yaml (no store is added, moved or reclassified).

This spec's own pull request adds this file, lists it under `## Children` in
docs/delivery-system-design.md and writes the marks of section 4 on the
spec files of specs 099, 261, 329 and 353. These are not implementation changes.

## 6. Verification

- CI's required `test` check runs the whole suite on the implementation pull
  request, which is not documentation only. It carries the three tests of AC-3
  in `tools/scheduler/test/contacts.test.ts`, the unchanged prompt tests of
  `tools/scheduler/test/stages.test.ts` and `tools/scheduler/test/mentions.test.ts`,
  and the unchanged test that `bin/gh` is as on `origin/main`.
- The implement stage may show the regression before it changes the prompts:
  it runs the changed `tools/scheduler/test/contacts.test.ts` against the two
  prompts as on `main` and reports in the pull request's description that the
  third test fails for `plan` and `review` and the first two pass. The review
  reads that report as a claim; no criterion rests on it, since the committed
  test and prompts can be read.
- The review, by reading: it compares the two paragraphs at the pull
  request's head with AC-1 word for word, apart from line breaks; checks each
  one's place before `**Mentions.**` and that it is the only one in its file;
  reads the three tests against AC-3; and checks on the list of changed files
  and the diff it is handed that the implementation changes only the three
  files of section 5, and in the two prompts only that paragraph (AC-2). It
  reads the conclusion of the required check and runs no command.
- This spec's pull request is documentation only: `pnpm test:docs` checks the
  parent's `## Children` entry and the spec's form, and its review reads the
  five marks and the unchanged text after each (AC-4).

## 7. Open decisions

None.
