// Spec 461: reads the kernel log and the toolchain's libraries after the compiler died on a signal.
// Read-only. Starts only journalctl, rustc and dd, with argument arrays and no shell.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Fault = {
  time: string;
  thread: string;
  tid: number;
  kind: string;
  object: string | null;
  offset: string | null;
  cpu: number | null;
};

const FAULT_TAIL = String.raw`(?: in (\S+?)\[([^\]]*)\])?`;
const SEGFAULT = new RegExp(
  String.raw`^(\S+) \S+ kernel: (.+?)\[(\d+)\]: (segfault) at \S+ ip \S+ sp \S+ error \d+` +
    FAULT_TAIL + String.raw`(?: likely on CPU (\d+))?`,
);
const GPF = new RegExp(
  String.raw`^(\S+) \S+ kernel: traps: (.+?)\[(\d+)\] (general protection fault) ip:\S+ sp:\S+ error:\d+` + FAULT_TAIL,
);

function offsetOf(bracket: string | undefined): string | null {
  if (bracket === undefined) return null;
  const comma = bracket.indexOf(",");
  if (comma < 0) return null;
  const head = bracket.slice(0, comma);
  return /^[0-9a-f]+$/i.test(head) ? head : null;
}

export function parseFault(line: string): Fault | null {
  const seg = SEGFAULT.exec(line);
  if (seg) {
    return {
      time: seg[1]!, thread: seg[2]!, tid: Number(seg[3]), kind: seg[4]!,
      object: seg[5] ?? null, offset: seg[5] ? offsetOf(seg[6]) : null,
      cpu: seg[7] === undefined ? null : Number(seg[7]),
    };
  }
  const gp = GPF.exec(line);
  if (gp) {
    return {
      time: gp[1]!, thread: gp[2]!, tid: Number(gp[3]), kind: gp[4]!,
      object: gp[5] ?? null, offset: gp[5] ? offsetOf(gp[6]) : null, cpu: null,
    };
  }
  return null;
}

export function isCompilerFault(f: Fault): boolean {
  if (f.object && (f.object.startsWith("libLLVM") || f.object.startsWith("librustc_driver"))) return true;
  return f.thread === "rustc" || f.thread.startsWith("opt cgu") || f.thread.startsWith("lto cgu");
}

export type Summary = {
  total: number;
  first: string | null;
  last: string | null;
  places: { place: string; count: number }[];
  days: { day: string; count: number }[];
  cpus: number;
  pattern: "none" | "repeated" | "scattered";
};

export function placeOf(f: Fault): string {
  if (!f.object) return "unknown";
  return f.offset ? `${f.object}+${f.offset}` : f.object;
}

