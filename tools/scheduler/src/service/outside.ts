import { execFile } from "node:child_process";
import { access, lstat, readdir, readFile, readlink, realpath, stat } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, sep } from "node:path";

/** Spec 519 AC-3: the whole reading of the list stops this long after it began. */
export const OUTSIDE_MS = 20_000;
/** Each `docker` command is ended after this long, or sooner when `OUTSIDE_MS` would pass. */
export const DOCKER_MS = 10_000;
/** The entries the walks of the list count together. */
export const OUTSIDE_WALK_MAX = 200_000;

const WALK_BATCH = 64;

export type ConsumerName = "deleted-open" | "docker" | "temp" | "hil-runner" | "cache" | "repository";
export const CONSUMERS: ConsumerName[] = ["deleted-open", "docker", "temp", "hil-runner", "cache", "repository"];

export interface ConsumerReading {
  name: ConsumerName;
  path?: string;
  bytes?: number;
  cut?: true;
  skipped?: "missing" | "other-volume" | "overlap" | "unavailable";
  error?: string;
  /** `deleted-open` only. */
  files?: number;
  processes?: { pid: number; command: string; bytes: number }[];
  /** `docker` only. */
  parts?: { type: string; bytes: number }[];
}

/** What the measurement of the state root hands the reader. */
export interface OutsideContext {
  /** The state root, resolved. */
  root: string;
  /** Its file system. */
  device: number;
  /** The hard-linked files the state root's walk counted, as `dev:ino`; the reader adds to it. */
  linked: Set<string>;
}

export type OutsideReader = (ctx: OutsideContext) => Promise<ConsumerReading[]>;

export interface OutsideDeps {
  home?: string;
  repoDir: string;
  tempDir: string;
  env?: Record<string, string | undefined>;
  /** Runs `docker <args>` and returns its output; ends the child after `timeoutMs`. */
  docker?: (args: string[], timeoutMs: number) => Promise<string>;
  procRoot?: string;
  listProcesses?: (procRoot: string) => Promise<string[]>;
  stat?: (path: string) => Promise<Stats>;
  clock?: () => number;
  outsideMs?: number;
  maxEntries?: number;
}

const UNITS: Record<string, number> = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 };

/** Docker's size, as it writes it: a decimal number and a unit of powers of 1,000. `null` for anything else. */
export function parseDockerSize(text: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*(B|kB|MB|GB|TB|PB)$/.exec(text.trim());
  if (!m) return null;
  return Math.round(Number(m[1]) * UNITS[m[2]]);
}

const dockerExec = (args: string[], timeoutMs: number): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile("docker", args, { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 4 * 2 ** 20, encoding: "utf8" }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });

const defaultList = async (procRoot: string): Promise<string[]> => (await readdir(procRoot)).filter((n) => /^\d+$/.test(n));

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);
const within = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
const overlaps = (a: string, b: string): boolean => within(a, b) || within(b, a);

