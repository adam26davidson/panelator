// Spec 471: lists and stops the processes of this stage's own systemd scope.
// Starts no process and no shell; signals only by pid.
import { readdirSync, readFileSync } from "node:fs";

export type ProcEntry = {
  pid: number;
  ppid: number;
  state: string;
  cgroup: string | null;
  cmdline: string;
};

const SCOPE_SEGMENT = /^panelator-stage-[^/]+\.scope$/;

/** The scope's path from an own cgroup path, or null. With several matching segments the last (narrowest) wins. */
export function scopePath(own: string | null): string | null {
  if (own === null) return null;
  const parts = own.split("/");
  let last = -1;
  parts.forEach((p, i) => {
    if (SCOPE_SEGMENT.test(p)) last = i;
  });
  return last < 0 ? null : parts.slice(0, last + 1).join("/");
}

export function select(
  table: ProcEntry[],
  ownPid: number,
  ownCgroup: string | null,
  text?: string,
): ProcEntry[] {
  const scope = scopePath(ownCgroup);
  if (scope === null) return [];
  const byPid = new Map(table.map((e) => [e.pid, e]));
  const excluded = new Set<number>();
  let pid = ownPid;
  while (pid > 1 && !excluded.has(pid)) {
    excluded.add(pid);
    const e = byPid.get(pid);
    if (!e) break;
    pid = e.ppid;
  }
  return table
    .filter((e) => e.cgroup !== null && (e.cgroup === scope || e.cgroup.startsWith(scope + "/")))
    .filter((e) => !excluded.has(e.pid))
    .filter((e) => e.state !== "Z")
    .filter((e) => text === undefined || e.cmdline.includes(text))
    .sort((a, b) => a.pid - b.pid);
}

export function parseStat(line: string): { ppid: number; state: string } | null {
  const close = line.lastIndexOf(")");
  if (close < 0) return null;
  const rest = line.slice(close + 1).trim().split(/\s+/);
  const ppid = Number(rest[1]);
  if (!rest[0] || !Number.isInteger(ppid)) return null;
  return { state: rest[0], ppid };
}

export function parseCgroup(text: string): string | null {
  for (const line of text.split("\n")) {
    if (line.startsWith("0::")) return line.slice(3);
  }
  return null;
}

export function readProcTable(): ProcEntry[] {
  let names: string[];
  try {
    names = readdirSync("/proc");
  } catch {
    return [];
  }
  const out: ProcEntry[] = [];
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const stat = parseStat(readFileSync(`/proc/${n}/stat`, "utf8"));
      const cg = readFileSync(`/proc/${n}/cgroup`, "utf8");
      const cmd = readFileSync(`/proc/${n}/cmdline`, "latin1");
      if (!stat) continue;
      out.push({
        pid: Number(n),
        ppid: stat.ppid,
        state: stat.state,
        cgroup: parseCgroup(cg),
        cmdline: cmd.replace(/\0/g, " ").trim(),
      });
    } catch {
      // vanished or unreadable while read
    }
  }
  return out;
}

export type Deps = {
  readTable: () => ProcEntry[];
  ownPid: number;
  ownCgroup: () => string | null;
  kill: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  wait: (ms: number) => Promise<void>;
  out: (s: string) => void;
  err: (s: string) => void;
};

export function realDeps(): Deps {
  return {
    readTable: readProcTable,
    ownPid: process.pid,
    ownCgroup: () => {
      try {
        return parseCgroup(readFileSync("/proc/self/cgroup", "utf8"));
      } catch {
        return null;
      }
    },
    kill: (pid, signal) => {
      if (!(pid > 0)) throw new Error("refusing a non-positive pid");
      process.kill(pid, signal);
    },
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
  };
}

const USAGE = "usage: own-processes.ts <list|stop> [<text>]\n";
const line = (e: ProcEntry) => `${e.pid}\t${e.cmdline.slice(0, 200)}\n`;

async function settle(deps: Deps, own: string, text: string | undefined): Promise<ProcEntry[]> {
  let rest = select(deps.readTable(), deps.ownPid, own, text);
  for (let waited = 0; rest.length > 0 && waited < 5000; waited += 100) {
    await deps.wait(100);
    rest = select(deps.readTable(), deps.ownPid, own, text);
  }
  return rest;
}

function send(deps: Deps, procs: ProcEntry[], signal: "SIGTERM" | "SIGKILL"): void {
  for (const p of procs) {
    try {
      deps.kill(p.pid, signal);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") continue;
      deps.err(`${signal} ${p.pid}: ${(e as Error).message}\n`);
    }
  }
}

export async function main(args: string[], deps: Deps = realDeps()): Promise<number> {
  const [cmd, text] = args;
  if ((cmd !== "list" && cmd !== "stop") || args.length > 2 || text === "") {
    deps.err(USAGE);
    return 2;
  }
  const own = deps.ownCgroup();
  if (scopePath(own) === null) {
    deps.err(
      "own-processes works only inside a pipeline stage's scope; outside one, stop a process by its pid or its process group.\n",
    );
    return 2;
  }
  const none = text === undefined
    ? "the scope holds no other process\n"
    : `the scope holds no other process whose command line contains the text\n`;
  const sel = select(deps.readTable(), deps.ownPid, own, text);
  if (sel.length === 0) {
    deps.out(none);
    return 0;
  }
  if (cmd === "list") {
    for (const e of sel) deps.out(line(e));
    return 0;
  }
  for (const e of sel) deps.out(line(e));
  send(deps, sel, "SIGTERM");
  let rest = await settle(deps, own!, text);
  if (rest.length > 0) {
    for (const e of rest) deps.out(line(e));
    send(deps, rest, "SIGKILL");
    rest = await settle(deps, own!, text);
  }
  if (rest.length === 0) return 0;
  deps.err(`still running: ${rest.map((e) => e.pid).join(" ")}\n`);
  return 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
