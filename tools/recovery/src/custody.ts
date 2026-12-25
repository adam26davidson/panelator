// The custody command (spec 447 AC-4, AC-5). It reads the register and the catalog it is given through one `readFile`
// function and reads, writes, lists and spawns nothing else. It prints a redacted summary or the operator checklist.
// It records no arrangement and approves none; no stage or service calls this file.
import { readFileSync } from "node:fs";
import { catalogPath, loadCatalog, type Catalog } from "./catalog.ts";
import { conformCustody, custodyPath, loadCustody, renderChecklist, type Custody } from "./custody-register.ts";

export interface Io {
  stdout: { write(s: string): unknown };
  stderr: { write(s: string): unknown };
  readFile(path: string): string;
}

interface Args { custody: string | null; catalog: string | null; emit: "summary" | "checklist" }

function parseArgs(argv: string[]): Args | null {
  const a: Args = { custody: null, catalog: null, emit: "summary" };
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!;
    const val = argv[i + 1];
    if (val === undefined || !["--custody", "--catalog", "--emit"].includes(flag) || seen.has(flag)) return null;
    seen.add(flag);
    if (flag === "--custody") a.custody = val;
    else if (flag === "--catalog") a.catalog = val;
    else if (val === "summary" || val === "checklist") a.emit = val;
    else return null;
  }
  return a;
}

function tryRead(io: Io, path: string): string | null {
  try { return io.readFile(path); } catch { return null; }
}

/** Runs the command and returns its exit status: 0 conformant, 1 invalid or nonconformant, 2 usage. */
export function main(argv: string[], io: Io): number {
  const args = parseArgs(argv);
  if (args === null) { io.stderr.write("custody: usage\n"); return 2; }
  const registerText = tryRead(io, args.custody ?? custodyPath());
  const catalogText = tryRead(io, args.catalog ?? catalogPath());

  let register: Custody | null = null;
  let registerKeys: string[] = [];
  if (registerText !== null) {
    const r = loadCustody(registerText);
    if (r.ok) register = r.register; else registerKeys = [...new Set(r.problems.map((p) => p.key))].sort();
  }
  if (register === null) {
    io.stderr.write(["custody: register-invalid", ...registerKeys.map((k) => `problem: ${k}`)].join("\n") + "\n");
    return 1;
  }
  let catalog: Catalog | null = null;
  if (catalogText !== null) {
    const c = loadCatalog(catalogText);
    if (c.ok) catalog = c.catalog;
  }
  if (catalog === null) { io.stderr.write("custody: catalog-invalid\n"); return 1; }

  const problems = conformCustody(register, catalog);
  const conformant = problems.length === 0;
  if (args.emit === "checklist") {
    if (!conformant) { io.stderr.write("custody: nonconformant\n"); return 1; }
    io.stdout.write(renderChecklist(register));
    return 0;
  }
  const recover = register.classes.filter((c) => c.method === "recover").length;
  io.stdout.write(`${JSON.stringify({
    version: register.version, conformant, classes: register.classes.length, recover, reissue: register.classes.length - recover,
    problems: [...new Set(problems.map((p) => p.code))].sort(),
  })}\n`);
  return conformant ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), {
    stdout: process.stdout, stderr: process.stderr, readFile: (p) => readFileSync(p, "utf8"),
  });
}
