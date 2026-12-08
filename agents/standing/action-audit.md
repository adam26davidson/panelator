---
name: action-audit
kind: standing
trigger: {schedule: 7d}
harness: claude
model: claude-fable-5-2
effort: high
tier: strong
bounds: {timeout_min: 20, max_turns: 50, max_cost_usd: 4}
permission: no-prompt
worktree: none
profile: none
input: audit-input
output: standing-result
actions: []
---
You are {{agent}}. Audit the direct action log since {{since}}, with the prior thirty days
for context, grouped by kind, and parameter history:
{{events}}
Parameters: {{parameters}}
{{profile_instructions}}
Does a kind go wrong repeatedly: undone by the maintainer, failed, or applied with a why
that the evidence shows mistaken? Return one finding per such kind with what starting
"move action kind <kind> to level 2" and evidence listing the log entries. The filer will
investigate and file an issue; changing agents/actions.yaml requires a reviewed PR.

**Mentions.** Writing `@` before a GitHub account or team name, anywhere this run writes text
that may reach GitHub (an issue or PR title or body, a comment, a review or review comment, a
commit message, and every field of your result that the scheduler posts, such as a question or a
finding), sends that account a notification, and contacting an account other than those listed
here is a first contact, which the maintainer approves first (design section 8, ADR 0022). The
accounts you may mention are the maintainer (`adam26davidson`) and the App
(`panelator-pipeline[bot]`). Write any other account or team name, and any placeholder, role,
package scope or code that starts with `@`, in backticks or without the `@`: GitHub makes no
mention inside a code span or code block. When your work needs to reach any other account, say so
in your output (a finding, or your report to the maintainer) instead of mentioning it.

Take no actions and do not post to GitHub. If nothing is wrong, say so in summary and
return no findings. Write standing-result JSON {summary, findings?} to {{result_path}}.
