# 580. Regression tests distinguish GitHub authentication, installation scope and lane-token requests

Status: written 2026-12-28 for issue #2214 from the delivery-system design.
Amends spec 099 AC-14, spec 261 AC-1 and AC-3, spec 329 AC-1 and
AC-2, spec 489 AC-1 and AC-3, and spec 502 AC-1, linked below, for
lane-aware guidance and its assertions. These specs are built (issues #257,
#523, #721, #1462 and #1556 closed); the marks are plain and this spec's
implementation carries out the amendments. Specs derived from the design
need no maintainer approval (design section 11).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 8 (least-privilege credentials and first contact) and 10 (small
work skips layers);
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(no GitHub argument gate) and
[ADR 0030](../../docs/decisions/0030-wider-installation-scope-is-asked-once-and-the-answer-recorded.md)
(scope verdict independent of a recorded answer);
[099](../099-beyond-github-rest-on-the-credential-store/spec.md) AC-10,
AC-11 and AC-14;
[550](../550-private-security-repository-lane/spec.md) AC-4 and AC-5;
[261](../261-own-repository-read-is-not-first-contact/spec.md) AC-1 and AC-3;
[329](../329-design-stage-is-told-the-app-token-reach/spec.md) AC-1 and AC-2;
[489](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-1 and AC-3;
and [502](../502-token-reach-paragraph-cites-scope-asked-once/spec.md) AC-1.

## 1. Goal

Pin the existing separation of responsibilities with behavioral regression
coverage. The GitHub shim supplies the selected token and forwards the CLI
invocation, the installation check compares GitHub's reported installation
with the configured expected repositories, and token tests inspect the
repository-specific mint requests. A fake downstream CLI proves forwarding,
not GitHub's authorization decisions. Keep the stage guidance consistent
with these distinctions and with spec 550's private lane.

At the starting tree, contacts.test.ts has one shim case whose shell echo
flattens argument boundaries; token.test.ts imports testKey from auth.test.ts;
and the six token-reach paragraphs still describe the installation as
public-repository-only. The existing lane runner test already inspects mint
bodies and both credential consumers and must be retained. This is not the
correction track: the exact prompt text and literal assertions prescribed
by specs 261, 489 and 502 change, rather than merely fulfilling them.

## 2. Out of scope

- Runtime changes: the shim, credential helper, token minting and refresh,
  stage environment, installation-scope checker and its callers stay as they
  are. No argument-based contact classifier, selector parser, command
  allowlist, approval lookup or new refusal/logging behavior is introduced.
- Changes to App permissions, installation settings, configured repositories,
  token reach, first-contact or mention approval, capability-request routing,
  notification frequency, scope decisions or their recorded terms.
- Real GitHub contact or token-mint probes in tests. Tests use synthetic
  secrets and local fakes only, and claim no live authorization result.
- Changes to security-review enforcement, protected maintainer decisions,
  stage tools, schemas, template inputs or the question-check prompt.
- Persistent stores: none are added, moved or reclassified. Test files and
  temporary probe output are disposable and cleaned up.

## 3. Acceptance criteria

- AC-1. **The shim authenticates and forwards, not classifies.** Given a
  synthetic token file and a local fake downstream gh, when the actual
  tools/scheduler/bin/gh is invoked, then tests capture argv as a JSON array
  and assert exact argument boundaries and contents, not a joined echo.
  A table covers an issue-create call with a separate repository selector,
  an attached selector, an API call with a repository path, and a GraphQL
  call whose query/variables and free-text argument contain spaces and a
  repository reference. These are opaque forwarding examples, not a taxonomy
  of approved contacts. Every case reaches the fake with the file's GH_TOKEN,
  not ambient GH_TOKEN or GITHUB_TOKEN, and GITHUB_TOKEN is absent there.
  A case also asserts stdin forwarding, stderr forwarding and preservation
  of a nonzero downstream exit status. Missing/empty token coverage remains
  distinct: it asserts a nonzero shim exit and no downstream execution even
  with ambient credentials, including when an explicitly selected lane file
  is missing while the default token file is valid. Existing PATH-recursion
  coverage stays. Test titles describe authentication and forwarding, not
  an unchanged file or a shim that can never refuse anything.

- AC-2. **The scope check compares the configured repository set.** Given
  synthetic configuration and installation responses, when expectedRepos
  feeds checkInstallationScope, then table-driven tests assert: without a
  private lane the configured public repository alone passes and a second
  repository fails naming it; with a private lane both expected repositories
  pass in either reported order and the public repository alone passes;
  the private repository alone or an empty list fails for missing public
  repository; and unexpected repositories fail naming every extra, with the
  whole reported repository list sorted in found. Cases retain the configured
  installation-id, single-installation and selected-repositories checks,
  including missing/wrong installation and repository_selection: all.
  The endpoint-level case uses the shared mock GitHub and verifies the
  installation and repository-list requests, never GET /app. No CLI argv or
  party-approval record participates in the verdict. Existing scope-decision
  tests remain the coverage for asking once and recorded terms.

- AC-3. **Lane tests inspect mint requests as well as consumers.** Given the
  shared mock GitHub and synthetic App key, when installationToken is called
  for the public and private repositories, then tests assert the POST
  access_tokens bodies each contain exactly the respective one-element
  repositories array of repository names, and distinguish the returned
  synthetic tokens. A separate unscoped scheduler-client case remains
  allowed and is not mistaken for a stage token. Retain the existing public
  refresh assertion and runner-driven public/private stage test: their
  recorded mint bodies are repository-specific, each stage's shim and git
  helper see its own token, and its environment names no other lane's token
  file. A fake token string alone is not evidence that the mint was scoped.

- AC-4. **Fixtures are shared without registering another test suite.** Given
  the authentication, contacts and token tests, when their imports and
  setup are read, then the synthetic App key/configuration live in a helper,
  not an exported value from auth.test.ts; token.test.ts no longer imports
  that test file. Reuse mockGitHub, tokenRoute and appropriate shared routes
  for request recording instead of maintaining the contacts endpoint case's
  separate fetch implementation. The shim cases share one local fake-CLI
  fixture that records exact arguments and credential environment and can
  supply controlled output/status. Keep existing assertions while replacing
  duplicate setup. New or refactored fixtures remove their temporary roots
  after success and assertion failure and bound subprocess runtimes.

- AC-5. **The six stage paragraphs describe these same responsibilities.**
  Given the Reach of the App's token paragraphs in spec, design, implement,
  fix, plan and review, when they and their tests are read, then:
  - They describe the token supplied to a stage as scoped to its lane's one
    repository: adam26davidson/panelator for the public lane, or the configured
    private repository for a private-lane run (spec 550). They do not claim
    that the whole App installation necessarily covers the public repository
    alone or that a private stage receives the public lane's token.
  - The four shell-stage paragraphs explain that the shim reads the selected
    token file, fails closed without a token and otherwise forwards arguments
    unchanged; it does not classify contacts from arguments, and GitHub
    enforces the token's permissions. Their scope-check explanation says it
    compares the installation with repo plus private_lane.repo when set,
    requires the public repository, allows the private repository to be
    absent, and reports unexpected scope. Keep the existing instruction not
    to offer wider App access and the once-per-distinct-scope/recorded-answer
    explanation with ADR 0014 and ADR 0030. Distinguish the scheduler's
    broader installation client from each stage's repository-scoped token.
  - The four shell paragraphs remain equal after whitespace normalization.
    The plan and review keep their no-shell wording, distinct routing bodies
    and common prefix/suffix equality, and gain no shell instructions or
    404/403 handling. All six retain a single heading immediately before
    Mentions, with no internal blank line.
  - Preserve ownership-aware capability/first-contact instructions, the
    public ref-branch publication warning, request shapes and read routing.
    Only the lane-token description, the shell stages' scope explanation and
    their shim-responsibility wording change; other prompt text stays as it
    was. The tests replace obsolete public-only installation literals with
    assertions for these distinctions and keep the unaffected assertions,
    including question-check and standing credential-check pins.

## 4. Interfaces and files

Implementation files, all sensitive and subject to ordinary and security
review:

- `tools/scheduler/test/contacts.test.ts`: AC-1, AC-2, AC-4 and AC-5;
  forwarding cases, scope tables, shared mocks and updated prompt assertions.
- `tools/scheduler/test/token.test.ts`: AC-1, AC-3 and AC-4; shared fixtures,
  credential fail-closed coverage and retained lane-runner checks.
- `tools/scheduler/test/auth.test.ts`: AC-3 and AC-4; repository-specific
  mint assertions and moving its exported synthetic key into a helper.
- `tools/scheduler/test/helpers/`: AC-1 to AC-4; shared synthetic App and
  fake-CLI fixtures, reusing the existing mock-github.ts routes and call
  recorder; extend those test helpers only where needed for the assertions.
- `agents/stages/spec.md`, `agents/stages/design.md`,
  `agents/stages/implement.md`, `agents/stages/fix.md`,
  `agents/stages/plan.md`, `agents/stages/review.md`: only the token-reach
  paragraphs of AC-5.

No runtime interface changes. tools/scheduler/src/ and tools/scheduler/bin/
are unchanged, including the shim and scope checker. Existing fixtures under
tools/scheduler/test/fixtures/ need no change: the runner's stage-script.ts
already probes the shim, helper and token-file environment.

Searches across repository test files for specs 099, 261, 329, 489, 502 and
550, the token-reach heading and literals, and the changed file names found
the affected content assertions in contacts.test.ts and the authentication
and runner assertions in auth.test.ts and token.test.ts. Those three files
are listed above. Scope-decision.test.ts (under tools/scheduler/test/) has
separate verdict/decision coverage that stays true and needs no change.
The prompt-rendering checks in tools/scheduler/test/stages.test.ts and the
prompt checks in tools/scheduler/test/mentions.test.ts,
tools/scheduler/test/workspace-config.test.ts and
tools/test-affected/test/wiring.test.ts concern unchanged parts and need no
change. No test outside the listed implementation scope gains an assertion
or has an assertion made false by this spec.

The spec PR itself adds this spec and its parent's Children bullet and
prepends amendment marks to the earlier criteria named in the status line:
AC-5 for guidance and AC-5 for its content assertions. The earlier words
and existing marks follow unchanged. Neither those spec files nor the
parent design is an implementation change.

## 5. Verification

- CI's required test check runs the root suite on the implementation PR,
  including contacts.test.ts, token.test.ts and auth.test.ts. These tests
  carry AC-1 to AC-5 without network access to GitHub. Existing stage-render,
  mention and scope-decision tests must remain passing unchanged.
- The implement stage runs the changed test files during development and
  pnpm test:affected once work is complete, in the foreground with output
  saved, following AGENTS.md. It reports the selected mode and result in
  the PR description. No predicted pre-change failure set is required:
  much of this work strengthens coverage of behavior already on main.
- The review reads the test tables, fake CLI and mock request records to
  check that argv is compared as arrays, scope expectations come from
  configuration, and lane assertions inspect actual mint bodies as well as
  synthetic consumer output. It does not treat the fake as proof of live
  GitHub authorization.
- The review reads the six paragraphs and their assertions against AC-5,
  the provided diff and file list for the no-runtime-change boundary, and
  the required check conclusions. It runs no commands. The spec PR review
  also checks the amendment marks and unchanged earlier text.
- This spec PR is documentation only; the spec stage runs pnpm test:docs
  for the spec's form, parent-child entry and documentation readers.

## 6. Open decisions

None.