export function summarizeFaults(faults: Fault[]): Summary {
  const places = new Map<string, number>();
  const days = new Map<string, number>();
  const cpus = new Set<number>();
  for (const f of faults) {
    const p = placeOf(f);
    places.set(p, (places.get(p) ?? 0) + 1);
    const d = f.time.slice(0, 10);
    days.set(d, (days.get(d) ?? 0) + 1);
    if (f.cpu !== null) cpus.add(f.cpu);
  }
  const placeList = [...places].map(([place, count]) => ({ place, count }))
    .sort((a, b) => b.count - a.count || (a.place < b.place ? -1 : a.place > b.place ? 1 : 0));
  const dayList = [...days].map(([day, count]) => ({ day, count })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const total = faults.length;
  const top = placeList[0]?.count ?? 0;
  const pattern = total === 0 ? "none" : total >= 4 && top * 2 >= total ? "repeated" : "scattered";
  return {
    total, first: faults[0]?.time ?? null, last: faults[total - 1]?.time ?? null,
    places: placeList, days: dayList, cpus: cpus.size, pattern,
  };
}

export type Comparison = { file: string; result: string };

export async function compareCopies(
  files: string[],
  hashCached: (file: string) => Promise<string>,
  hashDirect: (file: string) => Promise<string>,
): Promise<Comparison[]> {
  const out: Comparison[] = [];
  for (const file of files) {
    try {
      const a = await hashCached(file);
      const b = await hashDirect(file);
      out.push({ file, result: a === b ? "same" : "differs" });
    } catch (e) {
      out.push({ file, result: `not compared: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  return out;
}

export function hashFileCached(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    const s = createReadStream(file);
    s.on("data", (c) => h.update(c));
    s.on("error", reject);
    s.on("end", () => resolve(h.digest("hex")));
  });
}

export function hashFileDirect(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    let stderr = "";
    const child = spawn("dd", [`if=${file}`, "iflag=direct", "bs=4M", "status=none"], { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (c) => h.update(c));
    child.stderr.on("data", (c) => { stderr += String(c).slice(0, 200); });
    child.on("error", (e) => reject(new Error(`dd: ${e.message}`)));
    child.on("close", (code) => {
      if (code === 0) resolve(h.digest("hex"));
      else reject(new Error(`dd exited ${code}${stderr ? `: ${stderr.trim()}` : ""}`));
    });
  });
}

export function listLibraries(sysroot: string): string[] {
  const dir = join(sysroot, "lib");
  return readdirSync(dir)
    .filter((n) => n.includes(".so"))
    .sort()
    .map((n) => join(dir, n))
    .filter((p) => {
      const st = statSync(p);
      return st.isFile() && st.size > 1024 * 1024;
    });
}

export function profileTables(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    const m = /^\s*\[\s*(profile[^\]]*?)\s*\]\s*(?:#.*)?$/.exec(raw);
    if (m && !/^\s*\[\[/.test(raw)) out.push(m[1]!);
  }
  return out;
}

export function cargoConfigPaths(env: Record<string, string | undefined>, home: string): string[] {
  const dir = env.CARGO_HOME ? env.CARGO_HOME : join(home, ".cargo");
  return [join(dir, "config.toml"), join(dir, "config")];
}

export type Run = { ok: true; stdout: string } | { ok: false; reason: string };
export type Runner = (cmd: string, args: string[]) => Promise<Run>;

export const runProgram: Runner = (cmd, args) =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let stderr = "";
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c) => { if (stderr.length < 200) stderr += String(c); });
    child.on("error", (e) => resolve({ ok: false, reason: e.message }));
    child.on("close", (code, signal) => {
      if (code === 0) resolve({ ok: true, stdout: Buffer.concat(chunks).toString("utf8") });
      else resolve({ ok: false, reason: `${cmd} ${signal ? `ended on ${signal}` : `exited ${code}`}${stderr.trim() ? `: ${stderr.trim()}` : ""}` });
    });
  });

export type ReportInput = {
  since: string | null;
  kernel: { summary: Summary } | { notRead: string };
  toolchain: { version: string; sysroot: string } | { notFound: string };
  libraries: Comparison[];
  cargo: { file: string; tables: string[] }[];
};

export function buildReport(r: ReportInput): string {
  const lines: string[] = [];
  if ("notRead" in r.kernel) {
    lines.push(`kernel log: not read (${r.kernel.notRead})`);
  } else {
    const s = r.kernel.summary;
    const scope = r.since ? `since ${r.since}` : "this boot";
    if (s.total === 0) {
      lines.push(`rustc faults in the kernel log (${scope}): 0`);
      lines.push("pattern: none");
      lines.push(`cpus: ${s.cpus}`);
    } else {
      lines.push(`rustc faults in the kernel log (${scope}): ${s.total}, first ${s.first}, last ${s.last}`);
      lines.push(`pattern: ${s.pattern}`);
      for (const p of s.places.slice(0, 10)) lines.push(`${String(p.count).padStart(5)} ${p.place}`);
      lines.push(`days: ${s.days.map((d) => `${d.day} ${d.count}`).join(", ")}`);
      lines.push(`cpus: ${s.cpus}`);
    }
  }
  if ("notFound" in r.toolchain) {
    lines.push(`toolchain: not found (${r.toolchain.notFound})`);
  } else {
    lines.push(`toolchain: ${r.toolchain.version}, ${r.toolchain.sysroot}`);
    for (const c of r.libraries) lines.push(`library ${c.file}: ${c.result}`);
  }
  const withProfile = r.cargo.filter((c) => c.tables.length > 0);
  if (withProfile.length === 0) lines.push("cargo home: no profile set");
  else for (const c of withProfile) lines.push(`cargo home: ${c.file} sets ${c.tables.join(", ")}`);
  return lines.join("\n") + "\n";
}

export type Deps = {
  run: Runner;
  env: Record<string, string | undefined>;
  home: string;
  hashCached: (file: string) => Promise<string>;
  hashDirect: (file: string) => Promise<string>;
  listLibraries: (sysroot: string) => string[];
  readConfig: (file: string) => string | null;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
};

export const realDeps: Deps = {
  run: runProgram,
  env: process.env,
  home: homedir(),
  hashCached: hashFileCached,
  hashDirect: hashFileDirect,
  listLibraries,
  readConfig: (file) => {
    try { return readFileSync(file, "utf8"); } catch { return null; }
  },
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

export async function main(args: string[], deps: Deps = realDeps): Promise<number> {
  let since: string | null = null;
  if (args.length === 2 && args[0] === "--since" && args[1]) since = args[1];
  else if (args.length !== 0) {
    deps.stderr("usage: rustc-faults.ts [--since <time>]\n");
    return 2;
  }
  const journal = await deps.run("journalctl", ["-k", ...(since ? ["--since", since] : ["-b"]), "--no-pager", "-o", "short-iso"]);
  let kernel: ReportInput["kernel"];
  if (!journal.ok) kernel = { notRead: journal.reason };
  else {
    const faults = journal.stdout.split("\n").map(parseFault).filter((f): f is Fault => f !== null).filter(isCompilerFault);
    kernel = { summary: summarizeFaults(faults) };
  }
  let toolchain: ReportInput["toolchain"];
  let libraries: Comparison[] = [];
  const ver = await deps.run("rustc", ["-V"]);
  const root = ver.ok ? await deps.run("rustc", ["--print", "sysroot"]) : ver;
  if (!ver.ok || !root.ok) toolchain = { notFound: !ver.ok ? ver.reason : (root as { reason: string }).reason };
  else {
    const sysroot = root.stdout.trim();
    toolchain = { version: ver.stdout.trim(), sysroot };
    try {
      libraries = await compareCopies(deps.listLibraries(sysroot), deps.hashCached, deps.hashDirect);
    } catch (e) {
      libraries = [{ file: "lib", result: `not compared: ${e instanceof Error ? e.message : String(e)}` }];
    }
    libraries = libraries.map((c) => ({ ...c, file: c.file.split("/").pop()! }));
  }
  const cargo = cargoConfigPaths(deps.env, deps.home).flatMap((file) => {
    const text = deps.readConfig(file);
    return text === null ? [] : [{ file, tables: profileTables(text) }];
  });
  deps.stdout(buildReport({ since, kernel, toolchain, libraries, cargo }));
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
