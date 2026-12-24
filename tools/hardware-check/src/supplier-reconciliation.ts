// The offline comparison of spec 429: the package that the requirements file of
// one revision describes, the supplier files the private register names, and
// nine checks that are each `met` or `open`. Read only: it opens the files
// named here and nothing else, writes nothing, contacts nobody and approves
// nothing. No reference, part, hash, angle, file name or supplier text leaves
// `reconcile`: its result holds only words of a fixed list, a revision label,
// bounded counts and one calendar day.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseAllDocuments } from "yaml";
import {
  CONFIRMATION_SOURCES, EXPORT_KINDS, ISSUE_CODES, MAX_CHECK_REASONS, RECONCILIATION_CHECKS, RECONCILIATION_COUNTS, RECONCILIATION_REASONS,
} from "./evidence-summary.ts";
import type { IssueCode, ReconciliationInput, RegisterInput } from "./evidence-summary.ts";
import { REGISTER_SCHEMA, REGISTER_VERSION, resolveCurrentAttempt } from "./order-register.ts";

export const MAX_EXPORT_BYTES = 1048576;
export const MAX_TABLE_ROWS = 10000;

type Obj = Record<string, unknown>;
type Check = (typeof RECONCILIATION_CHECKS)[number];
type Reason = (typeof RECONCILIATION_REASONS)[number];
type Role = "bom" | "placements" | "fabrication";

export type Confirmation =
  | { id: string; reference: string; kind: "connector"; contacts: number; anchors: number }
  | { id: string; reference: string; kind: "process"; max_celsius: number; max_seconds: number };

export interface Requirements {
  revision: string;
  manifest: string;
  bom: string;
  placements: string;
  fabrication: string;
  rotation_corrections: { references: string[]; degrees: number }[];
  confirmations: Confirmation[];
}

export interface Package {
  requirements: Requirements;
  /** The manifest's hash of each of the three files. */
  hashes: Record<Role, string>;
  /** True when the three local files hash to the manifest's values. */
  hashes_match: boolean;
  /** True when the BOM's and the placements' references are the same set, without repeats, as many as the manifest's components. */
  consistent: boolean;
  /** The required references (those of the BOM) with their parts and the package's rotations. */
  required: Map<string, { part: string; rotation: number | null }>;
}
export type PackageInput = { ok: true; value: Package } | { ok: false };

export interface TableRow { part: string; assembled: boolean; rotation: number | null; basis: "absolute" | "relative" | null }
export type Table = Map<string, TableRow>;

export interface ExportEntry {
  id: string;
  attempt: string;
  kind: (typeof EXPORT_KINDS)[number];
  file: string;
  sha256: string | null;
  role: Role | null;
  stated_assembled: number | null;
  day: number;
  text: string;
}
export type ExportState = "used" | "unopened" | "export-hash-drift" | "export-unreadable" | "export-incomplete";
export interface LoadedExport {
  entry: ExportEntry;
  state: ExportState;
  /** The hash of the file as read, for a `used` export. */
  hash: string | null;
  /** The parsed table of a `used` selected BOM or final report. */
  table: Table | null;
}
/** For the current attempt: its counting export of each kind (and, for submitted files, each role). */
export interface LoadedExports { attempt: string | null; items: LoadedExport[] }

const DAY_MS = 86_400_000;
const REVISION = /^[A-Z][0-9]{1,2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const REFERENCE = /^[A-Za-z0-9_-]{1,16}$/;
const PART = /^[A-Za-z0-9_-]{1,32}$/;
const SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;
const DECIMAL = /^-?[0-9]+(?:\.[0-9]+)?$/;
const ROLES: readonly Role[] = ["bom", "placements", "fabrication"];
const NOT_ENGINEERING = ["placement-preview", "reference-image", "part-listing"];
const MALFORMED: ReconciliationInput = { ok: false, reason: "source-malformed" };

function isMap(v: unknown): v is Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
const get = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const intIn = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
function sameKeys(o: Obj, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.hasOwn(o, x));
}
function calendarDay(y: number, mo: number, d: number): number | null {
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime() / DAY_MS;
}
function readDay(v: unknown): { text: string; day: number } | null {
  if (typeof v !== "string") return null;
  const d = DAY_RE.exec(v);
  if (d) {
    const n = calendarDay(+d[1]!, +d[2]!, +d[3]!);
    return n === null ? null : { text: v, day: n };
  }
  const m = INSTANT_RE.exec(v);
  if (!m || +m[4]! > 23 || +m[5]! > 59 || +m[6]! > 59) return null;
  const n = calendarDay(+m[1]!, +m[2]!, +m[3]!);
  return n === null ? null : { text: v.slice(0, 10), day: n };
}
const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

