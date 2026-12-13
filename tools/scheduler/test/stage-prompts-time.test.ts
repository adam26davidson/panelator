import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("implement and fix prompts (spec 245 AC-8)", () => {
  for (const stage of ["implement", "fix"]) {
    it(`${stage}.md fits waits to the deadline`, () => {
      const body = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents", "stages", `${stage}.md`), "utf8").replace(/\s+/g, " ");
      expect(body).toContain("**Time and waiting.** This run is stopped at the time in the environment variable `PANELATOR_STAGE_DEADLINE` (UTC)");
      expect(body).toContain("Do not wait for the pull request's own checks");
      expect(body).toContain("Stop every background process you started");
      expect(body).toContain("the run ends five minutes after your last turn, whatever is still running.");
    });
  }
});
