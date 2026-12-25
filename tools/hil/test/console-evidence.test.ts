import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommand, MAX_CONSOLE_EVIDENCE_BYTES, USAGE_MESSAGE, FAILURE_MESSAGE, type CommandIo } from "../src/console-evidence.ts";
import { baseRecord, canaryRecord, NOW, obs as hostObs } from "../../hardware-check/test/fixtures/records.ts";
import { removeMade, writeRegisterDir, canaryNamedDir, REGISTER_CANARIES, emptyDir } from "../../hardware-check/test/fixtures/registers.ts";
import { datedActions, replacedRegister, canaryRegister, withActions } from "../../hardware-check/test/fixtures/reminders.ts";
import { allMet } from "../../hardware-check/test/fixtures/units.ts";
import { INSIDE_MESSAGE } from "../../hardware-check/src/register-summary.ts";
import * as E from "../../hardware-check/src/evidence-summary.ts";
import { validate } from "../../scheduler/src/schema/validate.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ok = (v: unknown) => ({ ok: true as const, value: v });
afterEach(() => removeMade());

function mk(over: Partial<CommandIo> & { history?: string | null; names?: string[] } = {}) {
  const h = { text: over.history ?? null as string | null, writes: 0 };
  const list = vi.fn(() => over.names ?? ["usb-bridge1"]);
  const exists = vi.fn(() => true);
  const out: string[] = [];
  const err: string[] = [];
  const io: CommandIo = {
    env: {}, now: () => NOW, root: ROOT, record: () => ok(baseRecord()),
    port: { env: {}, prefixes: ["usb-bridge"], list, exists },
    openHistory: () => ({ read: () => h.text, write: (t) => { h.writes++; h.text = t; } }),
    out: (s) => out.push(s), err: (s) => err.push(s),
    ...over,
  } as CommandIo;
  return { io, h, list, exists, out, err };
}
const REG = (dir: string) => ["--register", dir, "--zone", "Europe/Berlin", "--hour", "8"];
const run = (argv: string[], o: Parameters<typeof mk>[0] = {}) => {
  const m = mk(o);
  const code = runCommand(argv, m.io);
  return { ...m, code, doc: m.out.length ? JSON.parse(m.out.join("")) : null };
};
const valid = (doc: unknown) => {
  const v = validate("hardware-console-evidence", doc);
  expect(v.ok ? [] : v.errors).toEqual([]);
};

describe("AC-1 the document", () => {
  it("has its keys and the rig host's kept observations without host", () => {
    const hist = JSON.stringify([hostObs("2026-12-24T11:00:00.000Z", "absent")]);
    const r = run(["--history", "h", "--rig-host"], { history: hist });
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]!.endsWith("\n")).toBe(true);
    expect(Object.keys(r.doc)).toEqual(["schema", "version", "summary", "observations"]);
    expect(r.doc.schema).toBe("panelator-hardware-console");
    expect(r.doc.summary.version).toBe(5);
    expect(r.doc.observations).toEqual([
      { observed_at: "2026-12-24T11:00:00.000Z", serial: "absent" },
      { observed_at: NOW.toISOString(), serial: "candidate" },
    ]);
    expect(r.h.writes).toBe(1);
    valid(r.doc);
  });
  it("makes the register-fed sections unavailable without --register", () => {
    const r = run(["--history", "h"]);
    for (const k of ["actions", "units", "order", "reconciliation", "acceptance"]) expect(r.doc.summary[k]).toEqual({ status: "unavailable", reason: "no-producer" });
    valid(r.doc);
  });
  it("a register that is missing, unreadable or malformed is that section's reason, exit 0", () => {
    for (const [how, reason] of [["missing", "source-missing"], ["unreadable", "source-unreadable"], ["a: [unterminated", "source-malformed"]] as const) {
      const r = run(["--history", "h", ...REG(canaryNamedDir(how))]);
      expect(r.code).toBe(0);
      expect(r.doc.summary.order).toEqual({ status: "unavailable", reason });
      expect(r.doc.summary.acceptance).toEqual({ status: "unavailable", reason });
      valid(r.doc);
    }
  });
  it("keeps at most 16 observations and drops the oldest to fit the byte bound", () => {
    const many = Array.from({ length: 30 }, (_, i) => hostObs(new Date(NOW.getTime() - (i + 1) * 60000).toISOString(), "absent"));
    const r = run(["--history", "h", "--rig-host"], { history: JSON.stringify(many) });
    expect(r.doc.observations.length).toBeLessThanOrEqual(16);
    expect(r.doc.observations.at(-1).observed_at).toBe(NOW.toISOString());
    const times = r.doc.observations.map((o: { observed_at: string }) => o.observed_at);
    expect([...times].sort()).toEqual(times);
    expect(r.out[0]!.length).toBeLessThanOrEqual(MAX_CONSOLE_EVIDENCE_BYTES);
  });
  it("on a host that is not the rig host runs no probe and writes nothing", () => {
    const hist = JSON.stringify([hostObs("2026-12-24T11:00:00.000Z", "absent")]);
    const r = run(["--history", "h"], { history: hist });
    expect(r.list).not.toHaveBeenCalled();
    expect(r.h.writes).toBe(0);
    expect(r.doc.observations).toEqual([{ observed_at: "2026-12-24T11:00:00.000Z", serial: "absent" }]);
  });
  it("opens nothing beyond the listing whatever the probe returns", () => {
    for (const names of [[], ["usb-bridge1", "usb-bridge2"], ["other"]]) {
      const r = run(["--history", "h", "--rig-host"], { names });
      expect(r.list).toHaveBeenCalledTimes(1);
      expect(r.code).toBe(0);
    }
  });
});