// ---- requirements -------------------------------------------------------

function relativePath(v: unknown, maxSegments: number): v is string {
  if (typeof v !== "string" || v.startsWith("/")) return false;
  const segs = v.split("/");
  return segs.length <= maxSegments && segs.every((s) => SEGMENT.test(s) && s !== "." && s !== "..");
}

export function parseRequirements(text: string): { ok: true; value: Requirements } | { ok: false } {
  try {
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_EXPORT_BYTES) return { ok: false };
    const docs = parseAllDocuments(text, { logLevel: "silent" });
    const list = Array.isArray(docs) ? docs : [docs];
    if (list.length !== 1 || list[0]!.errors.length > 0) return { ok: false };
    const v = list[0]!.toJS() as unknown;
    if (!isMap(v) || !sameKeys(v, ["schema", "version", "revision", "manifest", "bom", "placements", "fabrication", "rotation_corrections", "confirmations"])) return { ok: false };
    if (v.schema !== "panelator-assembly-requirements" || v.version !== 1) return { ok: false };
    const { revision, manifest, bom, placements, fabrication } = v;
    if (typeof revision !== "string" || !REVISION.test(revision) || !relativePath(manifest, 8)) return { ok: false };
    if (!relativePath(bom, 1) || !relativePath(placements, 1) || !relativePath(fabrication, 1)) return { ok: false };
    if (!Array.isArray(v.rotation_corrections) || !Array.isArray(v.confirmations)) return { ok: false };
    const corrections: Requirements["rotation_corrections"] = [];
    for (const c of v.rotation_corrections) {
      if (!isMap(c) || !sameKeys(c, ["references", "degrees"])) return { ok: false };
      const refs = c.references;
      const deg = c.degrees;
      if (!Array.isArray(refs) || refs.length < 1 || refs.length > 9999 || !refs.every((r) => typeof r === "string" && REFERENCE.test(r))) return { ok: false };
      if (typeof deg !== "number" || !Number.isFinite(deg) || Math.abs(deg) > 100000) return { ok: false };
      corrections.push({ references: refs as string[], degrees: deg });
    }
    const confirmations: Confirmation[] = [];
    const ids = new Set<string>();
    for (const c of v.confirmations) {
      if (!isMap(c)) return { ok: false };
      const id = c.id;
      if (typeof id !== "string" || id.length < 1 || id.length > 64 || ids.has(id) || typeof c.reference !== "string" || !REFERENCE.test(c.reference)) return { ok: false };
      ids.add(id);
      if (c.kind === "connector" && sameKeys(c, ["id", "reference", "kind", "contacts", "anchors"]) && intIn(c.contacts, 9999) && intIn(c.anchors, 9999)) {
        confirmations.push({ id, reference: c.reference, kind: "connector", contacts: c.contacts, anchors: c.anchors });
      } else if (c.kind === "process" && sameKeys(c, ["id", "reference", "kind", "max_celsius", "max_seconds"]) && intIn(c.max_celsius, 9999) && intIn(c.max_seconds, 9999)) {
        confirmations.push({ id, reference: c.reference, kind: "process", max_celsius: c.max_celsius, max_seconds: c.max_seconds });
      } else return { ok: false };
    }
    return { ok: true, value: { revision, manifest, bom, placements, fabrication, rotation_corrections: corrections, confirmations } };
  } catch {
    return { ok: false };
  }
}

// ---- tables -------------------------------------------------------------

