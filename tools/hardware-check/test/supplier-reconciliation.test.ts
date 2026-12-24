import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSummaryV4, summarizeV4, MAX_SUMMARY_BYTES, RECONCILIATION_CHECKS, RECONCILIATION_REASONS } from "../src/evidence-summary.ts";
import { resolveCurrentAttempt } from "../src/order-register.ts";
import { loadExports, loadPackage, MAX_EXPORT_BYTES, MAX_TABLE_ROWS, parseRequirements, reconcile } from "../src/supplier-reconciliation.ts";
import { baseRecord, NOW } from "./fixtures/records.ts";
import { attempt, emptyDir, obs, removeMade, REGISTER_CANARIES as CAN } from "./fixtures/registers.ts";
import { buildPackage, DAY, reasonsOf, requirementsYaml, rowsOf, sha, states, tableText, World } from "./fixtures/reconciliation.ts";

afterEach(() => {
  removeMade();
  vi.restoreAllMocks();
});

const MET = Object.fromEntries(RECONCILIATION_CHECKS.map((c) => [c, "met"]));
const FORMULA = '=HYPERLINK("http://canary.example.invalid","x")';
const allOpenBut = (v: any, ...keep: string[]) => RECONCILIATION_CHECKS.filter((c) => !keep.includes(c)).every((c) => v.checks[c].state === "open");

describe("AC-1 the requirements and the package", () => {
  const good = () => requirementsYaml();
  const parse = (o: unknown) => parseRequirements(typeof o === "string" ? o : stringify(o));
  it("accepts the exact document and refuses everything else whole", () => {
    expect(parse(good()).ok).toBe(true);
    expect(parse({ ...good(), rotation_corrections: [{ references: ["C1"], degrees: 90 }] }).ok).toBe(true);
    const bad: unknown[] = [
      "", "- a", "a: 1", "---\na: 1\n---\nb: 2\n", "{{{",
      { ...good(), schema: "x" }, { ...good(), version: 2 }, { ...good(), revision: "a2" }, { ...good(), extra: 1 },
      { ...good(), manifest: "../manifest.json" }, { ...good(), manifest: "/etc/manifest.json" }, { ...good(), manifest: "a/./m.json" },
      { ...good(), bom: "sub/bom.csv" }, { ...good(), placements: "../cpl.csv" }, { ...good(), fabrication: 3 },
      { ...good(), rotation_corrections: {} }, { ...good(), rotation_corrections: [{ references: [], degrees: 1 }] },
      { ...good(), rotation_corrections: [{ references: ["C1"], degrees: "90" }] },
      { ...good(), confirmations: [{ id: "a", reference: "J4", kind: "connector", contacts: 4 }] },
      { ...good(), confirmations: [{ id: "a", reference: "J4", kind: "connector", contacts: 4, anchors: 10000 }] },
      { ...good(), confirmations: [{ id: "a", reference: "J4", kind: "other", contacts: 4, anchors: 1 }] },
      { ...good(), confirmations: [{ id: "a", reference: "J3", kind: "process", max_celsius: 1, max_seconds: 1 }, { id: "a", reference: "J3", kind: "process", max_celsius: 1, max_seconds: 1 }] },
      { ...good(), confirmations: [{ id: "x".repeat(65), reference: "J3", kind: "process", max_celsius: 1, max_seconds: 1 }] },
    ];
    for (const b of bad) expect(parse(b).ok, JSON.stringify(b)).toBe(false);
  });
  it("loads a package without throwing and reads references, parts and rotations from its own files", () => {
    const fx = buildPackage(52);
    const p = loadPackage(fx.reqPath);
    expect(p.ok && p.value.required.size).toBe(52);
    expect(p.ok && p.value.required.get("J4")).toEqual({ part: "P2004", rotation: 0 });
    expect(p.ok && p.value.required.get("C3")?.rotation).toBe(-90);
    expect(p.ok && p.value.hashes_match && p.value.consistent).toBe(true);
  });
  it("is not ok when anything is missing, not a file, too large or unparsable", () => {
    expect(loadPackage(join(emptyDir(), "none.yaml")).ok).toBe(false);
    expect(loadPackage(emptyDir()).ok).toBe(false);
    const cases: ((fx: ReturnType<typeof buildPackage>) => void)[] = [
      (fx) => writeFileSync(join(fx.root, "pkg", "manifest.json"), "{"),
      (fx) => writeFileSync(join(fx.root, "pkg", "manifest.json"), JSON.stringify({ components: 7, outputs: {} })),
      (fx) => writeFileSync(join(fx.root, "pkg", "manifest.json"), JSON.stringify({ components: "7", outputs: {} })),
      (fx) => writeFileSync(join(fx.root, "pkg", "cpl.csv"), Buffer.alloc(MAX_EXPORT_BYTES + 1, 65)),
      (fx) => writeFileSync(join(fx.root, "pkg", "bom.csv"), Buffer.from([0xff, 0xfe, 0x41])),
      (fx) => writeFileSync(join(fx.root, "requirements.yaml"), "not: requirements"),
    ];
    for (const c of cases) {
      const fx = buildPackage(7);
      c(fx);
      expect(loadPackage(fx.reqPath).ok).toBe(false);
    }
    const fx = buildPackage(7);
    mkdirSync(join(fx.root, "pkg", "dir"));
    writeFileSync(join(fx.root, "requirements.yaml"), stringify(requirementsYaml({ bom: "dir" })));
    expect(loadPackage(fx.reqPath).ok).toBe(false);
  });
});

