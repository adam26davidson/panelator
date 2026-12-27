import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyActions } from "../src/chain/driver.ts";
import { validate } from "../src/schema/validate.ts";
import { at, setup } from "./helpers/driver-harness.ts";

const sha = "c".repeat(40);

/** Spec 566 AC-5: the driver records a `check.rerun` event for a `check_rerun_outcome` action. */
describe("driver: check_rerun_outcome records check.rerun (spec 566)", () => {
  const lines = (dir: string): Record<string, any>[] =>
    (existsSync(dir) ? readdirSync(dir) : []).flatMap((f) => readFileSync(join(dir, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  const reruns = (dir: string) => lines(dir).filter((e) => e.kind === "check.rerun");

  it("writes one event with the check, sha, pull request number and outcome, and it validates", async () => {
    const { deps, claim, paths } = await setup(() => ({}));
    const c = at(claim, { stage: "verify", pr: { number: 9, head_sha: sha } });
    await applyActions(deps, c, [{ type: "check_rerun_outcome", check: "test", sha, outcome: "passed" }]);
    const rows = reruns(paths.events);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "check.rerun", issue: 7, payload: { check: "test", sha, pr: 9, outcome: "passed" } });
    expect(Object.keys(rows[0].payload).sort()).toEqual(["check", "outcome", "pr", "sha"]);
    expect(validate("event", rows[0])).toEqual({ ok: true });
  }, 60_000);

  it("writes pr null when the state has no pull request", async () => {
    const { deps, claim, paths } = await setup(() => ({}));
    const c = at(claim, { stage: "verify", pr: null });
    await applyActions(deps, c, [{ type: "check_rerun_outcome", check: "docs", sha, outcome: "superseded" }]);
    const rows = reruns(paths.events);
    expect(rows).toMatchObject([{ payload: { check: "docs", sha, pr: null, outcome: "superseded" } }]);
    expect(validate("event", rows[0])).toEqual({ ok: true });
  }, 60_000);
});