/** RFC 4180: comma-separated, double-quoted fields, CRLF or LF. Null when malformed or over `maxRows` rows. */
function parseCsv(text: string, maxRows: number): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  const n = text.length;
  let atStart = true;
  const endRow = (): boolean => {
    row.push(field);
    field = "";
    if (!(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
    atStart = true;
    return rows.length <= maxRows;
  };
  while (i < n) {
    const ch = text[i]!;
    if (atStart && ch === '"') {
      i++;
      for (;;) {
        if (i >= n) return null;
        const c = text[i]!;
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += c;
        i++;
      }
      const next = text[i];
      if (!(next === undefined || next === "," || next === "\n" || (next === "\r" && text[i + 1] === "\n"))) return null;
      atStart = false;
      continue;
    }
    atStart = false;
    if (ch === ",") {
      row.push(field);
      field = "";
      atStart = true;
      i++;
    } else if (ch === "\n" || (ch === "\r" && text[i + 1] === "\n")) {
      if (!endRow()) return null;
      i += ch === "\n" ? 1 : 2;
    } else if (ch === '"') {
      return null;
    } else {
      field += ch;
      i++;
    }
  }
  if (!atStart || field !== "" || row.length > 0) {
    if (!endRow()) return null;
  }
  return rows;
}

function decode(buf: Buffer): string | null {
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return t.includes("\u0000") ? null : t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
  } catch {
    return null;
  }
}

/** The designators of one cell: one or more references separated by commas. */
function references(cell: string): string[] | null {
  const parts = cell.split(",").map((x) => x.trim());
  return parts.length > 0 && parts.every((p) => REFERENCE.test(p)) ? parts : null;
}

function headerIndex(header: string[], name: string): number | null {
  const at = header.indexOf(name);
  return at === -1 || header.indexOf(name, at + 1) !== -1 ? null : at;
}

/** The export table of AC-4. Null: incomplete, and no row of it is used. */
export function readExportTable(buf: Buffer, wantRotation: boolean): Table | null {
  const text = decode(buf);
  if (text === null) return null;
  const rows = parseCsv(text, MAX_TABLE_ROWS + 1);
  if (rows === null || rows.length < 1) return null;
  const header = rows[0]!;
  const d = headerIndex(header, "Designator");
  const p = headerIndex(header, "LCSC Part #");
  const a = headerIndex(header, "Assembled");
  if (d === null || p === null || a === null) return null;
  const rot = wantRotation ? headerIndex(header, "Rotation") : null;
  const basis = wantRotation ? headerIndex(header, "Rotation basis") : null;
  const table: Table = new Map();
  for (const row of rows.slice(1)) {
    if (row.length !== header.length) return null;
    const refs = references(row[d]!);
    const part = row[p]!.trim();
    const yn = row[a]!.trim();
    if (refs === null || !PART.test(part) || (yn !== "yes" && yn !== "no")) return null;
    let rotation: number | null = null;
    if (rot !== null) {
      const cell = row[rot]!.trim();
      if (cell !== "") {
        if (!DECIMAL.test(cell) || Math.abs(Number(cell)) > 100000) return null;
        rotation = Number(cell);
      }
    }
    const b = basis === null ? "" : row[basis]!.trim();
    for (const r of refs) {
      if (table.has(r)) return null;
      table.set(r, { part, assembled: yn === "yes", rotation, basis: b === "absolute" || b === "relative" ? b : null });
    }
  }
  return table;
}

// ---- files --------------------------------------------------------------

function readFileBounded(path: string): Buffer | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_EXPORT_BYTES) return null;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < buf.length) {
      const n = readSync(fd, buf, at, buf.length - at, at);
      if (n === 0) break;
      at += n;
    }
    return buf.subarray(0, at);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // nothing to report
      }
    }
  }
}

function modulo360(x: number): number {
  return ((x % 360) + 360) % 360;
}
function sameAngle(a: number, b: number): boolean {
  const d = modulo360(a - b);
  return Math.min(d, 360 - d) <= 0.01;
}