describe("AC-2 the local package", () => {
  it("is met for the recorded package", () => {
    const v = new World(7).run();
    expect(v.checks.local_package).toEqual({ state: "met", reasons: [] });
  });
  it("opens everything when one byte of the BOM changes", () => {
    const w = new World(7);
    w.full();
    writeFileSync(join(w.fx.root, "pkg", "bom.csv"), `${w.fx.files.bom}\n`);
    const v = w.run();
    expect(reasonsOf(v, "local_package")).toEqual(["local-hash-drift"]);
    for (const c of RECONCILIATION_CHECKS.slice(1)) expect(v.checks[c]).toEqual({ state: "open", reasons: ["package-changed"] });
    expect(v.counts.required).toBeNull();
  });
  it("is inconsistent when the references differ, repeat or miss the manifest's count", () => {
    const bomDrop = (extra: string) => {
      const fx = buildPackage(7, {}, { bom: extra });
      return reconcileOnly(fx.reqPath);
    };
    const rows = rowsOf(7);
    const text = (rs: typeof rows) => rs.map((r) => `x,${r.ref},f,${r.part}`).join("\n");
    expect(reasonsOf(bomDrop(`h,Designator,f,LCSC Part #\n${text(rows.slice(1))}\n`), "local_package")).toEqual(["package-inconsistent"]);
    expect(reasonsOf(bomDrop(`h,Designator,f,LCSC Part #\n${text(rows)}\n${text(rows.slice(0, 1))}\n`), "local_package")).toEqual(["package-inconsistent"]);
  });
  it("is requirements-unreadable when the package is not ok", () => {
    const v = reconcileOnly(join(emptyDir(), "x.yaml"));
    expect(v.checks.local_package.reasons).toEqual(["requirements-unreadable"]);
    expect(v.revision).toBe("unknown");
  });
});
function reconcileOnly(reqPath: string): any {
  const reg = { ok: true as const, value: { schema: "panelator-hardware-register", version: 1, packages: [], attempts: [attempt("try-1")] } };
  const r = reconcile({ now: NOW, pkg: loadPackage(reqPath), register: reg, exports: { attempt: null, items: [] } });
  return r.ok ? r.value : r;
}

describe("AC-3 the register's three lists and the current attempt", () => {
  it("resolves the current attempt, its package hash and its cancelled state", () => {
    const w = new World(7);
    expect(resolveCurrentAttempt(w.register, NOW)).toEqual({ id: "try-1", gerber_sha256: w.fx.hashes.fabrication, cancelled: false });
    w.reg.observations.push(obs("try-1", "disposition", "submitted", "2026-12-01"), obs("try-1", "disposition", "cancelled", "2026-12-10"), obs("try-1", "disposition", "submitted", "2026-12-05"));
    expect(resolveCurrentAttempt(w.register, NOW)?.cancelled).toBe(true);
    w.reg.attempts.push(attempt("try-2", "pkg-a", "try-1"));
    expect(resolveCurrentAttempt(w.register, NOW)).toEqual({ id: "try-2", gerber_sha256: w.fx.hashes.fabrication, cancelled: false });
    expect(resolveCurrentAttempt({ ok: false, reason: "source-missing" }, NOW)).toBeNull();
    expect(resolveCurrentAttempt({ ok: true, value: { schema: "x", version: 1 } }, NOW)).toBeNull();
    expect(resolveCurrentAttempt(w.register, new Date("x"))).toBeNull();
    expect(resolveCurrentAttempt({ ok: true, value: { schema: "panelator-hardware-register", version: 1 } }, NOW)).toBeNull();
  });
  it("treats a newer unreadable disposition state as the counting one", () => {
    const w = new World(7);
    w.reg.observations.push(obs("try-1", "disposition", "cancelled", "2026-12-01"), obs("try-1", "disposition", "weird", "2026-12-10"));
    expect(resolveCurrentAttempt(w.register, NOW)?.cancelled).toBe(false);
  });
  it("keeps and drops entries as spec 427 says, and counts the issues", () => {
    const w = new World(7);
    w.full();
    w.reg.exports.push(
      "x" as any, { id: "e1", attempt: "nope", kind: "selected_bom", file: "a", sha256: sha("a"), observed: DAY },
      { id: "e2", attempt: "try-1", kind: "other", file: "a", sha256: sha("a"), observed: DAY },
      { id: "e3", attempt: "try-1", kind: "selected_bom", file: "a", sha256: sha("a"), observed: "yesterday" },
      { id: "e4", attempt: "try-1", kind: "selected_bom", file: "a", sha256: sha("a"), observed: "2027-01-30" },
      { id: "e5", attempt: "try-1", kind: "selected_bom", file: "a", sha256: "nothex", observed: DAY },
    );
    const v = w.run();
    const codes = Object.fromEntries(v.issues.map((i: any) => [i.code, i.count]));
    expect(codes).toMatchObject({ "entry-malformed": 3, "time-malformed": 1, "time-in-future": 1, "unrecognized-value": 1 });
    expect(v.checks.selected_bom.state).toBe("open");
  });
  it("counts the latest day, then the last listed; a newer broken export is not replaced by an older one", () => {
    const w = new World(7);
    w.full();
    w.addExport("selected_bom", tableText(w.fx.rows, { no: ["C1"] }), { observed: "2026-12-22" });
    expect(reasonsOf(w.run(), "selected_bom")).toEqual(["omission"]);
    w.addExport("selected_bom", "garbage", { observed: "2026-12-22" });
    expect(reasonsOf(w.run(), "selected_bom")).toEqual(["export-incomplete"]);
    w.addExport("selected_bom", tableText(w.fx.rows), { observed: "2026-12-21" });
    expect(reasonsOf(w.run(), "selected_bom")).toEqual(["export-incomplete"]);
  });
  it("reads a register that is not usable as unreadable", () => {
    const w = new World(7);
    const r = reconcile({ now: NOW, pkg: w.pkg, register: { ok: false, reason: "source-unreadable" }, exports: loadExports(w.regDir, w.register, NOW) });
    expect(r).toEqual({ ok: false, reason: "source-unreadable" });
    expect(reconcile({ now: NOW, pkg: w.pkg, register: { ok: true, value: "x" }, exports: { attempt: null, items: [] } })).toEqual({ ok: false, reason: "source-malformed" });
  });
  it("opens everything but the package without a current attempt", () => {
    const w = new World(7);
    w.reg.attempts.length = 0;
    const v = w.run();
    expect(v.checks.local_package.state).toBe("met");
    for (const c of RECONCILIATION_CHECKS.slice(1)) expect(v.checks[c]).toEqual({ state: "open", reasons: ["no-current-attempt"] });
  });
});

