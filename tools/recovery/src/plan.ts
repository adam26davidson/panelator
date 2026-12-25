// The plan command (spec 442 AC-5 to AC-10). It reads the three files it is given (the inventory report, the policy and
// the catalog) through one `readFile` function and touches nothing else: no root's path is opened, listed or written.
// It prints a private capture plan or a redacted summary. A plan authorizes no copy; running the command on a report of
// a real root is the maintainer's separately authorized act, and no stage or service calls this file.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { catalogPath, loadCatalog, type Catalog } from "./catalog.ts";
import { buildPlan, parseReport, summarize } from "./plan-build.ts";
import { loadPolicy, policyPath, type Policy } from "./policy.ts";
import { rootsRefused } from "./roots.ts";

export interface Io {
  stdout: { write(s: string): unknown };
  stderr: { write(s: string): unknown };
  now(): Date;
  home: string;
  env: Record<string, string | undefined>;
  readFile(path: string): string;
}

class Refusal extends Error {
  code: string;
  lines: string[];
  constructor(code: string, lines: string[] = []) { super(code); this.code = code; this.lines = lines; }
}

interface Args { inventory: string; roots: Array<{ kind: string; path: string }>; policy: string | null; catalog: string | null; emit: "summary" | "plan" }

function parseArgs(argv: string[]): Args {
  const seen = new Set<string>();
  const a: Args = { inventory: "", roots: [], policy: null, catalog: null, emit: "summary" };
  let inventory: string | null = null;
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!;
    const val = argv[i + 1];
    if (val === undefined) throw new Refusal("usage");
    if (!["--inventory", "--root", "--policy", "--catalog", "--emit"].includes(flag)) throw new Refusal("usage");
    if (flag !== "--root") { if (seen.has(flag)) throw new Refusal("usage"); seen.add(flag); }
    if (flag === "--root") {
      const eq = val.indexOf("=");
      if (eq < 1) throw new Refusal("usage");
      a.roots.push({ kind: val.slice(0, eq), path: val.slice(eq + 1) });
    } else if (flag === "--inventory") inventory = val;
    else if (flag === "--policy") a.policy = val;
    else if (flag === "--catalog") a.catalog = val;
    else if (val === "summary" || val === "plan") a.emit = val;
    else throw new Refusal("usage");
  }
  if (inventory === null || a.roots.length === 0) throw new Refusal("usage");
  a.inventory = inventory;
  return a;
}

const CATALOG_KEYS = [
  "id", "owner", "source_of_truth", "privacy", "depends_on", "growth", "unique_work", "measure", "producers", "match", "treatment",
  "snapshot", "frequency", "retention", "priority", "validation", "restore", "exclusion", "reason",
];
/** The name of the catalog key a loader problem concerns, from a fixed list: never a dataset id, a kind or a sentence. */
function catalogKey(problem: string): string {
  const d = /^dataset [^:]*: key ([^:]+): /.exec(problem);
  if (d) return d[1] === "-" ? "datasets" : CATALOG_KEYS.includes(d[1]!) ? d[1]! : "file";
  const c = /^catalog: key (\S+)/.exec(problem);
  if (c) return ["version", "root_kinds", "datasets"].includes(c[1]!) ? c[1]! : "file";
  if (problem.startsWith("root_kinds")) return "root_kinds";
  return "file";
}

/** Runs the command and returns its exit status: 0 ready, 1 not ready, 2 no document. */
export function main(argv: string[], io: Io): number {
  try {
    const args = parseArgs(argv);
    let catalog: Catalog;
    try {
      const loaded = loadCatalog(io.readFile(args.catalog ?? catalogPath()));
      if (!loaded.ok) throw new Refusal("catalog-invalid", loaded.problems.map((p) => `problem: ${catalogKey(p)}`));
      catalog = loaded.catalog;
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal("catalog-invalid");
    }
    let policy: Policy;
    try {
      const loaded = loadPolicy(io.readFile(args.policy ?? policyPath()));
      if (!loaded.ok) throw new Refusal("policy-invalid", loaded.problems.map((p) => `problem: ${p.key}`));
      policy = loaded.policy;
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal("policy-invalid");
    }
    for (const r of args.roots) if (!Object.hasOwn(catalog.root_kinds, r.kind)) throw new Refusal("usage");
    if (rootsRefused(args.roots.map((r) => r.path), [io.home, io.env.HOME])) throw new Refusal("root-refused");
    let report;
    try { report = parseReport(JSON.parse(io.readFile(args.inventory)), catalog.version); } catch { report = null; }
    if (report === null) throw new Refusal("inventory-invalid");
    if (report.roots.length !== args.roots.length || report.roots.some((r, i) => r.kind !== args.roots[i]!.kind)) throw new Refusal("roots-mismatch");
    const inp = { catalog, policy, report, roots: args.roots, now: io.now() };
    const document = args.emit === "plan" ? buildPlan(inp) : summarize(inp);
    io.stdout.write(`${JSON.stringify(document)}\n`);
    return document.ready === true ? 0 : 1;
  } catch (e) {
    if (e instanceof Refusal) io.stderr.write([`plan: ${e.code}`, ...e.lines].join("\n") + "\n");
    else io.stderr.write("plan: internal\n");
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), {
    stdout: process.stdout, stderr: process.stderr, now: () => new Date(), home: homedir(), env: process.env, readFile: (p) => readFileSync(p, "utf8"),
  });
}
