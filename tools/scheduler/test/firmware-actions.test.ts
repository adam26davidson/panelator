import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyAction, KINDS, loadActionLevels, type ActionContext } from "../src/actions/index.ts";
import { ActionLog } from "../src/actions/log.ts";
import { agentsDir, repoRoot } from "../src/config.ts";
import { readBoard } from "../src/firmware/board.ts";
import { readReleases, writeReleases, type FirmwareRelease } from "../src/firmware/releases.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

async function world() {
  const root = mkdtempSync(join(tmpdir(), "fw-act-"));
  const paths = statePaths(join(root, "state"));
  await ensureStateDirs(paths);
  const log = new ActionLog(paths.actionsLog, paths);
  const edits: [string, boolean][] = [];
  const ctx: ActionContext = {
    paths, log, parameters: new ParameterStore(paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), { slots: 1 }, {})),
    levels: loadActionLevels(join(agentsDir, "actions.yaml")), now: () => new Date(), repoDir: repoRoot,
    gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} },
    firmware: { gh: { setReleasePrerelease: async (tag, pre) => void edits.push([tag, pre]) } },
  };
  const release: FirmwareRelease = { tag: "firmware-v1", sha: "a".repeat(40), published_at: "2026-10-12T00:00:00Z", channel: "beta", hil: null, soak: null, promoted_at: null, promoted_by: null, demoted_at: null, criteria: null };
  await writeReleases(paths, [release]);
  const run = (kind: string, args: Record<string, unknown>, agent = "maintainer") =>
    applyAction(ctx, { agent, run_id: "command", kind, args, why: "Maintainer command line firmware request" }, agent === "maintainer" ? "maintainer" : Object.keys(KINDS));
  return { root, paths, log, ctx, edits, run };
}

describe("the firmware action kinds (spec 070 AC-12, AC-4)", () => {
  it("logs one row per command, with the maintainer and its args", async () => {
    const w = await world();
    const commands: [string, Record<string, unknown>][] = [
      ["board_bricked", { reason: "unplugged" }], ["board_back", {}],
      ["firmware_promote", { tag: "firmware-v1" }], ["firmware_demote", { tag: "firmware-v1", reason: "regression" }],
    ];
    for (const [kind, args] of commands) expect((await w.run(kind, args)).status).toBe("applied");
    expect((await w.log.list()).map((r) => [r.kind, r.agent, r.args])).toEqual(commands.map(([k, a]) => [k, "maintainer", a]));
    expect(w.edits).toEqual([["firmware-v1", false], ["firmware-v1", true]]);
    expect((await readReleases(w.paths))[0]).toMatchObject({ channel: "beta", promoted_by: "maintainer" });
    expect((await readReleases(w.paths))[0]).not.toHaveProperty("notice_owed");
    expect((await w.run("board_back", {})).reason).toContain("nothing changed");
  });

  it("leaves a bricked board in place against every kind requested by a standing agent", async () => {
    const w = await world();
    await w.run("board_bricked", { reason: "test" });
    for (const kind of Object.keys(w.ctx.levels)) await w.run(kind, kind.startsWith("board") ? {} : { name: "audit", tag: "firmware-v1", run_id: 1 }, "audit");
    for (const kind of ["board_back", "board_bricked", "firmware_promote", "firmware_demote"]) expect((await w.run(kind, {}, "audit")).reason).toBe("maintainer only");
    expect((await readBoard(w.paths)).status).toBe("bricked");
  });

  it("offers board and firmware views on the command line that add no action row", async () => {
    const w = await world();
    const config = join(w.root, "config.yaml");
    writeFileSync(config, `repo: o/r\nmaintainer: m\napp: {id: 1, installation_id: 1, bot_login: bot}\nstate_dir: ${w.paths.root}\nfirmware: {}\n`);
    const cli = (...args: string[]) => spawnSync(process.execPath, [join(repoRoot, "tools/scheduler/bin/scheduler.ts"), ...args, "--config", config], { encoding: "utf8", timeout: 30_000, env: { ...process.env, HOME: w.root } });
    expect(JSON.parse(cli("board").stdout)).toMatchObject({ status: "unknown" });
    expect(JSON.parse(cli("firmware").stdout)[0]).toMatchObject({ tag: "firmware-v1", channel: "beta" });
    expect(await w.log.list()).toEqual([]);
    const bricked = cli("board", "bricked", "the", "cable", "is", "out");
    expect(bricked.status, bricked.stderr).toBe(0);
    expect(await readBoard(w.paths)).toMatchObject({ status: "bricked", reason: "the cable is out" });
    const back = cli("board", "back");
    expect(back.status, back.stderr).toBe(0);
    expect((await w.log.list()).map((r) => r.kind)).toEqual(["board_bricked", "board_back"]);
    expect(cli("board", "nonsense").status).toBe(1);
  }, 90_000);
});
