import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderActivation, renderRunbook } from "../src/runbook.ts";
import { RUNBOOK } from "../src/runbook-steps.ts";
import { mainCatalog, mainPolicy, mainRegister } from "./helpers.ts";
import { mainOptions, mainPin, pkg } from "./runbook-world.ts";

describe("spec 483 AC-8: the committed runbook", () => {
  it("equals the render of the files on the branch", () => {
    const t = readFileSync(join(pkg, "runbook.txt"), "utf8");
    expect(t).toBe(renderRunbook(RUNBOOK, mainCatalog(), mainRegister(), mainPolicy(), mainPin()));
    expect(t.endsWith("\n") && !t.endsWith("\n\n")).toBe(true);
  });
});
describe("spec 483 AC-19: the committed activation brief", () => {
  it("equals the render of the files on the branch", () => {
    expect(readFileSync(join(pkg, "activation.txt"), "utf8")).toBe(renderActivation(RUNBOOK, mainOptions(), mainRegister()));
  });
});
