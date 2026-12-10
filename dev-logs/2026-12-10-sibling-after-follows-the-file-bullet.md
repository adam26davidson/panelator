# 2026-12-10: a sibling's `after:` follows a child to its file bullet (spec 212, issue #462)

`checkPlanned` in `tools/scheduler/src/gates/design-tree.ts` now names the
path to write when an `after:` slug belongs to a spec file sibling, and refuses
an `after:` on a spec bullet that records no issue. The stage prompt, the spec
profile and `specs/README.md` say what a spec PR does to its siblings'
`after:` lines and why the issue number stays.

## Decisions

- **Order of judgement.** Each `after:` reference of a planned child is judged
  in this order, and the first match decides:
  1. the child's own slug: `after: names the entry itself`, as before;
  2. a planned sibling's slug: no error;
  3. a file sibling's path: no `names no sibling` error; when the path is a
     spec path (`specs/NNN-<slug>/spec.md`) and its bullet has no
     `issue #<n>`, AC-2's error;
  4. the slug of one or more spec file siblings: AC-1's error, naming each
     path in backticks, in bullet order, joined by ` or `;
  5. otherwise `after: <ref> names no sibling`, as before.
- **A planned slug wins.** When a slug is both a planned sibling's and a spec
  file sibling's, the reference names the planned sibling and AC-1 adds
  nothing; the existing "a spec with this slug exists" error already reports
  the planned bullet that was not replaced.
- **A path listed twice.** AC-2 reads the first file entry with that path, as
  `all.find` does in the children scan, so the check and the scan agree on
  which bullet's issue counts. AC-1 lists each path once.
- **Design paths.** A `docs/designs/<slug>.md` bullet named by `after:` needs
  no number (spec 209 judges it by its children).
- **The scan's fallback stays.** `tools/scheduler/src/children/scan.ts` still
  logs `child-after-unknown` and counts a file sibling with no issue as done,
  for a tree that reached `main` past a failing check.

## Tests

`design-tree.test.ts` builds trees whose spec files exist with the right
`Parent:` line and compares the whole error list. The one existing case with a
numberless waited-on spec bullet (`after: specs/010-a/spec.md, y`) gained
`(issue #5)`. `stages.test.ts` asserts the new statements of the three
instruction texts, with whitespace collapsed so a reflow does not break it.
