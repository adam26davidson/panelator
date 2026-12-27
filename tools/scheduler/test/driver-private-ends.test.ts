import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { applyActions } from "../src/chain/driver.ts";
import { readAdvisoryLedger, type AdvisoryRow } from "../src/filer/advisory-ledger.ts";
import { takeable } from "../src/lanes/intake.ts";
import { readClaim, type Claim } from "../src/state/claims.ts";
import { setup } from "./helpers/driver-harness.ts";

// Spec 558 AC-14: how a private chain ends short of the landing, as the driver applies it.

const held = (extra: Partial<AdvisoryRow> = {}): AdvisoryRow => ({
  id: "GHSA-aaaa-bbbb-cccc", ref: "ref-a", title: "Title A", severity: "critical", paths: ["tools/x.ts"], created_at: "2026-12-20T00:00:00Z",
  state: "private", at: "2026-12-21T00:00:00Z", by: "private-chain", private_issue: 7, proposed_fix: "fix a", ...extra,
});
const next: AdvisoryRow = { id: "GHSA-dddd-eeee-ffff", ref: "ref-b", title: "Title B", severity: "low", paths: ["tools/y.ts"], created_at: "2026-12-22T00:00:00Z", state: "waiting", at: "2026-12-22T00:00:00Z", by: "disclosure-check", proposed_fix: "fix b" };

async function world() {
  const w = await setup(() => ({}));
  await mkdir(dirname(w.paths.advisoryLedger), { recursive: true });
  await writeFile(w.paths.advisoryLedger, [held({ state: "waiting", by: "disclosure-check", private_issue: undefined, at: "2026-12-20T00:00:00Z" }), held(), next].map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)))).join("\n") + "\n");
  return w;
}

describe("driver: the ends of a private chain (spec 558 AC-14)", () => {
  it("an abandonment frees the lane, writes the waiting row with the chain's reason, and the next intake takes the next row", async () => {
    const w = await world();
    const reason = "spec failed: the chain's bounds were reached";
    const c: Claim = { ...w.claim, state: { ...w.claim.state, stage: "abandoned", privateLane: true, advisoryId: "GHSA-aaaa-bbbb-cccc", history: [...w.claim.state.history, reason] } };
    await applyActions(w.deps, c, [{ type: "done" }]);
    expect(await readClaim(w.paths, 7)).toBeNull();
    const rows = await readAdvisoryLedger(w.paths);
    const a = rows.find((r) => r.id === "GHSA-aaaa-bbbb-cccc")!;
    expect(a).toMatchObject({ state: "waiting", by: "private-chain", private_issue: 7, reason: `abandoned: ${reason}` });
    expect(rows.some((r) => r.state === "private" || r.state === "landing")).toBe(false);
    expect(takeable(rows).map((r) => r.id)).toEqual(["GHSA-dddd-eeee-ffff"]);
  }, 60_000);

  it("a confirmed no-change writes merged with its ground", async () => {
    const w = await world();
    const c: Claim = { ...w.claim, state: { ...w.claim.state, privateLane: true, advisoryId: "GHSA-aaaa-bbbb-cccc" } };
    await applyActions(w.deps, c, [{ type: "no_change_log", by: "spec", ground: "on_main", outcome: "confirmed" }]);
    const a = (await readAdvisoryLedger(w.paths)).find((r) => r.id === "GHSA-aaaa-bbbb-cccc")!;
    expect(a).toMatchObject({ state: "merged", by: "private-chain", private_issue: 7, reason: "no change: on_main" });
  }, 60_000);

  it("a refused no-change leaves the row private", async () => {
    const w = await world();
    const c: Claim = { ...w.claim, state: { ...w.claim.state, privateLane: true, advisoryId: "GHSA-aaaa-bbbb-cccc" } };
    await applyActions(w.deps, c, [{ type: "no_change_log", by: "spec", ground: "on_main", outcome: "refused" }]);
    expect((await readAdvisoryLedger(w.paths)).find((r) => r.id === "GHSA-aaaa-bbbb-cccc")!.state).toBe("private");
  }, 60_000);
});
