// The capability map of spec 434: which inputs of the supplier reconciliation
// (spec 429) a public JLCPCB page says a program could read, and which manual
// step supplies each. This file parses text only. It reads no file, clock,
// environment variable or network, and no tool reads a supplier page.
import { parseAllDocuments } from "yaml";

export const SOURCE_KINDS = ["api-overview", "api-reference", "upload-format", "help-article"] as const;
export const SOURCE_NEEDS = ["nothing", "signed-in-account", "approved-application"] as const;
export const SOURCE_READ = ["read", "not-readable"] as const;
export const EXPORT_TABLE_COLUMNS = ["Designator", "LCSC Part #", "Assembled", "Rotation", "Rotation basis"] as const;
export const CAPABILITY_INPUTS = [
  "submitted_file:bom", "submitted_file:placements", "submitted_file:fabrication",
  "selected_bom", "placement_preview", "final_engineering_report",
  "confirmation:connector", "confirmation:process", "disposition",
  "observation:fabrication", "observation:assembly", "observation:shipment",
] as const;
export const AUTOMATION_LEVELS = ["not-applicable", "none-documented", "named-unspecified"] as const;
export const CAPABILITY_GAPS = [
  "no-read-back", "no-assembly-interface", "no-export-format", "column-absent",
  "rotation-basis-undocumented", "status-words-undocumented", "reference-not-read", "access-not-granted",
] as const;
export const MANUAL_STEPS = [
  "hash-own-file", "transcribe-table", "save-unopened",
  "record-confirmation", "record-disposition", "record-observation",
] as const;
export const PROPOSAL_KINDS = ["live-connector", "supervised-fallback"] as const;
export const PROPOSAL_NEEDS = [
  "supplier-grants-access", "reference-read", "maintainer-approval",
  "credential-request", "security-review", "own-spec",
] as const;

export type SourceKind = (typeof SOURCE_KINDS)[number];
export type CapabilityInput = (typeof CAPABILITY_INPUTS)[number];
export type CapabilityGap = (typeof CAPABILITY_GAPS)[number];
export type ExportTableColumn = (typeof EXPORT_TABLE_COLUMNS)[number];

export interface CapabilitySource {
  id: string;
  kind: SourceKind;
  needs: (typeof SOURCE_NEEDS)[number];
  read: (typeof SOURCE_READ)[number];
  label: string;
  url: string;
  updated: string | null;
}
export interface CapabilityFormat {
  id: string;
  source: string;
  file_types: ("csv" | "xls" | "xlsx")[];
  columns: { name: string; maps_to: ExportTableColumn | null }[];
}
export interface CapabilityEntry {
  input: CapabilityInput;
  automation: (typeof AUTOMATION_LEVELS)[number];
  sources: string[];
  gaps: CapabilityGap[];
  manual: (typeof MANUAL_STEPS)[number];
}
export interface CapabilityProposal {
  id: string;
  kind: (typeof PROPOSAL_KINDS)[number];
  inputs: CapabilityInput[];
  needs: (typeof PROPOSAL_NEEDS)[number][];
  state: "proposed";
}
export interface SupplierCapabilities {
  schema: "panelator-supplier-capabilities";
  version: 1;
  supplier: "jlcpcb";
  read_on: string;
  sources: CapabilitySource[];
  formats: CapabilityFormat[];
  inputs: CapabilityEntry[];
  proposals: CapabilityProposal[];
}

type Obj = Record<string, unknown>;
const FILE_TYPES = ["csv", "xls", "xlsx"] as const;

