import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import { checkStores } from "../src/governance.ts";
import { statePaths } from "../../scheduler/src/state/paths.ts";
import { mainCatalog, mainStores } from "./helpers.ts";

describe("spec 483 AC-17: the offline kit as a store", () => {
  const kit = () => mainCatalog().datasets.find((d) => d.id === "recovery-offline-kit");
  it("is excluded as rebuildable, public, with no rule", () => {
    const d = kit()!;
    expect(d).toBeDefined();
    expect(d.owner).toBe("maintainer");
    expect(d.source_of_truth).toBe("git");
    expect(d.privacy).toBe("public");
    expect(d.depends_on).toEqual([]);
    expect(d.producers).toEqual([]);
    expect(d.match).toEqual([]);
    expect(d.growth).toBe("static");
    expect(d.unique_work).toBe("none");
    expect(d.measure).toBe("full");
    expect(d.treatment).toBe("exclude");
    expect(d.exclusion).toBe("rebuildable");
    expect(d.reason).toContain("outside the laptop");
    expect(d.reason).toContain("made again from the repository and the pin");
  });
  it("is classified in the register and takes no source entry", () => {
    const s = mainStores();
    expect(s.classifications["recovery-offline-kit"]).toEqual({ privacy: "public", treatment: "exclude", exclusion: "rebuildable" });
    for (const src of Object.values(s.sources)) expect(Object.values(src.stores)).not.toContain("recovery-offline-kit");
  });
  it("passes the governance comparison", () => {
    const p = statePaths("/state") as unknown as Record<string, string>;
    const found = { "scheduler-state-paths": Object.fromEntries(Object.entries(p).filter(([k]) => k !== "root").map(([k, v]) => [k, relative("/state", v)])) };
    expect(checkStores(mainStores(), mainCatalog(), found)).toEqual([]);
  });
});
