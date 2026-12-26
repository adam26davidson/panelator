import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openIndex } from "../src/events/index.ts";
import { applyResult, confirmBoardBack, readBoard } from "../src/firmware/board.ts";
import { criteria, demoteByHand, promoteByHand } from "../src/firmware/promote.ts";
import { derive, readReleases, writeReleases, type FirmwareRelease } from "../src/firmware/releases.ts";
import type { HilRead } from "../src/firmware/hil.ts";
import type { HilCheckRun, WorkflowRun } from "../src/github/types.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { selectEligible } from "../src/shortlist/select.ts";
import { listBlocked, writeBlocked } from "../src/state/blocked.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { agentsDir, loadConfig, defaultConfigPath } from "../src/config.ts";
import { join } from "node:path";
import { hilRoutes, workflowRun } from "./helpers/firmware.ts";
import { hilResult, hilRun } from "./helpers/hil.ts";
import { issue, routes, setup, spec } from "./helpers/loop-harness.ts";
import { git } from "./helpers/repo-pair.ts";
import type { Route } from "./helpers/mock-github.ts";

const FIRMWARE = loadConfig(defaultConfigPath).firmware!;
const firmwareSpec = readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-firmware.md"), "utf8");
const logged = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));

interface Published { tag_name: string; prerelease: boolean; draft: boolean; published_at: string }

/** A loop with firmware on; `releases`, `runs` and `shas` are read at each call, `edits` records the flag changes. */
async function world(specFile = spec, extra: Route[] = []) {
  const releases: Published[] = [];
  const runs: Record<string, HilCheckRun[]> = {};
  const wruns: WorkflowRun[] = [];
  const shas: Record<string, string> = {};
  const edits: unknown[] = [];
  const sent: string[] = [];
  let broken = false;
  let listBroken = false;
  const releaseRoutes: Route[] = [
    { method: "GET", path: /^\/repos\/o\/r\/releases$/, reply: () => (listBroken ? { status: 422, body: {} } : { body: releases }) },
    { method: "GET", path: /^\/repos\/o\/r\/git\/ref\/tags\/(.+)$/, reply: (m) => ({ body: { object: { type: "commit", sha: shas[m[1]!] } } }) },
    { method: "GET", path: /^\/repos\/o\/r\/releases\/tags\/(.+)$/, reply: () => ({ body: { id: 9 } }) },
    { method: "PATCH", path: /^\/repos\/o\/r\/releases\/9$/, reply: (_m, body) => (broken ? { status: 422, body: {} } : (edits.push(body), { body: {} })) },
  ];
  const w = await setup([...releaseRoutes, ...extra, ...hilRoutes((sha) => runs[sha] ?? [], () => wruns), ...routes([issue(7)])], 1, undefined, specFile);
  w.deps.cfg.firmware = FIRMWARE;
  w.deps.telegram = { sendReply: async (t: string) => sent.push(t) } as never;
  w.deps.parameters = new ParameterStore(w.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), { slots: 1 }, {}));
  const head = () => git(w.pair.repo, "rev-parse", "origin/main").trim();
  const publish = (tag: string, sha = head(), prerelease = true) => {
    shas[tag] = sha;
    releases.push({ tag_name: tag, prerelease, draft: false, published_at: new Date(Date.parse("2026-10-12T12:00:00Z") + releases.length * 1000).toISOString() });
  };
  const hil = (id: number, kind: "main" | "soak", sha: string, hours: number, outcome: "pass" | "fail" = "pass", on = sha) => {
    (runs[on] ??= []).push(hilRun(id, outcome, { kind, sha: on }, new Date(Date.parse("2026-10-12T00:00:00Z") + hours * 3_600_000).toISOString(), { firmware_sha: sha }));
  };
  let minutes = 0;
  const tick = async (advance = 11) => {
    w.setNow(new Date(Date.parse("2026-10-16T00:00:00Z") + (minutes += advance) * 60_000));
    return w.s.tick();
  };
  return { ...w, releases, runs, wruns, edits, sent, publish, hil, head, tick, breakEdit: (v: boolean) => { broken = v; }, breakList: (v: boolean) => { listBroken = v; } };
}

