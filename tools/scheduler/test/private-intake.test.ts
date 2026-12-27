import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holders, PRIVATE_HOLDER, type NumberDeps } from "../src/chain/numbers.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { readAdvisoryHistory, readAdvisoryLedger, type AdvisoryRow } from "../src/filer/advisory-ledger.ts";
import { ensureLaneDirs, LANE_RECORD_KEYS, laneDriverDeps, lanePaths } from "../src/lanes/chain-deps.ts";
import { privateIntake, privateMarker, type IntakeCtx } from "../src/lanes/intake.ts";
import { lanes } from "../src/lanes/lane.ts";
import type { LaneCtx } from "../src/lanes/private.ts";
import { listBlocked } from "../src/state/blocked.ts";
import { listClaims, readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { readLedger, writeLedger } from "../src/state/ledger.ts";
import { listPaused } from "../src/state/paused.ts";
import { ensureStateDirs, statePaths, type StatePaths } from "../src/state/paths.ts";
import type { DriverDeps } from "../src/chain/driver.ts";
import type { IssueData } from "../src/types.ts";

let root: string;
let paths: StatePaths;
let records: StatePaths;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "panelator-test-intake-"));
  paths = statePaths(root);
  records = lanePaths(paths, { records: statePaths(paths.privateLaneRecords), worktrees: paths.privateLaneWorktrees });
  await ensureLaneDirs(records);
  await ensureStateDirs(paths);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const row = (id: string, severity: AdvisoryRow["severity"], created_at: string, extra: Partial<AdvisoryRow> = {}): AdvisoryRow => ({
  id, ref: `ref-${id}`, title: `Title ${id}`, severity, paths: ["tools/x.ts"], created_at, state: "waiting", at: created_at, by: "disclosure-check", proposed_fix: `fix ${id}`, ...extra,
});
async function ledger(rows: AdvisoryRow[]): Promise<void> {
  await mkdir(dirname(paths.advisoryLedger), { recursive: true });
  await writeFile(paths.advisoryLedger, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function fakeGh(issues: IssueData[] = []) {
  const calls: string[] = [];
  let next = 3;
  const gh = {
    calls,
    issues,
    listIssues: async () => { calls.push("list"); return issues; },
    createIssue: async (title: string, body: string, labels: string[]) => {
      calls.push(`create ${title}`);
      const n = next++;
      issues.push({ number: n, title, author: "bot[bot]", body, labels, labelEvents: [], createdAt: "t", state: "open" });
      return n;
    },
    addLabels: async (n: number, l: string[]) => { calls.push(`label ${n} ${l.join(",")}`); },
    ensureLabels: async (l: string[]) => { calls.push(`ensure ${l.join(",")}`); },
    setIssueBody: async (n: number, body: string) => { calls.push(`body ${n}`); const i = issues.find((x) => x.number === n); if (i) i.body = body; },
  };
  return gh;
}

function ctx(gh: ReturnType<typeof fakeGh>, opts: { ready?: boolean; push?: boolean } = {}): IntakeCtx {
  return {
    lane: { paths } as unknown as LaneCtx,
    records, gh, botLogin: "bot[bot]",
    ensureWorktree: async (n) => ({ path: join(records.worktrees, `issue-${n}`) }),
    now: () => new Date("2026-12-28T00:00:00Z"), log: () => {},
    ready: async () => opts.ready ?? true,
    push: async () => { gh.calls.push("pushMain"); return opts.push === false ? { pushed: false, reason: "refused" } : { pushed: true }; },
  };
}

describe("spec 558 AC-1: privateIntake", () => {
  it("takes the most severe, oldest takeable row, pushes main before filing, and files nothing while the row is private", async () => {
    await ledger([
      row("A", "high", "2026-12-03T00:00:00Z"),
      row("B", "critical", "2026-12-02T00:00:00Z"),
      row("C", "high", "2026-12-01T00:00:00Z"),
      row("D", "critical", "2026-12-01T00:00:00Z", { reason: "abandoned: earlier", private_issue: 99 }),
    ]);
    const gh = fakeGh();
    expect(await privateIntake(ctx(gh))).toEqual({ taken: "B" });
    expect(gh.calls.indexOf("pushMain")).toBeLessThan(gh.calls.indexOf("create Security fix: Title B"));
    expect(gh.calls).toContain("ensure class:bug,validated");
    expect(gh.issues[0]!.body).toContain(privateMarker("B"));
    expect(gh.issues[0]!.body).toContain("confidential");
    const c = await readClaim(records, 3);
    expect(c?.state.privateLane).toBe(true);
    expect(c?.state.advisoryId).toBe("B");
    expect(c?.worktree.startsWith(paths.privateLaneWorktrees)).toBe(true);
    expect(await readClaim(paths, 3)).toBeNull();
    expect(gh.calls).toContain("label 3 in-progress");
    const b = (await readAdvisoryLedger(paths)).find((r) => r.id === "B")!;
    expect(b).toMatchObject({ state: "private", by: "private-chain", private_issue: 3, proposed_fix: "fix B" });
    gh.calls.length = 0;
    expect(await privateIntake(ctx(gh))).toEqual({ taken: null });
    expect(gh.calls).toEqual([]);
  });

  it("finds the issue an earlier failed tick filed by its marker and files no second one", async () => {
    await ledger([row("B", "critical", "2026-12-02T00:00:00Z")]);
    const gh = fakeGh([{ number: 8, title: "Security fix: Title B", author: "bot[bot]", body: `x\n${privateMarker("B")}`, labels: [], labelEvents: [], createdAt: "t", state: "open" }]);
    expect(await privateIntake(ctx(gh))).toEqual({ taken: "B" });
    expect(gh.calls.some((c) => c.startsWith("create"))).toBe(false);
    expect((await readClaim(records, 8))?.state.advisoryId).toBe("B");
  });

  it("does nothing when the lane is not ready or pushMain refuses", async () => {
    await ledger([row("B", "critical", "2026-12-02T00:00:00Z")]);
    const gh = fakeGh();
    expect(await privateIntake(ctx(gh, { ready: false }))).toEqual({ taken: null });
    expect(gh.calls).toEqual([]);
    expect(await privateIntake(ctx(gh, { push: false }))).toEqual({ taken: null });
    expect(gh.calls.some((c) => c.startsWith("create"))).toBe(false);
    expect(await listClaims(records)).toEqual([]);
    expect((await readAdvisoryLedger(paths))[0]!.state).toBe("waiting");
  });
});

describe("spec 558 AC-14: the retry of an abandoned fix", () => {
  it("is taken first once the label is removed, drops the Spec: line and the carried prMerged", async () => {
    await ledger([
      row("A", "critical", "2026-12-01T00:00:00Z"),
      row("D", "low", "2026-12-05T00:00:00Z", { reason: "abandoned: bounds", private_issue: 4 }),
    ]);
    await writeLedger(records, 4, { ...initialChainState(4), prMerged: true });
    const issue: IssueData = { number: 4, title: "Security fix: Title D", author: "bot[bot]", body: `x\nSpec: specs/700-fix/spec.md\n${privateMarker("D")}`, labels: ["abandoned"], labelEvents: [], createdAt: "t", state: "open" };
    const gh = fakeGh([issue]);
    // With the label still on, the abandoned row waits, and the next takeable row is taken.
    expect(await privateIntake(ctx(gh))).toEqual({ taken: "A" });
    await ledger([row("D", "low", "2026-12-05T00:00:00Z", { reason: "abandoned: bounds", private_issue: 4 })]);
    await rm(records.claims, { recursive: true, force: true });
    issue.labels = [];
    expect(await privateIntake(ctx(gh))).toEqual({ taken: "D" });
    expect(issue.body).not.toMatch(/^Spec:/m);
    const c = await readClaim(records, 4);
    expect(c?.state.prMerged).toBe(false);
    expect(c?.state.reserved).toEqual({ spec: null, adr: null });
    expect((await readLedger(records, 4))?.prMerged).toBeFalsy();
    const rows = await readAdvisoryHistory(paths);
    expect(rows.at(-1)).toMatchObject({ id: "D", state: "private", private_issue: 4 });
  });
});

describe("spec 558 AC-3: laneDriverDeps", () => {
  it("changes exactly the fourteen keys, with worktrees the lane's own directory", () => {
    const [pub, priv] = lanes({ repo: "adam26davidson/panelator", private_lane: { repo: "adam26davidson/panelator-security" } } as never, paths, "/repo");
    const deps = { cfg: { repo: pub!.repo, app: {} }, paths, repoDir: "/repo", gh: {}, fetchOrigin: async () => {} } as unknown as DriverDeps;
    expect(laneDriverDeps(deps, pub!)).toBe(deps);
    const gh = {} as never;
    const out = laneDriverDeps(deps, priv!, { octokit: {} as never, fetchOrigin: async () => {}, gh, pushedSha: async () => "abc" });
    const changed = (Object.keys(paths) as (keyof StatePaths)[]).filter((k) => out.paths[k] !== paths[k]).sort();
    expect(changed).toEqual([...LANE_RECORD_KEYS, "worktrees"].sort());
    expect(changed).toHaveLength(14);
    expect(out.paths.worktrees).toBe(paths.privateLaneWorktrees);
    for (const k of LANE_RECORD_KEYS) expect(out.paths[k].startsWith(paths.privateLaneRecords)).toBe(true);
    expect(out.cfg.repo).toBe("adam26davidson/panelator-security");
    expect(out.repoDir).toBe(paths.privateLaneClone);
    expect(out.tokenFile).toBe(paths.privateLaneToken);
    expect(out.gh).toBe(gh);
    expect(out.lane).toBe("private");
    expect(out.publicNumbers).toMatchObject({ repoDir: "/repo", paths });
    // AC-5: no HIL in the private lane; main's checks are read for the recorded public commit with the public client.
    expect(out.cfg.firmware).toBeUndefined();
    expect(out.publicMainChecks?.gh).toBe(deps.gh);
  });
});

describe("spec 558 AC-10: numbers held for both lanes", () => {
  const claim = (issue: number, spec: number | null, priv = false): Claim => ({
    issue, state: { ...initialChainState(issue), reserved: { spec, adr: null }, ...(priv ? { privateLane: true } : {}) }, worktree: "w", started_at: "2026-12-28T00:00:00Z", last_activity_at: "2026-12-28T00:00:00Z", run_id: null,
  });
  const deps = (): NumberDeps => ({
    repoDir: "/pub", paths, authors: ["bot"], mainFiles: async () => ["specs/001-a/spec.md"],
    gh: { openPullRequestsAddedFiles: async () => [] },
    listClaims, listPaused, listBlocked,
    privateLane: { repoDir: "/priv", paths: records, gh: { openPullRequestsAddedFiles: async () => [{ number: 7, added: ["docs/decisions/0009-x.md"] }] }, mainFiles: async () => ["specs/001-a/spec.md", "specs/700-secret-fix/spec.md"] },
  });

  it("a public reservation skips a private claim's number and the private main's spec, named only as the private lane", async () => {
    await writeClaim(records, claim(7, 701, true));
    await writeClaim(paths, claim(7, 702));
    const h = await holders(deps(), 7);
    expect(h.filter((x) => x.kind === "spec").map((x) => x.number).sort()).toEqual([1, 1, 700, 701]);
    expect(h.find((x) => x.number === 9)?.holder).toBe(PRIVATE_HOLDER);
    for (const x of h.filter((x) => x.number >= 700)) expect(x.holder).toBe(PRIVATE_HOLDER);
    expect(JSON.stringify(h)).not.toContain("secret");
  });

  it("a private reservation skips a public claim's number of the same issue number", async () => {
    await writeClaim(records, claim(7, 701, true));
    await writeClaim(paths, claim(7, 702));
    const h = await holders(deps(), { issue: 7, lane: "private" }, [7]);
    const specs = h.filter((x) => x.kind === "spec").map((x) => x.number);
    expect(specs).toContain(702);
    expect(specs).not.toContain(701);
    expect(h.some((x) => x.kind === "adr" && x.number === 9)).toBe(false);
  });
});

describe("spec 558 AC-13: the daily notice's private status", () => {
  it("reads the stage and the approval from the lane's claim", async () => {
    const { privateStatusOf } = await import("../src/lanes/intake.ts");
    const st = { ...initialChainState(5), stage: "merge" as const, privateLane: true, advisoryId: "B", awaiting_landing: { pr: 6, head_sha: "a".repeat(40), tree: "b".repeat(40) } };
    await writeClaim(records, { issue: 5, state: st, worktree: "w", started_at: "2026-12-28T00:00:00Z", last_activity_at: "2026-12-28T00:00:00Z", run_id: null });
    expect(await privateStatusOf(records, row("B", "high", "2026-12-01T00:00:00Z", { state: "private", private_issue: 5 }))).toEqual({ stage: "merge", approved: true });
    expect(await privateStatusOf(records, row("C", "high", "2026-12-01T00:00:00Z", { state: "private", private_issue: 9 }))).toBeUndefined();
  });
});
