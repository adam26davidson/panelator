# An outside pull request holds no issue and no number (spec 297, issue #634)

## What changed

- `openPullRequestsFiles(authors)` and `openPullRequestsAddedFiles(authors)` (github/client.ts) keep only entries whose
  `user.login` is exactly one of `authors`, before any `/pulls/<n>/files` request. The first also returns `in_repo`
  (`head.repo.id` equals `base.repo.id`).
- `firmwareHold` takes the logins and counts a PR only when `in_repo`; `loop.ts` passes the App and the maintainer.
- `NumberDeps.authors` (numbers.ts) is passed to the listing by `holders`; `numberDeps` in driver.ts gives the same two logins.
- Test helpers (driver-harness, e2e-routes) serve `user`, `head.ref`, `head.repo.id`, `base.repo.id`; hand PRs are the maintainer's.

## Test against main's firmwareHold (before)

```
AssertionError: expected [ 1, 2, 3, 4, 5, 6, 7, 8 ] to deeply equal [ 1, 2, 3, 4 ]

- Expected
+ Received

  [
    1,
    2,
    3,
    4,
+   5,
+   6,
+   7,
+   8,
```

## Test against main's holders (before; the `specs/999-x` case)

Run with `src/chain/numbers.ts`, `src/chain/driver.ts` and `src/github/client.ts` taken from origin/main:

```
 FAIL  tests  tools/scheduler/test/driver-2.test.ts > driver: spec and ADR numbers are reserved by the scheduler (spec 065) > an outside PR holds no number: a spec 999 and an ADR it adds change no reservation (spec 297 AC-3)
AssertionError: expected { issue: { number: 7, …(2) }, …(8) } to match object { spec_number: '011', …(1) }
(10 matching properties omitted from actual)

- Expected
+ Received

  {
-   "adr_number": "0006",
-   "spec_number": "011",
+   "adr_number": "0007",
+   "spec_number": "1000",
  }

 Test Files  1 failed (1)
      Tests  1 failed | 147 skipped (148)
```

## After the change

```
 ✓ firmware.test.ts > firmwareHold counts only trusted PRs on a branch of this repository (spec 297 AC-2) > holds exactly issues 1 to 4 while the board is bricked 304ms
 ✓ firmware.test.ts > firmwareHold counts only trusted PRs on a branch of this repository (spec 297 AC-2) > holds exactly issues 1 to 4 while the board is absent 136ms
 ✓ driver-2.test.ts > driver: spec and ADR numbers are reserved by the scheduler (spec 065) > an outside PR holds no number: a spec 999 and an ADR it adds change no reservation (spec 297 AC-3) 466ms
```

The spec 006 test "commentAsItStands ... throws on 500" keeps its 500 reply (an earlier commit had changed it to 422; restored).

## To check after the merge

The scheduler restarts itself after the merge (a change under tools/scheduler/). Read the first tick's service-log line then.
Not done: that line exists only after the merge.
