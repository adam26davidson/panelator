import { describe, expect, it } from "vitest";
import { routes, serviceRecords, setup } from "./helpers/loop-harness.ts";

type Started = { done: Promise<unknown> } | null;

describe("the tick calls the quota probe (spec 383 AC-6)", () => {
  it("calls it once per tick and runs as before without it", async () => {
    const h = await setup(routes([]));
    await h.s.tick();
    let calls = 0;
    h.deps.quotaProbe = async () => { calls++; return null; };
    await h.s.tick();
    expect(calls).toBe(1);
    await h.s.tick();
    expect(calls).toBe(2);
  });
  it("does not wait for a probe that never ends, and starts no second one", async () => {
    const h = await setup(routes([]));
    let calls = 0;
    h.deps.quotaProbe = async (): Promise<Started> => { calls++; return { done: new Promise(() => {}) }; };
    await h.s.tick();
    await h.s.tick();
    await h.s.tick();
    expect(calls).toBe(1);
  });
  it("starts another once the earlier one has ended", async () => {
    const h = await setup(routes([]));
    let calls = 0;
    let end!: () => void;
    h.deps.quotaProbe = async (): Promise<Started> => { calls++; return { done: new Promise<void>((r) => { end = r; }) }; };
    await h.s.tick();
    end();
    await new Promise((r) => setImmediate(r));
    await h.s.tick();
    expect(calls).toBe(2);
  });
  it("logs a rejecting judgement in the tick's errors and goes on", async () => {
    const h = await setup(routes([]));
    h.allowErrors(/quota probe: /);
    let calls = 0;
    h.deps.quotaProbe = async () => { calls++; throw new Error("book locked"); };
    const info = await h.s.tick();
    expect(info.errors).toContain("quota probe: book locked");
    await h.s.tick();
    expect(calls).toBe(2);
  });
  it("writes a rejecting run to the service log and starts another on the next tick", async () => {
    const h = await setup(routes([]));
    h.allowErrors(/quota probe: /);
    let calls = 0;
    h.deps.quotaProbe = async (): Promise<Started> => { calls++; return { done: Promise.reject(new Error("run broke")) }; };
    await h.s.tick();
    await new Promise((r) => setImmediate(r));
    expect(serviceRecords(h.paths).filter((r) => r.kind === "error" && r.error === "quota probe: run broke")).toHaveLength(1);
    await h.s.tick();
    expect(calls).toBe(2);
  });
});
