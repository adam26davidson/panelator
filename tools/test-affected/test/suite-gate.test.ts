import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acquireGate, GATE_NAME } from "../src/suite-gate.ts";
import { killAll, Proc, uniqueName } from "./fixtures/suite-gate/proc.ts";

const linux = process.platform === "linux";
const T = 30_000;
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "gate-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  killAll();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const stamp = (p: Proc, tag: string) => Number(p.out.match(new RegExp(`${tag} (\\d+)`))![1]);

describe.runIf(linux)("suite gate (spec 460 AC-4, AC-5)", () => {
  it("names the production gate panelator-whole-suite-v1", () => {
    expect(GATE_NAME).toBe("panelator-whole-suite-v1");
  });

  it("two contenders from different cwd and TMPDIR have disjoint protected intervals", { timeout: T }, async () => {
    const name = uniqueName();
    const a = new Proc("gate-holder.ts", [name], { cwd: tmp(), env: { TMPDIR: tmp() } });
    await a.seen(/ENTERED/);
    const b = new Proc("gate-holder.ts", [name], { cwd: tmp(), env: { TMPDIR: tmp() } });
    await b.seen(/waiting/, "err");
    expect(b.out).not.toContain("ENTERED");
    a.release();
    await b.seen(/ENTERED/);
    expect(stamp(b, "ENTERED")).toBeGreaterThanOrEqual(stamp(a, "LEFT"));
    expect(b.err).toMatch(/admitted after waiting/);
    b.release();
    expect(await b.exited).toEqual({ code: 0, signal: null });
  });

  it("prints the waiting line once", { timeout: T }, async () => {
    const name = uniqueName();
    const a = new Proc("gate-holder.ts", [name]);
    await a.seen(/ENTERED/);
    const b = new Proc("gate-holder.ts", [name]);
    await b.seen(/waiting/, "err");
    await b.seen(/waiting/, "err");
    await new Promise((r) => setTimeout(r, 400)); // several 50 ms polls
    expect(b.err.match(/waiting for it to finish/g)).toHaveLength(1);
  });

  it.each([["0"], ["3"]])("a waiter enters after the owner exits with %s", { timeout: T }, async (code) => {
    const name = uniqueName();
    const a = new Proc("gate-holder.ts", [name, code]);
    await a.seen(/ENTERED/);
    const b = new Proc("gate-holder.ts", [name]);
    await b.seen(/waiting/, "err");
    a.release();
    expect((await a.exited).code).toBe(Number(code));
    await b.seen(/ENTERED/);
  });

  it.each([["SIGTERM"], ["SIGKILL"]] as const)("%s of the owner admits a successor with no repair", { timeout: T }, async (sig) => {
    const name = uniqueName();
    const a = new Proc("gate-holder.ts", [name]);
    await a.seen(/ENTERED/);
    const b = new Proc("gate-holder.ts", [name]);
    await b.seen(/waiting/, "err");
    a.child.kill(sig);
    expect((await a.exited).signal).toBe(sig);
    await b.seen(/ENTERED/);
  });

  it("a cancelled waiter never enters", { timeout: T }, async () => {
    const name = uniqueName();
    const a = new Proc("gate-holder.ts", [name]);
    await a.seen(/ENTERED/);
    const b = new Proc("gate-holder.ts", [name]);
    await b.seen(/waiting/, "err");
    b.child.kill("SIGTERM");
    const r = await b.exited;
    expect(r.code).toBe(143);
    expect(b.out).not.toContain("ENTERED");
    expect(b.out).toContain("NOT-ADMITTED cancelled");
    // the owner is untouched and the gate is still held
    const c = new Proc("gate-holder.ts", [name]);
    await c.seen(/waiting/, "err");
    expect(c.out).not.toContain("ENTERED");
  });

  it("a long-lived owner is never displaced: the waiter keeps polling until bind succeeds", async () => {
    let now = 0;
    let attempts = 0;
    const lines: string[] = [];
    const busy = Object.assign(new Error("in use"), { code: "EADDRINUSE" });
    const fake = { unref() {} } as never;
    const r = await acquireGate({
      name: "unit",
      now: () => now,
      sleep: async (ms) => void (now += ms),
      write: (l) => lines.push(l),
      pollMs: 1000,
      bind: async () => {
        if (++attempts < 500) throw busy;
        return fake;
      },
    });
    expect(r).toEqual({ status: "admitted", waitedMs: 499_000 });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/waiting 499\.0 s/);
  });

  it("an unexpected bind error fails closed and prints a diagnostic", async () => {
    const lines: string[] = [];
    const r = await acquireGate({
      write: (l) => lines.push(l),
      bind: async () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    });
    expect(r.status).toBe("error");
    expect(lines.join("\n")).toMatch(/cannot bind the gate socket \(denied\)/);
  });
});
