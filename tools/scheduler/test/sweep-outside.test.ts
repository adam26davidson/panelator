import { describe, expect, it } from "vitest";
import { closeSync, linkSync, mkdirSync, mkdtempSync, openSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statePaths } from "../src/state/paths.ts";
import { measure } from "../src/service/sweep.ts";
import { createOutsideReader, DOCKER_MS, OUTSIDE_MS, OUTSIDE_WALK_MAX, parseDockerSize, type OutsideDeps } from "../src/service/outside.ts";

const MiB = 2 ** 20;
const NOW = new Date("2026-12-26T12:00:00Z");

const world = () => {
  const dir = mkdtempSync(join(tmpdir(), "outside-"));
  const home = join(dir, "home");
  const state = join(dir, "state");
  const repo = join(dir, "repo");
  const temp = join(dir, "tmp");
  const dockerRoot = join(dir, "docker");
  for (const d of [home, state, repo, temp, dockerRoot]) mkdirSync(d, { recursive: true });
  const deps: OutsideDeps = { home, repoDir: repo, tempDir: join(dir, "missing-temp"), env: {}, procRoot: join(dir, "noproc"), docker: async (args) => (args[0] === "info" ? dockerRoot : "") };
  return { dir, home, state, repo, temp, dockerRoot, deps, paths: statePaths(state) };
};
const big = (path: string, bytes: number) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, randomBytes(bytes)); };
const ctxOf = (w: { state: string }) => ({ root: w.state, device: statSync(w.state).dev, linked: new Set<string>() });
const names = ["deleted-open", "docker", "temp", "hil-runner", "cache", "repository"];

describe("constants and the Docker size parser (spec 519 AC-2, AC-3)", () => {
  it("holds the bounds", () => {
    expect([OUTSIDE_MS, DOCKER_MS, OUTSIDE_WALK_MAX]).toEqual([20_000, 10_000, 200_000]);
  });
  it("parses Docker's sizes", () => {
    expect(parseDockerSize("0B")).toBe(0);
    expect(parseDockerSize("135.2kB")).toBe(135_200);
    expect(parseDockerSize("2.5GB")).toBe(2_500_000_000);
    expect(parseDockerSize("1TB")).toBe(1e12);
    expect(parseDockerSize("12 parsecs")).toBeNull();
    expect(parseDockerSize("")).toBeNull();
  });
});

