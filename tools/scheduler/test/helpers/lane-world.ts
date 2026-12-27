import { existsSync, mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { LaneApi, LaneJob, LaneRun, LaneWorkflow } from "../../src/lanes/api.ts";
import type { LaneCtx } from "../../src/lanes/core.ts";
import { lanes } from "../../src/lanes/lane.ts";
import type { Notification } from "../../src/notify/types.ts";
import { statePaths } from "../../src/state/paths.ts";

export const PUB = "o/panelator", PRIV = "o/panelator-security";
export const sha = (c: string) => c.repeat(40);

/** A mocked private repository and the scheduler's context over it; `requests` records every call the lane makes. */
export function laneWorld(o: { start?: Date } = {}) {
  const root = mkdtempSync(join(tmpdir(), "lane-"));
  const paths = statePaths(root);
  let clock = o.start ?? new Date("2026-12-27T00:00:00Z");
  const requests: string[] = [];
  const gitCalls: string[][] = [];
  const notices: Notification[] = [];
  const cleared: string[] = [];
  const s = {
    repo: { status: 200 as number, private: true, has_issues: true } as { status: number; private: boolean; has_issues: boolean },
    mintStatus: 201,
    main: null as string | null,
    workflows: [{ id: 1, path: ".github/workflows/ci.yml", state: "active" }, { id: 2, path: ".github/workflows/hil.yml", state: "active" }] as LaneWorkflow[],
    runs: [] as LaneRun[],
    jobs: {} as Record<string, LaneJob[]>,
    publicHead: sha("a"),
    descends: true,
    disabled: [] as number[], cancelled: [] as number[], reruns: [] as number[],
    onPush: (_commit: string) => {},
  };
  const err = (status: number) => Object.assign(new Error(`status ${status}`), { status });
  const api: LaneApi = {
    async repo() { requests.push("GET repo"); if (s.repo.status !== 200) throw err(s.repo.status); return { private: s.repo.private, has_issues: s.repo.has_issues }; },
    async mainSha() { requests.push("GET main"); return s.main; },
    async workflows() { requests.push("GET workflows"); return s.workflows; },
    async disableWorkflow(id) { requests.push(`PUT disable ${id}`); s.disabled.push(id); s.workflows = s.workflows.map((w) => (w.id === id ? { ...w, state: "disabled_manually" } : w)); },
    async enableWorkflow(id) { requests.push(`PUT enable ${id}`); s.workflows = s.workflows.map((w) => (w.id === id ? { ...w, state: "active" } : w)); },
    async runs(q) { requests.push(`GET runs ${q.status ?? ""}${q.headSha ?? ""}`); return s.runs.filter((r) => (!q.headSha || r.head_sha === q.headSha) && (!q.status || r.status === q.status) && (!q.event || r.event === q.event)); },
    async cancelRun(id) { requests.push(`POST cancel ${id}`); s.cancelled.push(id); },
    async jobs(id, attempt) { requests.push(`GET jobs ${id}`); return s.jobs[`${id}/${attempt ?? "latest"}`] ?? s.jobs[String(id)] ?? []; },
    async rerunFailed(id) { requests.push(`POST rerun ${id}`); s.reruns.push(id); },
  };
  const cfg = { repo: PRIV, actions_minutes: 2000, usd_per_minute: 0.008, funds_request_usd: 25 };
  const lane = lanes({ repo: PUB, private_lane: cfg }, paths, join(root, "public-clone")).private!;
  const ctx: LaneCtx = {
    cfg, lane, paths, api,
    async mint() { requests.push("POST mint"); if (s.mintStatus >= 400) throw err(s.mintStatus); },
    async writeToken() { mkdirSync(dirname(paths.privateLaneToken), { recursive: true }); writeFileSync(paths.privateLaneToken, JSON.stringify({ token: "t", expires_at: "2099-01-01T00:00:00Z" })); },
    async removeToken() { const { rmSync } = await import("node:fs"); rmSync(paths.privateLaneToken, { force: true }); },
    notifier: { async notify(n) { notices.push(n); return { channel: "log" }; }, async clear(sel) { cleared.push(sel.labelPrefix ?? sel.label ?? ""); } },
    now: () => clock,
    log: () => {},
    local: { publicHead: async () => s.publicHead, containsHead: async () => s.descends },
    async git(_cwd, args, env) {
      gitCalls.push([...args, `TOKEN_FILE=${env.PANELATOR_TOKEN_FILE}`]);
      if (args[0] === "remote") return `https://github.com/${PRIV}.git\n`;
      if (args[0] === "push") s.onPush(String(args[3]).split(":")[0]!);
      return "";
    },
    gitEnv: () => ({ PANELATOR_TOKEN_FILE: paths.privateLaneToken }),
  };
  return { root, paths, ctx, s, requests, gitCalls, notices, cleared, tokenExists: () => existsSync(paths.privateLaneToken), advance: (ms: number) => { clock = new Date(clock.getTime() + ms); }, setNow: (d: Date) => { clock = d; } };
}

export const run = (id: number, extra: Partial<LaneRun> = {}): LaneRun => ({ id, path: ".github/workflows/ci.yml", event: "push", head_sha: sha("a"), status: "completed", conclusion: "success", run_attempt: 1, updated_at: "2026-12-27T00:30:00Z", ...extra });
export const job = (seconds: number, extra: Partial<LaneJob> = {}): LaneJob => ({ started_at: "2026-12-27T00:00:00Z", completed_at: new Date(Date.parse("2026-12-27T00:00:00Z") + seconds * 1000).toISOString(), conclusion: "success", runner_name: "r", steps: [{}], ...extra });