export function loadPackage(requirementsPath: string): PackageInput {
  try {
    const reqBuf = readFileBounded(requirementsPath);
    if (reqBuf === null) return { ok: false };
    const reqText = decode(reqBuf);
    if (reqText === null) return { ok: false };
    const req = parseRequirements(reqText);
    if (!req.ok) return { ok: false };
    const r = req.value;
    const manifestPath = join(dirname(requirementsPath), r.manifest);
    const manifestBuf = readFileBounded(manifestPath);
    if (manifestBuf === null) return { ok: false };
    const manifestText = decode(manifestBuf);
    if (manifestText === null) return { ok: false };
    const manifest = JSON.parse(manifestText) as unknown;
    if (!isMap(manifest)) return { ok: false };
    const outputs = get(manifest, "outputs");
    const components = get(manifest, "components");
    if (!isMap(outputs) || !intIn(components, 9999)) return { ok: false };
    const hashes = {} as Record<Role, string>;
    const bytes = {} as Record<Role, Buffer>;
    let match = true;
    for (const role of ROLES) {
      const name = r[role];
      const want = get(outputs, name);
      if (typeof want !== "string" || !SHA256.test(want)) return { ok: false };
      const buf = readFileBounded(join(dirname(manifestPath), name));
      if (buf === null) return { ok: false };
      hashes[role] = want;
      bytes[role] = buf;
      if (sha256(buf) !== want) match = false;
    }
    const bom = tableOf(bytes.bom);
    const cpl = tableOf(bytes.placements);
    if (bom === null || cpl === null) return { ok: false };
    const bi = [headerIndex(bom[0]!, "Designator"), headerIndex(bom[0]!, "LCSC Part #")];
    const ci = [headerIndex(cpl[0]!, "Designator"), headerIndex(cpl[0]!, "Rotation")];
    if (bi.includes(null) || ci.includes(null)) return { ok: false };
    const required = new Map<string, { part: string; rotation: number | null }>();
    const bomRefs: string[] = [];
    for (const row of bom.slice(1)) {
      if (row.length !== bom[0]!.length) return { ok: false };
      const refs = references(row[bi[0]!]!);
      const part = row[bi[1]!]!.trim();
      if (refs === null || !PART.test(part)) return { ok: false };
      for (const x of refs) {
        bomRefs.push(x);
        if (!required.has(x)) required.set(x, { part, rotation: null });
      }
    }
    const cplRefs: string[] = [];
    const rotations = new Map<string, number>();
    for (const row of cpl.slice(1)) {
      if (row.length !== cpl[0]!.length) return { ok: false };
      const x = row[ci[0]!]!.trim();
      const rot = row[ci[1]!]!.trim();
      if (!REFERENCE.test(x) || !DECIMAL.test(rot) || Math.abs(Number(rot)) > 100000) return { ok: false };
      cplRefs.push(x);
      if (!rotations.has(x)) rotations.set(x, Number(rot));
    }
    for (const [x, e] of required) e.rotation = rotations.get(x) ?? null;
    const bomSet = new Set(bomRefs);
    const cplSet = new Set(cplRefs);
    const consistent =
      bomSet.size === bomRefs.length && cplSet.size === cplRefs.length && bomSet.size === cplSet.size && [...bomSet].every((x) => cplSet.has(x)) && bomSet.size === components;
    return { ok: true, value: { requirements: r, hashes, hashes_match: match, consistent, required } };
  } catch {
    return { ok: false };
  }
}
function tableOf(buf: Buffer): string[][] | null {
  const t = decode(buf);
  const rows = t === null ? null : parseCsv(t, MAX_TABLE_ROWS + 1);
  return rows !== null && rows.length >= 1 ? rows : null;
}

// ---- the register's three lists ------------------------------------------

interface ConfirmationEntry { attempt: string; requirement: string; source: string | null; state: "confirmed" | "refused" | null; ints: Obj; day: number; text: string }
interface DispositionEntry { attempt: string; export: string; by: string | null; decision: "accepted" | "rejected" | null; day: number; text: string }
interface Kept {
  attempts: Set<string>;
  exports: ExportEntry[];
  confirmations: ConfirmationEntry[];
  dispositions: DispositionEntry[];
  issues: Map<IssueCode, number>;
}

function schemaOk(register: RegisterInput): Obj | null {
  if (!isMap(register) || register.ok !== true || !isMap(register.value)) return null;
  const reg = register.value;
  return get(reg, "schema") === REGISTER_SCHEMA && get(reg, "version") === REGISTER_VERSION ? reg : null;
}

