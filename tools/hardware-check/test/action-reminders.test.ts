import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { FAILURE_MESSAGE, runActionReminders, USAGE_MESSAGE } from "../src/action-reminders.ts";
import { ACTIONS_LEAD } from "../src/reminder-plan.ts";
import { INSIDE_MESSAGE, repositoryRoot, type CommandIo } from "../src/register-summary.ts";
import { NOW } from "./fixtures/records.ts";
import { canaryNamedDir, emptyDir, removeMade, safeCanary, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";
import { canaryRegister, withActions } from "./fixtures/reminders.ts";

afterEach(removeMade);

const run = (argv: string[], now: () => Date = () => NOW) => {
  const out: string[] = [];
  const err: string[] = [];
  const io: CommandIo = { out: (t) => out.push(t), err: (t) => err.push(t), now };
  const code = runActionReminders(argv, io);
  return { code, out: out.join(""), err: err.join("") };
};
const flags = (dir: string, zone = "UTC", hour = "9") => ["--register", dir, "--zone", zone, "--hour", hour];
const act = (over: Record<string, unknown> = {}) => ({ category: "follow-up", owner: "maintainer", state: "open", ...over });
const DAY = "2026-12-24";

describe("AC-9 the command", () => {
  it("writes one line of plan JSON for a register and returns 0", () => {
    const d = writeRegisterDir(withActions([act({ due_on: "2026-12-20" }), act({ reminder: "manual", due_on: "2026-12-20" })]));
    const r = run(flags(d));
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out.endsWith("\n")).toBe(true);
    expect(r.out.slice(0, -1)).not.toContain("\n");
    const p = JSON.parse(r.out);
    expect(p).toMatchObject({ schema: "panelator-hardware-reminder-plan", version: 1, day: DAY, status: "ok", reason: null });
    expect(p.counts).toEqual({ open: 2, reminded: 1, manual: 1, scheduled: 0, undated: 0 });
    expect(p.actions_text).toContain(ACTIONS_LEAD);
  });
  it("uses the zone and the hour for the day", () => {
    const d = writeRegisterDir(withActions([]));
    expect(JSON.parse(run(flags(d, "UTC", "13")).out).day).toBe("2026-12-23");
    expect(JSON.parse(run(flags(d, "Pacific/Auckland", "1")).out).day).toBe("2026-12-25");
  });
  it("says unavailable, with the reason, for a missing, unreadable or malformed register", () => {
    const cases: [string, string][] = [
      [emptyDir(), "source-missing"], [`${emptyDir()}/nope`, "source-missing"], [writeRegisterDir("a: [unclosed"), "source-malformed"],
      [writeRegisterDir({ schema: "other", version: 1 }), "source-malformed"], [writeRegisterDir({ schema: "panelator-hardware-register", version: 9 }), "source-malformed"],
    ];
    const unreadable = emptyDir();
    mkdirSync(join(unreadable, "register.yaml"));
    cases.push([unreadable, "source-unreadable"]);
    for (const [dir, reason] of cases) {
      const r = run(flags(dir));
      expect(r.code).toBe(0);
      expect(JSON.parse(r.out)).toMatchObject({ status: "unavailable", reason, marks: [], actions_text: null, on_text: null });
    }
  });
  it("returns 2 with one fixed message for bad arguments", () => {
    const d = emptyDir();
    const bad = [
      [], ["--register", d], ["--register", d, "--zone", "UTC"], ["--zone", "UTC", "--hour", "9"], [...flags(d), "--extra", "x"], [...flags(d), "--hour", "9"],
      ["--register", d, "--zone", "UTC", "--hour"], ["--register", d, "--zone", "--hour", "9"], flags(d, "UTC", "9x"), flags(d, "UTC", "24"),
      flags(d, "Nowhere/Fictional", "9"), flags(d, "UTC", "-1"), flags(d, "UTC", ""),
    ];
    for (const argv of bad) {
      const r = run(argv);
      expect(r.code, JSON.stringify(argv)).toBe(2);
      expect(r.out).toBe("");
      expect(r.err).toBe(`${USAGE_MESSAGE}\n`);
    }
  });
  it("refuses a directory inside its own repository, also through a link", () => {
    const root = repositoryRoot();
    for (const dir of [root, join(root, "hardware")]) {
      const r = run(flags(dir));
      expect(r).toEqual({ code: 2, out: "", err: `${INSIDE_MESSAGE}\n` });
    }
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
  it("reads the real public record without asserting any value of it", () => {
    const r = run(flags(writeRegisterDir(withActions([]))));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).status).toBe("ok");
  });
});

describe("AC-8 the command's streams", () => {
  it("holds no canary, no other date and no key of the register", () => {
    const named = [
      canaryNamedDir(canaryRegister()), canaryNamedDir("a: [unclosed"), canaryNamedDir("unreadable"), canaryNamedDir("missing"),
      canaryNamedDir({ schema: "other", version: 1 }), canaryNamedDir({ schema: "panelator-hardware-register", version: 9 }),
    ];
    const dirs = [writeRegisterDir(canaryRegister()), writeRegisterDir("a: [unclosed"), emptyDir(), `${emptyDir()}/nope`, ...named];
    for (const d of dirs) {
      const r = run(flags(d));
      const text = r.out + r.err;
      for (const c of CAN) {
        expect(text).not.toContain(c);
        expect(text).not.toContain(safeCanary(c));
      }
      expect(text).not.toContain(d);
      expect(text).not.toContain("panelator-test-hwcheck");
      expect(text.match(/\d{4}-\d{2}-\d{2}/g) ?? []).toEqual([DAY]);
      expect(text).not.toMatch(/"next"|resolution|extra\d/);
    }
    expect(JSON.parse(run(flags(named[0]!)).out).status).toBe("ok");
  });
  it("echoes nothing of a bad directory argument either", () => {
    const d = canaryNamedDir("missing");
    const r = run(["--register", d, "--zone", "Nowhere/Fictional", "--hour", "9"]);
    expect(r.code).toBe(2);
    expect(r.out + r.err).not.toContain(safeCanary(CAN[0]!));
  });
  it("holds the lead in every actions text it makes", () => {
    for (const reg of [withActions([act({ due_on: "2026-12-01" })]), canaryRegister()]) {
      const p = JSON.parse(run(flags(writeRegisterDir(reg))).out);
      if (p.actions_text !== null) expect(p.actions_text).toContain(ACTIONS_LEAD);
    }
  });
});

describe("AC-16 no contact and no authority", () => {
  const src = (f: string) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src", f), "utf8");
  const specifiers = (text: string) => [...text.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);
  it("holds the imports of the two modules", () => {
    expect(specifiers(src("reminder-plan.ts"))).toEqual(["./evidence-summary.ts"]);
    for (const s of specifiers(src("action-reminders.ts"))) expect(s).toMatch(/^(\.\/[a-z-]+\.ts|node:path|node:url)$/);
  });
  it("names no environment, home, child process, socket, fetch, http or file write", () => {
    for (const f of ["reminder-plan.ts", "action-reminders.ts"]) {
      const text = src(f);
      const code = text.slice(0, text.indexOf("import.meta.main") === -1 ? undefined : text.indexOf("if (import.meta.main)"));
      expect(code).not.toMatch(/process\.env|homedir|child_process|\bnet\b|socket|fetch|\bhttps?\b|writeFile|appendFile|rename|unlink|rmSync|\brm\(|mkdir/);
    }
  });
});