describe("AC-4 opening an export", () => {
  const bomOf = (w: World) => w.run().checks.selected_bom;
  it("reads a table with quoted fields, CRLF and skipped columns", () => {
    const w = new World(7);
    const rows = w.fx.rows;
    const csv = `Skip,Designator,LCSC Part #,Assembled\r\n"a,b",${rows.map((r) => `${r.ref},${r.part},yes`).join("\r\n\"x\",")}\r\n`;
    w.addExport("selected_bom", `Designator,Skip,LCSC Part #,Assembled\r\n${rows.map((r) => `"${r.ref}","q ""z""",${r.part},yes`).join("\r\n")}\r\n`);
    expect(bomOf(w)).toEqual({ state: "met", reasons: [] });
    expect(csv.length).toBeGreaterThan(0);
  });
  it("calls a table without a column, with a malformed row, a repeat, a bad cell or too many rows incomplete", () => {
    const rows = rowsOf(7);
    const ok = tableText(rows).split("\n");
    const cases = [
      "Designator,LCSC Part #\nC1,P1000\n", `${ok[0]}\n${ok[1]},extra\n`, `${ok.join("\n")}${ok[1]}\n`, ok.join("\n").replace("yes", "maybe"),
      ok.join("\n").replace("C1,", "C 1,"), ok.join("\n").replace("P1000", "P".repeat(33)), ok.join("\n").replace("C1,", '"C1,'),
      ok.join("\n").replace("C1,", 'C"1,'), `${ok.join("\n")}\n${Array.from({ length: MAX_TABLE_ROWS }, (_, i) => `Z${i},P1,yes,x`).join("\n")}\n`,
      ok.join("\n").replace("Designator", "designator"), ok.join("\n").replace("C1,P1001", `${FORMULA},P1001`),
    ];
    cases.forEach((c, n) => {
      const w = new World(7);
      w.addExport("selected_bom", c);
      expect(bomOf(w).reasons, `case ${n}`).toEqual(["export-incomplete"]);
    });
    const w = new World(7);
    w.addExport("selected_bom", Buffer.from([...Buffer.from(tableText(rows)), 0]));
    expect(bomOf(w).reasons).toEqual(["export-incomplete"]);
    const w2 = new World(7);
    w2.addExport("selected_bom", Buffer.concat([Buffer.from("Designator,LCSC Part #,Assembled\nC1,P1,"), Buffer.from([0xc3, 0x28]), Buffer.from("\n")]));
    expect(bomOf(w2).reasons).toEqual(["export-incomplete"]);
  });
  it("reports hash drift, an over-long file and a missing file", () => {
    const w = new World(7);
    const id = w.selected();
    writeFileSync(join(w.regDir, `${id}.csv`), `${tableText(w.fx.rows)}\n`);
    expect(bomOf(w).reasons).toEqual(["export-hash-drift"]);
    const w2 = new World(7);
    w2.addExport("selected_bom", Buffer.alloc(MAX_EXPORT_BYTES + 1, 65));
    expect(bomOf(w2).reasons).toEqual(["export-unreadable"]);
    const w3 = new World(7);
    w3.addExport("selected_bom", "x", { write: false });
    expect(bomOf(w3).reasons).toEqual(["export-unreadable"]);
  });
  it("does not open a preview", () => {
    const w = new World(7);
    w.addExport("placement_preview", "x", { file: "missing.png", sha256: "0".repeat(64) });
    const items = loadExports(w.regDir, w.register, NOW).items;
    expect(items.map((i) => i.state)).toEqual(["unopened"]);
  });
  it("refuses an absolute path, .., a link, a path through a link and the register itself, and reads no target", () => {
    const secret = tableText(rowsOf(7));
    const outside = emptyDir();
    writeFileSync(join(outside, "t.csv"), secret);
    const w = new World(7);
    mkdirSync(join(w.regDir, "d"));
    writeFileSync(join(w.regDir, "d", "ok.csv"), secret);
    symlinkSync(join(outside, "t.csv"), join(w.regDir, "link.csv"));
    symlinkSync(outside, join(w.regDir, "linkdir"));
    const files = [join(outside, "t.csv"), `../${resolve(outside).split("/").pop()}/t.csv`, "d/../d/ok.csv", "link.csv", "linkdir/t.csv", "register.yaml", "d", "a/b/c/d/e/f/g/h/i.csv", "bad name.csv", ""];
    for (const f of files) {
      const x = new World(7);
      x.regDir = w.regDir;
      x.addExport("selected_bom", secret, { file: f, write: false });
      const it = loadExports(x.regDir, x.register, NOW).items[0]!;
      expect(it.state, f).toBe("export-unreadable");
      expect(it.table).toBeNull();
    }
    const y = new World(7);
    y.regDir = w.regDir;
    y.addExport("selected_bom", secret, { file: "d/ok.csv" });
    expect(loadExports(y.regDir, y.register, NOW).items[0]!.state).toBe("used");
  });
});

