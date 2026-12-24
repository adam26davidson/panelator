import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { readSummaryV4, summarizeV3 } from "../src/evidence-summary.ts";
import { loadRegister, projectRegisterV3 } from "../src/order-register.ts";
import { loadPublicRecord } from "../src/public-record.ts";
import { FAILURE_MESSAGE, runReconciliationSummary, USAGE_MESSAGE } from "../src/reconciliation-summary.ts";
import { INSIDE_MESSAGE, repositoryRoot, type CommandIo } from "../src/register-summary.ts";
import { NOW } from "./fixtures/records.ts";
import { canaryNamedDir, emptyDir, removeMade, safeCanary, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";
import { World } from "./fixtures/reconciliation.ts";
import { canaryRegister, withActions } from "./fixtures/reminders.ts";

afterEach(removeMade);

const run = (argv: string[], now: () => Date = () => NOW) => {
  const out: string[] = [];
  const err: string[] = [];
  const io: CommandIo = { out: (t) => out.push(t), err: (t) => err.push(t), now };
  const code = runReconciliationSummary(argv, io);
  return { code, out: out.join(""), err: err.join("") };
};
const flags = (dir: string, zone = "UTC", hour = "9") => ["--register", dir, "--zone", zone, "--hour", hour];
const act = (over: Record<string, unknown> = {}) => ({ category: "follow-up", owner: "maintainer", state: "open", ...over });

function world(): { w: World; argv: string[] } {
  const w = new World(7);
  w.full();
  writeFileSync(join(w.regDir, "register.yaml"), stringify(w.reg));
  return { w, argv: [...flags(w.regDir), "--requirements", w.fx.reqPath] };
}

describe("AC-15 the command", () => {
  it("writes one line of version 4 JSON that readSummaryV4 accepts and returns 0", () => {
    const { w, argv } = world();
    const r = run(argv);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out.endsWith("\n")).toBe(true);
    expect(r.out.slice(0, -1)).not.toContain("\n");
    const parsed = JSON.parse(r.out);
    expect(readSummaryV4(parsed).ok).toBe(true);
    expect(parsed.reconciliation.status).toBe("available");
    expect(parsed.reconciliation.open_checks).toBe(0);
    expect(parsed.reconciliation.counts.required).toBe(7);
    expect(w.size).toBe(7);
  });
  it("returns 0 and says so when the register, an export or the requirements cannot be read", () => {
    const { w, argv } = world();
    const noReq = run([...flags(w.regDir), "--requirements", join(emptyDir(), "none.yaml")]);
    expect(noReq.code).toBe(0);
    expect(JSON.parse(noReq.out).reconciliation.checks.local_package.reasons).toEqual(["requirements-unreadable"]);
    writeFileSync(join(w.regDir, "exp-4.csv"), "changed");
    expect(run(argv).code).toBe(0);
    const unreadable = emptyDir();
    mkdirSync(join(unreadable, "register.yaml"));
    for (const [dir, reason] of [[emptyDir(), "source-missing"], [unreadable, "source-unreadable"], [writeRegisterDir("a: [unclosed"), "source-malformed"]] as const) {
      const r = run(flags(dir));
      expect(r.code).toBe(0);
      expect(JSON.parse(r.out).reconciliation).toEqual({ status: "unavailable", reason });
    }
  });
  it("uses the real requirements of this repository by default", () => {
    const r = run(flags(writeRegisterDir(withActions([]))));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).reconciliation.status).toBe("available");
  });
  it("gives an action due tomorrow the due state of version 3, with no unrecognized-value issue", () => {
    const reg = withActions([act({ due_on: "2026-12-25", attempt: "try-1" })]);
    const dir = writeRegisterDir(reg);
    const parsed = JSON.parse(run(flags(dir)).out);
    const record = loadPublicRecord(repositoryRoot());
    const v3 = summarizeV3({ now: NOW, record, register: projectRegisterV3(loadRegister(dir), record, NOW, { zone: "UTC", hour: 9 }) });
    expect(parsed.actions).toEqual(v3.actions);
    expect(parsed.actions.entries[0]).toMatchObject({ due: "scheduled", attempt: "current" });
    expect(parsed.issues.filter((i: any) => i.section === "actions" && i.code === "unrecognized-value")).toEqual([]);
  });
  it("returns 2 with one fixed message for bad arguments", () => {
    const d = emptyDir();
    const bad = [
      [], ["--register", d], ["--register", d, "--zone", "UTC"], ["--zone", "UTC", "--hour", "9"], [...flags(d), "--extra", "x"], [...flags(d), "--hour", "9"],
      [...flags(d), "--requirements"], [...flags(d), "--requirements", "a", "--requirements", "b"], ["--register", d, "--zone", "UTC", "--hour"],
      flags(d, "UTC", "9x"), flags(d, "UTC", "24"), flags(d, "Nowhere/Fictional", "9"), flags(d, "UTC", "-1"), flags(d, "UTC", ""),
    ];
    for (const argv of bad) {
      const r = run(argv);
      expect(r.code, JSON.stringify(argv)).toBe(2);
      expect(r.out).toBe("");
      expect(r.err).toBe(`${USAGE_MESSAGE}\n`);
    }
  });
  it("refuses a register directory inside its own repository, also through a link", () => {
    const root = repositoryRoot();
    for (const dir of [root, join(root, "hardware")]) expect(run(flags(dir))).toEqual({ code: 2, out: "", err: `${INSIDE_MESSAGE}\n` });
    const link = join(emptyDir(), "link");
    symlinkSync(join(root, "hardware"), link);
    expect(run(flags(link)).code).toBe(2);
  });
  it("returns 1 with a fixed message for another failure, carrying no path or exception text", () => {
    const d = emptyDir();
    const r = run(flags(d), () => {
      throw new Error(`boom ${d}`);
    });
    expect(r).toEqual({ code: 1, out: "", err: `${FAILURE_MESSAGE}\n` });
  });
  it("holds no canary or path in either stream, for a canary as each path", () => {
    const named = [canaryNamedDir(canaryRegister()), canaryNamedDir("a: [unclosed"), canaryNamedDir("unreadable"), canaryNamedDir("missing")];
    const reqDir = emptyDir();
    const reqs = [join(reqDir, safeCanary(CAN[0]!)), join(reqDir, `${safeCanary(CAN[1]!)}.yaml`)];
    writeFileSync(reqs[1]!, `schema: ${safeCanary(CAN[2]!)}\n`);
    const runs = [...named.map((d) => run(flags(d))), ...reqs.map((q) => run([...flags(emptyDir()), "--requirements", q])), run(["--register", named[3]!, "--zone", safeCanary(CAN[0]!), "--hour", "9"])];
    for (const r of runs) {
      const text = r.out + r.err;
      for (const c of CAN) {
        expect(text).not.toContain(c);
        expect(text).not.toContain(safeCanary(c));
      }
      expect(text).not.toContain("panelator-test-hwcheck");
      expect(text).not.toContain(reqDir);
    }
    expect(JSON.parse(runs[0]!.out).version).toBe(4);
  });
});