describe("the fixed list (spec 519 AC-1, AC-2)", () => {
  it("reads six consumers in order, skipping what is missing, on another file system, or overlapping", async () => {
    const w = world();
    big(join(w.home, ".cache", "x"), 2 * MiB);
    const r = await createOutsideReader({ ...w.deps, tempDir: w.temp, repoDir: w.repo })(ctxOf(w));
    expect(r.map((c) => c.name)).toEqual(names);
    expect(r[0]).toMatchObject({ skipped: "unavailable" });
    expect(r[3]).toMatchObject({ name: "hil-runner", skipped: "missing" });
    expect(r[4].bytes).toBeGreaterThanOrEqual(2 * MiB);
    expect(r[3].bytes).toBeUndefined();

    const other = await createOutsideReader({ ...w.deps, tempDir: w.temp, stat: async (p) => { const st = statSync(p); return p.endsWith("tmp") ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: st.dev + 1 }) : st; } })(ctxOf(w));
    expect(other.find((c) => c.name === "temp")).toMatchObject({ skipped: "other-volume" });

    mkdirSync(join(w.repo, "cache"), { recursive: true });
    const over = await createOutsideReader({ ...w.deps, env: { XDG_CACHE_HOME: join(w.repo, "cache") }, tempDir: w.temp })(ctxOf(w));
    expect(over.find((c) => c.name === "cache")).not.toHaveProperty("skipped");
    expect(over.find((c) => c.name === "repository")).toMatchObject({ skipped: "overlap" });
    const holds = await createOutsideReader({ ...w.deps, repoDir: w.dir })(ctxOf(w));
    expect(holds.find((c) => c.name === "repository")).toMatchObject({ skipped: "overlap" });
  });

  it("does not follow symbolic links", async () => {
    const w = world();
    const elsewhere = join(w.dir, "elsewhere");
    big(join(elsewhere, "big"), 4 * MiB);
    mkdirSync(join(w.home, ".cache"), { recursive: true });
    symlinkSync(elsewhere, join(w.home, ".cache", "link"));
    const r = await createOutsideReader(w.deps)(ctxOf(w));
    expect(r.find((c) => c.name === "cache")!.bytes!).toBeLessThan(MiB);
  });

  it("reads Docker's figures and ends with an error for a failing, timed-out or unparsable command", async () => {
    const w = world();
    const run = (docker: OutsideDeps["docker"]) => createOutsideReader({ ...w.deps, docker })(ctxOf(w)).then((r) => r.find((c) => c.name === "docker")!);
    const ok = await run(async (a) => (a[0] === "info" ? w.dockerRoot : '{"Type":"Images","Size":"2.5GB"}\n{"Type":"Containers","Size":"135.2kB"}\n'));
    expect(ok).toMatchObject({ bytes: 2_500_135_200, parts: [{ type: "Images", bytes: 2_500_000_000 }, { type: "Containers", bytes: 135_200 }] });
    expect((await run(async () => { throw new Error("boom\nsecond line"); })).error).toBe("boom");
    expect((await run(async () => { throw Object.assign(new Error("timed out"), { killed: true }); })).error).toBe("timed out");
    expect((await run(async (a) => (a[0] === "info" ? w.dockerRoot : "not json"))).error).toBeDefined();
    expect((await run(async (a) => (a[0] === "info" ? w.dockerRoot : '{"Type":"Images","Size":"lots"}'))).error).toBeDefined();
    const all = await createOutsideReader({ ...w.deps, docker: async () => { throw new Error("x"); } })(ctxOf(w));
    expect(all.map((c) => c.name)).toEqual(names);
  });

  it("limits each docker command to the lesser of DOCKER_MS and the time left", async () => {
    const w = world();
    const limits: number[] = [];
    let t = 0;
    await createOutsideReader({ ...w.deps, clock: () => t, outsideMs: 15_000, docker: async (a, ms) => { limits.push(ms); t += 6_000; return a[0] === "info" ? w.dockerRoot : ""; } })(ctxOf(w));
    expect(limits).toEqual([10_000, 9_000]);
  });
});

describe("bounds (spec 519 AC-3)", () => {
  const cut = (r: Awaited<ReturnType<ReturnType<typeof createOutsideReader>>>) => {
    expect(r.find((c) => c.name === "temp")).toMatchObject({ cut: true });
    for (const n of ["hil-runner", "cache", "repository"]) expect(r.find((c) => c.name === n)).toMatchObject({ cut: true, bytes: 0, path: expect.any(String) });
  };
  const filled = () => {
    const w = world();
    for (const d of [w.temp, join(w.home, "actions-runner-panelator", "_work"), join(w.home, ".cache"), w.repo]) for (let i = 0; i < 5; i++) writeFileSync(join((mkdirSync(d, { recursive: true }), d), `f${i}`), "x");
    return w;
  };
  it("stops when the clock passes OUTSIDE_MS during a walk", async () => {
    const w = filled();
    let calls = 0;
    // temp gets a subdirectory, so its walk checks the clock again after counting the top level's files.
    mkdirSync(join(w.temp, "sub"));
    writeFileSync(join(w.temp, "sub", "g"), "x");
    // Clock reads: 1 begin; 2 to 5 the loop's check before docker and its two limits; 6 the loop's check before temp;
    // 7 readDirectory's check; 8 walk's first check; 9 before the top directory's readdir; 10 before its batch.
    // The 11th is the check before the subdirectory's readdir, after the top level was counted, so temp is cut
    // during its walk and keeps a partial lower bound.
    const clock = () => (++calls > 10 ? OUTSIDE_MS + 1 : 0);
    const r = await createOutsideReader({ ...w.deps, tempDir: w.temp, clock })(ctxOf(w));
    cut(r);
    expect(r.find((c) => c.name === "temp")!.bytes!).toBeGreaterThan(0);
  });
  it("stops when the walks have counted the entry bound", async () => {
    const w = filled();
    cut(await createOutsideReader({ ...w.deps, tempDir: w.temp, maxEntries: 3 })(ctxOf(w)));
  });
});

