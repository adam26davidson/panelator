import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir, loadConfig } from "../src/config.ts";
import { checkLane, countMinutes, laneReady, laneTick, minutesRecovery, observe, pushMain, readLane, recoverActionsOff } from "../src/lanes/core.ts";
import { ensureLaneClone, lanes } from "../src/lanes/lane.ts";
import { statePaths } from "../src/state/paths.ts";
import { job, laneWorld, PRIV, PUB, run, sha } from "./helpers/lane-world.ts";
import { stringify } from "yaml";
import { writeFileSync } from "node:fs";

const MIN = 60_000;

describe("spec 550 AC-1: the setting", () => {
  const load = (extra: object) => {
    const dir = mkdtempSync(join(tmpdir(), "lane-cfg-"));
    const base = loadConfig(join(agentsDir, "scheduler.yaml")) as unknown as Record<string, unknown>;
    const raw = { repo: "o/r", maintainer: "o", app: { id: 1, installation_id: 2, bot_login: "b[bot]" }, ...extra };
    void base;
    writeFileSync(join(dir, "c.yaml"), stringify(raw));
    return loadConfig(join(dir, "c.yaml"));
  };
  it("reads the block with its defaults, and none without it", () => {
    expect(load({ private_lane: { repo: "o/p" } }).private_lane).toEqual({ repo: "o/p", actions_minutes: 2000, usd_per_minute: 0.008, funds_request_usd: 25 });
    expect(load({ private_lane: { repo: "o/p", actions_minutes: 3000, funds_request_usd: 10 } }).private_lane).toMatchObject({ actions_minutes: 3000, funds_request_usd: 10 });
    expect(load({}).private_lane).toBeUndefined();
  });
  it("throws for a repo that is not owner/name, not the maintainer's, or the public one", () => {
    expect(() => load({ private_lane: { repo: "p" } })).toThrow(/owner\/name/);
    expect(() => load({ private_lane: { repo: "x/p" } })).toThrow(/maintainer/);
    expect(() => load({ private_lane: { repo: "O/R" } })).toThrow(/maintainer/);
    expect(() => load({ private_lane: { repo: "o/R" } })).toThrow(/differ/);
  });
  it("the committed config sets the repository alone", () => {
    expect(loadConfig(join(agentsDir, "scheduler.yaml")).private_lane).toEqual({ repo: "adam26davidson/panelator-security", actions_minutes: 2000, usd_per_minute: 0.008, funds_request_usd: 25 });
    expect(readFileSync(join(agentsDir, "scheduler.yaml"), "utf8")).toContain("private_lane: { repo: adam26davidson/panelator-security }");
  });
});

describe("spec 550 AC-2: the lanes", () => {
  it("maps the public and the private lane, the private only when set", () => {
    const p = statePaths("/s");
    expect(p.privateLaneToken).toBe("/s/lanes/private/token.json");
    expect(p.privateLaneState).toBe("/s/lanes/private/lane.json");
    expect(p.privateLaneMinutes).toBe("/s/lanes/private/actions-minutes.jsonl");
    const l = lanes({ repo: "o/r", private_lane: { repo: "o/p", actions_minutes: 1, usd_per_minute: 1, funds_request_usd: 1 } }, p, "/repo");
    expect(l.public).toEqual({ name: "public", repo: "o/r", repoDir: "/repo", worktrees: "/s/worktrees", records: p, tokenFile: "/s/token.json" });
    expect(l.private).toMatchObject({ name: "private", repo: "o/p", repoDir: "/s/lanes/private/repo", worktrees: "/s/lanes/private/worktrees", tokenFile: "/s/lanes/private/token.json" });
    expect(l.private!.records.claims).toBe("/s/lanes/private/state/claims");
    expect(lanes({ repo: "o/r" }, p, "/repo").private).toBeUndefined();
  });
  it("creates the clone once, with origin and public set, and refuses another origin without changing it", async () => {
    const root = mkdtempSync(join(tmpdir(), "lane-clone-"));
    const lane = lanes({ repo: "o/r", private_lane: { repo: "o/p", actions_minutes: 1, usd_per_minute: 1, funds_request_usd: 1 } }, statePaths(root), join(root, "pub")).private!;
    await ensureLaneClone(lane, join(root, "pub"));
    await ensureLaneClone(lane, join(root, "pub"));
    const remote = (n: string) => execFileSync("git", ["remote", "get-url", n], { cwd: lane.repoDir, encoding: "utf8" }).trim();
    expect(remote("origin")).toBe("https://github.com/o/p.git");
    expect(remote("public")).toBe(join(root, "pub"));
    execFileSync("git", ["remote", "set-url", "origin", "https://github.com/o/r.git"], { cwd: lane.repoDir });
    await expect(ensureLaneClone(lane, join(root, "pub"))).rejects.toThrow(/origin/);
    expect(remote("origin")).toBe("https://github.com/o/r.git");
    expect(existsSync(lane.worktrees)).toBe(false);
  });
});

