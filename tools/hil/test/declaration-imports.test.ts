// Spec 579 AC-6: strict, boot-scoped and time-bounded board evidence in both modes.
import { describe, expect, it } from "vitest";
import { LiveBoard, Log } from "../src/board.ts";
import type { Board } from "../src/board.ts";
import { declarationImports } from "../src/suite/declaration-imports.ts";
import { banner, budgetLine, config, declarationLines, FakeClock, FakeSerial, gap, runtimeLine, SHA, widgetStatus } from "./fakes.ts";

for (const mode of ["interp", "aot"] as const) {
  describe(`declaration-imports (${mode})`, () => {
    async function check(evidence: string[], options: { budget?: boolean; runtime?: string; buffered?: boolean; before?: string[] } = {}) {
      const clock = new FakeClock();
      const session = await new FakeSerial(clock, [[banner(SHA), options.runtime ?? runtimeLine({ mode }), ...(options.before ?? []),
        ...(options.budget === false ? [] : [budgetLine()]), ...evidence, widgetStatus(SHA)]]).open("p", { reset: true });
      const board = new LiveBoard(session, clock, new Log(), SHA, config, mode);
      await board.waitForLine(/panelator budget |panelator runtime /, 1000);
      if (options.buffered) await board.drain();
      else if (options.budget !== false) await board.waitForLine(/panelator budget /, 1000);
      return declarationImports.run(board);
    }

    it("keeps all eight case lines and the summary as reviewable evidence", async () => {
      expect(await check(declarationLines())).toEqual({ status: "pass", message: declarationLines().join("\n") });
    });
    it("passes already-buffered evidence that arrived within the deadline", async () => {
      expect(await check(declarationLines(), { buffered: true })).toMatchObject({ status: "pass" });
    });
    for (let missing = 0; missing < 8; missing++) {
      it(`fails when pair ${missing} is missing`, async () => {
        expect(await check(declarationLines().filter((_, i) => i !== missing))).toMatchObject({ status: "fail" });
      });
    }
    const lines = declarationLines();
    it.each([
      ["wrong token", [lines[0]!.replace("token=trap", "token=declaration"), ...lines.slice(1)]],
      ["unexpected pair", [lines[0]!.replace("random_u32", "config_len"), ...lines.slice(1)]],
      ["duplicate pair", [lines[0]!, ...lines]],
      ["failed case", [lines[0]!.replace("result=pass", "result=fail"), ...lines.slice(1)]],
      ["malformed case", ["panelator declaration-check export=pn_width", ...lines.slice(1)]],
      ["extra fields", [lines[0]! + " extra=1", ...lines.slice(1)]],
      ["failed healthy-control summary", [...lines.slice(0, -1), lines[8]!.replace("pass", "fail")]],
      ["malformed summary", [...lines.slice(0, -1), "panelator declaration-check cases=eight result=pass"]],
      ["wrong count", [...lines.slice(0, -1), "panelator declaration-check cases=7 result=pass"]],
      ["missing summary", lines.slice(0, -1)],
      ["duplicate summary", [...lines, lines[8]!]],
      ["case after summary", [...lines, lines[0]!]],
      ["summary before cases", [lines[8]!, ...lines.slice(0, -1)]],
      ["timeout", [gap(config.timeouts_s.runtime * 1000 + 1), ...lines]],
      ["one absolute deadline", [...lines.slice(0, 4), gap(config.timeouts_s.runtime * 1000), ...lines.slice(4)]],
      ["missing evidence", []],
    ])("fails on %s", async (_name, evidence) => {
      expect(await check(evidence)).toMatchObject({ status: "fail" });
    });
    for (const buffered of [false, true]) {
      it.each([
        ["duplicate summary", lines[8]!],
        ["failing case", lines[0]!.replace("result=pass", "result=fail")],
      ])(`fails on %s after unrelated output (${buffered ? "buffered" : "streaming"})`, async (_name, extra) => {
        expect(await check([...lines, "unrelated console output", extra], { buffered })).toMatchObject({ status: "fail" });
      });
    }
    it("fails on buffered evidence that arrived after the deadline", async () => {
      expect(await check([gap(config.timeouts_s.runtime * 1000 + 1), ...lines], { buffered: true })).toMatchObject({ status: "fail" });
    });
    it("fails when evidence precedes the budget", async () => {
      expect(await check(lines.slice(1), { before: [lines[0]!] })).toMatchObject({ status: "fail" });
    });
    it("fails without a budget after successful startup", async () => {
      expect(await check(lines, { budget: false, buffered: true })).toMatchObject({ status: "fail" });
    });
    it("skips only without a successful runtime start", async () => {
      expect(await check(lines, { runtime: "panelator runtime error=start" })).toMatchObject({ status: "skip" });
      const absent = { lines: () => [] } as unknown as Board;
      expect(await declarationImports.run(absent)).toMatchObject({ status: "skip" });
    });
    it("does not reuse declaration evidence from before this boot", async () => {
      const history = [...lines, banner(SHA), runtimeLine({ mode }), budgetLine()];
      const board = {
        lines: () => history, config, now: () => 0, arrivedAt: () => 0, waitForLine: async () => null,
      } as unknown as Board;
      expect(await declarationImports.run(board)).toMatchObject({ status: "fail" });
    });
  });
}
