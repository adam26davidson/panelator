// A call that never returns is ended at its budget (spec 128 AC-16).
import { BUDGET_PATTERN, CONFORMANCE_PATTERN, parseBudget } from "../lines.ts";
import { lineIndex, seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";

export const callBudget: HilTest = {
  name: "call-budget",
  async run(board) {
    const { expected, timeouts_s } = board.config;
    const conformanceAt = seenAt(board, CONFORMANCE_PATTERN);
    if (conformanceAt < 0) return { status: "skip", message: "no conformance line was seen" };
    const at = await lineIndex(board, BUDGET_PATTERN, conformanceAt + 1, board.arrivedAt(conformanceAt) + timeouts_s.runtime * 1000);
    if (at < 0) return { status: "fail", message: `no budget line within ${timeouts_s.runtime} s of the conformance line` };
    const line = board.lines()[at]!;
    const budget = parseBudget(line);
    if (!budget) return { status: "fail", message: `unparsable budget line: ${line}` };
    const { budget_us, budget_slack_us } = expected.runtime;
    const wrong: string[] = [];
    if (budget.result !== "overrun") wrong.push(`result ${budget.result}, expected overrun`);
    if (budget.budget_us !== budget_us) wrong.push(`budget_us ${budget.budget_us}, expected ${budget_us}`);
    if (budget.ended_us > budget_us + budget_slack_us) wrong.push(`ended_us ${budget.ended_us}, at most ${budget_us + budget_slack_us}`);
    return wrong.length ? { status: "fail", message: `${wrong.join("; ")}: ${line}` } : { status: "pass", message: line };
  },
};
