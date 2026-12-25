import { readFileSync, writeFileSync } from "node:fs";
import { stringify } from "yaml";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as E from "../../hardware-check/src/evidence-summary.ts";
import { FAILURE_MESSAGE, MAX_CONSOLE_EVIDENCE_BYTES, runConsoleEvidence, USAGE_MESSAGE, type ConsoleEvidenceIo } from "../src/console-evidence.ts";
import { INSIDE_MESSAGE, repositoryRoot } from "../../hardware-check/src/register-summary.ts";
import { baseRecord, CANARIES, NOW } from "../../hardware-check/test/fixtures/records.ts";
import { attempt, emptyDir, obs as regObs, pkg, removeMade, writeRegisterDir, emptyRegister } from "../../hardware-check/test/fixtures/registers.ts";
import { datedActions, withActions } from "../../hardware-check/test/fixtures/reminders.ts";
import { World } from "../../hardware-check/test/fixtures/reconciliation.ts";

afterEach(removeMade);

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "schemas", "scheduler");
const schemaText = readFileSync(join(schemaDir, "hardware-console-evidence.json"), "utf8");
const schema = JSON.parse(schemaText);
const addFormats = (addFormatsModule as any).default ?? addFormatsModule;
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const valid = ajv.compile(schema);

const iso = (offsetS: number) => new Date(NOW.getTime() + offsetS * 1000).toISOString();
function memHistory(initial: string | null) {
  const h = { text: initial, writes: 0, read: () => h.text, write: (t: string) => { h.writes++; h.text = t; } };
  return h;
}
function run(argv: string[], { record, names, history: hist, ...over }: Partial<ConsoleEvidenceIo> & { record?: unknown; names?: string[]; history?: ReturnType<typeof memHistory> } = {}) {
  const o = { record, names, history: hist };
  const out: string[] = [];
  const err: string[] = [];
  const history = o.history ?? memHistory(null);
  const list = vi.fn(() => o.names ?? ["usb-bridge1"]);
  const exists = vi.fn(() => true);
  const code = runConsoleEvidence(argv, {
    env: {}, now: () => NOW, port: { env: {}, prefixes: ["usb-bridge"], list, exists },
    record: () => ({ ok: true, value: o.record ?? baseRecord() }), openHistory: () => history,
    out: (s) => out.push(s), err: (s) => err.push(s), ...over,
  } as ConsoleEvidenceIo);
  return { code, out: out.join(""), err: err.join(""), history, list, exists };
}
const doc = (r: { out: string }) => JSON.parse(r.out);
const flags = (dir: string, zone = "UTC", hour = "9") => ["--register", dir, "--zone", zone, "--hour", hour];

describe("AC-1 the document", () => {
  it("is one line of JSON with the summary and the kept observations, valid against the schema", () => {
    const r = run(["--history", "h", "--rig-host"]);
    expect(r.code).toBe(0);
    expect(r.out.endsWith("\n") && r.out.indexOf("\n") === r.out.length - 1).toBe(true);
    const d = doc(r);
    expect(Object.keys(d)).toEqual(["schema", "version", "summary", "observations"]);
    expect(d.summary.version).toBe(5);
    expect(d.observations).toEqual([{ observed_at: NOW.toISOString(), serial: "candidate" }]);
    expect(valid(d), JSON.stringify(valid.errors)).toBe(true);
    for (const s of ["actions", "units", "order", "reconciliation", "acceptance"]) expect(d.summary[s]).toEqual({ status: "unavailable", reason: "no-producer" });
  });
  it("keeps at most 16 observations, oldest first, without their host", () => {
    const hist = JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ host: "rig-host", observed_at: iso(-3600 - i * 60), serial: i % 2 ? "absent" : "candidate" })));
    const d = doc(run(["--history", "h", "--rig-host"], { history: memHistory(hist) }));
    expect(d.observations).toHaveLength(16);
    const times = d.observations.map((o: any) => o.observed_at);
    expect([...times].sort()).toEqual(times);
    expect(times.at(-1)).toBe(NOW.toISOString());
    expect(JSON.stringify(d.observations)).not.toContain("host");
    expect(valid(d)).toBe(true);
  });
  it("is at most MAX_CONSOLE_EVIDENCE_BYTES for the largest input", () => {
    const w = largest();
    const r = run(w.argv, { history: w.history, record: w.record });
    expect(r.code).toBe(0);
    expect(Buffer.byteLength(r.out)).toBeLessThanOrEqual(MAX_CONSOLE_EVIDENCE_BYTES);
    expect(valid(doc(r)), JSON.stringify(valid.errors)).toBe(true);
  });
  it("a missing and a malformed register are that section's unavailable reason and exit 0", () => {
    const missing = run(["--history", "h", ...flags(join(emptyDir(), "nope"))]);
    expect(missing.code).toBe(0);
    expect(doc(missing).summary.order).toEqual({ status: "unavailable", reason: "source-missing" });
    const bad = run(["--history", "h", ...flags(writeRegisterDir("schema: [unclosed\n  : :"))]);
    expect(bad.code).toBe(0);
    expect(doc(bad).summary.order).toEqual({ status: "unavailable", reason: "source-malformed" });
    expect(valid(doc(bad))).toBe(true);
  });
});

