import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLAUDE_PRICES } from "../src/adapters/prices.ts";

const agents = join(import.meta.dirname, "..", "..", "..", "agents");

describe("CLAUDE_PRICES (spec 245 AC-5)", () => {
  it("has the table of the spec", () => {
    expect(CLAUDE_PRICES).toEqual({
      "claude-fable-5-2": { input: 8, output: 40, cache_read: 0.2, cache_write: 16 },
      "claude-opus-5-6": { input: 4, output: 20, cache_read: 0.2, cache_write: 8 },
      "claude-opus-5-5": { input: 4, output: 20, cache_read: 0.2, cache_write: 8 },
      "claude-sonnet-5-6": { input: 2, output: 10, cache_read: 0.1, cache_write: 4 },
      "claude-sonnet-5-5": { input: 2, output: 10, cache_read: 0.1, cache_write: 4 },
    });
  });
  it("prices every Claude model the repository's definitions name", () => {
    const names = new Set<string>();
    for (const dir of ["stages", "standing"]) {
      for (const f of readdirSync(join(agents, dir)).filter((n) => n.endsWith(".md"))) {
        const front = readFileSync(join(agents, dir, f), "utf8").split(/^---$/m)[1] ?? "";
        for (const m of front.matchAll(/^(?:model|fallback):\s*(claude-\S+)/gm)) names.add(m[1]!);
      }
    }
    const sched = readFileSync(join(agents, "scheduler.yaml"), "utf8").match(/^rescue_model:\s*(claude-[^\s#]+)/m);
    if (sched) names.add(sched[1]!);
    const params = readFileSync(join(agents, "parameters.yaml"), "utf8").match(/name: quota\.model_limit_fallback_model\n(?:.*\n)*?\s*default:\s*(claude-\S+)/);
    expect(params).not.toBeNull();
    names.add(params![1]!);
    expect(names.size).toBeGreaterThanOrEqual(3);
    for (const n of names) expect(CLAUDE_PRICES, n).toHaveProperty([n]);
  });
});