describe("spec 550 AC-6, AC-7: readiness, reported once per change", () => {
  it("sets each state from the repository and the mint", async () => {
    const w = laneWorld();
    const state = async () => { await checkLane(w.ctx); return (await readLane(w.paths)).state; };
    expect(await state()).toBe("ready");
    expect(await laneReady(w.ctx)).toBe(true);
    w.s.repo.status = 404; expect(await state()).toBe("missing");
    w.s.repo = { status: 200, private: false, has_issues: true }; expect(await state()).toBe("public");
    w.s.repo = { status: 200, private: true, has_issues: false }; expect(await state()).toBe("issues-off");
    w.s.repo = { status: 403, private: true, has_issues: true }; expect(await state()).toBe("unreachable");
    w.s.repo = { status: 200, private: true, has_issues: true }; w.s.mintStatus = 422; expect(await state()).toBe("unreachable");
    w.s.mintStatus = 201; expect(await state()).toBe("ready");
    expect(await laneReady(w.ctx)).toBe(true);
  });
  it("a network error or a 5xx leaves the state as it was", async () => {
    const w = laneWorld();
    await checkLane(w.ctx);
    w.s.repo.status = 502;
    expect(await checkLane(w.ctx)).toBe("transient");
    expect((await readLane(w.paths)).state).toBe("ready");
  });
  it("sends one notice per change: missing, missing, public, ready, ready is three notices", async () => {
    const w = laneWorld();
    w.s.repo.status = 404; await checkLane(w.ctx); await checkLane(w.ctx);
    w.s.repo = { status: 200, private: false, has_issues: true }; await checkLane(w.ctx);
    w.s.repo = { status: 200, private: true, has_issues: true }; await checkLane(w.ctx); await checkLane(w.ctx);
    expect(w.notices.map((n) => n.label)).toEqual(["private-lane-missing", "private-lane-public", "private-lane-ready"]);
    expect(w.notices[0]!.text).toContain("1. On GitHub, create a new repository");
    expect(w.notices[0]!.text).toContain("3. Open the account's Settings");
    expect(w.notices[0]!.text).not.toContain("2. Leave its settings");
    expect(w.notices[1]!.text).toContain("1. On GitHub");
    expect(w.notices[1]!.text).not.toContain("3. Open");
    expect(w.notices.every((n) => n.gate === "infra")).toBe(true);
    expect(w.cleared).toEqual(["private-lane-", "private-lane-", "private-lane-"]);
  });
  it("a restart sends nothing again", async () => {
    const w = laneWorld();
    w.s.repo.status = 404; await checkLane(w.ctx);
    await checkLane(w.ctx);
    expect(w.notices).toHaveLength(1);
  });
});

