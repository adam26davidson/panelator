// Spec 579 AC-6: the board, not the Linux host, executed the bounded rejection check.
import { BUDGET_PATTERN, parseBanner, parseRuntime, RUNTIME_PATTERN } from "../lines.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";

const CHECK = /^panelator declaration-check(?:\s|$)/;
const CASE = /^panelator declaration-check export=(pn_abi_version|pn_update_hz|pn_width|pn_height) import=(random_u32|draw_pixel) token=trap result=pass$/;
const SUMMARY = "panelator declaration-check cases=8 result=pass";
const PAIRS = new Set(["pn_abi_version", "pn_update_hz", "pn_width", "pn_height"].flatMap((ex) =>
  ["random_u32", "draw_pixel"].map((imp) => `${ex}/${imp}`)));
const fail = (message: string): TestOutcome => ({ status: "fail", message });

export const declarationImports: HilTest = {
  name: "declaration-imports",
  async run(board) {
    const boot = board.lines().findLastIndex((line) => parseBanner(line) !== null);
    const runtimeAt = board.lines().findIndex((line, i) => i > boot && RUNTIME_PATTERN.test(line));
    const runtime = runtimeAt < 0 ? null : parseRuntime(board.lines()[runtimeAt]!);
    if (boot < 0 || !runtime || "error" in runtime) return { status: "skip", message: "no successful runtime start was seen" };
    const budgetAt = board.lines().findIndex((line, i) => i > runtimeAt && BUDGET_PATTERN.test(line));
    if (budgetAt < 0) return fail("no budget line after successful runtime start");
    if (board.lines().slice(runtimeAt + 1, budgetAt).some((line) => CHECK.test(line))) {
      return fail("declaration evidence preceded the budget line");
    }
    const deadline = board.arrivedAt(budgetAt) + board.config.timeouts_s.runtime * 1000;
    const seen = new Set<string>();
    const evidence: string[] = [];
    let summary = false;
    let from = budgetAt + 1;
    for (;;) {
      // Read through the first line after the summary too: duplicate/extra evidence must not hide behind an early pass.
      const at = await lineIndex(board, /./, from, deadline);
      if (at < 0) {
        return summary ? { status: "pass", message: evidence.join("\n") } : fail("missing declaration evidence or summary within the runtime timeout after budget");
      }
      from = at + 1;
      const line = board.lines()[at]!;
      if (parseBanner(line)) return fail("boot changed during declaration check");
      if (!CHECK.test(line)) {
        if (!summary) continue;
        // A prior test may already have buffered extra evidence after the end marker.
        if (board.lines().slice(from).some((extra) => CHECK.test(extra))) return fail("extra declaration evidence after summary");
        return { status: "pass", message: evidence.join("\n") };
      }
      if (board.arrivedAt(at) > deadline) return fail(`late declaration evidence: ${line}`);
      if (summary) return fail(`duplicate or out-of-order declaration evidence: ${line}`);
      if (line === SUMMARY) {
        if (seen.size !== PAIRS.size) return fail(`declaration summary missing pairs: ${[...PAIRS].filter((pair) => !seen.has(pair)).join(", ")}`);
        summary = true;
      } else {
        const match = CASE.exec(line);
        if (!match) return fail(`failed or malformed declaration evidence: ${line}`);
        const pair = `${match[1]}/${match[2]}`;
        if (!PAIRS.has(pair) || seen.has(pair)) return fail(`unexpected or duplicate declaration pair: ${line}`);
        seen.add(pair);
      }
      evidence.push(line);
    }
  },
};
