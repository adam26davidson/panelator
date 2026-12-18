# tools/README.md lists every shipped profile (spec 301, issue #638)

## What changed

- The profile paragraph of `tools/README.md` names the seven profiles, says which four are implementation
  profiles and what the other three are for, and says which plan fails.
- One new test in `tools/scheduler/test/profiles.test.ts` compares both lists with `listProfiles` and
  `implementationProfiles`, so a new profile the README does not name fails the suite.

## Failing variants checked (none committed)

The new test failed before the README edit, and again for each of: a name removed from the "shipped
profiles" sentence; a name removed from the "implementation profiles" sentence; a name that is no profile
added to each sentence; the old paragraph restored; an empty `agents/profiles/zz-probe/` added (six other
tests of the file fail with it too). With the change as committed the file passes, 32 tests.
