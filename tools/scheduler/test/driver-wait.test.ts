import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyActions, step } from "../src/chain/driver.ts";
import { blockOnIssues, transition } from "../src/chain/machine.ts";
import { openIndex } from "../src/events/index.ts";
import { validate } from "../src/schema/validate.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { git } from "./helpers/repo-pair.ts";
import { at, plan, setup, writes } from "./helpers/driver-harness.ts";

// Spec 390 AC-3, AC-5: a block on issues has no PR; the resume plans again and pushes nothing.
describe("driver: a wait on issues (spec 390)", () => {
  const sha = "c".repeat(40);
  it("writes a record without pr, removes the claim and records block.started", async () => {
    const { deps, claim, paths } = await setup(() => ({}));
    const c = at(claim, { stage: "plan" });
    const { state, actions } = blockOnIssues(c.state, "plan", { issues: [9, 5], main_sha: sha, reason: "needs them" });
    expect(await applyActions(deps, { ...c, state }, actions)).toBe("ended");
    const file = join(paths.blocked, "7.json");
    const rec = JSON.parse(readFileSync(file, "utf8"));
    expect(rec).not.toHaveProperty("pr");
    expect(validate("blocked", rec)).toEqual({ ok: true });
    expect(await readClaim(paths, 7)).toBeNull();
    const db = openIndex(paths);
    const rows = db.prepare("SELECT payload FROM events WHERE issue = 7 AND kind = 'block.started'").all() as { payload: string }[];
    db.close();
    expect(rows.map((r) => JSON.parse(r.payload))).toMatchObject([{ kind: "issues", reason: "issues", issues: [5, 9], check: null }]);
  }, 60_000);

  it("still refuses a main_green block on a state without a PR", async () => {
    const { deps, claim } = await setup(() => ({}));
    await expect(applyActions(deps, claim, [{ type: "block", condition: { kind: "main_green", check: "test", main_sha: sha } }])).rejects.toThrow("block without a PR");
  }, 60_000);

  it("a claim holding unblocked posts one comment, launches a plan run and pushes nothing", async () => {
    const { deps, claim, gh, paths, pair } = await setup(() => ({ plan: [{ result: plan }] as never }));
    const blocked = blockOnIssues(at(claim, { stage: "plan" }).state, "plan", { issues: [5], main_sha: sha, reason: "r" }).state;
    const c = { ...claim, state: blocked, pendingEvent: { type: "unblocked" as const, main_sha: sha } };
    await writeClaim(paths, c);
    const before = git(pair.origin, "for-each-ref").trim();
    const r = await step(deps, c);
    expect(writes(gh).filter((w) => /\/issues\/7\/comments$/.test(w))).toHaveLength(1);
    expect(writes(gh).some((w) => /git\/refs|\/pulls/.test(w))).toBe(false);
    expect(git(pair.origin, "for-each-ref").trim()).toBe(before);
    expect(r.claim.state.stage).not.toBe("blocked");
    expect(r.claim.state.plan === null || r.claim.state.stage !== "plan").toBe(true);
    expect(transition(blocked, { type: "unblocked", main_sha: sha }).state.stage).toBe("plan");
  }, 60_000);
});