describe("spec 550 AC-8: the private main on demand, never to a public repository", () => {
  it("refuses a public repository without starting git, and removes the token", async () => {
    const w = laneWorld();
    await w.ctx.writeToken();
    w.s.repo.private = false;
    expect(await pushMain(w.ctx)).toMatchObject({ pushed: false });
    expect(w.gitCalls).toEqual([]);
    expect(w.tokenExists()).toBe(false);
    expect((await readLane(w.paths)).state).toBe("public");
  });
  it("refuses a commit that does not contain the public head, and a transient read, with no git process", async () => {
    const w = laneWorld();
    w.s.descends = false;
    expect(await pushMain(w.ctx, sha("b"))).toMatchObject({ pushed: false });
    w.s.descends = true; w.s.repo.status = 500;
    expect(await pushMain(w.ctx)).toMatchObject({ pushed: false });
    expect(w.gitCalls).toEqual([]);
  });
  it("fetches the commit from public and pushes it to refs/heads/main alone, with the lease on the private main read", async () => {
    const w = laneWorld();
    w.s.main = sha("9");
    expect(await pushMain(w.ctx, sha("b"))).toEqual({ pushed: true });
    const git = w.gitCalls.map((c) => c.join(" "));
    expect(git).toContain(`fetch --no-tags public ${sha("b")} TOKEN_FILE=${w.paths.privateLaneToken}`);
    const pushes = w.gitCalls.filter((c) => c[0] === "push");
    expect(pushes).toEqual([["push", `--force-with-lease=main:${sha("9")}`, "origin", `${sha("b")}:refs/heads/main`, `TOKEN_FILE=${w.paths.privateLaneToken}`]]);
    expect((await readLane(w.paths)).pending).toMatchObject({ commit: sha("b"), ci_seen: false });
  });
  it("uses an empty lease when there is no private main", async () => {
    const w = laneWorld();
    await pushMain(w.ctx);
    expect(w.gitCalls.find((c) => c[0] === "push")![1]).toBe("--force-with-lease=main:");
  });
});

describe("spec 550 AC-9: workflows, the runs a push starts, and the way out of actions-off", () => {
  it("disables every workflow but ci.yml and cancels the push's unfinished runs, never a pull request's", async () => {
    const w = laneWorld();
    await pushMain(w.ctx);
    w.s.runs = [run(10, { status: "in_progress", conclusion: null }), run(11, { status: "queued", conclusion: null, path: ".github/workflows/hil.yml" }), run(12, { status: "in_progress", conclusion: null, event: "pull_request" }), run(13, { status: "in_progress", conclusion: null, head_sha: sha("c") })];
    w.s.workflows[0]!.state = "disabled_manually";
    await observe(w.ctx);
    expect(w.s.disabled).toEqual([2]);
    expect(w.s.workflows.find((x) => x.id === 1)!.state).toBe("active");
    expect(w.s.cancelled).toEqual([10, 11]);
  });
  it("after ten minutes without a ci.yml run the state is actions-off, and the token of a ready lane is kept", async () => {
    const w = laneWorld();
    await checkLane(w.ctx);
    await pushMain(w.ctx);
    w.advance(11 * MIN);
    await observe(w.ctx);
    const f = await readLane(w.paths);
    expect(f.state).toBe("actions-off");
    expect(f.pending).toBeNull();
    expect(w.notices.at(-1)!.label).toBe("private-lane-actions-off");
    expect(w.notices.at(-1)!.text).toContain("2. Leave its settings");
  });
  it("actions-off with a differing public head: one push with a temporary token, ready once the run is listed, token gone", async () => {
    const w = laneWorld();
    w.s.main = sha("9");
    await checkLane(w.ctx);
    await pushMain(w.ctx); w.advance(11 * MIN); await observe(w.ctx);
    expect((await readLane(w.paths)).state).toBe("actions-off");
    w.gitCalls.length = 0;
    w.s.publicHead = sha("d");
    w.s.onPush = (c) => { w.s.runs = [run(20, { head_sha: c, status: "in_progress", conclusion: null })]; };
    await recoverActionsOff(w.ctx);
    expect(w.gitCalls.filter((c) => c[0] === "push")).toHaveLength(1);
    expect(w.tokenExists()).toBe(true);
    await observe(w.ctx);
    expect((await readLane(w.paths)).state).toBe("ready");
    w.advance(11 * MIN);
    await observe(w.ctx);
    expect(w.tokenExists()).toBe(false);
    expect((await readLane(w.paths)).pending).toBeNull();
    expect(w.s.cancelled).toContain(20);
  });
  it("actions-off with equal heads pushes nothing and the state stays", async () => {
    const w = laneWorld();
    await checkLane(w.ctx);
    await pushMain(w.ctx); w.advance(11 * MIN); await observe(w.ctx);
    w.gitCalls.length = 0;
    w.s.main = w.s.publicHead;
    await recoverActionsOff(w.ctx);
    expect(w.gitCalls).toEqual([]);
    expect((await readLane(w.paths)).state).toBe("actions-off");
  });
});