describe("in the measurement (spec 519 AC-4)", () => {
  const space = (used: number) => ({ bytes: 5 * 2 ** 30, inodes: 1_000_000, used });
  it("adds the readings, the unattributed bytes and their change, and counts a shared hard link once", async () => {
    const w = world();
    big(join(w.home, ".cache", "c"), 4 * MiB);
    mkdirSync(join(w.repo, "r"), { recursive: true });
    big(join(w.state, "linked"), 2 * MiB);
    linkSync(join(w.state, "linked"), join(w.repo, "r", "linked"));
    let fail = false;
    const docker: OutsideDeps["docker"] = async (a) => {
      if (fail) throw new Error("down");
      return a[0] === "info" ? w.dockerRoot : '{"Type":"Images","Size":"2.5GB"}\n{"Type":"Containers","Size":"135.2kB"}\n';
    };
    const deps = { paths: w.paths, repoDir: w.repo, now: () => NOW, outside: createOutsideReader({ ...w.deps, docker }) };
    const first = await measure(w.state, space(10 * 2 ** 30), undefined, deps);
    const u = first.usage;
    const by = Object.fromEntries(u.outside!.map((c) => [c.name, c]));
    expect(by.cache.bytes).toBeGreaterThanOrEqual(4 * MiB);
    expect(by["hil-runner"].skipped).toBe("missing");
    expect(by.docker).toMatchObject({ bytes: 2_500_135_200 });
    expect(by.docker.parts).toHaveLength(2);
    const sum = u.outside!.reduce((s, c) => s + (c.bytes ?? 0), 0);
    expect(u.unattributed_bytes).toBe(Math.max(0, u.elsewhere_bytes! - sum));
    // the linked file is in the state walk alone: the repository holds only the directory entries
    expect(by.repository.bytes!).toBeLessThan(MiB);

    big(join(w.home, ".cache", "d"), 8 * MiB);
    const second = await measure(w.state, space(10 * 2 ** 30), u, deps);
    expect(second.usage.change!.outside!.cache).toBe(statSync(join(w.home, ".cache", "d")).blocks * 512 + (second.usage.outside!.find((c) => c.name === "cache")!.bytes! - u.outside!.find((c) => c.name === "cache")!.bytes! - statSync(join(w.home, ".cache", "d")).blocks * 512));
    expect(second.usage.change!.outside!.cache).toBeGreaterThanOrEqual(8 * MiB);
    expect(second.usage.change!.unattributed_bytes).toBeDefined();

    fail = true;
    const third = await measure(w.state, space(10 * 2 ** 30), second.usage, deps);
    expect(third.usage.outside!.find((c) => c.name === "docker")!.error).toBe("down");
    expect(third.usage.change!.outside).not.toHaveProperty("docker");
  });

  it("leaves usage as it was without a reader, for the temp directory, with a throwing reader, and without a used figure", async () => {
    const w = world();
    const plain = await measure(w.state, space(1 << 30), undefined, { paths: w.paths, repoDir: w.repo, now: () => NOW });
    expect(Object.keys(plain.usage)).not.toContain("outside");
    const temp = await measure(w.temp, space(1 << 30), undefined, { paths: w.paths, repoDir: w.repo, now: () => NOW, outside: async () => { throw new Error("no"); } });
    expect(temp.usage).not.toHaveProperty("outside");
    const thrown = await measure(w.state, space(1 << 30), undefined, { paths: w.paths, repoDir: w.repo, now: () => NOW, outside: async () => { throw new Error("no"); } });
    expect(thrown.usage).not.toHaveProperty("outside");
    const noUsed = await measure(w.state, { bytes: 1, inodes: 1 }, undefined, { paths: w.paths, repoDir: w.repo, now: () => NOW, outside: createOutsideReader(w.deps) });
    expect(noUsed.usage.outside).toHaveLength(6);
    expect(noUsed.usage).not.toHaveProperty("unattributed_bytes");
  });

  it.runIf(process.platform === "linux")("finds a deleted file that a process holds open", async () => {
    const w = world();
    const file = join(w.state, "gone");
    big(file, MiB);
    const fd = openSync(file, "r");
    unlinkSync(file);
    try {
      const r = await createOutsideReader({ ...w.deps, procRoot: "/proc", listProcesses: async () => [String(process.pid)] })(ctxOf(w));
      const d = r[0];
      expect(d.bytes!).toBeGreaterThanOrEqual(MiB);
      expect(d.files).toBe(1);
      expect(d.processes).toHaveLength(1);
      expect(d.processes![0].pid).toBe(process.pid);
    } finally {
      closeSync(fd);
      rmSync(w.dir, { recursive: true, force: true });
    }
  });
});
