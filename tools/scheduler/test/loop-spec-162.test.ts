import { mkdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordStart } from "../src/service/host.ts";
import { outageSetup, serviceRecords, settled } from "./helpers/loop-harness.ts";

describe("Scheduler.run records its stop (spec 162 AC-2)", () => {
  const hostFile = (paths: { host: string }) => JSON.parse(readFileSync(paths.host, "utf8"));
  /** A process that merged a scheduler change: the pending restart stops the loop, as bin/scheduler.ts does. */
  const restarting = async () => {
    const t = await outageSetup(async (_d, c) => c);
    t.deps.fastForward = async () => ({ moved: true, changedPaths: ["tools/scheduler/src/x.ts"] });
    t.deps.requestRestart = () => t.s.stop("restart");
    t.deps.sleep = async () => {};
    return t;
  };

  it("saves the self-restart, which the next process reads as `restart`", async () => {
    const t = await restarting();
    expect(await recordStart(t.paths, t.deps.now())).toEqual({ previous: "none" });
    await t.s.run();
    expect(hostFile(t.paths).last_stop).toEqual({ at: t.deps.now().toISOString(), reason: "restart" });
    expect(hostFile(t.paths).started_at).toBe(t.deps.now().toISOString());
    expect(serviceRecords(t.paths).filter((r) => r.kind === "stopped")).toEqual([expect.objectContaining({ reason: "restart" })]);
    t.advance(10);
    expect(await recordStart(t.paths, t.deps.now())).toMatchObject({ previous: "restart" });
  }, 60_000);

  it("reads a process whose run() never ended as `unclean`", async () => {
    const t = await outageSetup(async (_d, c) => c);
    await recordStart(t.paths, t.deps.now());
    await t.s.tick();
    await settled(t.s);
    const seen = hostFile(t.paths).last_seen_at;
    t.advance(10);
    expect(await recordStart(t.paths, t.deps.now())).toEqual({ previous: "unclean", previous_at: seen });
  }, 60_000);

  it("logs a failed save and still writes the stopped record", async () => {
    const t = await restarting();
    const requestRestart = t.deps.requestRestart!;
    // From the stop on, the host state cannot be written.
    t.deps.requestRestart = () => { mkdirSync(`${t.paths.host}.tmp`, { recursive: true }); requestRestart(); };
    t.allowErrors(/host/);
    const logged: Record<string, unknown>[] = [];
    t.deps.log = (r) => { logged.push(r); };
    await t.s.run();
    expect(logged).toContainEqual({ kind: "error", error: expect.stringMatching(/^host last stop: .*EISDIR/) });
    expect(serviceRecords(t.paths).filter((r) => r.kind === "stopped")).toEqual([expect.objectContaining({ reason: "restart" })]);
  }, 60_000);
});
