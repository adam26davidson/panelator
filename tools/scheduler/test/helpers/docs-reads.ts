// Test helper: records the reads of documentation files in a test process and fails a test file that reads one
// without being in the root package.json's `test:docs` script (spec 557). Also a vitest setup file of the `tests` project.
import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect } from "vitest";
import { isDocsPath } from "../../../test-affected/src/select.ts";

export const isDocumentationPath = isDocsPath;

const READERS_FS = ["readFileSync", "readFile", "openSync", "open", "createReadStream"] as const;
const READERS_FSP = ["readFile", "open"] as const;
const OPENERS = new Set(["openSync", "open"]);

function canRead(flags: unknown): boolean {
  // `fs.open(path, callback)`: the flags are absent and the callback is the second argument.
  if (flags === undefined || flags === null || typeof flags === "function") return true;
  if (typeof flags === "string") return flags.startsWith("r");
  if (typeof flags === "number") {
    const mode = flags & 3 /* O_ACCMODE */;
    return mode === fs.constants.O_RDONLY || mode === fs.constants.O_RDWR;
  }
  return false;
}

export function recordDocsReads(root: string): { reads: Set<string>; stop: () => void } {
  const base = resolve(root);
  const reads = new Set<string>();
  const saved: Array<[Record<string, unknown>, string, unknown]> = [];
  const note = (p: unknown): void => {
    let abs: string;
    if (typeof p === "string") abs = resolve(p);
    else if (p instanceof URL) {
      if (p.protocol !== "file:") return;
      abs = fileURLToPath(p);
    } else if (Buffer.isBuffer(p)) abs = resolve(p.toString());
    else return;
    const rel = relative(base, abs);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return;
    const norm = sep === "/" ? rel : rel.split(sep).join("/");
    if (isDocsPath(norm)) reads.add(norm);
  };
  const patch = (obj: Record<string, unknown>, name: string): void => {
    const orig = obj[name] as (...a: unknown[]) => unknown;
    saved.push([obj, name, orig]);
    obj[name] = function (this: unknown, p: unknown, ...rest: unknown[]) {
      if (!OPENERS.has(name) || canRead(rest[0])) note(p);
      return orig.call(this, p, ...rest);
    };
  };
  for (const n of READERS_FS) patch(fs as never, n);
  for (const n of READERS_FSP) patch(fsp as never, n);
  syncBuiltinESMExports();
  return {
    reads,
    stop() {
      for (const [o, n, f] of saved.reverse()) o[n] = f;
      saved.length = 0;
      syncBuiltinESMExports();
    },
  };
}

export function docsReadsProblem(file: string, reads: Iterable<string>, docsFiles: readonly string[]): string | null {
  const sorted = [...reads].sort();
  if (sorted.length === 0 || docsFiles.includes(file)) return null;
  return (
    `${file} reads documentation files but is not in the \`test:docs\` script: ${sorted.join(", ")}. ` +
    "A documentation-only pull request runs only `pnpm test:docs`, so add the file to the root package.json's `test:docs` " +
    "script and to the AGENTS.md sentence that names those tests (spec 557)."
  );
}

const PREFIX = "vitest run --project tests ";
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const KEY = Symbol.for("panelator.docsReads");

function setup(): void {
  const g = globalThis as Record<symbol, { reads: Set<string> } | undefined>;
  const rec = (g[KEY] ??= recordDocsReads(ROOT));
  rec.reads.clear();
  afterAll(() => {
    const path = expect.getState().testPath;
    if (!path) return;
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    const script = pkg.scripts["test:docs"] ?? "";
    const files = script.startsWith(PREFIX) ? script.slice(PREFIX.length).split(" ") : [];
    const problem = docsReadsProblem(relative(ROOT, path).split(sep).join("/"), rec.reads, files);
    if (problem) throw new Error(problem);
  });
}

// Under vitest's setupFiles only; a plain import of the helpers (the recorder's own test) installs nothing.
if (isSetupFile()) setup();

function isSetupFile(): boolean {
  const cfg = (globalThis as { __vitest_worker__?: { config?: { setupFiles?: string[] } } }).__vitest_worker__?.config;
  return (cfg?.setupFiles ?? []).some((f) => f.endsWith("helpers/docs-reads.ts"));
}