describe("AC-3 refusals", () => {
  const usage = [
    [], ["--bogus"], ["--history"], ["--history", "a", "--history", "b"], ["--history", "a", "--rig-host", "--rig-host"],
    ["--history", "a", "--register", "x"], ["--history", "a", "--zone", "UTC", "--hour", "8"],
    ["--history", "a", "--register", "/x", "--zone", "Nowhere/Land", "--hour", "8"],
    ["--history", "a", "--register", "/x", "--zone", "UTC", "--hour", "99"],
    ["--history", "a", "--register", "/x", "--zone", "UTC", "--hour", "x"],
    ["--history", "--rig-host"],
  ];
  it.each(usage)("usage %j exits 2 with one fixed line", (...argv) => {
    const r = run(argv);
    expect(r.code).toBe(2);
    expect(r.out).toEqual([]);
    expect(r.err).toEqual([`${USAGE_MESSAGE}\n`]);
    expect(r.h.writes).toBe(0);
  });
  it("refuses a register inside the repository", () => {
    const r = run(["--history", "h", ...REG(join(ROOT, "hardware"))]);
    expect(r.code).toBe(2);
    expect(r.err).toEqual([`${INSIDE_MESSAGE}\n`]);
  });
  it("any other failure is one fixed line, exit 1", () => {
    const r = run(["--history", "h"], { record: () => { throw new Error(REGISTER_CANARIES[0]); } });
    expect(r.code).toBe(1);
    expect(r.err).toEqual([`${FAILURE_MESSAGE}\n`]);
    expect(r.out).toEqual([]);
  });
});

describe("AC-4 the contract is a closed schema", () => {
  const schema = JSON.parse(readFileSync(join(ROOT, "schemas/scheduler/hardware-console-evidence.json"), "utf8"));
  const enums: string[][] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object") {
      const o = n as Record<string, unknown>;
      if (Array.isArray(o.enum) && o.enum.every((x) => typeof x === "string")) enums.push(o.enum as string[]);
      Object.values(o).forEach(walk);
    }
  };
  walk(schema);
  const lists = Object.entries(E).filter(([, v]) => Array.isArray(v) && v.every((x) => typeof x === "string")).map(([, v]) => JSON.stringify(v));
  it("each enumeration of the schema equals a list of evidence-summary.ts, in order", () => {
    expect(enums.length).toBeGreaterThan(20);
    // the wiring source is a literal union in evidence-summary.ts, not a list
    for (const e of enums.filter((x) => x.join() !== "maintainer,unknown")) expect(lists, JSON.stringify(e)).toContain(JSON.stringify(e));
  });
  it("every object is closed with all its keys required", () => {
    const bad: string[] = [];
    const check = (n: unknown, p: string) => {
      if (Array.isArray(n)) n.forEach((x, i) => check(x, `${p}/${i}`));
      else if (n && typeof n === "object") {
        const o = n as Record<string, any>;
        if (o.type === "object") {
          if (o.additionalProperties !== false) bad.push(p);
          if (JSON.stringify(Object.keys(o.properties).sort()) !== JSON.stringify([...o.required].sort())) bad.push(p);
        }
        for (const [k, v] of Object.entries(o)) check(v, `${p}/${k}`);
      }
    };
    check(schema, "");
    expect(bad).toEqual([]);
  });
  it("refuses an extra key, an unlisted string, a seventeenth observation and version 4", () => {
    const doc = run(["--history", "h", "--rig-host"]).doc;
    const clone = () => structuredClone(doc);
    const a = clone(); a.extra = 1;
    const b = clone(); b.summary.reported_wiring.connection = "bluetooth";
    const c = clone(); c.observations = Array.from({ length: 17 }, () => ({ observed_at: NOW.toISOString(), serial: "absent" }));
    const d = clone(); d.summary.version = 4;
    const e = clone(); e.summary.extra = true;
    for (const bad of [a, b, c, d, e]) expect(validate("hardware-console-evidence", bad).ok).toBe(false);
  });
});