function keep(reg: Obj, now: Date): Kept {
  const issues = new Map<IssueCode, number>();
  const issue = (c: IssueCode) => issues.set(c, (issues.get(c) ?? 0) + 1);
  const today = Math.floor(now.getTime() / DAY_MS);
  const list = (name: string): unknown[] => {
    const v = get(reg, name);
    if (v === undefined) return [];
    if (!Array.isArray(v)) {
      issue("unrecognized-value");
      return [];
    }
    return v;
  };
  const idOf = (v: unknown): string | null => (typeof v === "string" && v.length >= 1 && v.length <= 64 ? v : null);
  const attempts = new Set<string>();
  const attemptList = get(reg, "attempts");
  if (Array.isArray(attemptList)) {
    for (const e of attemptList) {
      const id = isMap(e) ? idOf(get(e, "id")) : null;
      if (id !== null) attempts.add(id);
    }
  }
  const day = (e: Obj): { text: string; day: number } | null => {
    const d = readDay(get(e, "observed"));
    if (d === null) {
      issue("time-malformed");
      return null;
    }
    if (d.day - today >= 2) {
      issue("time-in-future");
      return null;
    }
    return d;
  };
  const attemptOf = (e: unknown): string | null => {
    const a = isMap(e) ? get(e, "attempt") : undefined;
    if (typeof a === "string" && attempts.has(a)) return a;
    issue("entry-malformed");
    return null;
  };

  const exports: ExportEntry[] = [];
  const seen = new Set<string>();
  for (const e of list("exports")) {
    const attempt = attemptOf(e);
    if (attempt === null) continue;
    const m = e as Obj;
    const id = idOf(get(m, "id"));
    const kind = get(m, "kind");
    const file = get(m, "file");
    if (id === null || seen.has(id) || typeof kind !== "string" || !(EXPORT_KINDS as readonly string[]).includes(kind) || typeof file !== "string") {
      issue("entry-malformed");
      continue;
    }
    const d = day(m);
    if (d === null) continue;
    seen.add(id);
    const h = get(m, "sha256");
    if (!(typeof h === "string" && SHA256.test(h))) issue("unrecognized-value");
    let role: Role | null = null;
    if (kind === "submitted_file") {
      const r = get(m, "role");
      role = typeof r === "string" && (ROLES as readonly string[]).includes(r) ? (r as Role) : null;
      if (role === null) issue("unrecognized-value");
    }
    let stated: number | null = null;
    const s = get(m, "stated_assembled");
    if (kind === "final_engineering_report" && s !== undefined && s !== null) {
      if (intIn(s, 9999)) stated = s;
      else issue("unrecognized-value");
    }
    exports.push({
      id, attempt, kind: kind as ExportEntry["kind"], file, sha256: typeof h === "string" && SHA256.test(h) ? h : null, role, stated_assembled: stated, day: d.day, text: d.text,
    });
  }

  const confirmations: ConfirmationEntry[] = [];
  for (const e of list("confirmations")) {
    const attempt = attemptOf(e);
    if (attempt === null) continue;
    const m = e as Obj;
    const req = idOf(get(m, "requirement"));
    if (req === null) {
      issue("entry-malformed");
      continue;
    }
    const d = day(m);
    if (d === null) continue;
    const src = get(m, "source");
    const st = get(m, "state");
    const source = typeof src === "string" && (CONFIRMATION_SOURCES as readonly string[]).includes(src) ? src : null;
    const state = st === "confirmed" || st === "refused" ? st : null;
    if (source === null || state === null) issue("unrecognized-value");
    confirmations.push({ attempt, requirement: req, source, state, ints: m, day: d.day, text: d.text });
  }

  const dispositions: DispositionEntry[] = [];
  for (const e of list("dispositions")) {
    const attempt = attemptOf(e);
    if (attempt === null) continue;
    const m = e as Obj;
    const ex = idOf(get(m, "export"));
    const by = get(m, "by");
    if (ex === null || typeof by !== "string") {
      issue("entry-malformed");
      continue;
    }
    const d = day(m);
    if (d === null) continue;
    const dec = get(m, "decision");
    const decision = dec === "accepted" || dec === "rejected" ? dec : null;
    if (decision === null) issue("unrecognized-value");
    dispositions.push({ attempt, export: ex, by: by === "maintainer" ? by : null, decision, day: d.day, text: d.text });
  }
  return { attempts, exports, confirmations, dispositions, issues };
}

