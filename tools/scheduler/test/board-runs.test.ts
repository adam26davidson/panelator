import { describe, expect, it } from "vitest";
import { boardCheckName, boardRunsReason } from "../src/chain/board-runs.ts";
import { validate } from "../src/schema/validate.ts";

const sha = "a".repeat(40);
const impl = (extra: object) => ({ pr_number: 1, head_sha: sha, tasks_done: [], ...extra });
const fix = (extra: object) => ({ head_sha: sha, addressed: [], ...extra });
const q = { kind: "capability", question: "q", options: [{ label: "a", cost: "c" }], recommendation: "r" };
const one = [{ mode: "interp", scene: "host-still" }];

describe("board_runs (spec 406 AC-1)", () => {
  it("accepts one to four entries on implement and fix", () => {
    for (const n of [1, 2, 3, 4]) {
      const runs = Array.from({ length: n }, (_, i) => ({ mode: "aot", scene: `s${i}`, budget_us: "16000" }));
      expect(validate("implement-result", impl({ board_runs: runs })).ok).toBe(true);
      expect(validate("fix-result", fix({ board_runs: runs })).ok).toBe(true);
    }
  });
  it("refuses zero, five, unknown keys and bad values", () => {
    const bad: unknown[] = [
      [],
      Array.from({ length: 5 }, (_, i) => ({ mode: "aot", scene: `s${i}` })),
      [{ mode: "interp", scene: "x", extra: 1 }],
      [{ mode: "jit", scene: "x" }],
      [{ mode: "aot", scene: "Bad" }],
      [{ mode: "aot", scene: "-x" }],
      [{ mode: "aot", scene: "x", budget_us: "99" }],
      [{ mode: "aot", scene: "x", budget_us: "0100" }],
      [{ mode: "aot", scene: "x", budget_us: 1000 }],
      [{ mode: "aot" }],
    ];
    for (const board_runs of bad) {
      expect(validate("implement-result", impl({ board_runs })).ok).toBe(false);
      expect(validate("fix-result", fix({ board_runs })).ok).toBe(false);
    }
  });
  it("refuses the field beside an escalation alone and in other stages", () => {
    expect(validate("implement-result", { escalation: q, board_runs: one }).ok).toBe(false);
    expect(validate("fix-result", { escalation: q, board_runs: one }).ok).toBe(false);
    expect(validate("plan-result", { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a"] }], board_runs: one }).ok).toBe(false);
    expect(validate("review-result", { verdict: "approve", findings_on_pr: [], declined_to_judge: [], board_runs: one }).ok).toBe(false);
    expect(validate("spec-result", { verdict: "ready", board_runs: one }).ok).toBe(false);
    expect(validate("design-result", { board_runs: one }).ok).toBe(false);
  });
  it("names the checks as hil.yml does", () => {
    expect(boardCheckName({ mode: "interp", scene: "host-still" })).toBe("hil-interp-host-still");
    expect(boardCheckName({ mode: "aot", scene: "spike" })).toBe("hil-aot");
    expect(boardCheckName({ mode: "interp", scene: "spike", budget_us: "16000" })).toBe("hil-interp-b16000");
    expect(boardCheckName({ mode: "aot", scene: "host-scroll", budget_us: "500" })).toBe("hil-aot-host-scroll-b500");
  });
  it("refuses the pull request's own hil and duplicates", () => {
    expect(boardRunsReason([{ mode: "interp", scene: "spike" }])).toMatch(/^result: invalid/);
    expect(boardRunsReason([{ mode: "aot", scene: "x" }, { mode: "aot", scene: "x" }])).toMatch(/^result: invalid/);
    expect(boardRunsReason([{ mode: "aot", scene: "spike" }, { mode: "interp", scene: "x" }])).toBeNull();
  });
});