describe("the loop with firmware (spec 070)", () => {
  it("says firmware is off once when the block is absent, and carries board and firmware fields when on", async () => {
    const off = await setup(routes([]));
    await off.s.tick();
    await off.s.tick();
    expect(logged(off.paths.serviceLog).filter((l) => l.kind === "firmware")).toEqual([expect.objectContaining({ state: "off" })]);
    const w = await world();
    const info = await w.tick();
    expect(info.board).toEqual({ status: "unknown", since: null });
    expect(info.firmware).toEqual({ stable: null, next: null });
  }, 60_000);

  it("skips a firmware issue while the board is held and claims it once it is back", async () => {
    const w = await world(firmwareSpec, [{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [] }) }]);
    await applyResult(w.paths, new Date(), new Date(), hilResult("bricked"), { check_run_id: 1, pr: null });
    expect((await w.tick()).claimed).toEqual([]);
    expect(w.notifications.filter((n) => n.gate === "firmware")).toEqual([expect.objectContaining({ issue: 0, gate: "firmware", label: "board-bricked" })]);
    expect(w.sent.filter((t) => t.startsWith("The test board is"))).toEqual([]);
    await confirmBoardBack(w.paths, new Date());
    expect((await w.tick()).claimed).toEqual([7]);
    const ctx = { appBot: "b", maintainer: "m", labels: w.deps.cfg.labels, claimed: new Set<number>(), readSpec: () => spec, listDesign: () => [] };
    const held = { ...ctx, firmwareHold: { issues: new Set([7]), paths: ["firmware/**"] } };
    expect(selectEligible([{ ...issue(7), author: "b", labelEvents: [], labels: ["validated"], createdAt: "", number: 7 } as never], held).eligible).toEqual([]);
  }, 60_000);

  describe("an open firmware PR keeps its issue off the shortlist only when the App or the maintainer opened it (spec 297 AC-4)", () => {
    const prWorld = (login: (w: { deps: { cfg: { app: { bot_login: string } } } }) => string, headRepo: number) => {
      const asked: string[] = [];
      let who = () => "";
      const routesFor: Route[] = [
        { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [{ number: 50, user: { login: who() }, head: { ref: "issue-7", repo: { id: headRepo } }, base: { repo: { id: 1 } } }] }) },
        { method: "GET", path: /^\/repos\/o\/r\/pulls\/50\/files$/, reply: (_m, _b, u) => (asked.push(u.pathname), { body: [{ filename: "firmware/main/app_main.c", status: "modified" }] }) },
      ];
      return world(spec, routesFor).then((w) => { who = () => login(w); return { w, asked }; });
    };
    it("claims the issue at once when the PR is from a fork and another account", async () => {
      const { w, asked } = await prWorld(() => "stranger", 2);
      await applyResult(w.paths, new Date(), new Date(), hilResult("bricked"), { check_run_id: 1, pr: null });
      expect((await w.tick()).claimed).toEqual([7]);
      expect(asked).toEqual([]);
    }, 60_000);
    it("claims nothing while the App's PR from a branch of this repository is open, and claims after the board is back", async () => {
      const { w, asked } = await prWorld((x) => x.deps.cfg.app.bot_login, 1);
      await applyResult(w.paths, new Date(), new Date(), hilResult("bricked"), { check_run_id: 1, pr: null });
      expect((await w.tick()).claimed).toEqual([]);
      expect(asked).toEqual(["/repos/o/r/pulls/50/files"]);
      await confirmBoardBack(w.paths, new Date());
      expect((await w.tick()).claimed).toEqual([7]);
    }, 60_000);
  });

  it("resumes a board block when the board is ok or unknown, not while bricked", async () => {
    const w = await world(spec, [{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [] }) }]);
    const state = { ...initialChainState(7), stage: "blocked" as const, pr: { number: 9, head_sha: "h" } };
    await writeBlocked(w.paths, { issue: 7, state, worktree: w.pair.repo, since: new Date().toISOString(), condition: { kind: "board", main_sha: w.head() }, pr: { number: 9, head_sha: "h" } });
    await applyResult(w.paths, new Date(), new Date(), hilResult("bricked"), { check_run_id: 1, pr: 9 });
    await w.tick();
    expect(await listBlocked(w.paths)).toHaveLength(1);
    await confirmBoardBack(w.paths, new Date());
    expect((await w.tick()).claimed).toEqual([7]);
    expect(await listBlocked(w.paths)).toEqual([]);
  }, 60_000);

  it("records a release, derives hil and soak whenever it was published, and promotes once after the soak", async () => {
    const w = await world();
    const sha = w.head();
    w.hil(1, "main", sha, 0);
    await w.tick(); // the main result is read before the release exists
    w.publish("firmware-v1");
    w.hil(2, "soak", sha, 12);
    let info = await w.tick();
    expect(info.firmware).toEqual({ stable: null, next: { tag: "firmware-v1", waiting_on: ["soaked"] } });
    expect((await readReleases(w.paths))[0]).toMatchObject({ hil: { conclusion: "success", check_run_id: 1 }, soak: { results: 1, resets: 0, clean: true } });
    w.hil(3, "soak", sha, 73);
    w.breakEdit(true);
    await w.tick();
    expect((await readReleases(w.paths))[0]!.channel).toBe("beta");
    w.breakEdit(false);
    info = await w.tick();
    await w.tick();
    expect(w.edits).toEqual([{ prerelease: false }]);
    expect(info.firmware).toEqual({ stable: "firmware-v1", next: null });
    expect((await readReleases(w.paths))[0]).toMatchObject({ channel: "stable", promoted_by: "scheduler" });
    const notes = () => w.notifications.filter((n) => n.gate === "firmware" && n.label === "promoted-firmware-v1");
    expect(notes()).toEqual([{ issue: 0, gate: "firmware", label: "promoted-firmware-v1", text: "Firmware firmware-v1 was promoted to stable by the scheduler. Nothing to do." }]);
    expect(w.sent.filter((t) => t.includes("firmware-v1"))).toEqual([]);

    const d = { paths: w.paths, gh: w.deps.gh, now: () => new Date(), repoDir: w.deps.repoDir, log: () => {} };
    await demoteByHand(d, "firmware-v1", "regression");
    await w.tick();
    expect(w.edits).toEqual([{ prerelease: false }, { prerelease: true }]);
    expect((await readReleases(w.paths))[0]).toMatchObject({ channel: "beta" });
    await expect(promoteByHand(d, "nope")).rejects.toThrow(/not a recorded beta/);
    await promoteByHand(d, "firmware-v1");
    expect((await readReleases(w.paths))[0]).toMatchObject({ channel: "stable", promoted_by: "maintainer", notice_owed: true, criteria: { not_demoted: false } });
    expect(notes()).toHaveLength(1);
    await w.tick();
    expect(notes()).toHaveLength(2);
    expect(notes()[1]!.text.endsWith("by the maintainer. Nothing to do.")).toBe(true);
    expect((await readReleases(w.paths))[0]).not.toHaveProperty("notice_owed");
  }, 90_000);

  it("supersedes an older build, holds while promotion is disabled, and never promotes one off main", async () => {
    const w = await world();
    const older = w.head();
    git(w.pair.repo, "commit", "-q", "--allow-empty", "-m", "next");
    git(w.pair.repo, "push", "-q", "origin", "main");
    git(w.pair.repo, "fetch", "-q", "origin");
    const newer = w.head();
    w.publish("firmware-v1", older);
    w.publish("firmware-v2", newer);
    w.publish("firmware-v3", "f".repeat(40));
    w.hil(1, "main", older, 0, "pass");
    w.hil(2, "main", newer, 1);
    w.hil(3, "soak", newer, 20, "pass", newer);
    w.hil(4, "soak", newer, 74);
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", false, "maintainer");
    await w.tick();
    expect(w.edits).toEqual([]);
    expect((await readReleases(w.paths))[1]!.criteria).toEqual({ hil_passed: true, soaked: true, soak_clean: true, board_ok: true, latest: true, not_demoted: true });
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", true, "maintainer");
    await w.tick();
    expect((await readReleases(w.paths)).map((r) => r.promoted_by)).toEqual(["superseded", "scheduler", null]);
    expect(w.edits).toHaveLength(1);
    expect(logged(w.paths.serviceLog).filter((l) => l.kind === "firmware-release-off-main")).toHaveLength(1);
    expect((await readBoard(w.paths)).status).toBe("ok");
  }, 90_000);
});

