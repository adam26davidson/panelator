import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DRILL_MAX_FILES, runRegisterDrill } from "../src/register-drill.ts";
import type { CommandIo } from "../src/register-summary.ts";
import { NOW } from "./fixtures/records.ts";
import { emptyDir, oneAttempt, removeMade, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";

afterEach(removeMade);

const OFF = "off-host protection: not verified by this drill; a copy on the same host is not a backup";
const safe = (c: string) => c.replace(/[^A-Za-z0-9]/g, "_");

function run(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CommandIo = { out: (t) => out.push(t), err: (t) => err.push(t), now: () => NOW };
  const code = runRegisterDrill(argv, io);
  return { code, out: out.join(""), err: err.join("") };
}
const lines = (s: string) => s.split("\n").slice(0, -1);
const files = (a: number, m: number, d: number, miss: number, extra: number, u: number) =>
  `files: ${a} compared, ${m} matching, ${d} differing, ${miss} missing from the restore, ${extra} extra in the restore, ${u} unsupported`;

/** A fictional register tree with canary file names and contents, and a subdirectory, plus its restored copy. */
function tree() {
  const extra: Record<string, string> = {};
  CAN.slice(0, 4).forEach((c, i) => (extra[`f${i}-${safe(c)}.txt`] = c));
  const src = writeRegisterDir(oneAttempt(), extra);
  mkdirSync(join(src, `sub-${safe(CAN[0]!)}`));
  writeFileSync(join(src, `sub-${safe(CAN[0]!)}`, "inner.txt"), CAN[1]!);
  const dst = emptyDir();
  cpSync(src, dst, { recursive: true });
  return { src, dst, total: 6 };
}
const clean = (r: { out: string; err: string }, ...paths: string[]) => {
  for (const c of CAN) expect(r.out + r.err).not.toContain(c);
  for (const p of paths) expect(r.out + r.err).not.toContain(p);
  expect(r.out + r.err).not.toMatch(/[0-9a-f]{64}/);
};

describe("AC-16 the restore drill", () => {
  it("matches a faithful restore with exactly five lines", () => {
    const { src, dst, total } = tree();
    const r = run(["--register", src, "--restored", dst]);
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([
      "Register restore drill: local copy only", files(total, total, 0, 0, 0, 0), "register: same projection", "result: restore matches", OFF,
    ]);
    expect(r.err).toBe("");
    clean(r, src, dst);
  });
  it("fails a changed byte of equal size", () => {
    const { src, dst, total } = tree();
    const f = join(dst, `f0-${safe(CAN[0]!)}.txt`);
    const t = readFileSync(f, "utf8");
    writeFileSync(f, `X${t.slice(1)}`);
    const r = run(["--register", src, "--restored", dst]);
    expect(r.code).toBe(1);
    expect(lines(r.out)).toEqual([
      "Register restore drill: local copy only", files(total, total - 1, 1, 0, 0, 0), "register: same projection", "result: restore does not match", OFF,
    ]);
    clean(r, src, dst);
  });
  it("fails a removed file, an added file and a symbolic link", () => {
    const a = tree();
    rmSync(join(a.dst, `f1-${safe(CAN[1]!)}.txt`));
    const ra = run(["--register", a.src, "--restored", a.dst]);
    expect(ra.code).toBe(1);
    expect(lines(ra.out)[1]).toBe(files(5, 5, 0, 1, 0, 0));
    const b = tree();
    writeFileSync(join(b.dst, `added-${safe(CAN[2]!)}.txt`), CAN[2]!);
    const rb = run(["--register", b.src, "--restored", b.dst]);
    expect(rb.code).toBe(1);
    expect(lines(rb.out)[1]).toBe(files(6, 6, 0, 0, 1, 0));
    const c = tree();
    symlinkSync(join(c.src, "register.yaml"), join(c.dst, `link-${safe(CAN[3]!)}`));
    const rc = run(["--register", c.src, "--restored", c.dst]);
    expect(rc.code).toBe(1);
    expect(lines(rc.out)[1]).toBe(files(6, 6, 0, 0, 0, 1));
    for (const [r, x] of [[ra, a], [rb, b], [rc, c]] as const) {
      expect(lines(r.out)[3]).toBe("result: restore does not match");
      expect(lines(r.out)[4]).toBe(OFF);
      clean(r, x.src, x.dst);
    }
  });
  it("fails a truncated register", () => {
    const { src, dst, total } = tree();
    truncateSync(join(dst, "register.yaml"), 20);
    const r = run(["--register", src, "--restored", dst]);
    expect(r.code).toBe(1);
    expect(lines(r.out)[1]).toBe(files(total, total - 1, 1, 0, 0, 0));
    expect(lines(r.out)[2]).toBe("register: not readable");
    clean(r, src, dst);
  });
  it("fails with the same files but a different projection", () => {
    const { src, dst } = tree();
    const t = readFileSync(join(dst, "register.yaml"), "utf8").replace("submitted", "on-hold");
    writeFileSync(join(dst, "register.yaml"), t);
    const r = run(["--register", src, "--restored", dst]);
    expect(r.code).toBe(1);
    expect(lines(r.out)[2]).toBe("register: different projection");
  });
  it("fails an empty restore", () => {
    const { src, total } = tree();
    const r = run(["--register", src, "--restored", emptyDir()]);
    expect(r.code).toBe(1);
    expect(lines(r.out)).toEqual([
      "Register restore drill: local copy only", files(0, 0, 0, total, 0, 0), "register: not readable", "result: restore does not match", OFF,
    ]);
    clean(r, src);
  });
  it("fails when the original register is unreadable, even if the copy is identical", () => {
    const src = emptyDir();
    writeFileSync(join(src, "note.txt"), "x");
    const dst = emptyDir();
    cpSync(src, dst, { recursive: true });
    const r = run(["--register", src, "--restored", dst]);
    expect(r.code).toBe(1);
    expect(lines(r.out)[1]).toBe(files(1, 1, 0, 0, 0, 0));
    expect(lines(r.out)[2]).toBe("register: not readable");
  });
  it("fails a missing restored directory without a path in the output", () => {
    const { src } = tree();
    const gone = `${emptyDir()}/${safe(CAN[0]!)}`;
    const r = run(["--register", src, "--restored", gone]);
    expect(r.code).toBe(1);
    clean(r, src, gone);
  });
  it("writes nothing to either tree", () => {
    const { src, dst } = tree();
    const before = readFileSync(join(src, "register.yaml"), "utf8");
    run(["--register", src, "--restored", dst]);
    expect(readFileSync(join(src, "register.yaml"), "utf8")).toBe(before);
    expect(run(["--register", src, "--restored", dst]).code).toBe(0);
  });
  it("returns 2 with one fixed message for usage errors", () => {
    const { src, dst } = tree();
    const seen = new Set<string>();
    for (const argv of [[], ["--register", src], ["--restored", dst], ["--register", src, "--restored"], ["--register", src, "--bogus", dst], ["--register", src, "--register", src, "--restored", dst], ["--register", src, "--restored", dst, "x"]]) {
      const r = run(argv);
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      seen.add(r.err);
      clean(r, src, dst);
    }
    expect(seen.size).toBe(1);
  });
  it("returns 2 for the same directory or one inside the other", () => {
    const { src } = tree();
    const inner = join(src, `sub-${safe(CAN[0]!)}`);
    const msgs = new Set<string>();
    for (const [a, b] of [[src, src], [src, inner], [inner, src], [src, `${src}/`], [src, join(src, "x", "..")], [src, join(src, "..restored")], [join(src, "..restored"), src]]) {
      const r = run(["--register", a!, "--restored", b!]);
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      msgs.add(r.err);
      clean(r, src);
    }
    expect(msgs.size).toBe(1);
    const link = join(emptyDir(), "lnk");
    symlinkSync(src, link);
    expect(run(["--register", src, "--restored", link]).code).toBe(2);
  });
  it("stops every count at DRILL_MAX_FILES and never matches then", () => {
    expect(DRILL_MAX_FILES).toBe(10000);
    const src = emptyDir();
    writeFileSync(join(src, "register.yaml"), readFileSync(join(writeRegisterDir(oneAttempt()), "register.yaml")));
    for (let i = 0; i < DRILL_MAX_FILES + 50; i++) writeFileSync(join(src, `f${i}`), "");
    const dst = emptyDir();
    cpSync(src, dst, { recursive: true });
    const r = run(["--register", src, "--restored", dst]);
    expect(r.code).toBe(1);
    const m = /^files: (\d+) compared, (\d+) matching/m.exec(r.out)!;
    expect(+m[1]!).toBeLessThanOrEqual(DRILL_MAX_FILES);
    expect(lines(r.out)[3]).toBe("result: restore does not match");
    appendFileSync(join(src, "f0"), "");
  }, 120000);
});