/** The latest day, then the last listed. */
function counting<T extends { day: number }>(list: T[]): T | null {
  let best: T | null = null;
  for (const e of list) if (best === null || e.day >= best.day) best = e;
  return best;
}

// ---- loading the exports --------------------------------------------------

function openExport(registerDir: string, entry: ExportEntry): LoadedExport {
  const fail = (state: ExportState): LoadedExport => ({ entry, state, hash: null, table: null });
  try {
    if (entry.kind === "placement_preview") return fail("unopened");
    const segs = entry.file.split("/");
    if (segs.length > 8 || !segs.every((s) => SEGMENT.test(s) && s !== "." && s !== "..")) return fail("export-unreadable");
    if (segs.length === 1 && segs[0] === "register.yaml") return fail("export-unreadable");
    let path = registerDir;
    for (let i = 0; i < segs.length; i++) {
      path = join(path, segs[i]!);
      const st = lstatSync(path);
      if (i < segs.length - 1 ? !st.isDirectory() : !st.isFile()) return fail("export-unreadable");
    }
    const buf = readFileBounded(path);
    if (buf === null || entry.sha256 === null) return fail("export-unreadable");
    const hash = sha256(buf);
    if (hash !== entry.sha256) return fail("export-hash-drift");
    if (entry.kind === "submitted_file") return { entry, state: "used", hash, table: null };
    const table = readExportTable(buf, entry.kind === "final_engineering_report");
    return table === null ? fail("export-incomplete") : { entry, state: "used", hash, table };
  } catch {
    return fail("export-unreadable");
  }
}

export function loadExports(registerDir: string, register: RegisterInput, now: Date): LoadedExports {
  try {
    const reg = schemaOk(register);
    const cur = resolveCurrentAttempt(register, now);
    if (reg === null || cur === null) return { attempt: null, items: [] };
    const mine = keep(reg, now).exports.filter((e) => e.attempt === cur.id);
    const picks: ExportEntry[] = [];
    for (const kind of EXPORT_KINDS) {
      if (kind === "submitted_file") {
        for (const role of ROLES) {
          const p = counting(mine.filter((e) => e.kind === kind && e.role === role));
          if (p) picks.push(p);
        }
      } else {
        const p = counting(mine.filter((e) => e.kind === kind));
        if (p) picks.push(p);
      }
    }
    return { attempt: cur.id, items: picks.map((e) => openExport(registerDir, e)) };
  } catch {
    return { attempt: null, items: [] };
  }
}

// ---- reconcile ------------------------------------------------------------

type Counts = Record<(typeof RECONCILIATION_COUNTS)[number], number | null>;

function cap(n: number): number {
  return Math.min(Math.max(n, 0), 9999);
}

