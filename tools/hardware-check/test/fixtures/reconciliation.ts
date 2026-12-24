// Fictional packages, registers and exports for spec 429. Nothing here is a real order, part or supplier.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { loadExports, loadPackage, reconcile, type PackageInput } from "../../src/supplier-reconciliation.ts";
import { NOW } from "./records.ts";
import { attempt, emptyDir, emptyRegister, pkg as registerPackage, type Register } from "./registers.ts";

export const sha = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex");
export const DAY = "2026-12-20";

export interface Row { ref: string; part: string; rotation: number }

/** The references of a fictional package of n parts: C1 to C(n-2), J3 and J4. Parts and rotations are made up from the index. */
export function rowsOf(n: number): Row[] {
  const rows: Row[] = [];
  for (let i = 1; i <= n - 2; i++) rows.push({ ref: `C${i}`, part: `P${1000 + (i % 3)}`, rotation: [0, 90, 180, -90][i % 4]! });
  rows.push({ ref: "J3", part: "P2003", rotation: 0 }, { ref: "J4", part: "P2004", rotation: 0 });
  return rows;
}

const q = (s: string) => `"${s}"`;

/** A BOM with several designators on a line, CRLF line ends and a skipped column. */
export function bomText(rows: Row[]): string {
  const byPart = new Map<string, string[]>();
  for (const r of rows) byPart.set(r.part, [...(byPart.get(r.part) ?? []), r.ref]);
  const lines = ["Comment,Designator,Footprint,LCSC Part #"];
  for (const [part, refs] of byPart) for (let i = 0; i < refs.length; i += 4) lines.push(`part,${q(refs.slice(i, i + 4).join(","))},Fictional:Footprint,${part}`);
  return `${lines.join("\r\n")}\r\n`;
}
export function cplText(rows: Row[]): string {
  return `${["Designator,Mid X,Mid Y,Layer,Rotation", ...rows.map((r, i) => `${r.ref},${i}.0000,-1.0000,Top,${r.rotation.toFixed(4)}`)].join("\r\n")}\r\n`;
}

export interface TableOpts {
  omit?: string[];
  no?: string[];
  part?: Record<string, string>;
  rotation?: Record<string, [number | null, string | null]>;
  extra?: Row[];
  withRotation?: boolean;
}
/** An export table: every row of the package assembled with its part, unless the options say otherwise. */
export function tableText(rows: Row[], o: TableOpts = {}): string {
  const lines = [o.withRotation ? "Designator,LCSC Part #,Assembled,Rotation,Rotation basis,Notes" : "Designator,LCSC Part #,Assembled,Notes"];
  for (const r of [...rows, ...(o.extra ?? [])]) {
    if (o.omit?.includes(r.ref)) continue;
    const yn = o.no?.includes(r.ref) ? "no" : "yes";
    const part = o.part?.[r.ref] ?? r.part;
    if (o.withRotation) {
      const [rot, basis] = o.rotation?.[r.ref] ?? [r.rotation, "absolute"];
      lines.push(`${r.ref},${part},${yn},${rot ?? ""},${basis ?? ""},fictional`);
    } else lines.push(`${r.ref},${part},${yn},fictional`);
  }
  return `${lines.join("\n")}\n`;
}

export interface Fixture {
  root: string;
  reqPath: string;
  rows: Row[];
  hashes: { bom: string; placements: string; fabrication: string };
  files: { bom: string; placements: string; fabrication: string };
}

export function requirementsYaml(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: "panelator-assembly-requirements", version: 1, revision: "A2", manifest: "pkg/manifest.json",
    bom: "bom.csv", placements: "cpl.csv", fabrication: "gerbers.zip", rotation_corrections: [],
    confirmations: [
      { id: "connector-j4", reference: "J4", kind: "connector", contacts: 4, anchors: 2 },
      { id: "process-j3", reference: "J3", kind: "process", max_celsius: 220, max_seconds: 10 },
    ],
    ...extra,
  };
}

