# 558. An exploitable or doubtful security finding is specified, built, reviewed and tested by the chain in the private lane, ahead of ordinary work

Status: split 2026-12-27 for issue #1684. Parent:
docs/designs/security-fix-paths.md (planned child `private-fix-chain`).

The single spec written here asked for the whole of section 6 of the parent
design in one implementation pull request. Its implementation was retried
four times and each attempt ended at the fix loop's bound with criteria
unbuilt, so the work is split as a sub-design:
[docs/designs/private-fix-chain.md](../../docs/designs/private-fix-chain.md),
with the planned children `private-chain-lane-deps`,
`private-chain-stage-rules`, `private-chain-private-records`,
`private-chain-numbers-and-slots` and `private-chain-intake-and-ends`.

The marks that spec 558 left on other specs now point at this directory.
Each amendment is carried by a child, whose spec writes its own mark:

- spec 016 AC-1 and AC-3, spec 370 AC-2 and spec 439 AC-6 (a ready private
  stage takes a free slot first): `private-chain-numbers-and-slots`;
- spec 552 AC-8 (the ledger rows) and AC-11 (the daily notice), and spec 550
  AC-4 and AC-9 (the token file and the recovery from `actions-off` while a
  fix holds the lane): `private-chain-intake-and-ends`.