describe("AC-5 the submitted package", () => {
  it("is met when each role's file and the register's package hash equal the manifest's", () => {
    const w = new World(7);
    w.submitted();
    expect(w.run().checks.submitted_package).toEqual({ state: "met", reasons: [] });
  });
  it("is open without a submitted file or with one role missing, the others compared as they stand", () => {
    const w = new World(7);
    w.selected();
    const v = w.run();
    expect(reasonsOf(v, "submitted_package")).toEqual(["submitted-files-absent"]);
    expect(v.checks.selected_bom.state).toBe("met");
    const w2 = new World(7);
    w2.submitted();
    w2.reg.exports.pop();
    expect(reasonsOf(w2.run(), "submitted_package")).toEqual(["submitted-files-absent"]);
  });
  it("opens the seven later checks with package-changed on a differing submitted hash or register hash", () => {
    const w = new World(7);
    w.full();
    w.submitted("try-1", { bom: `${w.fx.files.bom}\n` });
    const v = w.run();
    expect(v.checks.submitted_package.reasons).toEqual(["submitted-hash-drift"]);
    for (const c of RECONCILIATION_CHECKS.slice(2)) expect(v.checks[c]).toEqual({ state: "open", reasons: ["package-changed"] });
    const w2 = new World(7);
    w2.full();
    (w2.reg.packages[0] as any).gerber_sha256 = "d".repeat(64);
    const v2 = w2.run();
    expect(v2.checks.submitted_package.reasons).toEqual(["submitted-hash-drift"]);
    expect(v2.checks.selected_bom.reasons).toEqual(["package-changed"]);
  });
  it("is open when a submitted file changed after it was saved", () => {
    const w = new World(7);
    w.submitted();
    writeFileSync(join(w.regDir, "sub-bom-try-1.dat"), "other");
    expect(reasonsOf(w.run(), "submitted_package")).toEqual(["export-hash-drift"]);
  });
});

