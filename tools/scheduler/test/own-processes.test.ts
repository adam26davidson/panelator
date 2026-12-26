import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  main,
  parseCgroup,
  parseStat,
  readProcTable,
  scopePath,
  select,
  type Deps,
  type ProcEntry,
} from "../src/runner/own-processes.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const OWN = "/s.slice/panelator-stage-1-implement-1-X.scope";
const e = (pid: number, ppid: number, cmdline: string, cgroup: string | null = OWN, state = "S"): ProcEntry => ({
  pid, ppid, state, cgroup, cmdline,
});

describe("select (spec 471 AC-1 to AC-4)", () => {
  it("matches the scope by path segments, not by string prefix", () => {
    const t = [
      e(10, 1, "own"),
      e(11, 1, "nested", OWN + "/sub"),
      e(12, 1, "other1", "/s.slice/panelator-stage-12-implement-1-X.scope"),
      e(13, 1, "other2", OWN.replace("-X.scope", "-XY.scope")),
      e(14, 1, "nocg", null),
    ];
    expect(select(t, 99, OWN).map((p) => p.pid)).toEqual([10, 11]);
    expect(scopePath("/a/b")).toBeNull();
    expect(scopePath(null)).toBeNull();
  });
  it("leaves out own pid and ancestors, keeps siblings", () => {
    const t = [e(2, 1, "harness vitest"), e(3, 2, "shell vitest"), e(4, 3, "me vitest"), e(5, 3, "sibling vitest")];
    expect(select(t, 4, OWN, "vitest").map((p) => p.pid)).toEqual([5]);
  });
  it("leaves out zombies", () => {
    expect(select([e(5, 1, "x", OWN, "Z")], 9, OWN)).toEqual([]);
  });
  it("matches text as a plain substring", () => {
    const t = [e(5, 1, "abc"), e(6, 1, "a.c")];
    expect(select(t, 9, OWN, "a.c").map((p) => p.pid)).toEqual([6]);
  });
  it("parses stat and cgroup", () => {
    expect(parseStat("12 (a b) (c) S 7 1 1")).toEqual({ state: "S", ppid: 7 });
    expect(parseCgroup("1:name=x:/y\n0::/a/b\n")).toBe("/a/b");
    expect(parseCgroup("1:x:/y\n")).toBeNull();
  });
});

function fake(table: () => ProcEntry[], over: Partial<Deps> = {}) {
  const sent: [number, string][] = [];
  const out: string[] = [];
  const err: string[] = [];
  const deps: Deps = {
    readTable: table,
    ownPid: 4,
    ownCgroup: () => OWN,
    kill: (pid, sig) => void sent.push([pid, sig]),
    wait: async () => {},
    out: (s) => void out.push(s),
    err: (s) => void err.push(s),
    ...over,
  };
  return { deps, sent, out, err };
}
const base = () => [e(2, 1, "harness"), e(3, 2, "shell"), e(4, 3, "me"), e(5, 3, "w5"), e(6, 3, "w6")];

describe("main (spec 471 AC-4 to AC-7)", () => {
  it("usage errors and refusal exit 2 without signals", async () => {
    for (const a of [[], ["x"], ["list", ""], ["list", "a", "b"]]) {
      const f = fake(base);
      expect(await main(a, f.deps)).toBe(2);
      expect(f.sent).toEqual([]);
    }
    for (const cg of [null, "/x/y"]) {
      const f = fake(base, { ownCgroup: () => cg });
      expect(await main(["stop"], f.deps)).toBe(2);
      expect(f.sent).toEqual([]);
      expect(f.err.join("")).toContain("pipeline stage");
    }
  });
  it("list prints sorted, cut lines and signals nothing", async () => {
    const f = fake(() => [e(9, 3, "z".repeat(300)), e(5, 3, "a")]);
    expect(await main(["list"], f.deps)).toBe(0);
    expect(f.out).toEqual(["5\ta\n", `9\t${"z".repeat(200)}\n`]);
    expect(f.sent).toEqual([]);
    const g = fake(() => []);
    expect(await main(["list"], g.deps)).toBe(0);
    expect(g.out.join("")).toContain("no other process");
  });
  it("stop: SIGTERM suffices", async () => {
    let gone = false;
    const f = fake(() => (gone ? [] : base()), { kill: (p, s) => { f.sent.push([p, s]); gone = true; } });
    expect(await main(["stop"], f.deps)).toBe(0);
    expect(f.sent).toEqual([[5, "SIGTERM"], [6, "SIGTERM"]]);
  });
  it("stop: SIGKILL for a stubborn one and a new child", async () => {
    let killed = false;
    let reads = 0;
    const table = () => {
      reads++;
      if (killed) return [];
      return reads > 1 ? [e(6, 3, "stubborn"), e(7, 6, "child")] : [e(5, 3, "a"), e(6, 3, "stubborn")];
    };
    const f = fake(table, { kill: (p, s) => { f.sent.push([p, s]); if (s === "SIGKILL") killed = true; } });
    expect(await main(["stop"], f.deps)).toBe(0);
    expect(f.sent.filter(([, s]) => s === "SIGKILL").map(([p]) => p)).toEqual([6, 7]);
    for (const [p] of f.sent) expect([2, 3, 4]).not.toContain(p);
  });
  it("stop: a process that never goes gives exit 1", async () => {
    const f = fake(() => [e(5, 3, "stuck")]);
    expect(await main(["stop"], f.deps)).toBe(1);
    expect(f.err.join("")).toContain("5");
  });
  it("stop passes over ESRCH", async () => {
    let n = 0;
    const f = fake(() => (n++ > 1 ? [] : [e(5, 3, "x")]), {
      kill: () => { throw Object.assign(new Error("gone"), { code: "ESRCH" }); },
    });
    expect(await main(["stop"], f.deps)).toBe(0);
    expect(f.err).toEqual([]);
  });
});

