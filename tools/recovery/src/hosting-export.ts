// The hosting export directory (spec 458 AC-17 to AC-19): written whole with its document last, read offline and fail-closed.
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import { KEYS, KINDS, readHosting, type HostingLimits, type HostingTransport, type Kind, type KindResult } from "./hosting-reader.ts";

export const EXPORT_FORMAT = "panelator-recovery-export";
export const HOSTING_UNSUPPORTED: ReadonlyArray<{ object: string; reason: string }> = Object.freeze([
  { object: "attachments", reason: "uploaded files and images: their links stay in the text, their bytes are not read" },
  { object: "reactions", reason: "not read" },
  { object: "edit-history", reason: "only the current text of each object is read" },
  { object: "projects", reason: "not read" },
  { object: "wiki", reason: "a separate repository, not read" },
  { object: "releases", reason: "not read" },
  { object: "actions-runs-and-logs", reason: "not read" },
  { object: "checks-and-statuses", reason: "not read" },
  { object: "commit-comments", reason: "not read" },
  { object: "security-alerts", reason: "not read" },
  { object: "collaborators-and-permissions", reason: "never exported" },
  { object: "secrets-and-variables", reason: "never exported" },
  { object: "webhooks-and-deploy-keys", reason: "never exported" },
]);

export const marksIn = (text: string): number[] => [...new Set([...text.matchAll(/\(maintainer answer, question #(\d+)\)/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);

export interface ExportRequest { owner: string; name: string; dataset: string; dest: string; limits: HostingLimits; accept_denied: string[]; marks: number[] }
export interface ExportDeps { fs: CaptureFs; transport: HostingTransport; now: () => number; wait: (s: number) => Promise<void> }
export type ExportResult = { status: "refused"; codes: string[] } | { status: "exported"; complete: boolean };
type Obj = Record<string, unknown>;

const absSafe = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && p.split("/").slice(1).every((s) => s !== "." && s !== "..");
const posInt = (v: unknown): boolean => typeof v === "number" && Number.isInteger(v) && v > 0;
const NAME = /^[A-Za-z0-9._-]+$/;

function writeFile(fs: CaptureFs, path: string, data: Buffer): void {
  const fd = fs.createExclusive(path);
  try { fs.write(fd, data, data.length); } finally { fs.close(fd); }
}

export async function exportHosting(deps: ExportDeps, request: ExportRequest): Promise<ExportResult> {
  const { fs } = deps;
  const codes: string[] = [];
  const r = request as unknown as Obj;
  if (typeof r.owner !== "string" || !NAME.test(r.owner) || r.owner === "." || r.owner === ".." || typeof r.name !== "string" || !NAME.test(r.name) || r.name === "." || r.name === ".." || typeof r.dataset !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(r.dataset)
    || !Array.isArray(r.accept_denied) || !r.accept_denied.every((k) => (KINDS as readonly string[]).includes(k as string)) || !Array.isArray(r.marks) || !r.marks.every(posInt)) codes.push("request-invalid");
  const l = r.limits as Obj | null;
  if (typeof l !== "object" || l === null || Object.keys(l).sort().join() !== "attempts,max_pages,max_requests,max_wait_s" || !Object.values(l).every(posInt)) codes.push("limits-invalid");
  if (!absSafe(r.dest)) codes.push("path-invalid");
  else {
    let st: ReturnType<CaptureFs["lstat"]> | null = null;
    try { st = fs.lstat(r.dest); } catch (e) { if ((e as { code?: string }).code !== "ENOENT") throw e; }
    if (st !== null && (st.kind !== "dir" || fs.readdir(r.dest).length > 0)) codes.push("dest-not-empty");
  }
  if (codes.length > 0) return { status: "refused", codes };
  const dest = request.dest;
  const at = new Date(deps.now()).toISOString().slice(0, 19) + "Z";
  const read = await readHosting(deps, { owner: request.owner, name: request.name, limits: request.limits });
  try { fs.lstat(dest); } catch { fs.mkdir(dest); }
  fs.mkdir(join(dest, "files"));
  const files: Array<{ path: string; bytes: number; sha256: string }> = [];
  const byKind = new Map<Kind, KindResult>();
  const kinds = read.kinds.map((k) => {
    byKind.set(k.kind, k);
    let file: string | null = null;
    if (k.objects.length > 0) {
      file = `files/${k.kind}.jsonl`;
      const buf = Buffer.from(k.objects.map((o) => JSON.stringify(o) + "\n").join(""), "utf8");
      writeFile(fs, join(dest, file), buf);
      files.push({ path: file, bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") });
    }
    return { kind: k.kind, state: k.state, codes: k.codes, count: k.objects.length, duplicates: k.duplicates, pages: k.pages, file };
  });
  const accepted = KINDS.filter((k) => request.accept_denied.includes(k));
  const complete = kinds.every((k) => k.state === "complete" || k.state === "not-present" || (k.state === "denied" && accepted.includes(k.kind)));
  files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const doc = { format: EXPORT_FORMAT, version: 1, dataset: request.dataset, source: "github", repository: { owner: request.owner, name: request.name }, at, complete, accepted_denied: accepted, kinds, requests: read.requests, waited_s: read.waited_s, gaps: gapsOf(byKind, request.marks), unsupported: HOSTING_UNSUPPORTED, files };
  writeFile(fs, join(dest, "export.json.tmp"), Buffer.from(JSON.stringify(doc, null, 2) + "\n"));
  fs.rename(join(dest, "export.json.tmp"), join(dest, "export.json"));
  return { status: "exported", complete };
}

const ATTACH = /https:\/\/(?:github\.com\/user-attachments\/|(?:private-user-images|user-images)\.githubusercontent\.com\/|github\.com\/[^/\s)]+\/[^/\s)]+\/files\/)[^\s)"'<>]*/g;
function gapsOf(k: Map<Kind, KindResult>, marks: number[]): Obj {
  const usable = (...ks: Kind[]): boolean => ks.every((x) => { const s = k.get(x)?.state; return s === "complete" || s === "not-present"; });
  const objs = (x: Kind): Obj[] => k.get(x)?.objects ?? [];
  const nums = (x: Kind): Set<number> => new Set(objs(x).map((o) => o["number"] as number));
  let number_gaps: number[] | null = null;
  if (usable("issues", "pulls", "discussions")) {
    const have = new Set([...nums("issues"), ...nums("pulls"), ...nums("discussions")]);
    const max = Math.max(0, ...have); number_gaps = [];
    for (let n = 1; n <= max; n++) if (!have.has(n)) number_gaps.push(n);
  }
  let attachment_links: number | null = null;
  const bodyKinds: Kind[] = ["issues", "issue-comments", "pulls", "pull-reviews", "pull-review-comments", "discussions", "discussion-comments"];
  if (usable(...bodyKinds)) {
    attachment_links = 0;
    for (const x of bodyKinds) for (const o of objs(x)) { attachment_links += (String(o["body"] ?? "").match(ATTACH) ?? []).length; if (x === "discussion-comments") attachment_links += (JSON.stringify(o["replies.nodes"] ?? "").match(ATTACH) ?? []).length; }
  }
  let orphan_comments: number | null = null;
  if (usable("issues", "pulls", "issue-comments", "pull-review-comments")) {
    const known = new Set([...nums("issues"), ...nums("pulls")]);
    orphan_comments = objs("issue-comments").filter((o) => !known.has(o["issue_number"] as number)).length + objs("pull-review-comments").filter((o) => !known.has(o["pull_number"] as number)).length;
  }
  let orphan_reviews: number | null = null;
  if (usable("pulls", "pull-reviews")) { const p = nums("pulls"); orphan_reviews = objs("pull-reviews").filter((o) => !p.has(o["pull_number"] as number)).length; }
  let unresolved_marks: number[] | null = null;
  if (usable("issue-comments")) { const ids = new Set(objs("issue-comments").map((o) => o["id"])); unresolved_marks = [...new Set(marks)].filter((m) => !ids.has(m)).sort((a, b) => a - b); }
  return { number_gaps, attachment_links, orphan_comments, orphan_reviews, unresolved_marks };
}

export type ReadFailure = "export-invalid" | "file-missing" | "digest-mismatch" | "unlisted-file" | "line-invalid";
export type ReadResult = { status: "verified"; doc: Obj & { dataset: string; complete: boolean; at: string; files: Array<{ path: string; bytes: number; sha256: string }> }; objects: Record<string, Obj[]>; raw: { doc: Buffer; files: Map<string, Buffer> } } | { status: ReadFailure };
const DOC_KEYS = ["format", "version", "dataset", "source", "repository", "at", "complete", "accepted_denied", "kinds", "requests", "waited_s", "gaps", "unsupported", "files"];
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function readExport(fs: CaptureFs, dir: string): ReadResult {
  const bad = (status: ReadFailure): { status: ReadFailure } => ({ status });
  let docBytes: Buffer; let doc: unknown;
  try { docBytes = Buffer.from(fs.readFile(join(dir, "export.json"))); doc = JSON.parse(docBytes.toString("utf8")); } catch { return bad("export-invalid"); }
  if (!isObj(doc) || Object.keys(doc).join() !== DOC_KEYS.join() || doc.format !== EXPORT_FORMAT || doc.version !== 1 || typeof doc.dataset !== "string" || doc.source !== "github" || typeof doc.complete !== "boolean" || typeof doc.at !== "string" || Number.isNaN(Date.parse(doc.at as string)) || !Array.isArray(doc.kinds) || !Array.isArray(doc.files)) return bad("export-invalid");
  const files = doc.files as unknown[];
  const kindNames = doc.kinds.map((k) => (isObj(k) ? k.kind : null));
  if (kindNames.join() !== KINDS.join()) return bad("export-invalid");
  const listed = new Map<string, Kind>();
  for (const f of files) {
    if (!isObj(f) || typeof f.path !== "string" || !Number.isInteger(f.bytes) || typeof f.sha256 !== "string") return bad("export-invalid");
    const m = /^files\/([a-z-]+)\.jsonl$/.exec(f.path);
    if (!m || !(KINDS as readonly string[]).includes(m[1]!) || listed.has(f.path)) return bad("export-invalid");
    listed.set(f.path, m[1] as Kind);
  }
  const raw = new Map<string, Buffer>();
  const objects: Record<string, Obj[]> = {};
  for (const k of KINDS) objects[k] = [];
  for (const f of files as Array<{ path: string; bytes: number; sha256: string }>) {
    let b: Buffer;
    try { b = Buffer.from(fs.readFile(join(dir, f.path))); } catch { return bad("file-missing"); }
    if (b.length !== f.bytes || createHash("sha256").update(b).digest("hex") !== f.sha256) return bad("digest-mismatch");
    raw.set(f.path, b);
  }
  let present: string[] = [];
  try { present = fs.readdir(join(dir, "files")).filter((n) => { try { return fs.lstat(join(dir, "files", n)).kind === "file"; } catch { return true; } }); } catch { present = []; }
  if (present.some((n) => !listed.has(`files/${n}`))) return bad("unlisted-file");
  for (const [path, kind] of listed) {
    const text = raw.get(path)!.toString("utf8");
    if (text !== "" && !text.endsWith("\n")) return bad("line-invalid");
    for (const line of text.split("\n").slice(0, -1)) {
      let o: unknown; try { o = JSON.parse(line); } catch { return bad("line-invalid"); }
      if (!isObj(o) || o[KEYS[kind]] === undefined || o[KEYS[kind]] === null) return bad("line-invalid");
      objects[kind]!.push(o);
    }
  }
  return { status: "verified", doc: doc as never, objects, raw: { doc: docBytes, files: raw } };
}