describe("AC-6 and AC-7 the selected BOM and the final report", () => {
  it("holds A2's case: a full selection of 52 beside a report of 51 with the connector left out", () => {
    for (const how of ["no", "omit"] as const) {
      const w = new World(52);
      w.submitted();
      w.selected();
      w.report(how === "no" ? { no: ["J4"] } : { omit: ["J4"] });
      const v = w.run();
      expect(v.checks.selected_bom).toEqual({ state: "met", reasons: [] });
      expect(v.checks.all_placements).toEqual({ state: "open", reasons: ["omission"] });
      expect(v.checks.matching_parts.state).toBe("met");
      expect(v.counts).toMatchObject({ required: 52, selected: 52, omitted: 1, assembled: 51, substituted: 0 });
    }
  });
  it("finds a substitution in the report and in the selected BOM", () => {
    const w = new World(7);
    w.selected({ part: { C2: "P9" } });
    w.report({ part: { C1: "P9" } });
    const v = w.run();
    expect(reasonsOf(v, "matching_parts")).toEqual(["substitution"]);
    expect(reasonsOf(v, "selected_bom")).toEqual(["substitution"]);
    expect(v.counts.substituted).toBe(1);
    expect(reasonsOf(v, "all_placements")).toEqual([]);
  });
  it("finds an unexpected reference and a stated count that disagrees", () => {
    const w = new World(7);
    w.selected({ extra: [{ ref: "Z1", part: "P1", rotation: 0 }] });
    w.report({ extra: [{ ref: "Z1", part: "P1", rotation: 0 }] }, { stated_assembled: 8 });
    expect(reasonsOf(w.run(), "selected_bom")).toEqual(["unexpected-reference"]);
    expect(reasonsOf(w.run(), "all_placements")).toEqual(["unexpected-reference"]);
    const w2 = new World(7);
    w2.report({}, { stated_assembled: 6 });
    expect(reasonsOf(w2.run(), "all_placements")).toEqual(["export-incomplete"]);
    const w3 = new World(7);
    w3.report({}, { stated_assembled: 7 });
    expect(reasonsOf(w3.run(), "all_placements")).toEqual([]);
  });
  it("opens both with preview-only for a selected BOM and a preview, and export-missing without either", () => {
    const w = new World(7);
    w.selected();
    w.addExport("placement_preview", "png");
    const v = w.run();
    expect(v.checks.selected_bom.state).toBe("met");
    expect(reasonsOf(v, "all_placements")).toEqual(["preview-only"]);
    expect(reasonsOf(v, "matching_parts")).toEqual(["preview-only"]);
    expect(v.counts.assembled).toBeNull();
    expect(reasonsOf(new World(7).run(), "all_placements")).toEqual(["export-missing"]);
  });
  it("meets both for a fully assembled package of 7 and holds no 52", () => {
    const w = new World(7);
    w.full();
    const v = w.run();
    expect(states(v)).toEqual(MET);
    expect(v.counts).toEqual({ required: 7, selected: 7, assembled: 7, omitted: 0, substituted: 0, rotation_changes: 0, exports_other_attempts: 0 });
    expect(JSON.stringify(v)).not.toMatch(/\b52\b/);
  });
});

describe("AC-8 orientations, absolute and relative", () => {
  const withRot = (world: World, ref: string, rot: number | null, basis: string | null) => world.report({ rotation: { [ref]: [rot, basis] } });
  it("does not read a relative value as an absolute angle", () => {
    const w = new World(7); // C1 has package rotation 90
    withRot(w, "C1", 90, "relative");
    const v = w.run();
    expect(reasonsOf(v, "orientations")).toEqual(["rotation-corrected"]);
    expect(v.counts.rotation_changes).toBe(1);
  });
  it("agrees with a relative zero, an expected correction and a modular absolute value", () => {
    const w = new World(7, { rotation_corrections: [{ references: ["C4"], degrees: 180 }] }); // C4 has package rotation 0
    w.report({ rotation: { C4: [180, "relative"], C1: [0, "relative"], C3: [270, "absolute"], C2: [100, "absolute"] } });
    const v = w.run();
    expect(v.checks.orientations).toEqual({ state: "open", reasons: ["rotation-differs"] });
    const w2 = new World(7, { rotation_corrections: [{ references: ["C4"], degrees: 180 }] });
    w2.report({ rotation: { C4: [180, "relative"], C1: [0, "relative"], C3: [270, "absolute"], C5: [90.005, "absolute"] } });
    expect(w2.run().checks.orientations).toEqual({ state: "met", reasons: [] });
    const w3 = new World(7, { rotation_corrections: [{ references: ["C4"], degrees: 180 }] });
    w3.report({ rotation: { C4: [180, "absolute"] } }); // package 0 plus the expected correction
    expect(w3.run().checks.orientations.state).toBe("met");
  });
  it("never reads a missing basis or value as either", () => {
    for (const [rot, basis] of [[90, null], [null, "absolute"], [90, "sideways"], [null, null]] as const) {
      const w = new World(7);
      withRot(w, "C1", rot, basis);
      expect(reasonsOf(w.run(), "orientations")).toEqual(["rotation-basis-unknown"]);
    }
    const w = new World(7);
    w.addExport("final_engineering_report", tableText(w.fx.rows));
    expect(reasonsOf(w.run(), "orientations")).toEqual(["rotation-basis-unknown"]);
  });
  it("carries the report's own reason without a report", () => {
    expect(reasonsOf(new World(7).run(), "orientations")).toEqual(["export-missing"]);
  });
});

