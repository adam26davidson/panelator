# panelator

Monorepo for an LED dashboard. `firmware/` is ESP-IDF C, `backend/` is a Rust workspace, `web/` is a React app, `sdk/` holds widget SDKs, `widgets/` the built-in widgets, `schemas/` generated JSON Schema, `tools/` small Node scripts used by CI and automation. Root `package.json` is a pnpm workspace; Node scripts under `tools/<name>/` are workspace packages with their own `package.json`, written in TypeScript (ESM), tested with vitest.

When your session has a shell (the spec, design, implement and fix stages, and an interactive session), run `pnpm test` from the repo root before claiming any task done, and include its output in your final message. A session without a shell (the plan, review, question-check and no-change-check stages, a conversation turn and a standing agent have only Read, Glob and Grep) judges by reading: do not try to run the suite, say in your result that you could not run it, and a command you could not run is not a missing verification. Commit on the branch you were told to use. A pipeline stage pushes that branch and opens or updates its pull request as its stage prompt says; never push to `main` directly and never force-push a branch you did not create.

A diff that is documentation only runs `pnpm test:docs` instead of `pnpm test`, wherever this file, a stage prompt or a profile asks for `pnpm test`: it runs the design-tree and spec checks, the only tests that read those files. A diff is documentation only when every path that `git diff --name-only origin/main...HEAD` lists, with your work committed, ends in `.md` and is under `specs/`, `docs/designs/` or `docs/decisions/`, or is `docs/product-spec.md`, `docs/delivery-system-design.md` or `docs/design-tree.md`. Include its output, and say in your final message that the diff was documentation only, that CI's required `test` check runs the same `pnpm test:docs` on such a pull request, and that the whole suite runs on every other pull request and on every push to `main`. Any other diff, or any doubt, runs `pnpm test:affected`, as the next paragraph says.

A diff that is not documentation only runs `pnpm test:affected` instead
of `pnpm test`, wherever this file, a stage prompt or a profile asks for
`pnpm test`. It runs the whole `pnpm test` when the diff touches a shared
path (a file at the repository root, `.github/`, any `package.json`,
`tsconfig*.json` or `vitest.config.*`) or any path outside `tools/`,
`agents/`, `web/` and the documentation set above. Otherwise it runs the
test files the diff's paths reach (for `.ts` files under `tools/`, the
test files that import them), with the typecheck and lint of each package
under `tools/` that it touches. It leaves the e2e chain files to CI unless
the diff changes one. It prints what it chose and why. Run it once, in the
foreground, when the work is done, and again only after a change made
because it failed; while you work, run the single test files you change.
Include its output, and say in your final message which mode it ran and
that CI's required `test` check runs the whole suite on every pull request
that is not documentation only and on every push to `main`.

The repository's rules for who decides what are in `docs/charter.md` and `docs/delivery-system-design.md` section 3. This file is not one of the maintainer's decisions: agents may change it through an ordinary reviewed PR (it is on the sensitive-path list only so the security review checks that `pnpm test` is not weakened).

## Physical rig and carrier

Before planning a hardware test, interpreting HIL or asking for a physical check, read `hardware/status.yaml`. The `rig` section is dated maintainer-reported wiring, **not** the target display configuration or the prototype order. On the runner host a shell session can run `node tools/hil/src/rig-status.ts` to check for a serial candidate without opening it. A USB bridge, board profile, `panel-boot`, frame dump or green HIL run does not establish a connected or lit panel. With no panel, do not request an on-panel QR scan or visual checks. Use protected test-frame evidence for software questions; leave optical checks unverified. If evidence conflicts or wiring may have changed, ask about wiring rather than infer it. The HIL workflow owns flashing, reset and serial access. See `hardware/tracking.md`.

## Build output and temporary files

This section applies to every session with a shell.

- Build output stays in the worktree. Never point a build at a directory outside it: no `CARGO_TARGET_DIR`, `CARGO_BUILD_BUILD_DIR`, `--target-dir` or Cargo `build.target-dir` setting that names a path outside the worktree, and the same for every other build tool. The scheduler counts and reclaims build output per worktree (specs 323 and 362), scripts such as `sdk/rust/build-widgets.sh` read `target/` in the worktree, and on the scheduler's host the temporary directory is memory.
- Low disk space is no reason to build elsewhere. The scheduler starts a stage that builds only when its volume has room (spec 362). When a build still fails for lack of space, stop building and report it; a pipeline stage records it in `findings`.
- Remove what you create outside the worktree before the session ends, also when the work failed: a temporary file or directory (from `mktemp`, or anywhere under `/tmp` or `$TMPDIR`) is yours to delete. The test suite removes its own `panelator-test-*` roots.

## Manual work beside the scheduler

This section applies to an interactive agent session and to the maintainer's own work, while the scheduler runs.

- Claim an issue by assigning it before you start: the shortlist skips an assigned issue. Unassign it to hand it back, and the next tick may pick it up. Assigning an issue the scheduler already holds (labelled `in-progress`) does not stop its chain.
- Never name a branch `issue-<n>`, `spec-<n>` or `design-<n>`. When the scheduler starts a chain for issue `<n>`, it deletes such a branch on origin and closes its PR (`dropStaleRemoteBranch` in `tools/scheduler/src/chain/driver.ts`).
- Never push to a branch a live chain owns (the branch of an issue labelled `in-progress`): the claim keeps the PR's head commit, so a hand push is not picked up and can stall the chain. Never work in, or edit anything under, the scheduler's state directory (`state_dir` in `agents/scheduler.yaml`, by default `~/.local/state/panelator-scheduler`), including its claims and worktrees.
- A manual spec or ADR takes the next number that is free both on `main` and in open PRs. Open its PR early, because the scheduler's number reservation (ADR 0011) sees a number as held once an open PR carries it.
- Until #359 and #360 are fixed, on the scheduler's host run `pnpm test` from your own shell only when no stage is running its own suite, or leave the run to CI.
- A manual merge that changes `tools/scheduler/` or `agents/` makes the scheduler restart itself once its running stages end. This is expected.
- The scheduler's disk sweep removes a Cargo output directory at the top of the temporary directory once nothing has written to it for two hours (15 minutes when the volume is low), whoever made it (spec 409). Keep a build you want out of there.

A manual PR skips some of the pipeline's controls:

- It gets neither the review stage nor the security review of a sensitive diff, because both run only inside a chain.
- GitHub's branch protection on `main` requires only the `test` check, and only of non-admins, so the maintainer can merge past it.
- A manual merge writes no `merges.jsonl` line. The scheduler records it in the event store as a `merge` event with `pr_type: "outside"` (spec 253).
- An interactive session therefore opens its PR and leaves the merge to the maintainer, whose reading is the PR's only review. It follows the same rules on `docs/charter.md` and the protected decisions as any agent (`docs/delivery-system-design.md` section 5).
