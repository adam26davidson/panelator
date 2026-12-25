import { describe, expect, it } from "vitest";
import { HISTORY_ENTRY_MAX, checkFailureEntry } from "../src/chain/machine.ts";
import { cleanJobLog } from "../src/github/job-log.ts";
import { scriptFailureMessage } from "./helpers/script-failure.ts";

const CMD = "pnpm -F @panelator/console test";
const wrap = (l: string) => `\x1b[90m${l}\x1b[39m`;

function jsdomBlocks(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(wrap(`stderr | console/test/screens.test.tsx > screen ${i}`), wrap("Not implemented: Window's scrollTo() method"), "");
  return out;
}

function failedTests(n: number, long = false): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const pad = long ? `${"x".repeat(100)}` : "";
    out.push(` FAIL  console/test/screens.test.tsx > suite > test number ${i} ${pad}${"y".repeat(long ? 80 : 0)}`);
    out.push(`AssertionError: error text ${i} ${pad}${"z".repeat(long ? 80 : 0)}`);
    for (let j = 0; j < 30; j++) out.push(`  detail ${i}.${j}`);
  }
  return out;
}

const err1 = { code: 1 };
const counts = (n: number) => Array.from({ length: n - 1 }, (_, i) => ` ✓ file ${i}`).concat(["Tests  3 failed"]).join("\n");

describe("scriptFailureMessage (spec 468)", () => {
  it("leads with the failed tests whatever the noise", () => {
    const errLines = [...jsdomBlocks(150), "⎯⎯⎯ Failed Tests 3 ⎯⎯⎯", ...failedTests(3)];
    const nonEmpty = errLines.filter((l) => l.trim()).length;
    const msg = scriptFailureMessage(CMD, err1, counts(300), errLines.map(wrap).join("\n"));
    const lines = msg.split("\n");
    expect(lines[0]).toBe("pnpm -F @panelator/console test: exit status 1");
    expect(lines[1]).toBe("--- failed: 3 ---");
    for (let i = 0; i < 3; i++) {
      expect(lines[2 + 2 * i]).toBe(`FAIL  console/test/screens.test.tsx > suite > test number ${i}`);
      expect(lines[3 + 2 * i]).toBe(`  AssertionError: error text ${i}`);
    }
    expect(lines[8]).toBe(`--- stderr, last 25 of ${nonEmpty} lines ---`);
    expect(msg).not.toContain("\x1b");
    expect(lines.length).toBeLessThanOrEqual(64);
  });

  it("names the first ten of more than ten", () => {
    const lines = scriptFailureMessage(CMD, err1, "", failedTests(12).join("\n")).split("\n");
    expect(lines[1]).toBe("--- failed: first 10 of 12 ---");
    for (let i = 0; i < 10; i++) {
      expect(lines[2 + 2 * i]).toContain(`test number ${i}`);
      expect(lines[3 + 2 * i]).toContain(`error text ${i}`);
    }
    expect(lines[22]).toMatch(/^--- stderr/);
  });

  it("gives tests that share an error one error line", () => {
    const lines = scriptFailureMessage(CMD, err1, "", [" FAIL  a > one", " FAIL  a > two", "AssertionError: shared"].join("\n")).split("\n");
    expect(lines.slice(1, 5)).toEqual(["--- failed: 2 ---", "FAIL  a > one", "FAIL  a > two", "  AssertionError: shared"]);
  });

  it("has no failed part without a failed line", () => {
    const lines = scriptFailureMessage(CMD, err1, "error TS2322: a\nerror TS2322: b\nerror TS2322: c", "e1\ne2").split("\n");
    expect(lines.some((l) => l.startsWith("--- failed"))).toBe(false);
    expect(lines.slice(1)).toEqual(["--- stderr, 2 lines ---", "e1", "e2", "--- stdout, 3 lines ---", "error TS2322: a", "error TS2322: b", "error TS2322: c"]);
  });

  it("shows the tails and cuts long lines", () => {
    const mk = (long: number) => Array.from({ length: 100 }, (_, i) => (i + 1 === long ? `line ${i + 1} ${"q".repeat(300)}` : `line ${i + 1}`)).join("\n");
    const lines = scriptFailureMessage(CMD, err1, mk(90), mk(0)).split("\n");
    const e = lines.indexOf("--- stderr, last 25 of 100 lines ---");
    const o = lines.indexOf("--- stdout, last 15 of 100 lines ---");
    expect(e).toBeGreaterThan(0);
    expect(lines.slice(e + 1, o)).toEqual(Array.from({ length: 25 }, (_, i) => `line ${76 + i}`));
    const outPart = lines.slice(o + 1);
    expect(outPart).toEqual(Array.from({ length: 15 }, (_, i) => (i + 86 === 90 ? `line 90 ${"q".repeat(300)}`.slice(0, 160) : `line ${86 + i}`)));
    const empty = scriptFailureMessage(CMD, err1, "", "x").split("\n");
    expect(empty.at(-1)).toBe("--- stdout, empty ---");
  });

  it("says how the script ended", () => {
    const first = (e: object) => scriptFailureMessage(CMD, e, "", "").split("\n")[0];
    expect(first({ code: 3 })).toMatch(/exit status 3$/);
    const stopped = first({ signal: "SIGTERM", killed: true });
    expect(stopped).toContain("stopped by the helper with SIGTERM");
    expect(stopped).toContain("280 s");
    expect(stopped).toContain("32 MiB");
    expect(first({ signal: "SIGKILL" })).toMatch(/ended by SIGKILL$/);
    expect(first({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", message: "stdout maxBuffer length exceeded\nmore" })).toBe(`${CMD}: stdout maxBuffer length exceeded`);
  });

  it("reaches a stage's history through both cuts", () => {
    const stderr = [...jsdomBlocks(150), ...failedTests(10, true)].join("\n");
    const stdout = Array.from({ length: 300 }, (_, i) => `out ${i}`).join("\n");
    const msg = scriptFailureMessage(CMD, err1, stdout, stderr);
    const log = [
      ...Array.from({ length: 300 }, (_, i) => `filler ${i}`),
      " × tools/scheduler/test/console-package.test.ts > the console package (spec 051) > passes its test script",
      `   → ${msg}`,
      "after one",
      "after two",
      " FAIL  tools/scheduler/test/console-package.test.ts > the console package (spec 051) > passes its test script",
      `AssertionError: ${msg}: expected 1 to be 0`,
      ...Array.from({ length: 12 }, (_, i) => `tail ${i}`),
      "##[error]Process completed with exit code 1.",
    ].join("\n");
    const entry = checkFailureEntry(`test\n${cleanJobLog(log, 200)}`);
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    expect(entry).toContain(msg.split("\n")[0]);
    expect(entry).toContain("--- failed: 10 ---");
    const lines = msg.split("\n").slice(2, 22);
    for (const l of lines) expect(entry).toContain(l.slice(0, 160));
    for (const l of failedTests(10, true).filter((x) => /^( FAIL|AssertionError)/.test(x))) expect(entry).toContain(l.trim().slice(0, 160));
  });
});