/** A package of n references in a fresh temporary directory (removed by removeMade of fixtures/registers.ts). */
export function buildPackage(n = 7, req: Record<string, unknown> = {}, tweak: { bom?: string } = {}): Fixture {
  const root = emptyDir();
  const dir = join(root, "pkg");
  mkdirSync(dir);
  const rows = rowsOf(n);
  const files = { bom: tweak.bom ?? bomText(rows), placements: cplText(rows), fabrication: "PK-fictional-zip-bytes" };
  const hashes = { bom: sha(files.bom), placements: sha(files.placements), fabrication: sha(files.fabrication) };
  writeFileSync(join(dir, "bom.csv"), files.bom);
  writeFileSync(join(dir, "cpl.csv"), files.placements);
  writeFileSync(join(dir, "gerbers.zip"), files.fabrication);
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({ components: n, outputs: { "bom.csv": hashes.bom, "cpl.csv": hashes.placements, "gerbers.zip": hashes.fabrication } }),
  );
  const reqPath = join(root, "requirements.yaml");
  writeFileSync(reqPath, stringify(requirementsYaml(req)));
  return { root, reqPath, rows, hashes, files };
}

/** A package, a register directory and a register that the test fills with exports, confirmations and dispositions. */
export class World {
  fx: Fixture;
  regDir: string;
  reg: Register & { exports: Record<string, unknown>[]; confirmations: Record<string, unknown>[]; dispositions: Record<string, unknown>[] };
  private n = 0;
  size: number;
  constructor(size = 7, req: Record<string, unknown> = {}) {
    this.size = size;
    this.fx = buildPackage(size, req);
    this.regDir = emptyDir();
    this.reg = { ...emptyRegister(), exports: [], confirmations: [], dispositions: [] };
    this.reg.packages.push(registerPackage("pkg-a", "A2", "1".repeat(40), this.fx.hashes.fabrication));
    this.reg.attempts.push(attempt("try-1"));
  }
  /** Saves a file under the register directory and lists it, with its true hash unless `entry` says otherwise. */
  addExport(kind: string, content: string | Buffer, entry: Record<string, unknown> = {}, name?: string, attemptId = "try-1"): string {
    const id = (entry.id as string | undefined) ?? `exp-${++this.n}`;
    const file = (entry.file as string | undefined) ?? name ?? `${id}.csv`;
    if (!file.includes("/") && entry.write !== false) writeFileSync(join(this.regDir, file), content);
    const { write: _w, ...rest } = entry;
    this.reg.exports.push({ id, attempt: attemptId, kind, file, sha256: sha(content), observed: DAY, ...rest });
    return id;
  }
  submitted(attemptId = "try-1", over: Partial<Record<"bom" | "placements" | "fabrication", string>> = {}): void {
    for (const role of ["bom", "placements", "fabrication"] as const) {
      this.addExport("submitted_file", over[role] ?? this.fx.files[role], { role }, `sub-${role}-${attemptId}.dat`, attemptId);
    }
  }
  selected(o: TableOpts = {}, attemptId = "try-1"): string {
    return this.addExport("selected_bom", tableText(this.fx.rows, o), {}, undefined, attemptId);
  }
  report(o: TableOpts = {}, entry: Record<string, unknown> = {}, attemptId = "try-1"): string {
    return this.addExport("final_engineering_report", tableText(this.fx.rows, { withRotation: true, ...o }), entry, undefined, attemptId);
  }
  confirm(requirement: string, source: string, state: string, ints: Record<string, number>, attemptId = "try-1"): void {
    this.reg.confirmations.push({ attempt: attemptId, requirement, source, state, observed: DAY, ...ints });
  }
  allConfirmed(attemptId = "try-1"): void {
    this.confirm("connector-j4", "final-engineering-report", "confirmed", { contacts: 4, anchors: 2 }, attemptId);
    this.confirm("process-j3", "manufacturer-statement", "confirmed", { max_celsius: 220, max_seconds: 10 }, attemptId);
  }
  dispose(exp: string, decision = "accepted", by = "maintainer", attemptId = "try-1"): void {
    this.reg.dispositions.push({ attempt: attemptId, export: exp, by, decision, observed: DAY });
  }
  /** Everything held and accepted for attempt try-1. */
  full(): string {
    this.submitted();
    this.selected();
    const rep = this.report();
    this.allConfirmed();
    this.dispose(rep);
    return rep;
  }
  get register() {
    return { ok: true as const, value: this.reg as unknown };
  }
  get pkg(): PackageInput {
    return loadPackage(this.fx.reqPath);
  }
  run(now = NOW): any {
    const r = reconcile({ now, pkg: this.pkg, register: this.register, exports: loadExports(this.regDir, this.register, now) });
    if (!r.ok) return r;
    return r.value;
  }
}

export const states = (v: any): Record<string, string> => Object.fromEntries(Object.entries(v.checks).map(([k, c]: [string, any]) => [k, c.state]));
export const reasonsOf = (v: any, check: string): string[] => v.checks[check].reasons;
