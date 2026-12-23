# 399. Every security finding gets a fix path (split)

Issue #1024 asks that the notice of a security advisory say what the
advisory needs, at most once a day, and that a draft advisory get a path to
a fix without a public issue. The maintainer's answer to question
#8005139165 asks for two paths, a public one for a finding judged safe to
disclose and a private, autonomous one for every other, with targets and
with the advisory closed or published at the end. These are six pieces of
work that can each be built and reviewed alone, so this directory holds no
`spec.md`; its number is not reused.

- Design: [docs/designs/security-fix-paths.md](../../docs/designs/security-fix-paths.md),
  which records the maintainer's answer, lists the maintainer's one-time
  setup in its section 9, and splits the work into six children.
- Decision: [ADR 0044](../../docs/decisions/0044-private-repository-lane-for-exploitable-findings.md),
  the private repository as a second lane of the one chain.
- The answer is recorded in [docs/design-tree.md](../../docs/design-tree.md)
  as L2, and R8.Q5 there now reads "private while exploitable".
- Children: `security-advisory-ledger-and-daily-notice`, then
  `security-disclosure-check-and-public-fix`, then
  `security-fix-targets-and-advisory-end`; beside them
  `private-security-repository-lane`, then `private-fix-chain` (which also
  waits for the disclosure check), then `private-fix-landing`.

The scheduler files one issue per planned child when the design merges and
closes issue #1024; the work continues in those issues. Until the private
path is live, the daily notice lists each exploitable or doubtful finding
with its severity and a proposed fix.
