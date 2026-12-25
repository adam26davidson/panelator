import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run, runCommand } from "./checks-run.ts";

// The root Vitest config runs only this file of web/ (spec 112 AC-14). Each test runs one script of the package from the
// repository root. A failing check shows how its script ended and the end of each stream, and a script that reaches its
// limit has every process it started stopped (checks-run.ts, spec 467). A new kind of check is a new script with its
// own entry here.
const root = join(import.meta.dirname, "..");

// Whether a process is running in the sense of spec 467 AC-2: in the process table in a state other than Z.
function isRunning(pid: number): boolean {
  try {
    const text = readFileSync(`/proc/${pid}/stat`, "utf8");
    return text.slice(text.lastIndexOf(")") + 2, text.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

describe("the checks' helper (spec 467)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      for (const f of readdirSync(dir).filter((n) => n.endsWith(".pid"))) {
        const pid = Number(readFileSync(join(dir, f), "utf8"));
        try {
          if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(dir)) process.kill(pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
  const fixture = (source: string) => {
    const dir = mkdtempSync(join(tmpdir(), "panelator-checks-run-"));
    dirs.push(dir);
    const script = join(dir, "fx.mjs");
    writeFileSync(script, source);
    return { dir, script };
  };
  const base = { cwd: tmpdir(), env: process.env, timeoutMs: 20_000, maxBytes: 2 ** 20 };

  it("a script that reaches its limit has all its processes stopped", async () => {
    const { dir, script } = fixture(`
import { spawn, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const [, , role, dir] = process.argv;
const self = process.argv[1];
writeFileSync(dir + "/" + role + ".pid", String(process.pid));
const wait = () => setTimeout(() => {}, 100_000);
if (role === "first") {
  spawn(process.execPath, [self, "detached", dir], { detached: true, stdio: "inherit" });
  spawn(process.execPath, [self, "blocker", dir], { stdio: "inherit" });
  wait();
} else if (role === "blocker") {
  process.on("SIGTERM", () => {});
  process.on("SIGINT", () => {});
  execFileSync(process.execPath, [self, "third", dir], { stdio: "inherit" });
} else if (role === "third") {
  execFileSync(process.execPath, [self, "fourth", dir], { stdio: "inherit" });
} else wait();
`);
    const r = await runCommand(process.execPath, [script, "first", dir], { ...base, timeoutMs: 8000 });
    const roles = ["first", "detached", "blocker", "third", "fourth"];
    const pids = roles.map((role) => Number(readFileSync(join(dir, `${role}.pid`), "utf8")));
    expect(r.code).toBe(1);
    expect(r.message.split("\n")[0]).toContain("reached its limit of 8 s");
    for (const pid of pids) expect(r.message, String(pid)).toMatch(new RegExp(`^${pid} `, "m"));
    expect(r.message).not.toContain("(still running)");
    expect(pids.filter(isRunning)).toEqual([]);
  }, 60_000);

  it("a failing script's message shows the end of each stream", async () => {
    const { script } = fixture(`
process.stdout.write("OUT-START" + "x".repeat(10000) + "OUT-END");
process.stderr.write("ERR-START" + "y".repeat(10000) + "ERR-END");
process.exitCode = 3;
`);
    const r = await runCommand(process.execPath, [script], base);
    expect(r.code).toBe(3);
    expect(r.message.split("\n")[0]).toContain("exit status 3");
    expect(r.message).toContain("--- stdout, last 4000 of ");
    expect(r.message).toContain("--- stderr, last 4000 of ");
    const o = r.message.indexOf("OUT-END");
    expect(o).toBeGreaterThan(-1);
    expect(r.message.indexOf("ERR-END")).toBeGreaterThan(o);
    expect(r.message).not.toContain("OUT-START");
    expect(r.message).not.toContain("ERR-START");
    for (const m of ["OUT-START", "OUT-END", "ERR-START", "ERR-END"]) expect(r.out).toContain(m);
  }, 30_000);

  it("a passing script gives code 0 and whole streams", async () => {
    const { script } = fixture(`
process.stdout.write("out-line");
process.stderr.write("err-line");
`);
    const r = await runCommand(process.execPath, [script], base);
    expect(r.code).toBe(0);
    expect(r.out).toBe("out-line\nerr-line");
    expect(r.message).toContain("--- stdout, 8 characters ---\nout-line");
    expect(r.message).toContain("--- stderr, 8 characters ---\nerr-line");
  }, 30_000);

  it("a script ended by a signal is named", async () => {
    const { script } = fixture(`process.kill(process.pid, "SIGKILL");`);
    const r = await runCommand(process.execPath, [script], base);
    expect(r.code).toBe(1);
    expect(r.message.split("\n")[0]).toContain("ended by SIGKILL");
  }, 30_000);

  it("a script that passes the size limit is stopped", async () => {
    const { dir, script } = fixture(`
import { writeFileSync } from "node:fs";
writeFileSync(process.argv[3] + "/only.pid", String(process.pid));
process.stdout.write(Buffer.alloc(2 ** 20, 120));
setTimeout(() => {}, 100_000);
`);
    const r = await runCommand(process.execPath, [script, "x", dir], { ...base, maxBytes: 64 * 1024 });
    const first = r.message.split("\n")[0] ?? "";
    expect(r.code).toBe(1);
    expect(first).toContain("stdout");
    expect(first).toContain("64 KiB");
    expect(isRunning(Number(readFileSync(join(dir, "only.pid"), "utf8")))).toBe(false);
  }, 30_000);

  it("a command that cannot be started resolves", async () => {
    const r = await runCommand("panelator-no-such-command", [], base);
    expect(r.code).toBe(1);
    expect(r.message.split("\n")[0]).toContain("could not be started");
  }, 30_000);

  it("a command that spawn refuses at once resolves", async () => {
    const r = await runCommand(process.execPath, ["-e", ""], { ...base, env: { BAD: "a\0b" } });
    expect(r.code).toBe(1);
    expect(r.message.split("\n")[0]).toContain("could not be started");
  }, 30_000);
});

describe("the web package (spec 112)", () => {
  // `show`: a passing check writes its output, so a passing `pnpm test` and CI's log show one line per scene under Node,
  // one line per browser test and the hash of each module the engine ran (spec 115 AC-17).
  const checks = [
    { name: "typecheck", script: "typecheck" },
    { name: "lint", script: "lint" },
    { name: "fsd", script: "fsd" },
    { name: "knip", script: "knip" },
    { name: "simulator typecheck", script: "typecheck", pkg: "@panelator/simulator" },
    { name: "simulator test", script: "test", pkg: "@panelator/simulator", show: true },
    { name: "test", script: "test" },
    { name: "build", script: "build" },
    { name: "build-storybook", script: "build-storybook" },
    { name: "e2e", script: "e2e", show: true },
  ];
  for (const { name, script, pkg, show } of checks) {
    it(name, async () => {
      const parity = () => readdirSync(tmpdir()).filter((n) => n.startsWith("panelator-parity-"));
      const before = new Set(parity());
      const r = await run(script, pkg);
      expect(r.code, r.message).toBe(0);
      if (show) console.log(r.out);
      const left = parity().filter((n) => !before.has(n));
      expect(left, `the script left in ${tmpdir()}: ${left.join(", ")}`).toEqual([]);
    }, 600_000);
  }

  it("dependency rule: declares its dependencies from the catalog", () => {
    const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
    const block = workspace.split(/^catalog:\s*$/m)[1]?.split(/^\S/m)[0] ?? "";
    const catalog = new Map<string, string>();
    for (const line of block.split("\n")) {
      const m = /^ {2}"?([^":\s]+(?:\/[^":\s]+)?)"?:\s*(\S+)/.exec(line);
      if (m?.[1] && m[2]) catalog.set(m[1], m[2]);
    }
    const pkg = JSON.parse(readFileSync(join(root, "web", "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const entries = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(entries.length).toBeGreaterThan(0);
    for (const [name, range] of entries) {
      if (name === "@types/node") continue;
      // A package of this repository is the one dependency that is not a catalog entry (spec 115 AC-17).
      if (name === "@panelator/simulator") {
        expect(range, name).toBe("workspace:*");
        continue;
      }
      expect(range, name).toBe("catalog:");
      expect(catalog.has(name), `${name} is in the catalog`).toBe(true);
    }
    const playwright = ["playwright-core", "@playwright/browser-chromium", "@playwright/test"].map((n) =>
      catalog.get(n),
    );
    expect(playwright[0]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(new Set(playwright).size).toBe(1);
  });
});
