// The headroom command (spec 441 AC-2, AC-3, AC-11, AC-13). Given the directories a capture would read from, the
// directory it would stage into and an inventory report, it reads each named path's volume and the report files it is
// given, and answers `proceed` or `defer`. It deletes, writes and creates nothing. A real path is examined only when
// the maintainer separately authorizes it; no stage or service calls this file.
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { statfsFreeSpace, type FreeSpace } from "../../scheduler/src/runner/disk-floors.ts";
import { assess, groupVolumes, parseInventory, type PathInput, type PathStatus, type Reading, type Role } from "./headroom-assess.ts";
import { realFs, type StatLike } from "./scan.ts";

export interface Io {
  stdout: { write(s: string): unknown };
  stderr: { write(s: string): unknown };
  now(): Date;
  home: string;
  env: Record<string, string | undefined>;
  lstat(path: string): StatLike;
  freeSpace(path: string): Promise<FreeSpace>;
  readFile(path: string): string;
}

class Refusal extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; }
}

interface Args {
  sources: string[]; staging: string; inventory: string; previousInventory: string | null; previous: string | null;
  windowS: number; maxBytes: number | null; maxInodes: number | null; label: string;
}

function parseArgs(argv: string[]): Args {
  const sources: string[] = [];
  const seen = new Set<string>();
  const v: Record<string, string> = {};
  if (argv.length % 2 !== 0) throw new Refusal("usage");
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!;
    const val = argv[i + 1];
    if (val === undefined) throw new Refusal("usage");
    if (flag === "--source") { sources.push(val); continue; }
    if (!["--staging", "--inventory", "--previous-inventory", "--previous", "--window-s", "--max-scratch-bytes", "--max-scratch-inodes", "--host-label"].includes(flag) || seen.has(flag)) throw new Refusal("usage");
    seen.add(flag);
    v[flag] = val;
  }
  const big = (s: string | undefined): number | null => {
    if (s === undefined) return null;
    if (!/^\d{1,16}$/.test(s)) throw new Refusal("usage");
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < 1) throw new Refusal("usage");
    return n;
  };
  let windowS = 900;
  if (v["--window-s"] !== undefined) {
    if (!/^\d{1,6}$/.test(v["--window-s"])) throw new Refusal("usage");
    windowS = Number(v["--window-s"]);
    if (windowS < 60 || windowS > 86400) throw new Refusal("usage");
  }
  let label = "unlabelled";
  if (v["--host-label"] !== undefined) {
    if (!/^[a-z0-9-]{1,32}$/.test(v["--host-label"])) throw new Refusal("usage");
    label = v["--host-label"];
  }
  if (sources.length === 0 || sources.length > 64 || v["--staging"] === undefined || v["--inventory"] === undefined) throw new Refusal("usage");
  return {
    sources, staging: v["--staging"], inventory: v["--inventory"], previousInventory: v["--previous-inventory"] ?? null, previous: v["--previous"] ?? null,
    windowS, maxBytes: big(v["--max-scratch-bytes"]), maxInodes: big(v["--max-scratch-inodes"]), label,
  };
}

function checkPaths(named: string[], files: string[], io: Io): void {
  const homes = [io.home, io.env.HOME].filter((h): h is string => typeof h === "string" && h.length > 0);
  const tmp = tmpdir();
  const underVitest = !!(process.env.VITEST || io.env.VITEST);
  for (const p of named) {
    if (!p.startsWith("/") || p === "/" || p.endsWith("/") || p.includes("//") || p.split("/").some((s) => s === "." || s === "..")) throw new Refusal("path-refused");
    for (const h of homes) if (p === h || h.startsWith(`${p}/`)) throw new Refusal("path-refused");
  }
  for (let i = 0; i < named.length; i++) for (let j = 0; j < named.length; j++) {
    if (i !== j && (named[i] === named[j] || named[i]!.startsWith(`${named[j]}/`))) throw new Refusal("path-refused");
  }
  if (underVitest) for (const p of [...named, ...files]) if (!p.startsWith(`${tmp}/`)) throw new Refusal("path-refused");
}

function examine(path: string, role: Role, io: Io): PathInput {
  try {
    const st = io.lstat(path);
    if (st.isSymbolicLink()) return { role, status: "link", dev: null };
    if (!st.isDirectory()) return { role, status: "not-a-directory", dev: null };
    return { role, status: "ok", dev: st.dev };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    const status: PathStatus = code === "ENOENT" ? "missing" : code === "EACCES" || code === "EPERM" ? "denied" : "unreadable";
    return { role, status, dev: null };
  }
}

function readJson(path: string | null, io: Io): unknown {
  if (path === null) return null;
  try { return JSON.parse(io.readFile(path)); } catch { return null; }
}

/** Runs the command and returns its exit status: 0 proceed, 1 defer, 2 no report. */
export async function main(argv: string[], io: Io): Promise<number> {
  try {
    const a = parseArgs(argv);
    const named = [...a.sources, a.staging];
    checkPaths(named, [a.inventory, ...(a.previousInventory ? [a.previousInventory] : []), ...(a.previous ? [a.previous] : [])], io);
    let inventory: unknown;
    try { inventory = JSON.parse(io.readFile(a.inventory)); } catch { throw new Refusal("inventory-invalid"); }
    if (parseInventory(inventory) === null) throw new Refusal("inventory-invalid");

    const paths = named.map((p, i) => examine(p, i < a.sources.length ? "source" : "staging", io));
    const { volumes } = groupVolumes(paths);
    const readings: Reading[] = [];
    for (const g of volumes) {
      try { readings.push(await io.freeSpace(named[g.first]!)); } catch { readings.push(null); }
    }
    const previousInventory = readJson(a.previousInventory, io);
    const previous = readJson(a.previous, io);
    const { document, decision } = assess({
      paths, readings, inventory, previousInventory, previous, windowS: a.windowS, maxScratchBytes: a.maxBytes, maxScratchInodes: a.maxInodes,
      hostLabel: a.label, now: io.now(),
    });
    io.stdout.write(`${JSON.stringify(document)}\n`);
    return decision === "proceed" ? 0 : 1;
  } catch (e) {
    io.stderr.write(e instanceof Refusal ? `headroom: ${e.code}\n` : "headroom: internal\n");
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), {
    stdout: process.stdout, stderr: process.stderr, now: () => new Date(), home: homedir(), env: process.env,
    lstat: realFs.lstat, freeSpace: statfsFreeSpace, readFile: (p) => readFileSync(p, "utf8"),
  });
}
