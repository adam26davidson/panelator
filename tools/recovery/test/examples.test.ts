// Spec 449 AC-20: schedule examples that cannot be enabled.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(pkg, "..", "..");
const dir = join(pkg, "examples");
const read = (f: string): string => readFileSync(join(dir, f), "utf8");

describe("spec 449 AC-20: the examples", () => {
  it("holds exactly the two files, each marked and with no [Install] section", () => {
    expect(readdirSync(dir).sort()).toEqual(["panelator-recovery-capture.service.example", "panelator-recovery-capture.timer.example"]);
    for (const f of readdirSync(dir)) {
      const t = read(f);
      const first = t.split("\n")[0]!;
      expect(first.startsWith("#") && first.includes("EXAMPLE ONLY") && first.includes("not installed, not enabled"), f).toBe(true);
      expect(/^\[Install\]/m.test(t), f).toBe(false);
    }
  });
  it("has a oneshot service whose only command is a placeholder, and a persistent hourly timer", () => {
    const s = read("panelator-recovery-capture.service.example");
    expect(s).toMatch(/^Type=oneshot$/m);
    expect(s.split("\n").filter((l) => l.startsWith("ExecStart="))).toEqual(["ExecStart=@PANELATOR_RECOVERY_CAPTURE_COMMAND@"]);
    const t = read("panelator-recovery-capture.timer.example");
    expect(t).toMatch(/^OnCalendar=hourly$/m);
    expect(t).toMatch(/^Persistent=true$/m);
  });
  it("is named by nothing under the scheduler, the harness, agents or the workflows", () => {
    const needle = ["panelator", "recovery", "capture"].join("-");
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" || e.name === ".git" ? [] : e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const top of ["tools/scheduler", "tools/hil", "agents", ".github"]) {
      for (const f of walk(join(repo, top))) expect(readFileSync(f, "latin1").includes(needle), f).toBe(false);
    }
  });
});
