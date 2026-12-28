# 261. A read of the maintainer's own repository is a capability question whose answers resume the work, not a `first_contact` request

Status: written 2026-12-14 from the delivery-system design for issue #523;
specs derived from that design need no maintainer approval (design section
11). It amends [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-14 (the stage prompts' paragraph **Reach of the App's token.**), which
carries a mark (section 4); spec 099 is built (issue #257 closed), so the
mark is plain and this spec's build carries out the amended text.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 item 3 (credentials and access, and first contact with a new
outside party, are what agents cannot do), section 8 ("First contact": "any
outside party (a vendor, a support desk, a contributor)") and section 10
("Small work skips layers");
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(the installation token reaches the configured repository only;
`checkInstallationScope` reports a wider scope daily; the installation "can
be widened to" only "the maintainer's own" repositories, "not an outside
party's");
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-4 (a request's fixed buttons), AC-5 (an approved `first_contact` is
"recorded; no channel can reach <party> yet") and AC-14;
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-3 (the question check's request rule, unchanged here);
[ADR 0024](../../docs/decisions/0024-readme-names-private-predecessor-without-link.md)
(panelator is public; `adam26davidson/char-matrix-dashboard` is private and
its visibility is the maintainer's choice).

## 1. Goal

The five asking stages' paragraph **Reach of the App's token.** (spec 099
AC-14) sends every `404` or `403` on another repository to a capability
question with a `first_contact` request. Spec 099 AC-4 renders such a
request with the fixed buttons `Approve` and `Deny`, and AC-5 answers an
approval with "recorded; no channel can reach <party> yet". For a read of
the maintainer's own private repository, such as the predecessor
`adam26davidson/char-matrix-dashboard` that the briefs of
`firmware-panel-driver` and `hardware-carrier-pcb` need, neither button
moves the work: the maintainer is no outside party (design section 8 names
"a vendor, a support desk, a contributor"), and what resumes the stage is
the files reaching a place the App's token can read.

After this spec, the paragraph tells the two cases apart by the
repository's owner. A repository under the maintainer's account
`adam26davidson` is asked about with a plain capability question (no
`request`), whose options are the actions that do resume the work; their
labels become the Telegram buttons (`src/telegram/questions.ts` renders a
question's own options as buttons when it has no request), so the button the
maintainer presses after acting says what was done. A repository of any
other owner keeps today's `first_contact` request. The question check is
told that such a question needs no `request`, so it does not return
`incomplete` for one.

*(agent's call)* The reading that the maintainer's own repository is not an
outside party follows from section 8's list and from ADR 0014's statement
that the installation can be widened only to "the maintainer's own"
repositories, "not an outside party's". The locked parameter
`first_contact_needs_approval`, `checkContact`, `contacts/parties.json` and
the first-contact rule for outside parties are unchanged.

*(agent's call)* The options offered, and why granting the App access is
not one of them:

- **Push the files to a branch of panelator.** The maintainer pushes the
  needed files, or the repository's own branch, to the branch
  `ref/<repository>` of `adam26davidson/panelator` (for the predecessor,
  `ref/char-matrix-dashboard`), which the App's token reads with
  `git fetch`. Panelator is public (ADR 0024), so what is pushed becomes
  public; the option says so, and the choice is the maintainer's. The
  prefix `ref/` collides with none of the names the scheduler deletes
  (`issue-<n>`, `spec-<n>`, `design-<n>`, `dropStaleRemoteBranch`).
- **Make the repository public.** A public repository is readable with the
  App's token through `gh api` and `git`; ADR 0024 leaves the predecessor's
  visibility to the maintainer, so the option is offered and never
  presumed.
- **Go ahead without them**, when the stage can name how.
- **Not offered: grant the App access to the repository.** The installation
  covers `adam26davidson/panelator` alone; `checkInstallationScope`
  (spec 099 AC-11, ADR 0014) would report the wider scope to the
  maintainer every day, and the App's repository permissions (contents
  write among them) would then cover that repository too. Changing the
  scope check is a change to how first contact on GitHub is enforced and is
  not needed for a read.

A write to a repository under the maintainer's account is also no first
contact: the paragraph asks for a `credential` request only (ADR 0014
consequences: approved contact on GitHub "needs a credential that can write
to the party's repository").

## 2. Out of scope

- `first_contact` requests for outside parties, their buttons and their
  answer (spec 099 AC-4, AC-5, spec 175), `checkContact`,
  `contacts/parties.json` and `first_contact_needs_approval`: unchanged.
- `checkInstallationScope`, the App's installation and permissions, and the
  `gh` shim (`tools/scheduler/bin/gh`): unchanged. Nothing here changes how
  first contact is enforced, the sensitive-path list, the security review or
  what routes a sensitive diff to it.
- The scheduler's handling of a capability question without a request
  (routed as today, spec 067 AC-2) and its Telegram rendering: unchanged; no
  code under `tools/scheduler/src/` changes.
- `agents/stages/design.md`, which carries no **Reach of the App's token.**
  paragraph (spec 136 section 2): unchanged.
- The **Mentions.** paragraph (spec 175) and the **A request for a
  credential, funds or a first contact.** paragraph (spec 067 AC-4): unchanged.
- The briefs in `docs/designs/product-v0-build.md` ("ask for the files or the
  access as a capability question") already fit this spec and are unchanged.
- Making `adam26davidson/char-matrix-dashboard` public, or pushing it: the
  maintainer's choice when a stage asks.
- ADR 0014's consequence that "the stage prompts say what that means and to
  raise a `first_contact` request" stays as the record of that decision; for
  the maintainer's own repositories this spec's AC-1 says what applies.

## 3. Acceptance criteria

- AC-1. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: token-reach and scope wording follows the configured lanes and distinguishes the forwarding shim from installation checks while ownership and request routing stay unchanged. Amended by [502-token-reach-paragraph-cites-scope-asked-once](../502-token-reach-paragraph-cites-scope-asked-once/spec.md) AC-1: the sentence on checkInstallationScope says the maintainer is asked once about each distinct wider scope and the answer is recorded (ADR 0014, ADR 0030), in place of a report every day. Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-1: agents/stages/plan.md and agents/stages/review.md carry the paragraphs given there instead of this one, which stays in the stages that have a shell. Amended by [329-design-stage-is-told-the-app-token-reach](../329-design-stage-is-told-the-app-token-reach/spec.md) AC-1: agents/stages/design.md carries the same ownership-aware paragraph as the other five asking stages. **The five stages tell an own repository from an outside party's.**
  Given `agents/stages/plan.md`, `implement.md`, `fix.md`, `review.md` and
  `spec.md`, when each is read after the change, then its paragraph opening
  `**Reach of the App's token.**` reads, apart from line breaks:

  > **Reach of the App's token.** The App's installation token reaches
  > `adam26davidson/panelator` only. A `404` or `403` from `gh` or `git` on
  > another repository means ask first, and what you ask depends on who owns
  > it. A repository under the maintainer's own account `adam26davidson`
  > (such as `adam26davidson/char-matrix-dashboard`) is not an outside party:
  > raise no `first_contact` request for it, since its approval is recorded
  > and gives you no access. To read it, raise a capability question with no
  > `request` that names the files or directories the work needs and why, and
  > whose options are the actions that resume the work, each label saying
  > what the maintainer has done so that the button pressed after acting is
  > the answer: the files are pushed to the branch `ref/<repository>` of
  > `adam26davidson/panelator`, which is public, so what is pushed becomes
  > public; the repository is made public; and, when you can name one, the
  > way the work goes ahead without them. Do not offer granting the App
  > access to the repository: the installation covers
  > `adam26davidson/panelator` alone, `checkInstallationScope` reports any
  > wider scope to the maintainer every day (ADR 0014), and the App's write
  > permissions would cover that repository too. Once the files are pushed,
  > read them with `git fetch origin ref/<repository>` and
  > `git show FETCH_HEAD:<path>`; once the repository is public, read it with
  > `gh api` or `git`. A write to such a repository needs a `credential`
  > request and no `first_contact` request. Any other repository belongs to
  > an outside party: raise a capability question with a `first_contact`
  > request, and a write there also needs a `credential` request. The `gh`
  > shim refuses nothing itself; GitHub answers.

  The paragraph stays where it is in each file, directly before
  `**Mentions.**` (spec 175 AC-1), and is the same in all five.
- AC-2. **The question check does not ask for a request it cannot use.**
  Given `agents/stages/question-check.md`, when it is read after the change,
  then its paragraph opening `**Requests for a credential, funds or a first
  contact.**` ends with these sentences, apart from line breaks:

  > A capability question that asks for files from, or read access to, a
  > repository under the maintainer's own account `adam26davidson` asks
  > neither for a credential nor for a first contact: it carries no
  > `request`, and lacking one is not `incomplete`. Judge it as any other
  > capability question; the question you word for it keeps the options the
  > asking stages' paragraph **Reach of the App's token.** gives (the files
  > pushed to the branch `ref/<repository>` of the public
  > `adam26davidson/panelator`, the repository made public, the work going
  > ahead without them), each label saying what the maintainer has done, and
  > offers no grant of the App's access to that repository.

  The rest of that paragraph, and of the file, is unchanged.
- AC-3. Amended by [580-github-shim-scope-regressions](../580-github-shim-scope-regressions/spec.md) AC-5: prompt assertions distinguish lane-scoped stage tokens from the installation's expected repository set instead of requiring obsolete public-only installation wording. Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-3: the assertions on this paragraph and its equality cover implement, fix, spec and design, and plan and review have a test of their own paragraphs. Amended by [329-design-stage-is-told-the-app-token-reach](../329-design-stage-is-told-the-app-token-reach/spec.md) AC-2: both token-reach prompt tests include design alongside the existing five stages. **A test pins both.** Given `tools/scheduler/test/contacts.test.ts`,
  when `pnpm test` runs, then the test `stage prompts (spec 099 AC-14)`, or a
  test beside it titled with this spec's number, reads each of the five
  files of AC-1 and `agents/stages/question-check.md`, replaces every run of
  whitespace with one space, and asserts:
  - each of the five contains `` `adam26davidson/panelator` only ``,
    `` `404` or `403` ``, `` `first_contact` request ``,
    `` under the maintainer's own account `adam26davidson` ``,
    `` raise no `first_contact` request for it ``,
    `` a capability question with no `request` ``,
    `` the branch `ref/<repository>` of `adam26davidson/panelator`, which is public ``,
    `` Do not offer granting the App access to the repository `` and
    `` Any other repository belongs to an outside party ``;
  - the five paragraphs, each cut from `**Reach of the App's token.**` to
    the next blank line and whitespace-normalised, are equal;
  - `question-check.md` contains
    `` the maintainer's own account `adam26davidson` asks neither for a credential nor for a first contact ``
    and `` lacking one is not `incomplete` ``.

  The existing assertion on `agents/standing/credential-check.md` stays.
- AC-4. **The earlier text is marked.** Given spec 099's `spec.md`, then
  AC-14 carries the mark of section 4 after `AC-14.` and before its bold
  title, and its earlier text follows unchanged.

## 4. Marks on earlier specs

- [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
  AC-14, after `AC-14.` and before its bold title:

  > Amended by [261-own-repository-read-is-not-first-contact](../261-own-repository-read-is-not-first-contact/spec.md) AC-1: a `404` or `403` on a repository under the maintainer's own account is asked about with a capability question carrying no `request`, and only another owner's repository with a `first_contact` request.

  Spec 099 is built (issue #257 closed); the mark is plain, and this spec's
  build changes the prompts.

## 5. Interfaces and files

Changed (all on the sensitive-path list, `agents/` and `tools/scheduler/`):

- `agents/stages/plan.md`: the paragraph of AC-1.
- `agents/stages/implement.md`: the paragraph of AC-1.
- `agents/stages/fix.md`: the paragraph of AC-1.
- `agents/stages/review.md`: the paragraph of AC-1.
- `agents/stages/spec.md`: the paragraph of AC-1.
- `agents/stages/question-check.md`: the sentences of AC-2.
- `tools/scheduler/test/contacts.test.ts`: the assertions of AC-3.

Unchanged: `tools/scheduler/bin/gh`, `tools/scheduler/src/` (no interface
changes), `agents/stages/design.md`, `agents/standing/`, the schemas under
`schemas/scheduler/`.

Marked: `specs/099-beyond-github-rest-on-the-credential-store/spec.md`
(AC-14, in this spec's PR).

## 6. Verification

- `pnpm test` passes, including the test of AC-3, which fails on `main`
  (the five paragraphs there say nothing of the maintainer's own account).
- The existing test that `bin/gh` is byte-identical to `origin/main`'s
  still passes.
- Reading: the five paragraphs and the question check's sentences match
  AC-1 and AC-2 word for word, apart from line breaks; `git diff --stat`
  lists only the seven files of section 5.

## 7. Open decisions

None.
