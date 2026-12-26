import { describe, expect, it, vi } from "vitest";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statePaths } from "../src/state/paths.ts";
import { measure } from "../src/service/sweep.ts";

const hoisted = vi.hoisted(() => ({ link: "" }));
vi.mock("node:fs/promises", async (orig) => {
  const m = await orig<typeof import("node:fs/promises")>();
  return {
    ...m,
    lstat: (async (p: string, ...rest: unknown[]) => {
      const st = await (m.lstat as (...a: unknown[]) => Promise<import("node:fs").Stats>)(p, ...rest);
      if (p === hoisted.link) return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: st.dev + 1 });
      return st;
    }) as typeof m.lstat,
  };
});

const tally = (path: string): { inodes: number; bytes: number } => {
  const st = lstatSync(path);
  const kids = st.isDirectory() ? readdirSync(path).map((n) => tally(join(path, n))) : [];
  return { inodes: 1 + kids.reduce((s, k) => s + k.inodes, 0), bytes: st.blocks * 512 + kids.reduce((s, k) => s + k.bytes, 0) };
};

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), "linked-root-"));
  const deps = { paths: statePaths(join(dir, "state")), repoDir: dir, now: () => new Date("2026-12-26T12:00:00Z") };
  return { dir, deps };
};

describe("measure with a checked path that is a symlink (spec 498 AC-3)", () => {
  it("walks the directory the link resolves to, entering its subdirectories", async () => {
    const { dir, deps } = setup();
    const outside = join(dir, "outside"); mkdirSync(outside);
    writeFileSync(join(outside, "big"), randomBytes(2 ** 20));
    const real = join(dir, "real");
    mkdirSync(join(real, "a", "nested"), { recursive: true });
    writeFileSync(join(real, "a", "f1"), "1"); writeFileSync(join(real, "a", "nested", "f2"), "22");
    symlinkSync(outside, join(real, "a", "out"));
    const link = join(dir, "link"); symlinkSync(real, link);
    hoisted.link = link;
    const used = 50 * 2 ** 30;
    const m = await measure(link, { bytes: 100 * 2 ** 30, inodes: 1_000_000, used }, undefined, deps);
    const want = tally(join(real, "a"));
    const a = m.holders.find((h) => h.name === "a")!;
    expect(a.inodes).toBe(want.inodes);
    expect(a.bytes).toBe(want.bytes);
    expect(want.bytes).toBeLessThan(2 ** 20);
    expect(a.cut).toBeUndefined();
    expect(m.usage!.cut).toBeUndefined();
    expect(m.usage!.walked_bytes).toBe(m.holders.reduce((s, h) => s + h.bytes, 0));
    expect(m.usage!.walked_bytes).toBe(want.bytes);
    expect(m.usage!.elsewhere_bytes).toBe(used - want.bytes);
  });

  it("rejects when the link's target does not exist", async () => {
    const { dir, deps } = setup();
    const link = join(dir, "dangling"); symlinkSync(join(dir, "gone"), link);
    hoisted.link = link;
    await expect(measure(link, { bytes: 2 ** 30, inodes: 1000, used: 1 }, undefined, deps)).rejects.toThrow();
  });
});
