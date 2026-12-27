import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chainWhat, noteRunStarted } from "../src/quota/book.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

// Spec 558 AC-3: the shared quota book keys a private stage in flight as `private:<n>`, never `issue:<n>`.
describe("the in-flight key of a private stage (spec 558 AC-3)", () => {
  let root = "";
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });
  it("names the lane", () => {
    expect(chainWhat(7)).toBe("issue:7");
    expect(chainWhat(7, "public")).toBe("issue:7");
    expect(chainWhat(7, "private")).toBe("private:7");
  });
  it("keeps private issue 7 and public issue 7 apart in flight", async () => {
    root = mkdtempSync(join(tmpdir(), "panelator-test-quota-"));
    const paths = statePaths(root);
    await ensureStateDirs(paths);
    const at = "2026-12-28T00:00:00Z";
    await noteRunStarted(paths, { what: chainWhat(7), stage: "implement", model: "claude-sonnet-5-5", started_at: at });
    await noteRunStarted(paths, { what: chainWhat(7, "private"), stage: "implement", model: "claude-sonnet-5-5", started_at: at });
    const flights = () => Object.keys(JSON.parse(readFileSync(paths.quota, "utf8")).in_flight ?? {}).sort();
    expect(flights()).toHaveLength(2);
    expect(flights().some((k) => k.startsWith("private:7|"))).toBe(true);
    expect(flights().some((k) => k.startsWith("issue:7|"))).toBe(true);
  });
});