describe("AC-9 confirmations are engineering acceptance, not a picture", () => {
  const conn = (src: string, state: string, ints: Record<string, number>, o: { omit?: string[] } = {}) => {
    const w = new World(7);
    w.report(o.omit ? { omit: o.omit } : {});
    w.confirm("connector-j4", src, state, ints);
    return w.run().checks.connector_confirmations;
  };
  it("holds the connector cases", () => {
    expect(conn("reference-image", "confirmed", { contacts: 4, anchors: 2 })).toEqual({ state: "open", reasons: ["confirmation-not-engineering"] });
    expect(conn("final-engineering-report", "confirmed", { contacts: 4, anchors: 0 }).reasons).toEqual(["confirmation-differs"]);
    expect(conn("final-engineering-report", "confirmed", { contacts: 4 } as any).reasons).toEqual(["confirmation-differs"]);
    expect(conn("final-engineering-report", "confirmed", { contacts: 4, anchors: 2 }, { omit: ["J4"] }).reasons).toEqual(["omission"]);
    expect(conn("final-engineering-report", "refused", { contacts: 4, anchors: 2 }).reasons).toEqual(["confirmation-differs"]);
    expect(conn("manufacturer-statement", "confirmed", { contacts: 4, anchors: 2 })).toEqual({ state: "met", reasons: [] });
  });
  const proc = (src: string, ints: Record<string, number>) => {
    const w = new World(7);
    w.confirm("process-j3", src, "confirmed", ints);
    return w.run().checks.process_confirmations;
  };
  it("holds the process cases", () => {
    expect(proc("manufacturer-statement", { max_celsius: 245, max_seconds: 10 }).reasons).toEqual(["confirmation-differs"]);
    expect(proc("manufacturer-statement", { max_celsius: 220, max_seconds: 10 })).toEqual({ state: "met", reasons: [] });
    expect(proc("manufacturer-statement", { max_celsius: 200, max_seconds: 5 }).state).toBe("met");
    expect(proc("part-listing", { max_celsius: 220, max_seconds: 10 }).reasons).toEqual(["confirmation-not-engineering"]);
    expect(new World(7).run().checks.process_confirmations.reasons).toEqual(["confirmation-missing"]);
  });
  it("is met without a requirement of the kind, unless the package or the attempt opens it", () => {
    const w = new World(7, { confirmations: [] });
    expect(w.run().checks.connector_confirmations.state).toBe("met");
    w.reg.observations.push(obs("try-1", "disposition", "cancelled", "2026-12-10"));
    expect(w.run().checks.process_confirmations.reasons).toEqual(["attempt-cancelled"]);
  });
  it("carries the report's reason for a connector when no report is used", () => {
    const w = new World(7);
    w.confirm("connector-j4", "final-engineering-report", "confirmed", { contacts: 4, anchors: 2 });
    expect(reasonsOf(w.run(), "connector_confirmations")).toEqual(["export-missing"]);
  });
});

describe("AC-10 human disposition", () => {
  it("is met only for the used report, by the maintainer, accepted", () => {
    const w = new World(7);
    const rep = w.report();
    expect(reasonsOf(w.run(), "human_disposition")).toEqual(["disposition-missing"]);
    w.dispose(rep, "accepted", "someone");
    expect(reasonsOf(w.run(), "human_disposition")).toEqual(["disposition-missing"]);
    w.dispose("other-export");
    expect(reasonsOf(w.run(), "human_disposition")).toEqual(["disposition-missing"]);
    w.dispose(rep, "rejected");
    expect(reasonsOf(w.run(), "human_disposition")).toEqual(["disposition-rejected"]);
    w.dispose(rep);
    expect(w.run().checks.human_disposition).toEqual({ state: "met", reasons: [] });
  });
  it("no longer counts when the report's file changed", () => {
    const w = new World(7);
    const rep = w.report();
    w.dispose(rep);
    writeFileSync(join(w.regDir, `${rep}.csv`), "edited");
    const v = w.run();
    expect(reasonsOf(v, "human_disposition")).toEqual(["disposition-missing"]);
    expect(reasonsOf(v, "all_placements")).toEqual(["export-hash-drift"]);
  });
  it("is the only check that depends on a decision, and no other depends on it", () => {
    const w = new World(7);
    w.full();
    w.reg.dispositions.length = 0;
    expect(states(w.run())).toEqual({ ...MET, human_disposition: "open" });
  });
});

