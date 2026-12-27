import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "test-affected-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args: string[]) =>
  spawnSync("node", [cli, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });

describe("test:affected CLI (spec 263 AC-10, AC-11)", () => {
  it("--dry-run outside a git repository is the mode full, naming the git error, and exits 0", () => {
    const r = run("--dry-run");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("mode: full");
    expect(r.stdout).toMatch(/git rev-parse --show-toplevel failed/);
  });
  it("the dry run outside a git repository starts nothing and prints no command or admission line", () => {
    const r = run("--dry-run");
    expect(r.stdout).toContain("mode: full");
    expect(r.stdout).not.toContain("$ pnpm");
    expect(r.stderr + r.stdout).not.toMatch(/waiting|admitted/);
  });
  it("the fail-closed full mode runs `pnpm run test` once, without PANELATOR_TEST_PART, and a failing script fails the run", { timeout: 60_000 }, () => {
    const sub = mkdtempSync(join(dir, "full-"));
    const marker = join(sub, "marker.txt");
    writeFileSync(
      join(sub, "package.json"),
      JSON.stringify({ name: "stand-in", scripts: { test: `node -e "require('fs').appendFileSync(process.argv[1], 'part=' + (process.env.PANELATOR_TEST_PART ?? 'unset') + '\\n'); process.exit(5)" ${marker}` } }),
    );
    const r = spawnSync("node", [cli], {
      cwd: sub,
      encoding: "utf8",
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir(), PANELATOR_TEST_PART: "rest" },
    });
    expect(readFileSync(marker, "utf8")).toBe("part=unset\n");
    expect(r.status, r.stdout + r.stderr).toBe(1);
  });
  it("an unknown argument exits 2 before anything runs", () => {
    const r = run("--bogus");
    expect(r.status).toBe(2);
    expect(r.stdout).not.toContain("mode:");
  });
});

/** A process counts as running while /proc/<pid>/stat exists and its state is not Z. */
const running = (pid: number): boolean => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function waitFor(files: string[], ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!files.every((f) => existsSync(f))) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${files.join(", ")}`);
    await sleep(50);
  }
}
const pidOf = (f: string): number => Number(readFileSync(f, "utf8").trim());

describe.runIf(process.platform === "linux")("a stopped test:affected ends the processes it started (spec 520 AC-4)", () => {
  /** Fixtures: every process ends by itself within two minutes and writes its pid once its handlers are installed. */
  function setup(withSigintHandler: boolean): { sub: string; files: string[]; extra: string } {
    const sub = mkdtempSync(join(dir, "stop-"));
    const wait = `setTimeout(() => process.exit(0), 100000);`;
    const pidFile = (n: string) => `require('fs').writeFileSync(${JSON.stringify(join(sub, n + ".tmp"))}, String(process.pid)); require('fs').renameSync(${JSON.stringify(join(sub, n + ".tmp"))}, ${JSON.stringify(join(sub, n))});`;
    writeFileSync(join(sub, "plain.cjs"), `${pidFile("plain.pid")} ${wait}`);
    writeFileSync(join(sub, "stubborn.cjs"), `for (const s of ["SIGTERM","SIGINT","SIGHUP"]) process.on(s, () => {}); ${pidFile("stubborn.pid")} ${wait}`);
    writeFileSync(
      join(sub, "fixture.cjs"),
      withSigintHandler
        ? `const { spawn } = require('child_process'); const fs = require('fs');
process.on('SIGINT', () => { fs.writeFileSync(${JSON.stringify(join(sub, "sigint.txt"))}, 'SIGINT'); process.exit(0); });
spawn(process.execPath, [${JSON.stringify(join(sub, "plain.cjs"))}], { stdio: 'inherit' });
${pidFile("main.pid")} ${wait}`
        : `const { spawn } = require('child_process'); const fs = require('fs');