describe("a result on a former main head (spec 290)", () => {
  const advance = (w: Awaited<ReturnType<typeof world>>) => {
    git(w.pair.repo, "commit", "-q", "--allow-empty", "-m", "next");
    git(w.pair.repo, "push", "-q", "origin", "main");
    git(w.pair.repo, "fetch", "-q", "origin");
    return w.head();
  };

  it("counts a soak whose check was pending while main advanced toward the image it measured", async () => {
    const w = await world();
    const R = w.head();
    w.publish("firmware-v1", R);
    w.hil(1, "main", R, 0);
    const A = advance(w);
    w.wruns.push(workflowRun(10, A, { status: "in_progress" }));
    await w.tick();
    advance(w); // main is now B; the soak run's check is still not posted
    w.hil(2, "soak", R, 13, "pass", A);
    w.wruns[0] = workflowRun(10, A);
    await w.tick();
    expect((await readReleases(w.paths))[0]).toMatchObject({ soak: { results: 1, clean: true } });
  }, 90_000);

  it("holds on an absent and a bricked result found on a former head, notifies once, and does not clear on a pass", async () => {
    const w = await world(spec, [{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [] }) }]);
    const A = advance(w);
    w.wruns.push(workflowRun(10, A));
    advance(w);
    w.runs[A] = [hilRun(1, "absent", { kind: "soak", sha: A }, "2026-10-12T01:00:00Z", { firmware_sha: null }), hilRun(2, "bricked", { kind: "soak", sha: A }, "2026-10-12T02:00:00Z", { firmware_sha: null })];
    const info = await w.tick();
    expect(info.board?.status).toBe("bricked");
    expect(info.claimed).toEqual([7]); // non-firmware work proceeds
    const count = () => w.notifications.filter((n) => n.gate === "firmware" && n.label === "board-bricked").length;
    expect(count()).toBe(1);
    await w.tick();
    expect(count()).toBe(1);
    w.runs[A]!.push(hilRun(3, "pass", { kind: "soak", sha: A }, "2026-10-12T03:00:00Z"));
    await w.tick();
    expect((await readBoard(w.paths)).status).toBe("bricked");
    await confirmBoardBack(w.paths, new Date());
    expect((await readBoard(w.paths)).status).not.toBe("bricked");
  }, 90_000);

  it("makes no workflow-run request with firmware off", async () => {
    const off = await setup(routes([]));
    await off.s.tick();
    expect(off.gh.calls.some((c) => c.url.includes("/actions/workflows/"))).toBe(false);
  }, 60_000);
});