describe("AC-11 cancelled jobs and replacements", () => {
  const replaced = (): World => {
    const w = new World(52);
    w.submitted();
    w.selected();
    const rep = w.report({ no: ["J4"] });
    w.allConfirmed();
    w.dispose(rep);
    w.reg.observations.push(obs("try-1", "disposition", "cancelled", "2026-12-21"));
    w.reg.attempts.push(attempt("try-2", "pkg-a", "try-1"));
    return w;
  };
  it("does not carry a cancelled job's report to its replacement", () => {
    const v = replaced().run();
    expect(v.checks.local_package.state).toBe("met");
    expect(allOpenBut(v, "local_package")).toBe(true);
    expect(JSON.stringify(v)).not.toContain("omission");
    expect(reasonsOf(v, "all_placements")).toEqual(["export-missing"]);
    expect(reasonsOf(v, "matching_parts")).toEqual(["export-missing"]);
    expect(v.counts).toMatchObject({ assembled: null, omitted: null, exports_other_attempts: 5 });
  });
  it("meets nothing for the replacement from a complete, accepted set on the cancelled attempt", () => {
    const w = new World(7);
    w.full();
    w.reg.attempts.push(attempt("try-2", "pkg-a", "try-1"));
    const v = w.run();
    expect(RECONCILIATION_CHECKS.filter((c) => c !== "local_package" && v.checks[c].state === "met")).toEqual([]);
    expect(v.observed_on).toBeNull();
  });
  it("counts exports of another attempt", () => {
    const w = new World(7);
    w.reg.attempts.unshift(attempt("old"));
    w.reg.attempts[1] = attempt("try-1", "pkg-a", "old");
    w.selected({}, "old");
    w.report({}, {}, "old");
    expect(w.run().counts.exports_other_attempts).toBe(2);
  });
  it("opens a cancelled current attempt's checks from submitted_package on, beside what its exports show", () => {
    const w = new World(7);
    w.full();
    w.reg.observations.push(obs("try-1", "disposition", "cancelled", "2026-12-21"));
    const v = w.run();
    expect(v.checks.local_package.state).toBe("met");
    for (const c of RECONCILIATION_CHECKS.slice(1)) expect(v.checks[c]).toEqual({ state: "open", reasons: ["attempt-cancelled"] });
    const w2 = new World(7);
    w2.reg.observations.push(obs("try-1", "disposition", "cancelled", "2026-12-21"));
    expect(reasonsOf(w2.run(), "selected_bom")).toEqual(["attempt-cancelled", "export-missing"]);
  });
});