for (const s of ["SIGTERM","SIGINT","SIGHUP"]) process.on(s, () => {});
spawn(process.execPath, [${JSON.stringify(join(sub, "plain.cjs"))}], { stdio: 'inherit' });
spawn(process.execPath, [${JSON.stringify(join(sub, "stubborn.cjs"))}], { stdio: 'inherit' });
${pidFile("main.pid")} ${wait}`,
    );
    writeFileSync(join(sub, "package.json"), JSON.stringify({ name: "stand-in", scripts: { test: `node ${join(sub, "fixture.cjs")}` } }));
    const files = withSigintHandler ? ["plain.pid", "main.pid"] : ["plain.pid", "stubborn.pid", "main.pid"];
    return { sub, files: files.map((f) => join(sub, f)), extra: join(sub, "sigint.txt") };
  }
  const start = (sub: string, detached: boolean): { child: ChildProcess; out: () => string } => {
    const child = spawn(process.execPath, [cli], {
      cwd: sub,
      detached,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() },
    });
    let text = "";
    child.stdout?.on("data", (d: Buffer) => (text += d));
    child.stderr?.on("data", (d: Buffer) => (text += d));
    return { child, out: () => text };
  };
  const exited = (child: ChildProcess): Promise<{ code: number | null; alive: (pids: number[]) => boolean[] }> =>
    new Promise((resolve) => child.on("exit", (code) => resolve({ code, alive: (pids) => pids.map(running) })));
  const cleanup = (pids: number[]): void => {
    for (const p of pids) {
      try {
        if (running(p)) process.kill(p, "SIGKILL");
      } catch {
        // gone
      }
    }
  };

  it("SIGTERM to the CLI alone ends a group with a child that ignores it, and not a bystander", { timeout: 60_000 }, async () => {
    const { sub, files } = setup(false);
    const pids: number[] = [];
    let child: ChildProcess | undefined;
    try {
      const s = start(sub, false);
      child = s.child;
      const bystander = spawn(process.execPath, ["-e", "setTimeout(() => {}, 100000)"], { stdio: "ignore" });
      pids.push(bystander.pid!);
      await waitFor(files);
      pids.push(...files.map(pidOf));
      const done = exited(child);
      child.kill("SIGTERM");
      const r = await done;
      expect(r.code).toBe(143);
      expect(s.out()).toContain("stopped by SIGTERM");
      expect(r.alive(pids.slice(1))).toEqual([false, false, false]);
      expect(running(bystander.pid!)).toBe(true);
    } finally {
      cleanup(pids);
      if (child?.pid && child.exitCode === null) cleanup([child.pid]);
      rmSync(sub, { recursive: true, force: true });
    }
  });

  it("SIGINT is forwarded as SIGINT", { timeout: 60_000 }, async () => {
    const { sub, files, extra } = setup(true);
    const pids: number[] = [];
    let child: ChildProcess | undefined;
    try {
      const s = start(sub, false);
      child = s.child;
      await waitFor(files);
      pids.push(...files.map(pidOf));
      const done = exited(child);
      child.kill("SIGINT");
      const r = await done;
      expect(r.code).toBe(130);
      expect(readFileSync(extra, "utf8")).toBe("SIGINT");
      expect(r.alive(pids)).toEqual([false, false]);
    } finally {
      cleanup(pids);
      if (child?.pid && child.exitCode === null) cleanup([child.pid]);
      rmSync(sub, { recursive: true, force: true });
    }
  });

  it("a SIGTERM to the CLI's whole group, as timeout sends it, ends every process", { timeout: 60_000 }, async () => {
    const { sub, files } = setup(false);
    const pids: number[] = [];
    let child: ChildProcess | undefined;
    try {
      const s = start(sub, true);
      child = s.child;
      await waitFor(files);
      pids.push(...files.map(pidOf));
      const done = exited(child);
      process.kill(-child.pid!, "SIGTERM");
      const r = await done;
      expect(r.code).toBe(143);
      expect(r.alive(pids)).toEqual([false, false, false]);
    } finally {
      cleanup(pids);
      if (child?.pid && child.exitCode === null) cleanup([child.pid]);
      rmSync(sub, { recursive: true, force: true });
    }
  });
});
