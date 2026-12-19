import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { agentsDir } from "../src/config.ts";
import { readSensitiveGlobs } from "../src/profiles/resolve.ts";
import { validate } from "../src/schema/validate.ts";
import { writeClaim } from "../src/state/claims.ts";
import { approve, at, ghRoutes, impl, inputOf, plan, setup, spec, steps } from "./helpers/driver-harness.ts";
import { withTopDesign } from "./helpers/repo-pair.ts";

// Spec 305 AC-1, AC-2, AC-4: only the plan run is handed section 4's paths and the sensitive globs.
const GLOBS = readSensitiveGlobs(agentsDir).map((g) => `- \`${g}\``).join("\n");
const specListing = (section: string) => spec.replace(/(## \d+\. Interfaces and files\n)[\s\S]*?(\n## )/, `$1\n${section}\n$2`);
const world = (section: string) => setup(
  (sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }),
  undefined, undefined,
  withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": specListing(section) }, "specs/010-thing/spec.md"),
);

describe("driver: the plan run is handed the listed paths and the sensitive globs (spec 305)", () => {
  it("gives the plan both, and the implement and review runs neither", async () => {
    const w = await world("- `a.txt`\n- `missing/file.ts`");
    await steps(w.deps, w.claim, 4);
    const review = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha } });
    await writeClaim(w.paths, review);
    await step(w.deps, review);
    expect(w.adapter.ran.map((r) => r.split(":")[0])).toEqual(["plan", "implement", "review"]);
    const input = inputOf(w.paths, "7-plan-");
    expect(input.listed_paths).toBe("- `a.txt` (file, 2 bytes)\n- `missing/file.ts` (not in the worktree)");
    expect(input.sensitive_globs).toBe(GLOBS);
    expect(validate("stage-input", input).ok).toBe(true);
    for (const stage of ["7-implement-", "7-review-"]) {
      const other = inputOf(w.paths, stage);
      expect(other).not.toHaveProperty("listed_paths");
      expect(other).not.toHaveProperty("sensitive_globs");
    }
    for (const stage of ["7-plan-", "7-implement-", "7-review-"]) expect(inputOf(w.paths, stage)).not.toHaveProperty("cited_paths");
  }, 60_000);

  it("leaves listed_paths out when section 4 names no path (AC-3)", async () => {
    const w = await world("No files.");
    await steps(w.deps, w.claim, 2);
    const input = inputOf(w.paths, "7-plan-");
    expect(input).not.toHaveProperty("listed_paths");
    expect(input.sensitive_globs).toBe(GLOBS);
  }, 60_000);
});

// Spec 307 AC-1 to AC-4: the spec run is handed what its issue cites and the sensitive globs.
describe("driver: the spec run is handed the cited paths and the sensitive globs (spec 307)", () => {
  const specRun = async (issueBody: string) => {
    const w = await setup(() => ({ spec: [{}] }), (sha) => ghRoutes(sha, { issueBody }));
    const claim = at(w.claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(w.paths, claim);
    await step(w.deps, claim);
    return inputOf(w.paths, "7-spec-");
  };

  it("gives the spec run both texts and no listed_paths", async () => {
    const input = await specRun("Fix a.txt:1, as spec 010 asks; not gone/b.ts.");
    expect(input.cited_paths).toBe(`- \`a.txt\` (file, 2 bytes, cited at 1)\n- \`specs/010-thing/spec.md\` (file, ${Buffer.byteLength(spec)} bytes)`);
    expect(input.sensitive_globs).toBe(GLOBS);
    expect(input).not.toHaveProperty("listed_paths");
    expect(validate("stage-input", input).ok).toBe(true);
  }, 60_000);

  it("leaves cited_paths out when the issue cites no path that exists (AC-3)", async () => {
    const input = await specRun("A small fix in gone/b.ts.");
    expect(input).not.toHaveProperty("cited_paths");
    expect(input.sensitive_globs).toBe(GLOBS);
  }, 60_000);
});