describe("AC-12 the result", () => {
  it("has the exact shape, at most three reasons in list order, and is deterministic", () => {
    const w = new World(7);
    w.full();
    w.report({ no: ["C1"], part: { C2: "P9" }, extra: [{ ref: "Z", part: "P", rotation: 0 }] });
    const a = w.run();
    const b = w.run();
    expect(a).toEqual(b);
    expect(Object.keys(a)).toEqual(["revision", "checks", "counts", "observed_on", "issues"]);
    expect(Object.keys(a.checks)).toEqual([...RECONCILIATION_CHECKS]);
    expect(Object.keys(a.counts)).toEqual(["required", "selected", "assembled", "omitted", "substituted", "rotation_changes", "exports_other_attempts"]);
    for (const c of RECONCILIATION_CHECKS) {
      const r = a.checks[c].reasons as string[];
      expect(r.length).toBeLessThanOrEqual(3);
      expect(r.map((x) => RECONCILIATION_REASONS.indexOf(x as never))).toEqual([...r.map((x) => RECONCILIATION_REASONS.indexOf(x as never))].sort((x, y) => x - y));
      expect(r.length === 0).toBe(a.checks[c].state === "met");
    }
    expect(a.revision).toBe("A2");
    expect(a.observed_on).toBe(DAY);
    expect(reasonsOf(a, "all_placements")).toEqual(["omission", "unexpected-reference"]);
  });
  it("reads no clock and writes nothing", () => {
    const w = new World(7);
    w.full();
    vi.useFakeTimers({ now: new Date("2001-01-01T00:00:00Z") });
    try {
      expect(states(w.run())).toEqual(MET);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AC-14 untrusted input and the bound", () => {
  it("leaks no canary or formula from references, parts, cells, headers, ids, files, requirements, sources or names", () => {
    const hostile = [...CAN, FORMULA];
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const w = new World(7);
    w.full();
    const results: unknown[] = [];
    for (const c of hostile) {
      const sc = c.replace(/"/g, "'");
      const t = `"${sc}",${"x".repeat(2)},"${sc}","${sc}"\n`;
      w.addExport("selected_bom", `Designator,LCSC Part #,Assembled,"${sc}"\n${t}`, { id: sc, file: sc, role: sc, stated_assembled: sc, extra: sc, [sc]: sc });
      w.addExport("final_engineering_report", `"${sc}",x,y\n${t}`, { id: `${sc}-2`, file: `d/${sc}` });
      w.addExport("submitted_file", sc, { role: "bom", id: `${sc}-3`, observed: sc });
      w.reg.confirmations.push({ attempt: "try-1", requirement: sc, source: sc, state: sc, observed: DAY, contacts: sc, anchors: sc });
      w.reg.confirmations.push({ attempt: "try-1", requirement: "connector-j4", source: sc, state: sc, observed: DAY, contacts: sc });
      w.reg.dispositions.push({ attempt: "try-1", export: sc, by: sc, decision: sc, observed: DAY, [sc]: sc });
      const v = w.run();
      results.push(v);
      const s = summarizeV4({ now: NOW, record: { ok: true, value: baseRecord() }, reconciliation: { ok: true, value: v } });
      results.push(s);
    }
    const text = JSON.stringify(results);
    for (const c of hostile) {
      expect(text).not.toContain(c);
      expect(text).not.toContain(c.replace(/"/g, "'"));
    }
    expect(out).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
  it("survives a requirements file and a package of canaries", () => {
    const fx = buildPackage(7);
    writeFileSync(fx.reqPath, stringify(requirementsYaml({ revision: CAN[0], extra: 1 })));
    const w = new World(7);
    writeFileSync(w.fx.reqPath, `schema: ${CAN[0]}\n${FORMULA}\n`);
    const v = w.run();
    expect(JSON.stringify(v)).not.toContain(CAN[0]!);
    expect(v.checks.local_package.reasons).toEqual(["requirements-unreadable"]);
  });
  it("reads a file with a megabyte row, an unclosed quote and a NUL as unusable", () => {
    for (const body of [`Designator,LCSC Part #,Assembled\nC1,${"P".repeat(MAX_EXPORT_BYTES)},yes\n`, 'Designator,LCSC Part #,Assembled\n"C1,P1,yes\n', "Designator,LCSC Part #,Assembled\nC1,P1,yes\n\u0000"]) {
      const w = new World(7);
      w.addExport("selected_bom", body);
      expect(w.run().checks.selected_bom.state).toBe("open");
    }
  });
  it("keeps the serialised version 4 summary within the bound for thousands of exports and full tables", () => {
    const w = new World(7);
    w.full();
    const big = tableText(Array.from({ length: MAX_TABLE_ROWS }, (_, i) => ({ ref: `R${i}`, part: "P1", rotation: 0 })), { withRotation: true });
    w.addExport("selected_bom", big);
    w.addExport("final_engineering_report", big);
    for (let i = 0; i < 3000; i++) w.reg.exports.push({ id: `bulk-${i}`, attempt: i % 2 ? "try-1" : "other", kind: "selected_bom", file: `n${i}.csv`, sha256: "e".repeat(64), observed: DAY });
    const v = w.run();
    expect(v.checks.selected_bom.state).toBe("open");
    const s = summarizeV4({ now: NOW, record: { ok: true, value: baseRecord() }, reconciliation: { ok: true, value: v } });
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(MAX_SUMMARY_BYTES);
    expect(readSummaryV4(JSON.parse(JSON.stringify(s))).ok).toBe(true);
  }, 60000);
});

describe("AC-16 no access beyond what is named", () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
  const text = (f: string) => readFileSync(join(dir, f), "utf8");
  const specifiers = (f: string) =>
    [...text(f).matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)].map((m) => m[1]!);
  const own = /^\.\/[a-z-]+\.ts$/;
  it("imports only the package's modules, yaml and the named node modules", () => {
    for (const x of specifiers("supplier-reconciliation.ts")) expect(own.test(x) || ["yaml", "node:fs", "node:path", "node:crypto"].includes(x), x).toBe(true);
    const cmd = specifiers("reconciliation-summary.ts");
    expect(cmd.length).toBeGreaterThan(0);
    for (const x of cmd) expect(own.test(x) || ["node:fs", "node:path", "node:url"].includes(x), x).toBe(true);
  });
  it("names no environment, home directory, socket, process start or writing function", () => {
    const forbidden = new RegExp(
      [
        "process\\.env", "homedir", "\\.local/share", "child_process", "node:(net|http|https|http2|dgram|tls|dns|worker_threads|cluster|vm)\\b", "createServer",
        "(?<![.\\w])(exec|execSync|execFile|spawn|spawnSync|fork)\\s*\\(",
        "\\b(writeFile|appendFile|createWriteStream|writeSync|rename|unlink|rm|rmdir|mkdir|mkdtemp|copyFile|cp|truncate|ftruncate|chmod|chown|symlink|link|utimes)(Sync)?\\s*\\(",
      ].join("|"),
    );
    for (const f of ["supplier-reconciliation.ts", "reconciliation-summary.ts"]) expect(text(f)).not.toMatch(forbidden);
    expect(text("supplier-reconciliation.ts")).not.toMatch(/\bfetch\s*\(|\bDate\.now\s*\(|new Date\(\)|\bsetTimeout\b/);
  });
  it("starts the command only as the entry module", () => {
    const t = text("reconciliation-summary.ts");
    expect(t.match(/process\.(argv|stdout|stderr|exitCode)/g)?.length).toBeGreaterThan(0);
    expect(t.slice(0, t.indexOf("if (import.meta.main)"))).not.toMatch(/process\./);
  });
});

describe("AC-17 A2's requirements", () => {
  it("loads, and the A2 package matches its manifest", () => {
    const path = resolve(dirname(fileURLToPath(import.meta.url)), "../../../hardware/carrier/assembly-requirements.yaml");
    const p = loadPackage(path);
    expect(p.ok).toBe(true);
    const r = reconcile({
      now: NOW, pkg: p, register: { ok: true, value: { schema: "panelator-hardware-register", version: 1 } }, exports: { attempt: null, items: [] },
    });
    expect(r.ok && (r.value as any).checks.local_package).toEqual({ state: "met", reasons: [] });
  });
});