/** Spec 519 AC-1 to AC-3: the reader of the fixed list of consumers outside the state directory. */
export function createOutsideReader(deps: OutsideDeps): OutsideReader {
  const home = deps.home ?? homedir();
  const env = deps.env ?? process.env;
  const docker = deps.docker ?? dockerExec;
  const procRoot = deps.procRoot ?? "/proc";
  const list = deps.listProcesses ?? defaultList;
  const statFn = deps.stat ?? ((p: string) => stat(p));
  const clock = deps.clock ?? (() => performance.now());
  const outsideMs = deps.outsideMs ?? OUTSIDE_MS;

  return async (ctx) => {
    const begin = clock();
    const remaining = (): number => outsideMs - (clock() - begin);
    const budget = { left: deps.maxEntries ?? OUTSIDE_WALK_MAX };
    const spent = (): boolean => remaining() <= 0 || budget.left <= 0;
    const taken: string[] = [];

    /** Resolves and judges a directory in AC-1's order; returns a skip or the resolved path. */
    const classify = async (raw: string): Promise<{ path: string; skipped?: ConsumerReading["skipped"] }> => {
      let path: string;
      try {
        path = await realpath(raw);
      } catch (e) {
        if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return { path: raw, skipped: "missing" };
        throw e;
      }
      let st: Stats;
      try {
        st = await statFn(path);
      } catch (e) {
        if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return { path, skipped: "missing" };
        throw e;
      }
      if (st.dev !== ctx.device) return { path, skipped: "other-volume" };
      if (overlaps(path, ctx.root) || taken.some((t) => overlaps(path, t))) return { path, skipped: "overlap" };
      return { path };
    };

    const walk = async (root: string): Promise<{ bytes: number; cut: boolean }> => {
      const top = await lstat(root);
      let bytes = 0;
      const add = (st: Stats): void => {
        budget.left--;
        let b = st.blocks * 512;
        if (!st.isDirectory() && st.nlink > 1) {
          const key = `${st.dev}:${st.ino}`;
          if (ctx.linked.has(key)) b = 0;
          else ctx.linked.add(key);
        }
        bytes += b;
      };
      if (spent()) return { bytes, cut: true };
      add(top);
      const stack = top.isDirectory() ? [root] : [];
      while (stack.length) {
        const dir = stack.pop()!;
        if (spent()) return { bytes, cut: true };
        const names = await readdir(dir).catch(() => [] as string[]);
        for (let i = 0; i < names.length;) {
          if (spent()) return { bytes, cut: true };
          const batch = names.slice(i, i + Math.min(WALK_BATCH, budget.left)).map((n) => join(dir, n));
          i += batch.length;
          const stats = await Promise.all(batch.map((p) => lstat(p).catch(() => null)));
          for (const [j, st] of stats.entries()) {
            if (!st) continue;
            add(st);
            if (st.isDirectory() && st.dev === top.dev) stack.push(batch[j]);
          }
        }
      }
      return { bytes, cut: false };
    };

    const readDirectory = async (name: ConsumerName, raw: string | null): Promise<ConsumerReading> => {
      if (raw === null) return { name, skipped: "missing" };
      const c = await classify(raw);
      if (c.skipped) return { name, path: c.path, skipped: c.skipped };
      taken.push(c.path);
      if (spent()) return { name, path: c.path, cut: true, bytes: 0 };
      const w = await walk(c.path);
      return { name, path: c.path, bytes: w.bytes, ...(w.cut ? { cut: true as const } : {}) };
    };

    const readDeleted = async (): Promise<ConsumerReading> => {
      try {
        await access(join(procRoot, "self", "fd"));
      } catch {
        return { name: "deleted-open", skipped: "unavailable" };
      }
      const seen = new Set<string>();
      const byPid = new Map<string, number>();
      let bytes = 0;
      let files = 0;
      let cut = false;
      for (const pid of await list(procRoot)) {
        if (remaining() <= 0) {
          cut = true;
          break;
        }
        const fdDir = join(procRoot, pid, "fd");
        const fds = await readdir(fdDir).catch(() => [] as string[]);
        for (const fd of fds) {
          const link = await readlink(join(fdDir, fd)).catch(() => "");
          if (!link.endsWith(" (deleted)")) continue;
          const st = await statFn(join(fdDir, fd)).catch(() => null);
          if (!st || !st.isFile() || st.dev !== ctx.device) continue;
          const key = `${st.dev}:${st.ino}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const b = st.blocks * 512;
          bytes += b;
          files++;
          byPid.set(pid, (byPid.get(pid) ?? 0) + b);
        }
      }
      const top = [...byPid].sort((a, b) => b[1] - a[1]).slice(0, 3);
      const processes = await Promise.all(top.map(async ([pid, b]) => ({
        pid: Number(pid),
        command: (await readFile(join(procRoot, pid, "comm"), "utf8").catch(() => "")).trim() || "unknown",
        bytes: b,
      })));
      return { name: "deleted-open", bytes, files, processes, ...(cut ? { cut: true as const } : {}) };
    };

    const readDocker = async (): Promise<ConsumerReading> => {
      const limit = (): number => Math.min(DOCKER_MS, remaining());
      const run = async (args: string[]): Promise<string> => {
        const ms = limit();
        if (ms <= 0) throw new Error("docker: out of time");
        return docker(args, ms);
      };
      const root = (await run(["info", "--format", "{{.DockerRootDir}}"])).trim();
      if (!root || !isAbsolute(root)) throw new Error("docker reported no root directory");
      const c = await classify(root);
      if (c.skipped) return { name: "docker", path: c.path, skipped: c.skipped };
      taken.push(c.path);
      const out = await run(["system", "df", "--format", "{{json .}}"]);
      const parts: { type: string; bytes: number }[] = [];
      for (const line of out.split("\n")) {
        if (!line.trim()) continue;
        let obj: { Type?: unknown; Size?: unknown };
        try {
          obj = JSON.parse(line);
        } catch {
          throw new Error("docker printed a line that is not JSON");
        }
        const bytes = typeof obj.Size === "string" ? parseDockerSize(obj.Size) : null;
        if (bytes === null || typeof obj.Type !== "string") throw new Error("docker printed a size that does not parse");
        parts.push({ type: obj.Type, bytes });
      }
      return { name: "docker", path: c.path, bytes: parts.reduce((s, p) => s + p.bytes, 0), parts };
    };

    const cache = env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : join(home, ".cache");
    const steps: [ConsumerName, () => Promise<ConsumerReading>][] = [
      ["deleted-open", readDeleted],
      ["docker", readDocker],
      ["temp", () => readDirectory("temp", deps.tempDir)],
      ["hil-runner", () => readDirectory("hil-runner", join(home, "actions-runner-panelator", "_work"))],
      ["cache", () => readDirectory("cache", cache)],
      ["repository", () => readDirectory("repository", deps.repoDir)],
    ];
    const out: ConsumerReading[] = [];
    for (const [name, step] of steps) {
      if (spent() && name !== "temp" && name !== "hil-runner" && name !== "cache" && name !== "repository") {
        out.push({ name, cut: true, bytes: 0 });
        continue;
      }
      try {
        out.push(await step());
      } catch (e) {
        out.push({ name, error: message(e) });
      }
    }
    return out;
  };
}
