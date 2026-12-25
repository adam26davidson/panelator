// Spec 457: a coherent synthetic scheduler state root, built under a directory the caller names (always under the
// temporary directory). Nothing here reads a real state directory.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { initialChainState } from "../../src/chain/machine.ts";
import { writeBlocked } from "../../src/state/blocked.ts";
import { writeClaim } from "../../src/state/claims.ts";
import { ensureStateDirs, statePaths, type StatePaths } from "../../src/state/paths.ts";
import { writePaused } from "../../src/state/paused.ts";

export const HEAD = (n: number): string => n.toString(16).padStart(40, "0");
export const TREE_A = "a".repeat(40);
export const TREE_B = "b".repeat(40);
export const SECRET_TEXT = "SECRET-OUTBOX-TEXT-do-not-print";
export const PARTY_NAME = "github:secret-party-name";

export const tempRoot = (prefix = "panelator-test-synth-"): string => mkdtempSync(join(tmpdir(), prefix));

export function put(root: string, rel: string, data: string | Buffer): void {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, data);
}

export const ev = (id: string, at = "2026-12-01T00:00:00Z"): string => `${JSON.stringify({ id, at, kind: "test", payload: {} })}\n`;

/**
 * Claims 1 (open PR 101 at HEAD(1), pending actions) and 2 (no PR), a paused record for 3 (PR 103), a blocked record for 4
 * (PR 104), an outbox of two entries, a sent record, a pending Telegram journal, one approved party, a scope decision, a
 * console change without an outcome, console deploy records, two event files, a questions log, an action log, a parameter
 * history, saved patches, and the files the capture's plan names.
 */
export async function buildSyntheticState(root: string): Promise<StatePaths> {
  const paths = statePaths(root);
  await ensureStateDirs(paths);
  const now = "2026-12-20T10:00:00Z";
  const claim = (issue: number, over: Record<string, unknown> = {}) => writeClaim(paths, { issue, state: { ...initialChainState(issue), stage: "verify", ...(issue === 1 ? { pr: { number: 101, head_sha: HEAD(1) } } : {}) }, worktree: join(root, "worktrees", String(issue)), started_at: now, last_activity_at: now, run_id: null, ...over } as never);
  await claim(1, { pendingActions: [{ type: "verify" }] });
  await claim(2);
  await writePaused(paths, { issue: 3, phase: "paused", state: { ...initialChainState(3), stage: "paused", askingStage: "plan", question: { kind: "technical", question: "Which?", options: [{ label: "a", cost: "c" }, { label: "b", cost: "d" }], recommendation: "a" }, pr: { number: 103, head_sha: HEAD(3) } } as never, question: { kind: "technical", question: "Which?", options: [{ label: "a", cost: "c" }, { label: "b", cost: "d" }], recommendation: "a" }, asking_stage: "plan", nonce: "n3", question_comment_id: 5, asked_at: now, reminded: false, answer: null, reply_comment_id: null });
  await writeBlocked(paths, { issue: 4, state: { ...initialChainState(4), stage: "verify", pr: { number: 104, head_sha: HEAD(4) } }, worktree: join(root, "worktrees", "4"), since: now, condition: { kind: "issues", issues: [9], main_sha: HEAD(9) }, pr: { number: 104, head_sha: HEAD(4) } });
  put(root, "telegram/outbox.json", JSON.stringify([
    { identity: "1:gate:one", issue: 1, gate: "gate", label: "one", text: SECRET_TEXT, queued_at: now, repeats: 0 },
    { identity: "2:gate:two", issue: 2, gate: "gate", label: "two", text: SECRET_TEXT, queued_at: now, repeats: 0 },
  ]));
  put(root, "notify/sent.json", JSON.stringify({ "5:gate:sent": now }));
  put(root, "telegram/pending.json", JSON.stringify({ selection: { list_message_id: 3, text: "pick", at: now }, handled: [], answered: [] }));
  put(root, "contacts/parties.json", JSON.stringify([{ party: PARTY_NAME, channel: "github-mention", approved_at: now, question_comment_id: 1, issue: 3 }]));
  put(root, "contacts/scope.json", JSON.stringify({ asked: null, decision: { found: { installations: [1], repository_selection: "all", repositories: null }, until: "2027-01-01", until_issue: null, recorded_at: now, by: "command" } }));
  put(root, "console/changes.jsonl", `${JSON.stringify({ id: 1, at: now, by: "me", kind: "set", args: {}, status: "pending" })}\n`);
  put(root, "console/deploy.json", JSON.stringify({ commit: HEAD(7), console_tree: TREE_A, deployed_at: now }));
  put(root, "main-checks.json", "{}\n");
  put(root, "events/2026-11.jsonl", ev("e1") + ev("e2"));
  put(root, "events/2026-12.jsonl", ev("e3") + ev("e4") + ev("e5"));
  put(root, "questions/log.jsonl", `${JSON.stringify({ at: now, kind: "asked", issue: 3 })}\n`);
  put(root, "actions/log.jsonl", `${JSON.stringify({ id: "a1", at: now })}\n`);
  put(root, "parameters/history.jsonl", `${JSON.stringify({ at: now, name: "slots", value: 1 })}\n`);
  put(root, "escalations/1.json", JSON.stringify({ issue: 1 }));
  put(root, "patches/issue-1.patch", "diff --git a/x b/x\n+saved\n");
  put(root, "parameters.json", "{}\n");
  return paths;
}

/** Every file and directory under a root with its size and bytes, to compare before and after. */
export function snapshotTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { out[`${relative(root, p)}/`] = ""; walk(p); } else out[relative(root, p)] = `${statSync(p).size}:${readFileSync(p).toString("hex")}`;
    }
  };
  walk(root);
  return out;
}
