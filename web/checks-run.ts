import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Runs a command for a web check and, when it reaches its time or size limit, stops every process it started
// (spec 467). Node's own `exec` timeout signals only the shell it started, and Playwright starts its children in
// process groups of their own, so the processes are found by descent and ended with SIGKILL.

interface Options {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxBytes: number;
}

interface Result {
  code: number;
  out: string;
  message: string;
}

interface Proc {
  pid: number;
  ppid: number;
  state: string;
  start: string;
  name: string;
}

interface Listed {
  pid: number;
  start: string;
  cmd: string;
  running: boolean;
}

const WAIT_MS = 15_000;
const TAIL = 4000;
const CMD_CHARS = 200;

function readTable(): Proc[] {
  const table: Proc[] = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let text: string;
    try {
      text = readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch {
      continue; // the process ended between the directory read and the file read
    }
    const close = text.lastIndexOf(")");
    const fields = text.slice(close + 2).split(" ");
    table.push({
      pid: Number(entry),
      ppid: Number(fields[1]),
      state: fields[0] ?? "?",
      start: fields[19] ?? "",
      name: text.slice(text.indexOf("(") + 1, close),
    });
  }
  return table;
}

function commandLine(p: Proc): string {
  try {
    const cmd = readFileSync(`/proc/${p.pid}/cmdline`, "utf8").split("\0").join(" ").trim();
    if (cmd) return cmd;
  } catch {
    // gone: use the name
  }
  return `[${p.name}]`;
}

function descent(table: Proc[], root: number): Proc[] {
  const found = new Map<number, Proc>();
  const rootProc = table.find((p) => p.pid === root);
  if (rootProc) found.set(root, rootProc);
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of table) {
      if (!found.has(p.pid) && found.has(p.ppid)) {
        found.set(p.pid, p);
        changed = true;
      }
    }
  }
  return [...found.values()];
}

function signal(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(pid, sig);
  } catch {
    // ESRCH: the process has just ended; it stays on the list
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function size(bytes: number): string {
  if (bytes % 2 ** 20 === 0) return `${bytes / 2 ** 20} MiB`;
  if (bytes % 1024 === 0) return `${bytes / 1024} KiB`;
  return `${bytes} bytes`;
}

function section(name: string, s: string): string {
  if (s.length === 0) return `--- ${name}, empty ---`;
  if (s.length <= TAIL) return `--- ${name}, ${s.length} characters ---\n${s}`;
  return `--- ${name}, last ${TAIL} of ${s.length} characters ---\n${s.slice(-TAIL)}`;
}

async function stopTree(rootPid: number, exited: () => boolean): Promise<{ list: Listed[]; note: string }> {
  if (exited()) return { list: [], note: "" };
  const listed = new Map<number, Listed>();
  const suspended = new Set<number>();
  const merge = (table: Proc[]): boolean => {
    let added = false;
    for (const p of descent(table, rootPid)) {
      if (!listed.has(p.pid)) {
        listed.set(p.pid, { pid: p.pid, start: p.start, cmd: commandLine(p), running: true });
        added = true;
      }
    }
    return added;
  };
  try {
    merge(readTable());
    if (!listed.has(rootPid)) listed.set(rootPid, { pid: rootPid, start: "", cmd: "", running: true });
    for (let pass = 0; pass < 100; pass++) {
      const fresh = [...listed.keys()].filter((pid) => !suspended.has(pid));
      if (fresh.length === 0) break;
      for (const pid of fresh) {
        signal(pid, "SIGSTOP");
        suspended.add(pid);
      }
      merge(readTable());
    }
  } catch {
    signal(rootPid, "SIGKILL");
    const l = listed.get(rootPid) ?? { pid: rootPid, start: "", cmd: "", running: false };
    l.running = false;
    return { list: [l], note: "the other processes could not be listed" };
  }
  for (const pid of listed.keys()) signal(pid, "SIGKILL");
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    let table: Proc[] = [];
    try {
      table = readTable();
    } catch {
      break;
    }
    const byPid = new Map(table.map((p) => [p.pid, p]));
    for (const l of listed.values()) {
      const p = byPid.get(l.pid);
      l.running = !!p && p.state !== "Z" && p.state !== "X" && (l.start === "" || p.start === l.start);
    }
    if (![...listed.values()].some((l) => l.running) || Date.now() >= deadline) break;
    await sleep(50);
  }
  return { list: [...listed.values()], note: "" };
}

