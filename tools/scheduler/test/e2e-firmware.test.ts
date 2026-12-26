import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, defaultConfigPath } from "../src/config.ts";
import { confirmBoardBack, readBoard } from "../src/firmware/board.ts";
import { demoteByHand } from "../src/firmware/promote.ts";
import { readReleases } from "../src/firmware/releases.ts";
import type { StageRun } from "../src/adapters/types.ts";
import type { HilCheckRun, WorkflowRun } from "../src/github/types.ts";
import { listBlocked } from "../src/state/blocked.ts";
import { APPROVE, PLAN, agents, expectSettled, kinds, recordWorlds, repoFiles, specOf } from "./helpers/e2e-chain.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { HIL_WORKFLOW, hilRoutes, workflowRun } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { git } from "./helpers/repo-pair.ts";

// The recorded firmware chains of spec 070 section 6.
recordWorlds("e2e-firmware");

const FILE = "firmware/main/x.c";
const FIRMWARE_PLAN = { ...PLAN, tasks: [{ id: "T1", description: "d", files: [FILE] }] };

async function world(o: { workflow?: boolean; labels?: string[]; mainGains?: Record<string, string> } = {}) {
  let w!: ChainWorld;
  const a = agents(() => w);
  const files = { ...repoFiles({ spec: specOf([FILE]) }), ...(o.workflow === false ? {} : { [HIL_WORKFLOW]: "name: hil\n" }) };
  const results: Record<string, unknown[]> = { plan: [FIRMWARE_PLAN], implement: [o.mainGains ? (run: StageRun) => { const r = a.implement(9, { [FILE]: "int x;\n" })(run); w.moveMain(o.mainGains!); return r; } : a.implement(9, { [FILE]: "int x;\n" })], review: [APPROVE, APPROVE] };
  w = await chainWorld({ files, ...(o.labels ? { labels: o.labels } : {}), results });
  w.cfg.firmware = loadConfig(defaultConfigPath).firmware;
  const sent: string[] = [];
  w.deps.telegram = { sendReply: async (t: string) => sent.push(t) } as never;
  const hil: { runs: (sha: string) => HilCheckRun[] } = { runs: () => [] };
  const wruns: WorkflowRun[] = [];
  const releases: { tag_name: string; prerelease: boolean; draft: boolean; published_at: string }[] = [];
  const edits: unknown[] = [];
  w.gh.routes.unshift(
    ...hilRoutes((sha) => hil.runs(sha), () => wruns),
    { method: "GET", path: /^\/repos\/o\/r\/releases$/, reply: () => ({ body: releases }) },
    { method: "GET", path: /^\/repos\/o\/r\/git\/ref\/tags\/.+$/, reply: () => ({ body: { object: { type: "commit", sha: git(w.pair.origin, "rev-parse", "main").trim() } } }) },
    { method: "GET", path: /^\/repos\/o\/r\/releases\/tags\/.+$/, reply: () => ({ body: { id: 9 } }) },
    { method: "PATCH", path: /^\/repos\/o\/r\/releases\/9$/, reply: (_m, b) => { edits.push(b); return { body: {} }; } },
  );
  const rerun = () => w.writes().includes("POST /repos/o/r/actions/runs/900/rerun");
  const alerts = () => readFileSync(w.paths.serviceLog, "utf8").split("\n").filter((l) => l.includes('"board-alert"'));
  /** HIL runs on a PR's head only: main's head, which the release step reads, has none. */
  const onPr = (runs: () => HilCheckRun[]) => (sha: string) => (sha === git(w.pair.origin, "rev-parse", "main").trim() ? [] : runs());
  return { w, results, onPr, hil, wruns, sent, releases, edits, rerun, alerts };
}

