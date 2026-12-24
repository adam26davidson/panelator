// The inventory command (spec 431 AC-7, AC-11, AC-14). It scans only the roots its arguments name, reads directory
// listings and file metadata, and prints a report that holds no name, path or content. A real root is scanned only
// when the maintainer separately authorizes it; no stage or service calls this file.
import { homedir, tmpdir } from "node:os";
import { catalogPath, loadCatalog, readCatalogFile, type Catalog } from "./catalog.ts";
import { buildReport } from "./report.ts";
import { realFs, scanRoot, type FsPair, type Limits } from "./scan.ts";

export interface Io {
  stdout: { write(s: string): unknown };
  stderr: { write(s: string): unknown };
  now(): Date;
  home: string;
  env: Record<string, string | undefined>;
  fs: FsPair;
}

class Refusal extends Error {
  code: string;
  lines: string[];
  constructor(code: string, lines: string[] = []) { super(code); this.code = code; this.lines = lines; }
}

interface Args { roots: Array<{ kind: string; path: string }>; catalog: string | null; maxDepth: number; maxEntries: number; label: string }

function parseArgs(argv: string[]): Args {
  const a: Args = { roots: [], catalog: null, maxDepth: 12, maxEntries: 200000, label: "unlabelled" };
  const seen = new Set<string>();
  const num = (v: string | undefined, lo: number, hi: number): number => {
    if (v === undefined || !/^\d{1,9}$/.test(v)) throw new Refusal("usage");
    const n = Number(v);
    if (n < lo || n > hi) throw new Refusal("usage");
    return n;
  };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const val = argv[i + 1];
    if (val === undefined) throw new Refusal("usage");
    if (flag !== "--root") { if (seen.has(flag!)) throw new Refusal("usage"); seen.add(flag!); }
    if (flag === "--root") {
      const eq = val.indexOf("=");
      if (eq < 1) throw new Refusal("usage");
      a.roots.push({ kind: val.slice(0, eq), path: val.slice(eq + 1) });
    } else if (flag === "--catalog") a.catalog = val;
    else if (flag === "--max-depth") a.maxDepth = num(val, 1, 32);
    else if (flag === "--max-entries") a.maxEntries = num(val, 1, 2000000);
    else if (flag === "--host-label") { if (!/^[a-z0-9-]{1,32}$/.test(val)) throw new Refusal("usage"); a.label = val; }
    else throw new Refusal("usage");
  }
  if (a.roots.length === 0) throw new Refusal("usage");
  return a;
}

function checkRoots(roots: Args["roots"], io: Io): void {
  const homes = [io.home, io.env.HOME].filter((h): h is string => typeof h === "string" && h.length > 0);
  const tmp = tmpdir();
  const underVitest = !!(process.env.VITEST || io.env.VITEST);
  for (const r of roots) {
    const p = r.path;
    if (!p.startsWith("/") || p === "/" || p.endsWith("/") || p.includes("//") || p.split("/").some((s) => s === "." || s === "..")) throw new Refusal("root-refused");
    for (const h of homes) if (p === h || h.startsWith(`${p}/`)) throw new Refusal("root-refused");
    if (underVitest && !p.startsWith(`${tmp}/`)) throw new Refusal("root-refused");
  }
  for (let i = 0; i < roots.length; i++) for (let j = 0; j < roots.length; j++) {
    if (i !== j && (roots[i]!.path === roots[j]!.path || roots[i]!.path.startsWith(`${roots[j]!.path}/`))) throw new Refusal("root-refused");
  }
}

/** Runs the command and returns its exit status: 0 healthy, 1 with gaps, 2 with no report. */
export function main(argv: string[], io: Io): number {
  try {
    const args = parseArgs(argv);
    let catalog: Catalog;
    try {
      const loaded = loadCatalog(readCatalogFile(args.catalog ?? catalogPath()));
      if (!loaded.ok) throw new Refusal("catalog-invalid", loaded.problems);
      catalog = loaded.catalog;
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal("catalog-invalid");
    }
    for (const r of args.roots) if (!Object.hasOwn(catalog.root_kinds, r.kind)) throw new Refusal("usage");
    checkRoots(args.roots, io);
    const limits: Limits = { max_depth: args.maxDepth, max_entries: args.maxEntries };
    const roots = args.roots.map((r) => ({ kind: r.kind, scan: scanRoot(catalog, r.kind, r.path, limits, io.fs) }));
    const { document, healthy } = buildReport({ catalog, roots, limits, hostLabel: args.label, now: io.now() });
    io.stdout.write(`${JSON.stringify(document)}\n`);
    return healthy ? 0 : 1;
  } catch (e) {
    if (e instanceof Refusal) io.stderr.write([`inventory: ${e.code}`, ...e.lines].join("\n") + "\n");
    else io.stderr.write("inventory: internal\n");
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), {
    stdout: process.stdout, stderr: process.stderr, now: () => new Date(), home: homedir(), env: process.env, fs: realFs,
  });
}