export function runCommand(command: string, args: string[], options: Options): Promise<Result> {
  const started = Date.now();
  const shown = [command, ...args].join(" ");
  const secs = () => Math.round((Date.now() - started) / 1000);
  return new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(command, args, { cwd: options.cwd, env: options.env });
    } catch (e) {
      // spawn throws at once for some failures (ENOEXEC, an environment value with a NUL byte).
      const why = e instanceof Error ? e.message : String(e);
      resolve({
        code: 1,
        out: "\n",
        message: [`${shown}: could not be started: ${why}`, section("stdout", ""), section("stderr", "")].join("\n"),
      });
      return;
    }
    const chunks: Record<"stdout" | "stderr", Buffer[]> = { stdout: [], stderr: [] };
    const bytes = { stdout: 0, stderr: 0 };
    let settled = false;
    let exited = false;
    let stopping = false;
    let timer: NodeJS.Timeout | undefined;

    const text = (s: "stdout" | "stderr") => Buffer.concat(chunks[s]).toString("utf8");
    const settle = (code: number, first: string, extra: string[] = []) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = text("stdout");
      const err = text("stderr");
      resolve({
        code,
        out: `${out}\n${err}`,
        message: [`${shown}: ${first}`, ...extra, section("stdout", out), section("stderr", err)].join("\n"),
      });
    };

    const stop = (how: (k: number) => string) => {
      if (stopping || settled) return;
      stopping = true;
      clearTimeout(timer);
      const pid = child.pid;
      void (async () => {
        const { list, note } = pid === undefined ? { list: [], note: "" } : await stopTree(pid, () => exited);
        child.stdout.destroy();
        child.stderr.destroy();
        const lines = list.map((l) =>
          `${l.pid} ${l.cmd.slice(0, CMD_CHARS)}${l.running ? " (still running)" : ""}`.trimEnd(),
        );
        if (note) lines.push(note);
        settle(1, how(list.length), lines);
      })();
    };

    for (const s of ["stdout", "stderr"] as const) {
      child[s].on("data", (b: Buffer) => {
        chunks[s].push(b);
        bytes[s] += b.length;
        if (bytes[s] > options.maxBytes) {
          stop((k) => `wrote more than ${size(options.maxBytes)} to ${s} after ${secs()} s, stopped ${k} processes`);
        }
      });
    }
    child.once("exit", () => {
      exited = true;
    });
    child.once("error", (e) => {
      if (child.pid === undefined) settle(1, `could not be started: ${e.message}`);
    });
    child.once("close", (code, sig) => {
      if (stopping) return;
      if (sig) settle(1, `ended by ${sig} after ${secs()} s`);
      else settle(code ?? 1, `exit status ${code ?? 1} after ${secs()} s`);
    });
    timer = setTimeout(() => {
      stop((k) => `reached its limit of ${options.timeoutMs / 1000} s, stopped ${k} processes`);
    }, options.timeoutMs);
  });
}

export function run(script: string, pkg = "@panelator/web"): Promise<Result> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("VITEST") && k !== "NODE_ENV"),
  );
  // Through `sh`, as `exec` did: a `pnpm` installed as a script without a shebang cannot be spawned directly (ENOEXEC).
  return runCommand("sh", ["-c", 'pnpm -F "$0" "$1"', pkg, script], {
    cwd: join(import.meta.dirname, ".."),
    env,
    timeoutMs: 580_000,
    maxBytes: 32 * 2 ** 20,
  });
}