function world() {
  const w = new World(7);
  w.full();
  writeFileSync(join(w.regDir, "register.yaml"), stringify(w.reg));
  return w;
}
function largest() {
  const reg = withActions(datedActions(20));
  const dir = writeRegisterDir(reg);
  const rec = baseRecord() as any;
  const history = memHistory(JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ host: "rig-host", observed_at: iso(-3600 - i * 60), serial: "candidate" }))));
  return { argv: ["--history", "h", "--rig-host", ...flags(dir)], history, record: rec };
}

describe("AC-1, AC-16 documents from fictional registers", () => {
  it("USB only", () => {
    const d = doc(run(["--history", "h", "--rig-host"]));
    expect(d.summary.reported_wiring).toMatchObject({ connection: "usb-only", panel_attached: false, optical_checks: "unavailable" });
    expect(d.summary.host_observation).toMatchObject({ serial: "candidate" });
    expect(valid(d)).toBe(true);
  });
  it("replacement attempt", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"), attempt("b", "pkg-a", "a"));
    r.observations.push(regObs("a", "disposition", "on-hold", "2026-12-20"));
    r.actions.push({ category: "hold", owner: "maintainer", state: "open", due_on: "2026-12-20", attempt: "a", reminder: "automatic" });
    const d = doc(run(["--history", "h", ...flags(writeRegisterDir(r))]));
    expect(d.summary.order.current.replaces_earlier).toBe(true);
    expect(valid(d), JSON.stringify(valid.errors)).toBe(true);
  });
  it("conflicting evidence", () => {
    const rec = baseRecord() as any;
    rec.rig.carrier_attached = true;
    const d = doc(run(["--history", "h"], { record: rec }));
    expect(d.summary.conflicts).toContain("wiring-usb-only-with-attachment");
    expect(valid(d)).toBe(true);
  });
  it("a full register with acceptance sections", () => {
    const w = world();
    const rr = run(["--history", "h", ...flags(w.regDir), "--requirements", w.fx.reqPath]);
    const d = doc(rr);
    expect(d.summary.reconciliation.status).toBe("available");
    expect(valid(d), JSON.stringify(valid.errors)).toBe(true);
  });
});

describe("AC-2 read-only", () => {
  it("writes nothing and probes nothing off the rig host", () => {
    const r = run(["--history", "h"]);
    expect(r.history.writes).toBe(0);
    expect(r.list).not.toHaveBeenCalled();
    expect(r.code).toBe(0);
  });
  it("writes the kept history on the rig host and opens no port for absent or ambiguous", () => {
    for (const names of [[], ["usb-bridge1", "usb-bridge2"]]) {
      const r = run(["--history", "h", "--rig-host"], { names });
      expect(r.history.writes).toBe(1);
      expect(r.list).toHaveBeenCalledTimes(1);
      expect(r.exists.mock.calls.length).toBeLessThanOrEqual(2);
      expect(["absent", "ambiguous"]).toContain(doc(r).observations.at(-1).serial);
    }
  });
});

describe("AC-3 refusals", () => {
  const dir = () => emptyDir();
  it("refuses bad flags with one usage line and exit 2", () => {
    const d = dir();
    const cases = [
      [], ["--history"], ["--history", "h", "--history", "h"], ["--history", "h", "--x"], ["--history", "h", "--rig-host", "--rig-host"],
      ["--history", "h", "--register", d], ["--history", "h", "--zone", "UTC", "--hour", "9"],
      ["--history", "h", ...flags(d, "UTC", "99")], ["--history", "h", ...flags(d, "Not/AZone", "9")], ["--history", "h", ...flags(d, "UTC", "x")],
    ];
    for (const argv of cases) {
      const r = run(argv);
      expect({ argv, code: r.code, err: r.err, out: r.out }).toEqual({ argv, code: 2, err: `${USAGE_MESSAGE}\n`, out: "" });
    }
  });
  it("refuses a register inside the repository", () => {
    const r = run(["--history", "h", ...flags(join(repositoryRoot(), "hardware"))]);
    expect(r).toMatchObject({ code: 2, err: `${INSIDE_MESSAGE}\n`, out: "" });
  });
  it("any other failure is one fixed line and exit 1", () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = runConsoleEvidence(["--history", "h"], {
      env: {}, now: () => NOW, port: { env: {}, prefixes: [], list: () => [], exists: () => false },
      record: () => { throw new Error("/secret/path CANARY"); }, openHistory: () => memHistory(null), out: (s) => out.push(s), err: (s) => err.push(s),
    });
    expect({ code, out: out.join(""), err: err.join("") }).toEqual({ code: 1, out: "", err: `${FAILURE_MESSAGE}\n` });
  });
});