function isMap(v: unknown): v is Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
function sameKeys(o: Obj, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.hasOwn(o, x));
}
const get = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);
const idForm = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9-]{1,32}$/.test(v);
function isDay(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
const isList = (v: unknown): v is unknown[] => Array.isArray(v);
const uniqueIds = (ids: string[]): boolean => new Set(ids).size === ids.length;

const NO: { ok: false } = { ok: false };

export function parseCapabilities(text: string): { ok: true; value: SupplierCapabilities } | { ok: false } {
  try {
    if (typeof text !== "string") return NO;
    const docs = parseAllDocuments(text);
    if (docs.length !== 1) return NO;
    const doc = docs[0]!;
    if (doc.errors.length > 0 || doc.warnings.length > 0) return NO;
    const v: unknown = doc.toJS();
    if (!isMap(v) || !sameKeys(v, ["schema", "version", "supplier", "read_on", "sources", "formats", "inputs", "proposals"])) return NO;
    if (v.schema !== "panelator-supplier-capabilities" || v.version !== 1 || v.supplier !== "jlcpcb" || !isDay(v.read_on)) return NO;

    // sources
    const rawSources = get(v, "sources");
    if (!isList(rawSources)) return NO;
    const sources: CapabilitySource[] = [];
    for (const s of rawSources) {
      if (!isMap(s) || !sameKeys(s, ["id", "kind", "needs", "read", "label", "url", "updated"])) return NO;
      const { id, kind, needs, read, label, url, updated } = s;
      if (!idForm(id) || !oneOf(SOURCE_KINDS, kind) || !oneOf(SOURCE_NEEDS, needs) || !oneOf(SOURCE_READ, read)) return NO;
      if (typeof label !== "string" || !/^[\x20-\x7e]{1,80}$/.test(label)) return NO;
      if (typeof url !== "string" || !(url.startsWith("https://jlcpcb.com/") || url.startsWith("https://api.jlcpcb.com/"))) return NO;
      if (updated !== null && !isDay(updated)) return NO;
      sources.push({ id, kind, needs, read, label, url, updated });
    }
    if (!uniqueIds(sources.map((s) => s.id))) return NO;
    const kindOf = new Map(sources.map((s) => [s.id, s.kind]));

    // formats
    const rawFormats = get(v, "formats");
    if (!isList(rawFormats)) return NO;
    const formats: CapabilityFormat[] = [];
    for (const f of rawFormats) {
      if (!isMap(f) || !sameKeys(f, ["id", "source", "file_types", "columns"])) return NO;
      const { id, source, file_types, columns } = f;
      if (!idForm(id) || typeof source !== "string" || kindOf.get(source) !== "upload-format") return NO;
      if (!isList(file_types) || !file_types.every((t) => oneOf(FILE_TYPES, t))) return NO;
      if (!isList(columns)) return NO;
      const cols: CapabilityFormat["columns"] = [];
      for (const c of columns) {
        if (!isMap(c) || !sameKeys(c, ["name", "maps_to"])) return NO;
        if (typeof c.name !== "string") return NO;
        if (c.maps_to !== null && !oneOf(EXPORT_TABLE_COLUMNS, c.maps_to)) return NO;
        cols.push({ name: c.name, maps_to: c.maps_to });
      }
      formats.push({ id, source, file_types: file_types as CapabilityFormat["file_types"], columns: cols });
    }
    if (!uniqueIds(formats.map((f) => f.id))) return NO;

    // inputs
    const rawInputs = get(v, "inputs");
    if (!isList(rawInputs) || rawInputs.length !== CAPABILITY_INPUTS.length) return NO;
    const inputs: CapabilityEntry[] = [];
    for (const [i, e] of rawInputs.entries()) {
      if (!isMap(e) || !sameKeys(e, ["input", "automation", "sources", "gaps", "manual"])) return NO;
      const { input, automation, sources: cited, gaps, manual } = e;
      if (input !== CAPABILITY_INPUTS[i] || !oneOf(AUTOMATION_LEVELS, automation) || !oneOf(MANUAL_STEPS, manual)) return NO;
      if (!isList(cited) || !cited.every((c): c is string => typeof c === "string" && kindOf.has(c))) return NO;
      if (!isList(gaps) || !gaps.every((g) => oneOf(CAPABILITY_GAPS, g))) return NO;
      const order = gaps.map((g) => CAPABILITY_GAPS.indexOf(g as CapabilityGap));
      for (let k = 1; k < order.length; k++) if (order[k]! <= order[k - 1]!) return NO;
      const kinds = cited.map((c) => kindOf.get(c)!);
      const hasApi = kinds.includes("api-overview") || kinds.includes("api-reference");
      if (automation === "named-unspecified") {
        if (!kinds.includes("api-overview")) return NO;
        if (!gaps.includes("reference-not-read") && !gaps.includes("access-not-granted")) return NO;
      } else if (hasApi) return NO;
      inputs.push({ input: input as CapabilityInput, automation, sources: cited, gaps: gaps as CapabilityGap[], manual });
    }
    const anyUnread = inputs.some((e) => e.gaps.includes("reference-not-read"));
    if (anyUnread && sources.some((s) => s.kind === "api-reference" && s.read === "read")) return NO;

    // proposals
    const rawProposals = get(v, "proposals");
    if (!isList(rawProposals)) return NO;
    const proposals: CapabilityProposal[] = [];
    for (const p of rawProposals) {
      if (!isMap(p) || !sameKeys(p, ["id", "kind", "inputs", "needs", "state"])) return NO;
      const { id, kind, inputs: pin, needs, state } = p;
      if (!idForm(id) || !oneOf(PROPOSAL_KINDS, kind) || state !== "proposed") return NO;
      if (!isList(pin) || pin.length === 0 || !pin.every((x) => oneOf(CAPABILITY_INPUTS, x))) return NO;
      if (!isList(needs) || !needs.every((x) => oneOf(PROPOSAL_NEEDS, x))) return NO;
      if (!needs.includes("maintainer-approval") || !needs.includes("own-spec")) return NO;
      if (kind === "live-connector" && !(needs.includes("credential-request") && needs.includes("security-review"))) return NO;
      proposals.push({ id, kind, inputs: pin as CapabilityInput[], needs: needs as CapabilityProposal["needs"], state });
    }
    if (!uniqueIds(proposals.map((p) => p.id))) return NO;

    return {
      ok: true,
      value: { schema: "panelator-supplier-capabilities", version: 1, supplier: "jlcpcb", read_on: v.read_on as string, sources, formats, inputs, proposals },
    };
  } catch {
    return NO;
  }
}