export function reconcile(input: { now: Date; pkg: PackageInput; register: RegisterInput; exports: LoadedExports }): ReconciliationInput {
  try {
    const { now, pkg, register } = input;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return MALFORMED;
    if (isMap(register) && register.ok === false) {
      const r = register.reason;
      return r === "source-missing" || r === "source-unreadable" || r === "source-malformed" ? { ok: false, reason: r } : MALFORMED;
    }
    const reg = schemaOk(register);
    if (reg === null) return MALFORMED;
    const kept = keep(reg, now);
    const cur = resolveCurrentAttempt(register, now);

    const reasons = {} as Record<Check, Set<Reason>>;
    for (const c of RECONCILIATION_CHECKS) reasons[c] = new Set();
    const add = (c: Check, ...r: Reason[]) => r.forEach((x) => reasons[c].add(x));
    const counts: Counts = Object.fromEntries(RECONCILIATION_COUNTS.map((k) => [k, null])) as Counts;
    const later = RECONCILIATION_CHECKS.filter((c) => c !== "local_package");
    const mineAll = cur === null ? [] : kept.exports.filter((e) => e.attempt === cur.id);
    if (cur !== null) counts.exports_other_attempts = cap(kept.exports.length - mineAll.length);

    let observed: string | null = null;
    if (cur !== null) {
      let best = -Infinity;
      for (const e of [...mineAll, ...kept.confirmations.filter((x) => x.attempt === cur.id), ...kept.dispositions.filter((x) => x.attempt === cur.id)]) {
        if (e.day >= best) {
          best = e.day;
          observed = e.text;
        }
      }
    }

    let revision = "unknown";
    if (!pkg.ok) add("local_package", "requirements-unreadable");
    else {
      revision = pkg.value.requirements.revision;
      if (!pkg.value.hashes_match) add("local_package", "local-hash-drift");
      if (!pkg.value.consistent) add("local_package", "package-inconsistent");
    }
    if (reasons.local_package.size > 0) {
      for (const c of later) add(c, "package-changed");
    } else if (cur === null) {
      for (const c of later) add(c, "no-current-attempt");
    } else if (pkg.ok) {
      compare(pkg.value, cur, kept, input.exports, add, counts);
    }
    if (pkg.ok && reasons.local_package.size === 0) counts.required = cap(pkg.value.required.size);

    const checks = Object.fromEntries(
      RECONCILIATION_CHECKS.map((c) => {
        const r = RECONCILIATION_REASONS.filter((x) => reasons[c].has(x)).slice(0, MAX_CHECK_REASONS);
        return [c, { state: reasons[c].size === 0 ? "met" : "open", reasons: r }];
      }),
    );
    const issues = [...kept.issues.entries()]
      .sort((x, y) => ISSUE_CODES.indexOf(x[0]) - ISSUE_CODES.indexOf(y[0]))
      .map(([code, n]) => ({ code, count: Math.min(n, 999) }));
    return { ok: true, value: { revision, checks, counts, observed_on: observed, issues } };
  } catch {
    return MALFORMED;
  }
}