describe("the promotion criteria (spec 070 AC-10)", () => {
  const release: FirmwareRelease = {
    tag: "v1", sha: "a", published_at: "2026-10-12T00:00:00Z", channel: "beta", promoted_at: null, promoted_by: null, demoted_at: null, criteria: null,
    hil: { conclusion: "success", check_run_id: 1, at: "2026-10-12T00:00:00Z" },
    soak: { started_at: "2026-10-12T00:00:00Z", results: 2, last_at: "2026-10-15T00:00:00Z", resets: 0, clean: true },
  };
  const base = { release, releases: [release], soakMs: 72 * 3_600_000, board: "ok" as const, boardLeftOk: false, descends: () => false };
  const newer: FirmwareRelease = { ...release, tag: "v2", sha: "b" };
  it.each([
    ["hil_passed", { release: { ...release, hil: { ...release.hil!, conclusion: "failure" } } }],
    ["soaked", { soakMs: 73 * 3_600_000 }],
    ["soaked", { release: { ...release, soak: { ...release.soak!, results: 1 } } }],
    ["soak_clean", { release: { ...release, soak: { ...release.soak!, resets: null } } }],
    ["soak_clean", { release: { ...release, soak: { ...release.soak!, clean: false } } }],
    ["board_ok", { board: "unknown" as const }],
    ["board_ok", { boardLeftOk: true }],
    ["latest", { releases: [release, newer], descends: () => true }],
    ["latest", { releases: [release, { ...newer, channel: "stable" as const, hil: null }], descends: () => true }],
    ["latest", { releases: [release, { ...newer, channel: "stable" as const, promoted_by: "maintainer" as const, hil: { ...release.hil!, conclusion: "failure" } }], descends: () => true }],
    ["not_demoted", { release: { ...release, demoted_at: "2026-10-13T00:00:00Z" } }],
  ])("%s alone is false", (name, change) => {
    expect(Object.entries(criteria({ ...base, ...change })).filter(([, ok]) => !ok).map(([k]) => k)).toEqual([name]);
  });
  it("keeps latest true when the stable release does not descend from it", () => {
    expect(Object.values(criteria({ ...base, releases: [release, { ...newer, channel: "stable", hil: null }] })).every(Boolean)).toBe(true);
  });
  it("derives nothing from a failed main run, and marks a failed soak", () => {
    const read = (check_run_id: number, kind: "main" | "soak", conclusion: string, hour: number): HilRead => ({
      check_run_id, sha: "a", kind, conclusion, completed_at: `2026-10-12T0${hour}:00:00Z`, outcome: conclusion === "success" ? "pass" : "fail", firmware_sha: "a", resets: 0,
    });
    expect(derive(release, [read(1, "main", "failure", 1)])).toMatchObject({ hil: { conclusion: "failure" }, soak: null });
    expect(derive(release, [read(3, "soak", "failure", 3), read(1, "main", "success", 1)]).soak).toMatchObject({ results: 1, clean: false });
  });
});