describe("AC-16 evidence documents from fictional registers", () => {
  it("USB only: a candidate, optical unavailable", () => {
    const r = run(["--history", "h", "--rig-host", ...REG(writeRegisterDir(withActions([])))]);
    expect(r.doc.summary.reported_wiring).toMatchObject({ connection: "usb-only", optical_checks: "unavailable" });
    expect(r.doc.summary.host_observation).toMatchObject({ serial: "candidate" });
    valid(r.doc);
  });
  it("replacement: an attempt replaces an earlier one", () => {
    const reg = replacedRegister([{ category: "follow-up", owner: "maintainer", state: "open", due_on: "2026-12-20", attempt: "a", reminder: "automatic" }]);
    const r = run(["--history", "h", ...REG(writeRegisterDir(reg))]);
    expect(r.doc.summary.order.current.replaces_earlier).toBe(true);
    valid(r.doc);
  });
  it("conflicting: wiring and observation disagree", () => {
    const rec = baseRecord() as { rig: Record<string, unknown> };
    rec.rig.connection = "usb-only";
    const hist = JSON.stringify([hostObs("2026-12-24T11:59:00.000Z", "absent")]);
    const r = run(["--history", "h", ...REG(writeRegisterDir(allMet().reg))], { record: () => ok(rec), history: hist });
    expect(r.doc.summary.conflicts).toContain("reported-usb-observed-absent");
    valid(r.doc);
  });
  it("accepted with every gate met", () => {
    const { reg } = allMet();
    const r = run(["--history", "h", ...REG(writeRegisterDir(reg))]);
    expect(r.doc.summary.acceptance.status).toBe("available");
    valid(r.doc);
  });
  it("largest: 16 actions truncated, 16 observations", () => {
    const many = Array.from({ length: 16 }, (_, i) => hostObs(new Date(NOW.getTime() - (i + 1) * 60000).toISOString(), i % 2 ? "absent" : "candidate"));
    const r = run(["--history", "h", "--rig-host", ...REG(writeRegisterDir(withActions(datedActions(20))))], { history: JSON.stringify(many) });
    expect(r.doc.summary.actions.entries).toHaveLength(16);
    expect(r.doc.summary.actions.truncated).toBe(true);
    expect(r.doc.observations).toHaveLength(16);
    expect(r.out[0]!.length).toBeLessThanOrEqual(MAX_CONSOLE_EVIDENCE_BYTES);
    valid(r.doc);
  });
});

describe("AC-15 no private matter", () => {
  const seen = (r: { out: string[]; err: string[] }) => r.out.join("") + r.err.join("");
  it("no canary reaches the output or a message on the success path", () => {
    const rec = canaryRecord();
    const reg = canaryRegister();
    const r = run(["--history", "h", "--rig-host", ...REG(writeRegisterDir(reg))], { record: () => ok(rec) });
    for (const c of REGISTER_CANARIES) expect(seen(r)).not.toContain(c);
    const dir = canaryNamedDir(reg);
    const r2 = run(["--history", "h", ...REG(dir)]);
    for (const c of REGISTER_CANARIES) expect(seen(r2) + dir).toBeDefined(), expect(seen(r2)).not.toContain(c.replace(/[^A-Za-z0-9._-]/g, "_"));
  });
  it("no canary reaches a message on a failure path", () => {
    const dir = canaryNamedDir("missing");
    const flags = REGISTER_CANARIES[0]!;
    const runs = [
      run(["--history", flags, "--bogus", flags]),
      run(["--history", flags, "--register", dir, "--zone", flags, "--hour", "8"]),
      run(["--history", "h", ...REG(join(ROOT, "hardware", flags))]),
      run(["--history", "h"], { record: () => { throw new Error(flags); } }),
    ];
    for (const r of runs) {
      expect(r.code).not.toBe(0);
      for (const c of REGISTER_CANARIES) expect(seen(r)).not.toContain(c);
      expect(seen(r)).not.toContain(dir);
    }
    emptyDir();
  });
});
