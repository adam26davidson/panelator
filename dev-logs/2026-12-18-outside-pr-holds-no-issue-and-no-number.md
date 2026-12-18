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

```

 FAIL  |tests| tools/scheduler/test/driver-2.test.ts > driver: spec and ADR numbers are reserved by the scheduler (spec 065) > an outside PR holds no number: a spec 999 and an ADR it adds change no reservation (spec 297 AC-3)
AssertionError: expected { issue: { number: 7, …(2) }, …(8) } to match object { spec_number: '011', …(1) }
(10 matching properties omitted from actual)

- Expected
+ Received

  {
-   "adr_number": "0006",
-   "spec_number": "011",
--
```

(The assertion fails on main because the reservation moved past 999; the received number was not captured in this excerpt.) After the change both tests pass:
firmware.test.ts "holds exactly issues 1 to 4" (bricked and absent) and driver-2.test.ts "an outside PR holds no number".

## To check after the merge

The scheduler restarts itself after the merge (a change under tools/scheduler/). Read the first tick's service-log line then.
Not done: that line exists only after the merge.