describe("AC-4 the schema", () => {
  const defs = schema.$defs;
  const enums = (node: unknown, acc: string[][] = []): string[][] => {
    if (Array.isArray(node)) node.forEach((n) => enums(n, acc));
    else if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (Array.isArray(o.enum)) acc.push(o.enum as string[]);
      for (const v of Object.values(o)) enums(v, acc);
    }
    return acc;
  };
  const lists: Record<string, readonly string[]> = {
    UNAVAILABLE_REASONS: E.UNAVAILABLE_REASONS, FRESHNESS: E.FRESHNESS, DEVKITS: E.DEVKITS, CONNECTIONS: E.CONNECTIONS, OPTICAL_CHECKS: E.OPTICAL_CHECKS,
    SERIAL_STATES: E.SERIAL_STATES, STAGES: E.STAGES, GATE_STATES: E.GATE_STATES, ACTION_CATEGORIES: E.ACTION_CATEGORIES, ACTION_OWNERS: E.ACTION_OWNERS,
    ACTION_STATES: E.ACTION_STATES, DUE_STATES: E.DUE_STATES, ACTION_ATTEMPTS: E.ACTION_ATTEMPTS, REMINDER_MODES: E.REMINDER_MODES,
    DISPOSITIONS: E.DISPOSITIONS, BATCH_LABELS: E.BATCH_LABELS, JOB_STATES: E.JOB_STATES, SHIPMENT_STATES: E.SHIPMENT_STATES, PACKAGE_MATCHES: E.PACKAGE_MATCHES,
    EVIDENCE_STATES: E.EVIDENCE_STATES, CHECK_STATES: E.CHECK_STATES, RECONCILIATION_REASONS: E.RECONCILIATION_REASONS, QUALIFICATIONS: E.QUALIFICATIONS,
    READINESS_STATES: E.READINESS_STATES, CONFLICTS_V5: E.CONFLICTS_V5, ISSUE_SECTIONS_V5: E.ISSUE_SECTIONS_V5, ISSUE_CODES: E.ISSUE_CODES,
  };
  it("each list of evidence-summary.ts appears, in order, as an enumeration of the schema", () => {
    const all = enums(schema).map((e) => JSON.stringify(e));
    for (const [name, list] of Object.entries(lists)) expect(all, name).toContain(JSON.stringify(list));
  });
  it("each keyed record has the keys of its list, in order", () => {
    expect(Object.keys(defs.prototype.properties.gates.properties)).toEqual([...E.GATES]);
    expect(Object.keys(defs.order.properties.evidence ?? defs.order.properties.current.oneOf[0].properties.evidence.properties)).toEqual([...E.EVIDENCE_KINDS]);
    expect(Object.keys(defs.reconciliation.properties.checks.properties)).toEqual([...E.RECONCILIATION_CHECKS]);
    expect(Object.keys(defs.reconciliation.properties.counts.properties)).toEqual([...E.RECONCILIATION_COUNTS]);
    expect(Object.keys(defs.acceptance.properties.readiness.properties)).toEqual([...E.READINESS_GATES]);
    const checks = defs.acceptance.properties.current.oneOf[0].properties.checks.properties;
    expect(Object.keys(checks)).toEqual([...E.UNIT_CHECKS]);
    for (const c of E.UNIT_CHECKS) expect(Object.keys(checks[c].properties)).toEqual([...E.UNIT_CHECK_STATES]);
  });
  it("refuses an extra key, an unlisted string, a seventeenth observation and version 4", () => {
    const good = doc(run(["--history", "h", "--rig-host"]));
    const bad = (f: (d: any) => void) => { const d = structuredClone(good); f(d); return valid(d); };
    expect(bad(() => {})).toBe(true);
    expect(bad((d) => { d.extra = 1; })).toBe(false);
    expect(bad((d) => { d.summary.extra = 1; })).toBe(false);
    expect(bad((d) => { d.summary.host_observation.serial = "CANARY"; })).toBe(false);
    expect(bad((d) => { d.observations = Array.from({ length: 17 }, () => ({ observed_at: iso(0), serial: "candidate" })); })).toBe(false);
    expect(bad((d) => { d.summary.version = 4; })).toBe(false);
  });
});

describe("AC-15 no private matter", () => {
  it("a register full of canaries reaches no output or message", () => {
    const r = withActions([]);
    CANARIES.forEach((c, i) => r.actions.push({ category: "follow-up", owner: "maintainer", state: i % 2 ? "open" : "resolved", due_on: c, attempt: c, reminder: c, next: c, resolution: c, id: c, [`extra${i}`]: c }));
    const results = [
      run(["--history", "h", ...flags(writeRegisterDir(r))]), run(["--history", "h", ...flags(writeRegisterDir("schema: " + CANARIES[0]))]),
      run(["--history", CANARIES[6]!, "--bogus", CANARIES[1]!]), run(["--history", "h", ...flags(emptyDir(), CANARIES[2]!, "9")]),
    ];
    for (const x of results) for (const c of CANARIES) {
      expect(x.out).not.toContain(c);
      expect(x.err).not.toContain(c);
    }
    expect(valid(doc(results[0]!))).toBe(true);
  });
});
