import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const NEEDLE = ["tools", "recovery", "src"].join("/");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    if (n === "node_modules") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

describe("spec 431 AC-17: nothing calls the inventory", () => {
  it("is named in no file of the scheduler's sources, the HIL harness's sources, agents/ or the workflows", () => {
    const dirs = ["tools/scheduler/src", "tools/hil/src", "agents", ".github/workflows"];
    let seen = 0;
    for (const d of dirs) for (const f of files(join(repo, d))) {
      seen++;
      expect(readFileSync(f, "utf8").includes(NEEDLE), f).toBe(false);
    }
    expect(seen).toBeGreaterThan(20);
  });
  it("has a README entry with the command and the three statements", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    expect(at).toBeGreaterThan(0);
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    expect(entry).toContain("node tools/recovery/src/inventory.ts --root <kind>=<path>");
    expect(entry).toContain("reads directory listings and file metadata only");
    expect(entry).toContain("holds no file name, path or content");
    expect(entry).toMatch(/maintainer's separately authorized act \(design `data-protection-and-recovery`, section 2\), which no stage performs/);
  });
});
