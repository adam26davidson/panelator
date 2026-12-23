import { describe, expect, it } from "vitest";
import type { BoardReports, WidgetLogLine } from "@/shared/api";
import { applyLiveEvent, LOG_CAP } from "./reports";
import { announcement, entryLine, errorCopy, statusSentence, summaryHeading } from "./widgetErrors";

const line = (n: number): WidgetLogLine => ({
  level: "info",
  placement: "a",
  received_at: "2026-12-12T10:00:00Z",
  text: `l${n}`,
});
const error = { detail: "", error: "trap", placement: "a", reported_at: "2026-12-12T10:00:00Z" } as const;
const held: BoardReports = { errors: [error], logs: [line(0)] };

describe("applyLiveEvent", () => {
  it("replaces both lists on reports", () => {
    const next = applyLiveEvent(held, JSON.stringify({ type: "reports", reports: { errors: [], logs: [line(1)] } }));
    expect(next).toEqual({ errors: [], logs: [line(1)] });
  });
  it("adds lines at the end and keeps the newest 200", () => {
    const lines = Array.from({ length: LOG_CAP }, (_, i) => line(i + 1));
    const next = applyLiveEvent(held, JSON.stringify({ type: "widget_logs", lines }));
    expect(next?.logs).toHaveLength(LOG_CAP);
    expect(next?.logs.at(-1)?.text).toBe(`l${LOG_CAP}`);
    expect(next?.logs[0]?.text).toBe("l1");
    expect(next?.errors).toEqual([error]);
  });
  it("starts from empty lists when nothing is held", () => {
    expect(applyLiveEvent(undefined, JSON.stringify({ type: "widget_logs", lines: [line(1)] }))).toEqual({
      errors: [],
      logs: [line(1)],
    });
  });
  it("replaces errors on widget_errors", () => {
    expect(applyLiveEvent(held, JSON.stringify({ type: "widget_errors", errors: [] }))).toEqual({
      errors: [],
      logs: held.logs,
    });
  });
  it("leaves the state alone for bad data, unknown types and missing lists", () => {
    for (const data of [
      "not json",
      "[]",
      "null",
      "3",
      '{"type":"other"}',
      '{"type":"widget_logs"}',
      '{"type":"reports"}',
    ])
      expect(applyLiveEvent(held, data)).toBe(held);
    expect(applyLiveEvent(undefined, "nope")).toBeUndefined();
  });
});

describe("the errors' copy", () => {
  it("has a fact and a remedy for each known error", () => {
    for (const kind of ["overruns", "trap", "load", "missing"]) {
      const copy = errorCopy(kind, "0.4.1");
      expect(copy.fact).not.toBe("");
      expect(copy.remedy).not.toBe("");
      expect(copy.word).toBeUndefined();
    }
    expect(errorCopy("missing", "0.4.1").fact).toContain("version 0.4.1");
  });
  it("words missing without a version", () => {
    expect(errorCopy("missing").fact).toBe("The board's firmware does not hold this widget at this version.");
  });
  it("gives an unknown value as the board's own word, with no remedy", () => {
    expect(errorCopy("weird")).toEqual({
      fact: "The board stopped this widget. The board's own word for why:",
      word: "weird",
    });
  });
  it("counts widgets", () => {
    expect(summaryHeading(1)).toBe("The board stopped 1 widget");
    expect(summaryHeading(3)).toBe("The board stopped 3 widgets");
    expect(entryLine(2)).toBe("Stopped 2 widgets");
    expect(statusSentence(1)).toBe("The board has this screen and stopped 1 widget. Apply sends the screen again.");
    expect(announcement("x")).toBe("The board stopped x.");
  });
});