describe("a stable release supersedes the older beta builds (spec 296)", () => {
  const advance = (w: Awaited<ReturnType<typeof world>>) => {
    git(w.pair.repo, "commit", "-q", "--allow-empty", "-m", "next");
    git(w.pair.repo, "push", "-q", "origin", "main");
    git(w.pair.repo, "fetch", "-q", "origin");
    return w.head();
  };
  const ready = (w: Awaited<ReturnType<typeof world>>, sha: string, id: number) => {
    w.hil(id, "main", sha, 0);
    w.hil(id + 1, "soak", sha, 12);
    w.hil(id + 2, "soak", sha, 80);
  };

  it("records an older beta superseded by a newer build published as stable", async () => {
    const w = await world();
    const older = w.head();
    const newer = advance(w);
    w.publish("firmware-v1", older);
    w.publish("firmware-v2", newer, false);
    ready(w, older, 1);
    const first = await w.tick();
    const rec = await readReleases(w.paths);
    expect(rec[0]).toMatchObject({ channel: "beta", promoted_by: "superseded" });
    expect(rec[1]).toMatchObject({ channel: "stable", promoted_at: null, promoted_by: null });
    expect(w.edits).toEqual([]);
    expect(first.firmware).toEqual({ stable: "firmware-v2", next: null });
    const info = await w.tick();
    expect(info.firmware).toEqual({ stable: "firmware-v2", next: null });
    expect(w.edits).toEqual([]);
    const db = openIndex(w.paths);
    const promoted = db.prepare("SELECT id FROM events WHERE kind = 'firmware.promoted'").all();
    db.close();
    expect(promoted).toEqual([]);
    expect(logged(w.paths.serviceLog).filter((l) => l.kind === "firmware-superseded")).toEqual([expect.objectContaining({ kind: "firmware-superseded", tag: "firmware-v1", by: "firmware-v2" })]);
  }, 90_000);

  it("supersedes an older beta recorded after the stable release", async () => {
    const w = await world();
    const older = w.head();
    const newer = advance(w);
    w.publish("firmware-v2", newer, false);
    await w.tick();
    w.publish("firmware-v1", older);
    await w.tick(11);
    expect((await readReleases(w.paths)).find((r) => r.tag === "firmware-v1")).toMatchObject({ promoted_by: "superseded" });
  }, 90_000);

  it("promotes a beta build that descends from the stable one", async () => {
    const w = await world();
    const first = w.head();
    advance(w);
    const third = advance(w);
    w.publish("firmware-v1", first, false);
    w.publish("firmware-v2", third);
    ready(w, third, 1);
    await w.tick();
    const info = await w.tick();
    expect(w.edits).toEqual([{ prerelease: false }]);
    expect((await readReleases(w.paths))[1]).toMatchObject({ channel: "stable", promoted_by: "scheduler" });
    expect(info.firmware?.stable).toBe("firmware-v2");
  }, 90_000);

  it("supersedes with promotion disabled", async () => {
    const w = await world();
    const older = w.head();
    const newer = advance(w);
    w.publish("firmware-v1", older);
    w.publish("firmware-v2", newer, false);
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", false, "maintainer");
    await w.tick();
    expect((await readReleases(w.paths))[0]).toMatchObject({ promoted_by: "superseded" });
  }, 90_000);

  it("promotes only at a reading tick", async () => {
    const w = await world();
    const sha = w.head();
    w.publish("firmware-v1", sha);
    ready(w, sha, 1);
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", false, "maintainer");
    await w.tick();
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", true, "maintainer");
    const info = await w.tick(5);
    expect(w.edits).toEqual([]);
    expect(info.firmware).toEqual({ stable: null, next: { tag: "firmware-v1", waiting_on: [] } });
    await w.tick(11);
    expect(w.edits).toEqual([{ prerelease: false }]);
  }, 90_000);

  it("does not promote at a tick whose release listing failed, and still writes the criteria", async () => {
    const w = await world();
    const sha = w.head();
    w.publish("firmware-v1", sha);
    ready(w, sha, 1);
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", false, "maintainer");
    await w.tick();
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", true, "maintainer");
    await writeReleases(w.paths, (await readReleases(w.paths)).map((r) => ({ ...r, criteria: null })));
    w.breakList(true);
    w.allowErrors(/firmware releases/);
    const info = await w.tick(11);
    expect(info.errors.some((e: string) => e.startsWith("firmware releases:"))).toBe(true);
    expect(w.edits).toEqual([]);
    expect(Object.keys((await readReleases(w.paths))[0]!.criteria!)).toHaveLength(6);
  }, 90_000);

  it("ends a hand publication inside the 600 seconds with the older superseded and nothing edited", async () => {
    const w = await world();
    const older = w.head();
    const newer = advance(w);
    w.publish("firmware-v1", older);
    ready(w, older, 1);
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", false, "maintainer");
    await w.tick();
    w.publish("firmware-v2", newer, false);
    await w.deps.parameters!.setParameter("firmware.promotion_enabled", true, "maintainer");
    await w.tick(5);
    expect(w.edits).toEqual([]);
    await w.tick(11);
    expect(w.edits).toEqual([]);
    const rec = await readReleases(w.paths);
    expect(rec[0]).toMatchObject({ promoted_by: "superseded" });
    expect(rec[1]).toMatchObject({ channel: "stable" });
  }, 90_000);
});