describe("end to end: firmware (spec 070)", () => {
  it("waits for main to gain the HIL workflow, then verifies and merges", async () => {
    const { w, hil } = await world({ workflow: false });
    await w.tick();
    expect((await listBlocked(w.paths))[0]!.condition.kind).toBe("paths");
    expect(readFileSync(w.paths.findingsQueue, "utf8")).toContain("cannot be tested on the board");
    hil.runs = () => [hilRun(11, "pass")];
    w.moveMain({ [HIL_WORKFLOW]: "name: hil\n" });
    await w.tick();
    await expectSettled(w);
    expect(w.mergeRequests).toEqual([9]);
  }, 120_000);

  it("rebases a PR cut before main gained the HIL workflow, with no block (spec 293 AC-6)", async () => {
    const { w, hil, onPr } = await world({ workflow: false, mainGains: { [HIL_WORKFLOW]: "name: hil\n" } });
    hil.runs = onPr(() => [hilRun(11, "pass")]);
    for (let n = 0; n < 6 && w.mergeRequests.length === 0; n++) {
      await w.tick();
      expect(await listBlocked(w.paths)).toEqual([]);
      expect(() => readFileSync(w.paths.findingsQueue, "utf8")).toThrow();
    }
    await expectSettled(w);
    expect(w.mergeRequests).toEqual([9]);
    expect(kinds(w, "hil-workflow-behind")).toHaveLength(1);
    // The ledger keeps `blocks` only once a block has been counted, so absent is 0.
    expect(JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8")).blocks ?? 0).toBe(0);
  }, 120_000);

  it("does not end the wait for the HIL workflow by age (spec 125 AC-2, AC-8)", async () => {
    const { w } = await world({ workflow: false });
    let offset = 0;
    w.deps.now = () => new Date(Date.now() + offset);
    await w.tick();
    const [rec] = await listBlocked(w.paths);
    expect(rec!.condition).toMatchObject({ kind: "paths", paths: [HIL_WORKFLOW], source: "gate" });
    offset = 48 * 3_600_000;
    await w.tick();
    expect(await listBlocked(w.paths)).toStrictEqual([rec]);
    expect(readFileSync(w.paths.serviceLog, "utf8")).not.toContain('"unblocked"');
  }, 120_000);

  it("pauses firmware work on a brick while other work merges", async () => {
    const { w, results, hil, onPr, sent, alerts } = await world();
    hil.runs = onPr(() => [hilRun(11, "bricked")]);
    await w.tick();
    expect((await readBoard(w.paths)).status).toBe("bricked");
    expect((await listBlocked(w.paths))[0]!.condition.kind).toBe("board");

    // A second firmware issue (#9) is skipped; a non-firmware one (#8) is claimed, verified and merged.
    w.moveMain({ "specs/011-other/spec.md": specOf(), "docs/product-spec.md": "# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- `specs/010-thing/spec.md`\n- `specs/011-other/spec.md`\n" });
    const other = (number: number, body: string) => ({ number, title: `Other ${number}`, body, labels: ["validated", "class:product"], author: "panelator-pipeline[bot]" });
    w.filed.push(other(8, "Spec: specs/011-other/spec.md"), other(9, "Spec: specs/010-thing/spec.md"));
    w.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/issues\/8$/, reply: () => ({ body: { number: 8, title: "Other 8", body: "Spec: specs/011-other/spec.md", labels: [{ name: "validated" }], state: "open", updated_at: new Date().toISOString() } }) });
    results.plan!.splice(0, Infinity, PLAN);
    results.review!.splice(0, Infinity, APPROVE);
    results.implement!.push((r: StageRun) => {
      const sha = w.push(r, { "a.txt": "other\n" });
      w.openPr(r, 10, sha, "Closes #8");
      return { pr_number: 10, head_sha: sha, tasks_done: ["T1"] };
    });
    const info = await w.tick();
    expect(info.claimed).toEqual([8]);
    expect(w.mergeRequests).toEqual([10]);
    const told = w.notifications.filter((n) => n.gate === "firmware");
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ label: "board-bricked" });
    expect(told[0]!.text.startsWith("The test board is bricked")).toBe(true);
    expect(sent.filter((t) => t.startsWith("The test board is"))).toEqual([]);
    expect(alerts()).toHaveLength(0);
    w.filed.length = 0;
  }, 120_000);

  it.each([["pass", [9]], ["bricked", []]] as const)("re-runs the HIL run after board back; a %s result then", async (second, merged) => {
    const { w, hil, onPr, rerun } = await world();
    hil.runs = onPr(() => (rerun() ? [hilRun(11, "bricked"), hilRun(12, second, {}, "2099-01-01T00:00:00Z")] : [hilRun(11, "bricked")]));
    await w.tick();
    await confirmBoardBack(w.paths, new Date());
    await w.tick();
    expect(rerun()).toBe(true);
    expect(w.mergeRequests).toEqual(merged);
    if (second === "bricked") {
      expect(w.labelLog).toContain("+abandoned");
      expect(await listBlocked(w.paths)).toEqual([]);
    }
  }, 120_000);

  it("clears an absent board when a soak run sees it", async () => {
    const { w, hil } = await world();
    hil.runs = (sha) => (sha === git(w.pair.origin, "rev-parse", "main").trim() ? [] : [hilRun(11, "absent")]);
    await w.tick();
    expect((await readBoard(w.paths)).status).toBe("absent");
    await rm(w.paths.firmwareListed, { force: true });
    hil.runs = (sha) => (sha === git(w.pair.origin, "rev-parse", "main").trim() ? [hilRun(12, "pass", { kind: "soak" }, "2026-12-02T00:00:00Z")] : [hilRun(11, "absent"), hilRun(13, "pass", {}, "2026-12-02T00:00:00Z")]);
    await w.tick();
    expect((await readBoard(w.paths)).status).toBe("ok");
    await w.tick();
    expect(w.mergeRequests).toEqual([9]);
  }, 120_000);

  it("reads a soak result on a former main head, which clears an absent board", async () => {
    const { w, hil, wruns } = await world();
    const A = git(w.pair.origin, "rev-parse", "main").trim();
    wruns.push(workflowRun(50, A, { status: "in_progress" }));
    w.moveMain({ "docs/other.md": "other\n" });
    hil.runs = (sha) => (sha === A ? [hilRun(21, "absent", { kind: "soak", sha: A })] : []);
    wruns[0] = workflowRun(50, A);
    await w.tick();
    expect((await readBoard(w.paths)).status).toBe("absent");
    await rm(w.paths.firmwareListed, { force: true });
    w.moveMain({ "docs/other2.md": "other\n" });
    wruns[0] = workflowRun(50, A, { run_attempt: 2, run_started_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T01:00:00Z" });
    hil.runs = (sha) => (sha === A ? [hilRun(21, "absent", { kind: "soak", sha: A }), hilRun(22, "pass", { kind: "soak", sha: A }, "2026-12-02T00:00:00Z")] : []);
    await w.tick();
    expect((await readBoard(w.paths)).status).toBe("ok");
  }, 120_000);

  it("records a beta release, promotes it after the soak, and demotes it for good", async () => {
    const { w, hil, releases, edits, sent } = await world({ labels: [] });
    const head = git(w.pair.origin, "rev-parse", "main").trim();
    const run = (id: number, kind: "main" | "soak", hour: number) => hilRun(id, "pass", { kind, sha: head }, new Date(Date.parse("2026-10-01T00:00:00Z") + hour * 3_600_000).toISOString(), { firmware_sha: head });
    hil.runs = () => [run(1, "main", 0), run(2, "soak", 12), run(3, "soak", 73)];
    releases.push({ tag_name: "firmware-v1", prerelease: true, draft: false, published_at: "2026-10-01T00:00:00Z" });
    await w.tick();
    expect(edits).toEqual([{ prerelease: false }]);
    expect(w.notifications.filter((n) => n.gate === "firmware" && n.label === "promoted-firmware-v1")).toHaveLength(1);
    expect(sent.filter((t) => t.includes("firmware-v1"))).toEqual([]);
    await demoteByHand({ paths: w.paths, gh: w.deps.gh, now: () => new Date() }, "firmware-v1", "regression");
    await w.tick();
    expect(edits).toEqual([{ prerelease: false }, { prerelease: true }]);
    expect((await readReleases(w.paths))[0]!.channel).toBe("beta");
  }, 120_000);
});