const hasProc = existsSync("/proc/self/stat");
const kids: number[] = [];
afterEach(() => {
  for (const p of kids.splice(0)) {
    try { process.kill(p, "SIGKILL"); } catch { /* gone */ }
  }
});

describe.skipIf(!hasProc)("real /proc (spec 471 AC-8, AC-7)", () => {
  it("reads the own entry", () => {
    const me = readProcTable().find((p) => p.pid === process.pid)!;
    expect(me.ppid).toBe(process.ppid);
    expect(me.cmdline.length).toBeGreaterThan(0);
  });
  it("signals only the confined child", async () => {
    const mk = () => {
      const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      kids.push(c.pid!);
      return c;
    };
    const a = mk();
    const b = mk();
    const fakeCg = `/test.slice/panelator-stage-t${process.pid}-${Date.now()}.scope`;
    const ended = new Promise<string | null>((r) => a.on("exit", (_c, sig) => r(sig)));
    const real = (await import("../src/runner/own-processes.ts")).realDeps();
    const deps: Deps = {
      ...real,
      ownCgroup: () => fakeCg,
      readTable: () =>
        readProcTable().map((p) => (p.pid === process.pid || p.pid === a.pid ? { ...p, cgroup: fakeCg } : p)),
    };
    deps.out = () => {};
    expect(await main(["stop"], deps)).toBe(0);
    expect(await ended).toBe("SIGTERM");
    expect(() => process.kill(b.pid!, 0)).not.toThrow();
  });
});

const PARA = `**Stopping processes.** Every stage runs on this host as the same user,
so a signal sent by a program's name reaches the runs of other
worktrees. Never stop a process by a match on a name or a command line:
no \`pkill\`, \`killall\` or \`pgrep\` piped to \`kill\`, also not with your
worktree's path as the pattern, because the match takes in the shell that
carries the pattern (\`pkill -f vitest\` has ended a run's own shell and
can end another issue's test run). Stop a background command through the
harness's own handle for it, or by the pid you recorded when you started
it (\`\$!\`). For what a hung or ended command left behind, run
\`node tools/scheduler/src/runner/own-processes.ts list\` to see every
process of this run other than your own shell and the harness above it,
and \`node tools/scheduler/src/runner/own-processes.ts stop <text>\` to
stop those whose command line contains \`<text>\` (\`stop\` alone stops all
of them). It signals only processes in this run's own systemd scope.
When the file is not in your worktree (a branch older than it), stop by
pid only.
`;
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
describe("prompts and AGENTS.md (spec 471 AC-9, AC-10)", () => {
  const para = norm(PARA);
  for (const f of ["spec", "design", "implement", "fix"]) {
    it(`${f}.md holds the paragraph once, in place`, () => {
      const t = norm(readFileSync(join(ROOT, "agents/stages", `${f}.md`), "utf8"));
      expect(t.split(para).length).toBe(2);
      const at = t.indexOf(para);
      if (f === "spec" || f === "design") {
        expect(at).toBeLessThan(t.indexOf("**Branch.** The worktree"));
      } else {
        expect(at).toBeGreaterThan(t.indexOf("**Time and waiting.** This run"));
        expect(at).toBeLessThan(t.indexOf("**The whole run and the command limit.** In"));
      }
    });
  }
  it("AGENTS.md has the section in place", () => {
    const text = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
    const heads = text.split("\n").filter((l) => l.startsWith("## "));
    const i = heads.indexOf("## Stopping processes");
    expect(heads.filter((h) => h === "## Stopping processes").length).toBe(1);
    expect(heads[i - 1]).toBe("## A compiler that dies with a signal");
    expect(heads[i + 1]).toBe("## Manual work beside the scheduler");
    expect(heads.at(-1)).toBe("## Persistent data stores");
    const sec = norm(text.slice(text.indexOf("## Stopping processes")).split(/\n## /)[0]!);
    for (const w of ["pkill", "killall", "node tools/scheduler/src/runner/own-processes.ts", "#1338", "every session with a shell"])
      expect(sec).toContain(w);
  });
});