describe("spec 550 AC-10: minutes counted, and a refusal is a funds request", () => {
  const ledger = (w: ReturnType<typeof laneWorld>) => readFileSync(w.paths.privateLaneMinutes, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  it("rounds each job up to a whole minute and counts a run once", async () => {
    const w = laneWorld();
    w.s.runs = [run(1)];
    w.s.jobs["1"] = [job(61), job(60), job(1)];
    await countMinutes(w.ctx);
    await countMinutes(w.ctx);
    expect(ledger(w)).toEqual([{ run_id: 1, attempt: 1, path: ".github/workflows/ci.yml", event: "push", month: "2026-12", minutes: 2 + 1 + 1 }]);
  });
  it("sends the 80% notice once a month", async () => {
    const w = laneWorld();
    w.s.runs = [run(1), run(2)];
    w.s.jobs["1"] = [job(60 * 1600)];
    w.s.jobs["2"] = [job(60 * 10)];
    await countMinutes(w.ctx);
    w.s.runs.push(run(3));
    w.s.jobs["3"] = [job(60)];
    await countMinutes(w.ctx);
    expect(w.notices.filter((n) => n.label === "private-lane-minutes-80")).toHaveLength(1);
    expect(w.notices[0]!.text).toContain("1610");
    expect(w.notices[0]!.text).toContain("2000");
  });
  it("turns a job GitHub refused to start into one funds notice, and a re-run that starts clears it", async () => {
    const w = laneWorld();
    await checkLane(w.ctx);
    const refused = job(0, { started_at: null, completed_at: null, conclusion: "failure", runner_name: null, steps: [] });
    w.s.runs = [run(5, { conclusion: "failure" })];
    w.s.jobs["5"] = [refused];
    await countMinutes(w.ctx);
    await countMinutes(w.ctx);
    expect((await readLane(w.paths)).state).toBe("minutes");
    const funds = w.notices.filter((n) => n.contact?.kind === "funds");
    expect(funds).toHaveLength(1);
    expect(funds[0]).toMatchObject({ gate: "infra", label: "private-lane-minutes", contact: { kind: "funds", request: { type: "funds", amount_usd: 25 } } });
    expect(String(funds[0]!.contact!.request!.purpose)).toContain("0.008");
    expect(String(funds[0]!.contact!.request!.charter_goal)).toContain("secure production-grade product");
    expect(w.tokenExists()).toBe(false);
    await minutesRecovery(w.ctx);
    expect(w.s.reruns).toEqual([5]);
    expect((await readLane(w.paths)).state).toBe("minutes");
    w.s.jobs["5"] = [job(30)];
    await minutesRecovery(w.ctx);
    expect((await readLane(w.paths)).state).toBe("ready");
    expect(w.notices.at(-1)!.label).toBe("private-lane-ready");
  });
});

describe("spec 550 AC-11: the lane starts no chain", () => {
  it("a day's ticks make only the requests of AC-6 to AC-10", async () => {
    const w = laneWorld();
    w.s.main = sha("9");
    for (let i = 0; i < 40; i++) { await laneTick(w.ctx); w.advance(45_000); }
    w.advance(24 * 60 * MIN);
    await laneTick(w.ctx);
    const allowed = /^(GET repo|GET main|POST mint|GET workflows|PUT (en|dis)able \d+|GET runs.*|POST cancel \d+|GET jobs \d+|POST rerun \d+)$/;
    expect(w.requests.filter((r) => !allowed.test(r))).toEqual([]);
    expect(w.requests.filter((r) => r === "GET repo").length).toBe(2);
    expect(w.gitCalls).toEqual([]);
    expect(existsSync(w.paths.privateLaneWorktrees)).toBe(false);
    expect(existsSync(w.paths.privateLaneRecords)).toBe(false);
    expect(await laneReady(w.ctx)).toBe(true);
  });
});
