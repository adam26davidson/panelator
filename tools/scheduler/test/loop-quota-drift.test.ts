import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readBook } from "../src/quota/book.ts";
import { routes, serviceRecords, setup } from "./helpers/loop-harness.ts";

const drift = { detected_at: "2026-10-12T11:50:00.000Z", run_id: "d", report_at: "2026-10-12T11:45:00.000Z", booked_usd: 43, capacity_usd: 50, utilization: 0.24, resets_at: "2026-10-12T13:00:00.000Z", corrected_usd: 12, reported: false };

async function world() {
  const h = await setup(routes([]));
  writeFileSync(h.paths.quota, JSON.stringify({
    capacity: [], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, costs: {}, in_flight: {},
    window: { start: "2026-10-12T10:00:00.000Z", end: "2026-10-12T13:00:00.000Z", spent_usd: 14, sampled: false, model_spend_usd: { m: 14 }, runs: [{ run_id: "a", cost_usd: 43, ended_at: "2026-10-12T11:00:00.000Z" }], drift },
  }));
  return h;
}
const drifts = (h: Awaited<ReturnType<typeof world>>) => serviceRecords(h.paths).filter((r) => r.kind === "quota-drift");

describe("the tick reports a quota drift (spec 373 AC-6)", () => {
  it("logs and sends once, and nothing on the next tick", async () => {
    const h = await world();
    await h.s.tick();
    expect(drifts(h)).toHaveLength(1);
    expect(h.notifications.filter((n) => n.label === "quota-drift")).toMatchObject([{ issue: 0, gate: "infra", label: "quota-drift" }]);
    expect((await readBook(h.paths)).window!.drift!.reported).toBe(true);
    await h.s.tick();
    expect(drifts(h)).toHaveLength(1);
    expect(h.notifications.filter((n) => n.label === "quota-drift")).toHaveLength(1);
  });
  it("finishes the tick when the notifier throws once, and reports on the next", async () => {
    const h = await world();
    h.allowErrors(/quota drift: chat down/);
    let fail = true;
    h.deps.notifier = { notify: async (n) => { if (fail) { fail = false; throw new Error("chat down"); } h.notifications.push(n); } };
    const info = await h.s.tick();
    expect(info.errors).toContain("quota drift: chat down");
    expect((await readBook(h.paths)).window!.drift!.reported).toBe(false);
    await h.s.tick();
    expect(h.notifications.filter((n) => n.label === "quota-drift")).toHaveLength(1);
    expect((await readBook(h.paths)).window!.drift!.reported).toBe(true);
  });
});
