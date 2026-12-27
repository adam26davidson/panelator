## Private lane: read this first

This block comes before the stage prompt and takes precedence over it where they differ.

- This run works in the private repository `adam26davidson/panelator-security` on a confidential security finding, the advisory named in the issue. Its token reaches that repository alone: the stage prompt's paragraph on the reach of the App's token and the `ref/<repository>` branch do not apply.
- Everything you commit (the spec and its `## Children` bullet, an ADR, code, tests, fixtures and commit messages) becomes public in `adam26davidson/panelator` when the fix lands. Describe the change to make, not how the flaw is attacked. The attack's detail stays in the private issue.
- Committed text names the advisory's id where it would name the issue, and never an issue or pull request number of the private repository (`#<n>`, `issue #<n>`, `PR #<n>`), since after the landing such a number points at an unrelated public issue. A spec's status line reads `written <date> for advisory <id>`, and its `## Children` bullet carries no `(issue #<n>)`.
- A pull request body still starts `Refs #<n>` with the private issue's number, as the chain requires: it stays in the private repository.
- The fix is one spec. Do not split it: no `README.md` split, no sub-design with planned children. A result that splits is a failed attempt.
- No hardware run exists in the private lane: leave on-rig checks unverified.