function compare(
  pkg: Package, cur: { id: string; gerber_sha256: string | null; cancelled: boolean }, kept: Kept, loaded: LoadedExports,
  add: (c: Check, ...r: Reason[]) => void, counts: Counts,
): void {
  const later = RECONCILIATION_CHECKS.filter((c) => c !== "local_package");
  const after = later.filter((c) => c !== "submitted_package");
  if (cur.cancelled) for (const c of later) add(c, "attempt-cancelled");
  const items = loaded.attempt === cur.id ? loaded.items : [];
  const find = (kind: ExportEntry["kind"], role?: Role) => items.find((i) => i.entry.kind === kind && (role === undefined || i.entry.role === role));
  const mineAll = kept.exports.filter((e) => e.attempt === cur.id);

  // submitted package (AC-5)
  let drift = false;
  for (const role of ROLES) {
    const it = find("submitted_file", role);
    if (!it) add("submitted_package", "submitted-files-absent");
    else if (it.state !== "used") add("submitted_package", it.state === "export-hash-drift" ? "export-hash-drift" : "export-unreadable");
    else if (it.hash !== pkg.hashes[role]) drift = true;
  }
  if (cur.gerber_sha256 === null) add("submitted_package", "submitted-files-absent");
  else if (cur.gerber_sha256 !== pkg.hashes.fabrication) drift = true;
  if (drift) {
    add("submitted_package", "submitted-hash-drift");
    for (const c of after) add(c, "package-changed");
    return;
  }

  const unusable = (it: LoadedExport): Reason => (it.state === "export-hash-drift" ? "export-hash-drift" : it.state === "export-incomplete" ? "export-incomplete" : "export-unreadable");
  const sel = find("selected_bom");
  const rep = find("final_engineering_report");
  const repTable = rep && rep.state === "used" ? rep.table : null;
  const hasPreview = mineAll.some((e) => e.kind === "placement_preview");
  const reportReason = (): Reason => (rep ? unusable(rep) : hasPreview ? "preview-only" : "export-missing");

  // selected BOM (AC-6)
  if (!sel) add("selected_bom", "export-missing");
  else if (sel.state !== "used" || sel.table === null) add("selected_bom", unusable(sel));
  else {
    let selected = 0;
    for (const [ref, want] of pkg.required) {
      const row = sel.table.get(ref);
      if (!row || !row.assembled) add("selected_bom", "omission");
      else {
        selected++;
        if (row.part !== want.part) add("selected_bom", "substitution");
      }
    }
    for (const ref of sel.table.keys()) if (!pkg.required.has(ref)) add("selected_bom", "unexpected-reference");
    counts.selected = cap(selected);
  }

  // final report: placements and parts (AC-7), orientations (AC-8)
  if (repTable === null) {
    for (const c of ["all_placements", "matching_parts", "orientations"] as const) add(c, reportReason());
  } else {
    let assembled = 0;
    let omitted = 0;
    let substituted = 0;
    let changes = 0;
    const corrections = new Map<string, number>();
    for (const c of pkg.requirements.rotation_corrections) for (const r of c.references) if (!corrections.has(r)) corrections.set(r, c.degrees);
    for (const [ref, want] of pkg.required) {
      const row = repTable.get(ref);
      if (!row || !row.assembled) {
        omitted++;
        continue;
      }
      assembled++;
      if (row.part !== want.part) substituted++;
      const expected = corrections.get(ref);
      const pr = want.rotation ?? 0;
      if (row.rotation === null || row.basis === null) add("orientations", "rotation-basis-unknown");
      else if (row.basis === "absolute") {
        if (!sameAngle(row.rotation, pr) && !(expected !== undefined && sameAngle(row.rotation, pr + expected))) {
          add("orientations", "rotation-differs");
          changes++;
        }
      } else if (!sameAngle(row.rotation, 0) && !(expected !== undefined && sameAngle(row.rotation, expected))) {
        add("orientations", "rotation-corrected");
        changes++;
      }
    }
    let yes = 0;
    for (const [ref, row] of repTable) {
      if (row.assembled) yes++;
      if (!pkg.required.has(ref)) add("all_placements", "unexpected-reference");
    }
    if (omitted > 0) add("all_placements", "omission");
    if (rep!.entry.stated_assembled !== null && rep!.entry.stated_assembled !== yes) add("all_placements", "export-incomplete");
    if (substituted > 0) add("matching_parts", "substitution");
    counts.assembled = cap(assembled);
    counts.omitted = cap(omitted);
    counts.substituted = cap(substituted);
    counts.rotation_changes = cap(changes);
  }

  // confirmations (AC-9)
  const mineConf = kept.confirmations.filter((c) => c.attempt === cur.id);
  for (const req of pkg.requirements.confirmations) {
    const check: Check = req.kind === "connector" ? "connector_confirmations" : "process_confirmations";
    const c = counting(mineConf.filter((x) => x.requirement === req.id));
    if (!c) {
      add(check, "confirmation-missing");
    } else if (c.source === null || NOT_ENGINEERING.includes(c.source)) {
      add(check, "confirmation-not-engineering");
    } else {
      const n = (k: string): number | null => (intIn(get(c.ints, k), 9999) ? (get(c.ints, k) as number) : null);
      let ok = c.state === "confirmed";
      if (req.kind === "connector") ok = ok && n("contacts") === req.contacts && n("anchors") === req.anchors;
      else {
        const t = n("max_celsius");
        const s = n("max_seconds");
        ok = ok && t !== null && s !== null && t <= req.max_celsius && s <= req.max_seconds;
      }
      if (!ok) add(check, "confirmation-differs");
    }
    if (req.kind === "connector") {
      if (repTable === null) add(check, reportReason());
      else if (!repTable.get(req.reference)?.assembled) add(check, "omission");
    }
  }

  // human disposition (AC-10)
  const d = counting(kept.dispositions.filter((x) => x.attempt === cur.id));
  if (!d || !rep || rep.state !== "used" || d.export !== rep.entry.id || d.by !== "maintainer") add("human_disposition", "disposition-missing");
  else if (d.decision === "rejected") add("human_disposition", "disposition-rejected");
  else if (d.decision !== "accepted") add("human_disposition", "disposition-missing");
}
